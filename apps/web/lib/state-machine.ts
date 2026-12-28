import type { ServerClient } from './supabase/server';
import { audit } from './audit';
import type { FieldValue, Issue, NumberFormatMap } from '@naabsa/core';

export type ReportStatus =
  | 'draft'
  | 'extracted'
  | 'in_review'
  | 'editing'
  | 'approved'
  | 'generated'
  | 'purged';

export const REPORT_STATUSES: ReportStatus[] = [
  'draft',
  'extracted',
  'in_review',
  'editing',
  'approved',
  'generated',
  'purged',
];

/**
 * Grafo de transições (PRD §3.2). Além do fluxo linear, qualquer estado
 * (exceto generated/purged) pode voltar a `draft` (reiniciar com nova planilha).
 * `editing → in_review` permite revisar as fotos novamente sem remover o
 * documento de trabalho. `generated → editing` é a regeneração (RF-30,
 * 010/T-004): reabre para editar e gerar uma nova versão do PDF, mantendo o
 * `working.docx`.
 */
export const NEXT_STATES: Record<ReportStatus, ReportStatus[]> = {
  draft: ['extracted'],
  extracted: ['in_review', 'draft'],
  in_review: ['editing', 'draft'],
  editing: ['approved', 'in_review', 'draft'],
  approved: ['generated', 'draft'],
  generated: ['editing', 'purged'],
  purged: [],
};

export function isValidTransition(
  from: ReportStatus,
  to: ReportStatus,
): boolean {
  return NEXT_STATES[from].includes(to);
}

export class TransitionConflict extends Error {}

interface SpreadsheetExtraction {
  specId: string;
  path: string;
  vesselName: string | null;
  variant: string | null;
  data: Record<string, FieldValue>;
  issues: Issue[];
  numberFormats: NumberFormatMap;
}

function confirmSingleChange(result: { error: unknown; count: number | null }) {
  if (result.error) throw result.error;
  if (result.count === 0)
    throw new TransitionConflict('O relatório mudou durante a operação. Recarregue e confira a versão atual.');
  if (result.count !== 1) throw new Error('Não foi possível confirmar a mudança. Recarregue o relatório.');
}

/** Publica somente uma planilha já validada, armazenada em um caminho novo.
 * No reenvio, a revisão permanece disponível até esta única gravação. O número
 * do Word muda inclusive quando só mudaram as tabelas não presentes nos campos.
 * A geração é mantida para preservar o acesso à cópia anterior arquivada. */
export async function publishSpreadsheet(
  supabase: ServerClient,
  reportId: string,
  actor: string,
  source: SpreadsheetExtraction,
  dataRevision: number,
  replaceWordRevision?: number,
): Promise<void> {
  const replacing = replaceWordRevision !== undefined;
  let update = supabase.from('reports').update({
    status: replacing ? 'in_review' : 'extracted',
    spreadsheet_path: source.path,
    extracted_data: source.data,
    extracted_number_formats: source.numberFormats,
    extraction_issues: source.issues,
    vessel_name: source.vesselName,
    variant: source.variant,
    operator_overrides: null,
    operator_number_formats: {},
    ai_review: null,
    ...(replacing && { working_docx_revision: replaceWordRevision + 1 }),
  } as never, { count: 'exact' })
    .eq('id', reportId).eq('spec_id', source.specId)
    .eq('status', replacing ? 'in_review' : 'draft')
    .eq('data_revision', dataRevision).is('deleted_at', null);
  if (replacing) {
    update = update.eq('working_docx_revision', replaceWordRevision)
      .is('working_docx_path', null).is('wopi_lock', null);
  }
  confirmSingleChange(await update);
  await audit(supabase, {
    reportId, actor, action: replacing ? 'spreadsheet_replaced' : 'transition',
    payload: replacing ? { dataRevision, replaceWordRevision } : { from: 'draft', to: 'extracted' },
  });
}

export interface TransitionOptions {
  releaseWopiLock?: { wopi_lock: string | null; wopi_lock_expires_at: string | null };
  expectedPhotoRevision?: number;
  expectedDataRevision?: number;
  expectedWordRevision?: number;
  generation?: string;
}

/**
 * Executa uma transição de status: valida contra o grafo, atualiza o relatório
 * (com guarda otimista no status atual) e audita. Transição inválida lança erro
 * pt-BR e registra a tentativa rejeitada (RF-32).
 */
export async function transition(
  supabase: ServerClient,
  reportId: string,
  from: ReportStatus,
  to: ReportStatus,
  actorId: string | null,
  options: TransitionOptions = {},
): Promise<void> {
  if (!isValidTransition(from, to)) {
    await audit(supabase, {
      reportId,
      actor: actorId,
      action: 'transition_rejected',
      payload: { from, to },
    });
    throw new Error(`Transição inválida: ${from} → ${to}.`);
  }

  let update = supabase
    .from('reports')
    .update(
      {
        status: to,
        ...(options.releaseWopiLock
          ? { wopi_lock: null, wopi_lock_expires_at: null }
          : {}),
      } as never,
      { count: 'exact' },
    )
    .eq('id', reportId)
    .eq('status', from)
    .is('deleted_at', null);
  if (options.expectedPhotoRevision !== undefined)
    update = update.eq(
      'photo_assignment_revision',
      options.expectedPhotoRevision,
    );
  if (options.expectedDataRevision !== undefined)
    update = update.eq('data_revision', options.expectedDataRevision);
  if (options.expectedWordRevision !== undefined)
    update = update.eq('working_docx_revision', options.expectedWordRevision);
  if (options.releaseWopiLock) {
    for (const key of ['wopi_lock', 'wopi_lock_expires_at'] as const) {
      const expected = options.releaseWopiLock[key];
      update = expected == null ? update.is(key, null) : update.eq(key, expected);
    }
  }
  confirmSingleChange(await update);

  await audit(supabase, {
    reportId,
    actor: actorId,
    action: 'transition',
    payload: {
      from, to,
      ...(options.generation && {
        generation: options.generation, photoRevision: options.expectedPhotoRevision,
        dataRevision: options.expectedDataRevision,
      }),
    },
  });
}
