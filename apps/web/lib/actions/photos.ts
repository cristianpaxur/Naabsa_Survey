'use server';

import {
  isValidPhotoCrop,
  type PhotoCrop,
  resolveReportData,
  reviewIssues,
  type Issue,
  type FieldValue,
  type PhotoSlot,
  type ReportSpec,
} from '@naabsa/core';
import { createClient } from '@/lib/supabase/server';
import type { ServerClient } from '@/lib/supabase/server';
import { audit } from '@/lib/audit';
import { readSaveProof } from '@/lib/document-save-proof';
import { currentLock } from '@/lib/wopi/lock';
import { loadReportSourceData } from '@/lib/report-source';
import { transition } from '@/lib/state-machine';
import {
  pendingRequiredSlots,
  photoAdvanceBlockReason,
  type AssignedPhotoState,
} from '@/lib/photo-gate';
import { enqueueProcessPhoto } from '@/lib/queue';
import { enqueueBuildWorkingDocx } from '@/lib/queue';
import { createHash } from 'node:crypto';
import { serializePhotoAssignments, type PhotoAssignment } from '@naabsa/core';

export type Crop = PhotoCrop;

export type ActionResult = { ok: true } | { error: string };

interface ReportRow {
  id: string;
  status: string;
  spec_id: string;
  working_docx_path?: string | null;
  working_docx_revision?: number;
  working_docx_generation?: string;
  wopi_lock: string | null;
  wopi_lock_expires_at: string | null;
  photo_assignment_revision?: number;
  data_revision?: number;
  variant?: string | null;
  spreadsheet_path?: string | null;
  extraction_issues?: Issue[] | null;
  extracted_data?: Record<string, FieldValue> | null;
  operator_overrides?: Record<string, FieldValue> | null;
}

interface PhotoRow {
  id: string;
  report_id: string;
  slot_id: string | null;
  position: number;
  crop: Crop | null;
  status: string;
}

async function loadReport(
  supabase: ServerClient,
  reportId: string,
  withReviewData = false,
): Promise<ReportRow | null> {
  const reviewColumns = withReviewData
    ? ',data_revision,variant,spreadsheet_path,extracted_data,operator_overrides,extraction_issues'
    : '';
  const { data } = await supabase
    .from('reports')
    .select(
      `id,status,spec_id,working_docx_path,working_docx_revision,working_docx_generation,photo_assignment_revision,wopi_lock,wopi_lock_expires_at${reviewColumns}`,
    )
    .eq('id', reportId)
    .is('deleted_at', null)
    .maybeSingle();
  return (data as ReportRow | null) ?? null;
}

async function loadSpec(
  supabase: ServerClient,
  specId: string,
): Promise<ReportSpec | null> {
  const { data } = await supabase
    .from('report_specs')
    .select('spec')
    .eq('id', specId)
    .maybeSingle();
  return (data as { spec: ReportSpec } | null)?.spec ?? null;
}

function findSlot(spec: ReportSpec, slotId: string): PhotoSlot | undefined {
  return (spec.photo_slots ?? []).find((s) => s.id === slotId);
}

/**
 * Aloca uma foto em um slot na posição informada (RF-17). Valida o limite `max`
 * do slot e, se a foto mudou de slot, reseta o crop (crop é por alocação — RF-18).
 * Audita a ação.
 */
export async function allocate(
  reportId: string,
  photoId: string,
  slotId: string,
  position: number,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'in_review') {
    return { error: 'A alocação só é permitida durante a revisão.' };
  }

  const spec = await loadSpec(supabase, report.spec_id);
  if (!spec) return { error: 'Spec não encontrado.' };
  const slot = findSlot(spec, slotId);
  if (!slot) return { error: 'Slot inválido.' };

  const { data: photoRow } = await supabase
    .from('report_photos')
    .select('id,report_id,slot_id,position,crop,status')
    .eq('id', photoId)
    .is('removed_at', null)
    .maybeSingle();
  const photo = photoRow as PhotoRow | null;
  if (!photo || photo.report_id !== reportId) {
    return { error: 'Foto não encontrada.' };
  }
  if (photo.status !== 'done')
    return { error: 'Aguarde o processamento da foto.' };
  if (!Number.isInteger(position) || position < 0)
    return { error: 'Posição inválida.' };

  // Valida `max`: conta as já alocadas nesse slot (excluindo a própria foto).
  if (typeof slot.max === 'number') {
    const { count } = await supabase
      .from('report_photos')
      .select('id', { count: 'exact', head: true })
      .eq('report_id', reportId)
      .eq('slot_id', slotId)
      .is('removed_at', null)
      .neq('id', photoId);
    if ((count ?? 0) >= slot.max) {
      return { error: `Slot cheio (máx. ${slot.max}).` };
    }
  }

  const movedSlot = photo.slot_id !== slotId;
  const { error } = await supabase
    .from('report_photos')
    .update({
      slot_id: slotId,
      position,
      ai_suggested: false,
      confirmed_by: user.id,
      ai_status: 'done',
      ai_request_id: null,
      ai_error: null,
      // Crop é por alocação: ao mover de slot, reseta (RF-18 / decisão do spec).
      crop: movedSlot ? null : photo.crop,
    } as never)
    .eq('id', photoId)
    .is('removed_at', null);
  if (error) return { error: 'Falha ao alocar a foto.' };

  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'allocate_photo',
    payload: { photoId, slotId, position, cropReset: movedSlot },
  });
  return { ok: true };
}

/**
 * Reordena as fotos dentro de um slot (RF-17). Recebe a lista ordenada de ids;
 * grava `position` por índice. Audita a ação.
 */
export async function reorder(
  reportId: string,
  slotId: string,
  photoIds: string[],
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'in_review') {
    return { error: 'A reordenação só é permitida durante a revisão.' };
  }

  const { data: current, error: loadError } = await supabase
    .from('report_photos')
    .select('id')
    .eq('report_id', reportId)
    .eq('slot_id', slotId)
    .is('removed_at', null);
  const currentIds = (current ?? []) as { id: string }[];
  if (
    loadError ||
    new Set(photoIds).size !== photoIds.length ||
    currentIds.length !== photoIds.length ||
    currentIds.some((p) => !photoIds.includes(p.id))
  )
    return {
      error: 'As fotos mudaram. Atualize a galeria antes de reordenar.',
    };

  for (let i = 0; i < photoIds.length; i++) {
    const pid = photoIds[i];
    if (!pid) continue;
    const { error } = await supabase
      .from('report_photos')
      .update({
        position: i,
        ai_suggested: false,
        confirmed_by: user.id,
        ai_status: 'done',
        ai_request_id: null,
      } as never)
      .eq('id', pid)
      .eq('report_id', reportId)
      .eq('slot_id', slotId);
    if (error) return { error: 'Falha ao reordenar.' };
  }

  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'reorder_photos',
    payload: { slotId, order: photoIds },
  });
  return { ok: true };
}

/**
 * Salva as coordenadas de crop de uma foto alocada (RF-18). As coordenadas são
 * relativas à processada (0–1). Audita a ação.
 */
export async function saveCrop(
  reportId: string,
  photoId: string,
  crop: Crop,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'in_review') {
    return { error: 'O recorte só é permitido durante a revisão.' };
  }

  if (!isValidPhotoCrop(crop))
    return { error: 'Coordenadas de recorte inválidas.' };

  const { data: photoRow } = await supabase
    .from('report_photos')
    .select('id,report_id,slot_id')
    .eq('id', photoId)
    .maybeSingle();
  const photo = photoRow as {
    id: string;
    report_id: string;
    slot_id: string | null;
  } | null;
  if (!photo || photo.report_id !== reportId) {
    return { error: 'Foto não encontrada.' };
  }
  if (!photo.slot_id) {
    return { error: 'Aloque a foto em um slot antes de recortar.' };
  }

  const { error } = await supabase
    .from('report_photos')
    .update({
      crop,
      ai_suggested: false,
      confirmed_by: user.id,
      ai_status: 'done',
      ai_request_id: null,
    } as never)
    .eq('id', photoId);
  if (error) return { error: 'Falha ao salvar o recorte.' };

  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'crop_photo',
    payload: { photoId, slotId: photo.slot_id, crop },
  });
  return { ok: true };
}

/**
 * Avança da revisão para a edição (RF-19). Valida no servidor que todos os
 * slots `required`/`min` estão satisfeitos (defesa dupla com a UI), transiciona
 * in_review→editing e audita.
 */
export async function advance(
  reportId: string,
  retrySync = false,
): Promise<ActionResult | { pending: true }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId, true);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'in_review') {
    return { error: 'O relatório não está em revisão.' };
  }

  const spec = await loadSpec(supabase, report.spec_id);
  if (!spec) return { error: 'Spec não encontrado.' };
  // A entrada direta em Fotos também precisa conferir a revisão completa.
  const variant = report.variant ?? null;
  const extracted = await loadReportSourceData(
    reportId, report.spreadsheet_path, spec, variant, report.extracted_data,
  );
  const overrides = report.operator_overrides ?? {};
  const data = resolveReportData(spec, variant, extracted, overrides);
  const issue = reviewIssues(data, spec, variant, report.extraction_issues, overrides)
    .find((candidate) => candidate.level === 'error');
  if (issue) return { error: `Volte à revisão dos dados. ${issue.message}` };
  const slots = spec.photo_slots ?? [];

  // Só permite montar o Word quando as fotos que entrarão nele já estiverem
  // processadas e as sugestões da IA tiverem sido confirmadas ou removidas.
  const { data: rows, error: photoLoadError } = await supabase
    .from('report_photos')
    .select('id,slot_id,position,crop,status,processed_path,ai_suggested')
    .eq('report_id', reportId)
    .is('removed_at', null)
    .not('slot_id', 'is', null);
  if (photoLoadError)
    return { error: 'Não foi possível verificar as fotos. Tente novamente.' };
  const assigned = (rows as AssignedPhotoState[] | null) ?? [];
  const blockReason = photoAdvanceBlockReason(assigned);
  if (blockReason) return { error: blockReason };

  // Conta apenas as alocações que realmente estarão disponíveis no documento.
  const counts: Record<string, number> = {};
  for (const r of assigned) {
    counts[r.slot_id] = (counts[r.slot_id] ?? 0) + 1;
  }

  const pending = pendingRequiredSlots(slots, counts);
  if (pending.length > 0) {
    return {
      error: `${pending.length} slot(s) obrigatório(s) pendente(s).`,
    };
  }

  if (spec.report_type === 'draft_survey' && report.working_docx_path) {
    // O Draft Survey não substitui as fotos dentro do texto editado. Compare a
    // montagem original ou, nos relatórios antigos, o retorno à etapa de fotos.
    const { data: events, error } = await supabase.from('audit_log')
      .select('action,payload').eq('report_id', reportId)
      .in('action', ['working_docx_built', 'transition'])
      .eq('payload->>generation', report.working_docx_generation!)
      .order('created_at', { ascending: false }).limit(20);
    if (error) return { error: 'Não foi possível conferir a versão das fotos. Tente novamente.' };
    type Version = { action: string; payload: {
      generation?: string; photoRevision?: number; dataRevision?: number; to?: string;
    } | null };
    const history = ((events ?? []) as Version[]).filter(event =>
      event.payload?.generation === report.working_docx_generation &&
      event.payload?.photoRevision != null);
    const built = (history.find(event => event.action === 'working_docx_built') ??
      history.find(event => event.payload?.to === 'in_review'))?.payload;
    if (built && (built.photoRevision !== report.photo_assignment_revision ||
        (built.dataRevision != null && built.dataRevision !== report.data_revision)))
      return { error: 'As fotos ou os dados mudaram. Crie uma nova versão do Word para incluir as alterações.' };
  }
  if (['msc', 'bqs'].includes(spec.report_type) && report.working_docx_path) {
    const assignmentKey = createHash('sha256')
      .update(serializePhotoAssignments((rows ?? []) as PhotoAssignment[]))
      .digest('hex');
    const { data: events, error: eventError } = await supabase
      .from('audit_log')
      .select('action,payload,created_at')
      .eq('report_id', reportId)
      .in('action', [
        'photos_docx_sync_enqueued',
        'photos_docx_synced',
        'photos_docx_sync_failed',
      ])
      .order('created_at', { ascending: false })
      .limit(10);
    if (eventError)
      return {
        error: 'Não foi possível conferir a atualização das fotos no Word.',
      };
    type SyncEvent = {
      action: string;
      payload: {
        assignmentKey?: string;
        path?: string;
        photoRevision?: number;
        revision?: number;
        message?: string;
      };
      created_at: string;
    };
    const last = (events as SyncEvent[] | null)?.find(
      (event) =>
        event.payload.assignmentKey === assignmentKey &&
        event.payload.photoRevision === report.photo_assignment_revision &&
        event.payload.path === report.working_docx_path &&
        (event.action === 'photos_docx_synced' ||
          event.payload.revision === report.working_docx_revision),
    );
    const samePhotos =
      last?.payload.assignmentKey === assignmentKey &&
      last.payload.photoRevision === report.photo_assignment_revision;
    const synced =
      samePhotos &&
      last?.action === 'photos_docx_synced' &&
      last.payload.path === report.working_docx_path;
    if (!synced) {
      if (
        samePhotos &&
        last?.action === 'photos_docx_sync_enqueued' &&
        Date.now() - Date.parse(last.created_at) < 300_000
      )
        return { pending: true };
      if (
        samePhotos &&
        last?.action === 'photos_docx_sync_failed' &&
        !retrySync
      )
        return {
          error:
            last.payload.message ??
            'Falha ao atualizar as fotos no Word. Tente novamente.',
        };
      const refreshPhotos = {
        path: report.working_docx_path,
        revision: report.working_docx_revision!,
        assignmentKey,
        photoRevision: report.photo_assignment_revision!,
      };
      await audit(supabase, {
        reportId,
        actor: user.id,
        action: 'photos_docx_sync_enqueued',
        payload: refreshPhotos,
      });
      try {
        await enqueueBuildWorkingDocx(
          {
            reportId,
            generation: report.working_docx_generation!,
            refreshPhotos,
          },
          {
            dedupe: !(samePhotos && last?.action === 'photos_docx_sync_failed'),
          },
        );
      } catch {
        await audit(supabase, {
          reportId,
          actor: user.id,
          action: 'photos_docx_sync_failed',
          payload: {
            ...refreshPhotos,
            message:
              'A fila de atualização está indisponível. Tente novamente.',
          },
        });
        return {
          error: 'Não foi possível iniciar a atualização das fotos no Word.',
        };
      }
      return { pending: true };
    }
  }

  try {
    await transition(supabase, reportId, 'in_review', 'editing', user.id, {
      expectedPhotoRevision: report.photo_assignment_revision,
      expectedDataRevision: report.data_revision,
      expectedWordRevision: report.working_docx_revision,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Falha ao avançar.',
    };
  }
  return { ok: true };
}

/** Volta da edição para as fotos sem remover fotos ou documento de trabalho. */
export async function returnToPhotos(reportId: string, receipt?: string): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId, true);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'editing') {
    return { error: 'O relatório não está em edição.' };
  }

  const saved = readSaveProof(receipt, 'saved', reportId, user.id);
  if (receipt && (!saved || saved.savedCopy || saved.path !== report.working_docx_path ||
      saved.revision !== report.working_docx_revision))
    return { error: 'O Word mudou. Salve novamente antes de sair do editor.' };
  if (currentLock(report) && !saved)
    return { error: 'Há uma sessão de edição ativa. Salve e feche o editor antes de voltar à revisão.' };

  try {
    await transition(supabase, reportId, 'editing', 'in_review', user.id, {
      releaseWopiLock: { wopi_lock: report.wopi_lock, wopi_lock_expires_at: report.wopi_lock_expires_at },
      generation: report.working_docx_generation,
      expectedDataRevision: report.data_revision,
      expectedPhotoRevision: report.photo_assignment_revision,
      expectedWordRevision: report.working_docx_revision,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Falha ao voltar para fotos.',
    };
  }
  return { ok: true };
}

/**
 * Confirma a sugestão de IA de UMA foto (010/T-009, RF-37): zera `ai_suggested`
 * e grava `confirmed_by` (a foto permanece no slot pré-alocado). Só em `in_review`.
 */
export async function confirmSuggestion(
  reportId: string,
  photoId: string,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'in_review') {
    return { error: 'Sugestões só podem ser confirmadas durante a revisão.' };
  }

  const { error } = await supabase
    .from('report_photos')
    .update({ ai_suggested: false, confirmed_by: user.id } as never)
    .eq('id', photoId)
    .eq('report_id', reportId)
    .eq('ai_suggested', true);
  if (error) return { error: 'Falha ao confirmar a sugestão.' };

  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'photo_confirmed',
    payload: { photoId },
  });
  return { ok: true };
}

/** Confirma TODAS as sugestões de IA pendentes do relatório (010/T-009). */
export async function confirmAllSuggestions(
  reportId: string,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'in_review') {
    return { error: 'Sugestões só podem ser confirmadas durante a revisão.' };
  }

  const { data, error } = await supabase
    .from('report_photos')
    .update({ ai_suggested: false, confirmed_by: user.id } as never)
    .eq('report_id', reportId)
    .eq('ai_suggested', true)
    .select('id');
  if (error) return { error: 'Falha ao confirmar as sugestões.' };

  const count = (data as { id: string }[] | null)?.length ?? 0;
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'photo_confirmed',
    payload: { count, all: true },
  });
  return { ok: true };
}

/** Remove a alocação; a decisão impede nova sugestão automática para a foto. */
export async function unallocate(
  reportId: string,
  photoId: string,
): Promise<ActionResult> {
  return changePhoto(reportId, photoId, false);
}

/** Remoção lógica: documentos antigos podem continuar referenciando os arquivos. */
export async function removePhoto(
  reportId: string,
  photoId: string,
): Promise<ActionResult> {
  return changePhoto(reportId, photoId, true);
}

async function changePhoto(
  reportId: string,
  photoId: string,
  remove: boolean,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const report = await loadReport(supabase, reportId);
  if (report?.status !== 'in_review')
    return { error: 'Fotos só podem ser alteradas durante a revisão.' };
  const { data, error } = await supabase
    .from('report_photos')
    .update({
      slot_id: null,
      crop: null,
      position: 0,
      ai_suggested: false,
      confirmed_by: user.id,
      ai_status: 'done',
      ai_request_id: null,
      ai_error: null,
      ...(remove ? { removed_at: new Date().toISOString() } : {}),
    } as never)
    .eq('id', photoId)
    .eq('report_id', reportId)
    .is('removed_at', null)
    .select('id');
  if (error || !data?.length)
    return {
      error: 'Não foi possível alterar a foto. Atualize e tente novamente.',
    };
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: remove ? 'remove_photo' : 'unallocate_photo',
    payload: { photoId },
  });
  return { ok: true };
}

/** Reaproveita o original já salvo, inclusive quando o envio à fila falhou. */
export async function retryPhoto(
  reportId: string,
  photoId: string,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const report = await loadReport(supabase, reportId);
  if (report?.status !== 'in_review')
    return { error: 'Fotos só podem ser processadas durante a revisão.' };
  const { data: row } = await supabase
    .from('report_photos')
    .select('status,slot_id')
    .eq('id', photoId)
    .eq('report_id', reportId)
    .is('removed_at', null)
    .maybeSingle();
  const photo = row as { status: string; slot_id: string | null } | null;
  if (!photo || photo.slot_id)
    return {
      error: 'Escolha uma foto não alocada para repetir o processamento.',
    };
  const { error } = await supabase
    .from('report_photos')
    .update({
      status: photo.status === 'done' ? 'done' : 'pending',
      error_message: null,
      ai_status: 'idle',
      ai_error: null,
      ai_request_id: null,
      ai_run_id: null,
      ai_job_id: null,
      ai_attempt: -1,
    } as never)
    .eq('id', photoId)
    .eq('report_id', reportId)
    .is('removed_at', null);
  if (error)
    return { error: 'Não foi possível preparar a foto para nova tentativa.' };
  try {
    if (!(await enqueueProcessPhoto({ reportId, photoId })))
      throw new Error('Fila indisponível.');
  } catch {
    await supabase
      .from('report_photos')
      .update(
        photo.status === 'done'
          ? ({
              ai_status: 'error',
              ai_error: 'Falha ao agendar a análise. Tente novamente.',
            } as never)
          : ({
              status: 'error',
              error_message:
                'Falha ao agendar o processamento. Tente novamente.',
            } as never),
      )
      .eq('id', photoId);
    return { error: 'Não foi possível agendar. Tente novamente em instantes.' };
  }
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'retry_photo',
    payload: { photoId },
  });
  return { ok: true };
}
