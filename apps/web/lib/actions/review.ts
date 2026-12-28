'use server';

/**
 * Server Actions da tela de Revisão de Dados (implementação 006).
 *
 * setOverride  — grava operator_overrides[field] (nunca extracted_data),
 *               audita before/after e revalida com validate() do core.
 * confirmData  — defesa server-side (rejeita se houver issue de nível 'error');
 *               mantém in_review e segue para a etapa de fotos.
 */
import { createClient } from '@/lib/supabase/server';
import { audit } from '@/lib/audit';
import { randomUUID } from 'node:crypto';
import { belongsToReport } from '@/lib/word-versions';
import { loadReportSourceData } from '@/lib/report-source';
import { resolveDisplayDecimals, type NumberFormatMap } from '@naabsa/core/number-format';
import {
  reviewIssues,
  resolveReportData,
  collectFields,
  isTimeValue,
  parseDateString,
  type Issue,
  type ReportSpec,
  type FieldValue,
} from '@naabsa/core';

// ── Tipos compartilhados ────────────────────────────────────────────────────

export type SetOverrideResult =
  | {
      issues: Issue[];
      revision: number;
      savedField?: { value: FieldValue; displayDecimals?: number; isOverride: boolean };
    }
  | { error: string };

export type ConfirmDataResult =
  | { ok: true }
  | { error: string };

// ── Helpers internos ────────────────────────────────────────────────────────

interface ReportRow {
  id: string;
  status: string;
  variant: string | null;
  extracted_data: Record<string, FieldValue>;
  source_data: Record<string, FieldValue>;
  operator_overrides: Record<string, FieldValue> | null;
  extracted_number_formats: NumberFormatMap | null;
  operator_number_formats: NumberFormatMap | null;
  extraction_issues: Issue[] | null;
  data_revision: number;
  working_docx_path: string | null;
  spec: ReportSpec;
}

async function fetchReport(
  supabase: Awaited<ReturnType<typeof createClient>>,
  reportId: string,
): Promise<ReportRow | null> {
  const { data } = await supabase
    .from('reports')
    .select(
      'id, status, variant, spreadsheet_path, extracted_data, operator_overrides, extracted_number_formats, operator_number_formats, extraction_issues, data_revision, working_docx_path, report_specs!reports_spec_id_fkey(spec)',
    )
    .eq('id', reportId)
    .is('deleted_at', null)
    .single();

  if (!data) return null;

  // supabase-js retorna o join como objeto (ou array) em report_specs
  const raw = data as unknown as {
    id: string;
    status: string;
    variant: string | null;
    spreadsheet_path: string | null;
    extracted_data: Record<string, FieldValue> | null;
    operator_overrides: Record<string, FieldValue> | null;
    extracted_number_formats: NumberFormatMap | null;
    operator_number_formats: NumberFormatMap | null;
    extraction_issues: Issue[] | null;
    data_revision: number;
    working_docx_path: string | null;
    report_specs: { spec: ReportSpec } | { spec: ReportSpec }[] | null;
  };

  let spec: ReportSpec | null = null;
  if (raw.report_specs) {
    const rs = Array.isArray(raw.report_specs)
      ? raw.report_specs[0]
      : raw.report_specs;
    spec = rs?.spec ?? null;
  }
  if (!spec) return null;

  return {
    id: raw.id,
    status: raw.status,
    variant: raw.variant,
    extracted_data: raw.extracted_data ?? {},
    source_data: await loadReportSourceData(raw.id, raw.spreadsheet_path, spec, raw.variant, raw.extracted_data),
    operator_overrides: raw.operator_overrides,
    extracted_number_formats: raw.extracted_number_formats,
    operator_number_formats: raw.operator_number_formats,
    extraction_issues: raw.extraction_issues,
    data_revision: raw.data_revision,
    working_docx_path: raw.working_docx_path,
    spec,
  };
}

// ── setOverride ─────────────────────────────────────────────────────────────

/**
 * Grava `operator_overrides[field] = value` no relatório.
 * Audita before/after e revalida, retornando as issues atualizadas.
 *
 * CA-002: nunca toca em extracted_data.
 * CA-003: cada chamada gera linha de auditoria com before/after.
 */
export async function setOverride(
  reportId: string,
  field: string,
  value: FieldValue,
  decimals?: number,
  expectedRevision?: number,
): Promise<SetOverrideResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada. Faça login novamente.' };

  const report = await fetchReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (expectedRevision !== undefined && report.data_revision !== expectedRevision)
    return { error: 'Os dados mudaram em outra edição. Recarregue a página e confira a revisão.' };
  if (report.status !== 'in_review') {
    return { error: 'Relatório não está em revisão.' };
  }

  if (report.working_docx_path)
    return { error: 'Crie uma nova versão do Word antes de corrigir os dados.' };

  const currentOverrides = report.operator_overrides ?? {};
  const previousValue = currentOverrides[field] ?? null;
  const extracted = report.source_data;

  const fields = collectFields(report.spec, report.variant, extracted);
  const fieldDef = fields.find(([name]) => name === field);
  if (!fieldDef) {
    return { error: `Campo '${field}' indisponível para revisão.` };
  }
  if (decimals !== undefined && (fieldDef[1].type !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 100)) {
    return { error: 'As casas decimais devem ser um inteiro de 0 a 100 e só podem ser definidas para campos numéricos.' };
  }
  // null restaura o original. A string vazia mantém uma limpeza explícita,
  // inclusive para campos numéricos e horários (o zero continua sendo um dado).
  if (value !== null && value !== '') {
    const def = fieldDef[1];
    if (def.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value)))
      return { error: 'Informe um número válido para este campo.' };
    if (def.type === 'time' && !isTimeValue(value))
      return { error: 'Informe um horário válido no formato HH:MM.' };
    if (def.type === 'date' && (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || parseDateString(value) !== value))
      return { error: 'Informe uma data válida.' };
    if (def.type === 'enum' && (typeof value !== 'string' || !def.options.includes(value)))
      return { error: 'Selecione uma das opções disponíveis.' };
    if (def.type === 'boolean' && typeof value !== 'boolean')
      return { error: 'Selecione Sim ou Não.' };
    if (def.type === 'string' && typeof value !== 'string')
      return { error: 'Informe um texto válido.' };
  }

  const newOverrides: Record<string, FieldValue> = {
    ...currentOverrides,
    [field]: value,
  };
  const previousFormat = report.operator_number_formats?.[field] ?? null;
  const newFormats: NumberFormatMap = { ...report.operator_number_formats };
  if (typeof value === 'number' && decimals !== undefined) newFormats[field] = decimals;
  else delete newFormats[field];

  // Valor e formato são persistidos juntos, sob a mesma revisão.
  const { data: updated, error: updateError } = await supabase
    .from('reports')
    .update({ operator_overrides: newOverrides, operator_number_formats: newFormats } as never)
    .eq('id', reportId).eq('status', 'in_review').eq('data_revision', report.data_revision)
    .is('deleted_at', null).is('working_docx_path', null)
    .select('data_revision, extraction_issues').maybeSingle();

  if (updateError) {
    return { error: 'Falha ao gravar o override.' };
  }
  if (!updated) return { error: 'Os dados mudaram em outra edição. Recarregue antes de tentar novamente.' };

  // Auditoria before/after (CA-003)
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'override',
    payload: {
      field,
      cell: fieldDef[1].cell,
      before: previousValue,
      after: value,
      beforeFormat: previousFormat,
      afterFormat: newFormats[field] ?? null,
    },
  });

  // Revalidar com valores efetivos
  const effective = resolveReportData(
    report.spec,
    report.variant,
    extracted,
    newOverrides,
  );
  const latest = updated as unknown as { data_revision: number; extraction_issues: Issue[] | null };
  const issues = reviewIssues(effective, report.spec, report.variant, latest.extraction_issues, newOverrides);
  return {
    issues, revision: latest.data_revision,
    savedField: {
      value: effective[field] ?? null,
      displayDecimals: resolveDisplayDecimals(field, fieldDef[1], report.extracted_number_formats ?? {}, newFormats, newOverrides),
      isOverride: value !== null,
    },
  };
}

/** Permite consultar as regras vigentes sem gravar dados nem acionar a fila. */
export async function getReviewStatus(reportId: string): Promise<SetOverrideResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada. Faça login novamente.' };
  const report = await fetchReport(supabase, reportId);
  if (!report) return { error: 'Não foi possível atualizar a revisão.' };
  const extracted = report.source_data;
  const overrides = report.operator_overrides ?? {};
  const effective = resolveReportData(report.spec, report.variant, extracted, overrides);
  return {
    issues: reviewIssues(effective, report.spec, report.variant, report.extraction_issues, overrides),
    revision: report.data_revision,
  };
}

// ── confirmData ─────────────────────────────────────────────────────────────

/**
 * Confirma os dados da revisão (defesa server-side: rejeita se houver issue de
 * nível 'error' — CA-004). NÃO transiciona o estado: a alocação de fotos faz
 * parte da etapa in_review e a transição in_review → editing ocorre só ao avançar
 * pela tela de fotos (advance, implementação 007). Segue para /photos.
 */
export async function confirmData(
  reportId: string,
  expectedRevision?: number,
): Promise<ConfirmDataResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada. Faça login novamente.' };

  const report = await fetchReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (expectedRevision !== undefined && report.data_revision !== expectedRevision)
    return { error: 'Os dados mudaram em outra edição. Recarregue a página e confira a revisão.' };
  if (report.status !== 'in_review') {
    return { error: 'Relatório não está em revisão.' };
  }

  // Defesa server-side: revalida com valores efetivos
  const extracted = report.source_data;
  const overrides = report.operator_overrides ?? {};
  const effective = resolveReportData(
    report.spec,
    report.variant,
    extracted,
    overrides,
  );
  const hasErrors = reviewIssues(effective, report.spec, report.variant, report.extraction_issues, overrides)
    .some((issue) => issue.level === 'error');
  if (hasErrors) {
    return {
      error:
        'Há erros bloqueantes nos dados. Corrija-os antes de confirmar.',
    };
  }

  // Mantém in_review (fotos fazem parte da revisão). Audita a confirmação.
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'data_confirmed',
    payload: null,
  });

  return { ok: true };
}


/** O texto livre do editor não pode ser reaplicado ao trocar os dados.
 * A ação explícita preserva os bytes e o snapshot da última aprovação. */
export async function startWordRevision(
  reportId: string,
  dataRevision: number,
  wordRevision: number,
): Promise<ConfirmDataResult> {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { error: 'Sessão expirada. Faça login novamente.' };
  const { data } = await client.from('reports')
    .select('id, working_docx_path, working_docx_generation')
    .eq('id', reportId).eq('status', 'in_review')
    .eq('data_revision', dataRevision).eq('working_docx_revision', wordRevision)
    .is('deleted_at', null).is('wopi_lock', null).maybeSingle();
  const current = data as { working_docx_path: string | null; working_docx_generation: string } | null;
  const conflict = { error: 'O documento mudou ou está em uso. Recarregue e confira a versão salva.' };
  if (!current || !belongsToReport(reportId, current.working_docx_path)) return conflict;

  // A referência precisa existir antes da troca. Se outro usuário vencer a
  // disputa, esta geração nunca ficará ativa nem autorizará o download.
  const nextGeneration = randomUUID();
  try {
    await audit(client, {
      actor: user.id, reportId, action: 'word_version_archived',
      payload: { path: current.working_docx_path, revision: wordRevision, nextGeneration },
    });
  } catch {
    return { error: 'Não foi possível preservar o Word anterior. Tente novamente.' };
  }
  const { data: saved, error } = await client.from('reports').update({
    working_docx_generation: nextGeneration,
    working_docx_revision: wordRevision + 1,
    working_docx_path: null,
    working_docx_saved_at: null,
  } as never)
    .eq('id', reportId).eq('status', 'in_review')
    .eq('data_revision', dataRevision).eq('working_docx_revision', wordRevision)
    .eq('working_docx_generation', current.working_docx_generation)
    .eq('working_docx_path', current.working_docx_path)
    .is('deleted_at', null).is('wopi_lock', null).select('id').maybeSingle();
  return !error && saved ? { ok: true } : conflict;
}
