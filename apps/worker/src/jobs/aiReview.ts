/**
 * Job `ai_review` — implementação 010/T-007 (RF-36), atrás da flag `AI_ENABLED`.
 *
 * Pós-extração: envia os DADOS EXTRAÍDOS + metadados do spec (rótulo/tipo/limites)
 * — nunca a planilha bruta (RF-38) — e transforma o retorno em issues de nível
 * `warning` origem `ai`, mescladas em `extraction_issues` (a revisão 006 já as
 * renderiza). Off ou falha/timeout → no-op (fluxo idêntico; RNF-06). Idempotente.
 */
import { getServiceClient } from '../lib/supabase';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import {
  collectFields,
  formatNumberWithDecimals,
  isAiReviewField,
  needsReportSourceRecovery,
  recoverReportSourceData,
  resolveDisplayDecimals,
  resolveReportData,
  type ReportSpec,
  type FieldValue,
  type Issue,
  type NumberFormatMap,
} from '@naabsa/core';
import {
  callLLM,
  isAiEnabled,
  parseJsonFromText,
  type AiDeps,
} from '../lib/llm';

export const AI_REVIEW_QUEUE = 'ai_review';
export interface AiReviewPayload {
  reportId: string;
  dataRevision?: number;
  runId?: string;
}
export interface AiReviewDelivery {
  jobId: string;
  attempt: number;
}

interface AiWarning {
  field: string;
  message: string;
}

/** Falha de infraestrutura deve voltar à fila; o estado running pode ser retomado. */
class RetryableAiReviewError extends Error {}

/** Monta o prompt a partir dos campos do spec + valores extraídos (sem planilha bruta). */
export function buildReviewPrompt(
  spec: ReportSpec,
  variant: string | null,
  data: Record<string, FieldValue>,
  displayDecimals: NumberFormatMap,
): { system: string; userText: string } {
  const fields = collectFields(spec, variant, data)
    .filter(
      ([name, def]) => def.ai_review !== false && isAiReviewField(name, data, spec.report_type),
    )
    .map(([name, def]) => {
      const value = data[name] ?? null;
      const decimals =
        def.type === 'number' ? displayDecimals[name] : undefined;
      return {
        field: name,
        label: def.label,
        type: def.type,
        ...(spec.report_type === 'bqs'
          ? { section: def.section, required: def.required === true }
          : {}),
        ...(def.unit ? { unit: def.unit } : {}),
        ...(def.type === 'number'
          ? {
              ...(decimals !== undefined ? { decimals } : {}),
              display_value:
                typeof value === 'number'
                  ? formatNumberWithDecimals(value, decimals)
                  : value,
            }
          : {}),
        ...(def.min != null ? { min: def.min } : {}),
        ...(def.max != null ? { max: def.max } : {}),
        value,
      };
    });
  const context = spec.report_type === 'bqs'
    ? 'Você é um revisor de dados de BQS (vistoria de quantidade de combustível). ' +
      'Embarque, chegada da barcaça e desembarque são eventos pontuais com um único horário. ' +
      'Quando disponíveis, bunkering_completed_date e bunkering_completed_start registram o término do abastecimento, inclusive em outra data. ' +
      'Na seção Cronologia, sinalize campos vazios somente quando required=true. '
    : 'Você é um revisor de dados de Draft Survey (vistoria marítima de calado). ' +
      'Nos campos net_tonnage, gross_tonnage e summer_dwt com valor positivo menor que 1000, ' +
      'a planilha de Draft Survey usa a convenção de milhares de toneladas (por exemplo, 81.000 representa cerca de 81 mil toneladas). ' +
      'Aplique essa convenção antes de comparar tonelagem com as dimensões do navio e não sinalize truncamento apenas por essa escala. ';
  const system =
    context +
    'Receberá campos extraídos de uma planilha (rótulo, tipo, unidade, limites, precisão de exibição e valor). ' +
    'Zeros decimais à direita são metadados de exibição: o JSON numérico 81 e o display_value 81.000 representam o mesmo valor informado. ' +
    'Sinalize APENAS valores claramente suspeitos: fora dos limites, formato implausível ou ' +
    'contradições óbvias entre campos relacionados. Não invente campos. Seja conservador — ' +
    'poucos avisos, alta precisão. Nunca bloqueie; apenas sugira.';
  const userText =
    `Campos:\n${JSON.stringify(fields)}\n\n` +
    'Responda SOMENTE um array JSON de objetos {"field":"<nome exato do campo>","message":"<aviso curto em pt-BR>","related_fields":["<todos os campos usados para chegar ao aviso, incluindo field>"]}. ' +
    'Array vazio [] se nada suspeito.';
  return { system, userText };
}

/** Converte a resposta da IA em Issues (origem ai); descarta campos fora do spec (alucinação). */
export function aiWarningsToIssues(
  warnings: unknown,
  validFields: Set<string>,
  cellOf: (f: string) => string | null,
): Issue[] {
  if (!Array.isArray(warnings)) return [];
  const out: Issue[] = [];
  for (const w of warnings as AiWarning[]) {
    if (!w || typeof w.field !== 'string' || typeof w.message !== 'string')
      continue;
    if (!validFields.has(w.field)) continue; // alucinação / campo inexistente → descarta
    out.push({
      field: w.field,
      cell: cellOf(w.field),
      level: 'warning',
      message: w.message.slice(0, 300),
      origin: 'ai',
    });
  }
  return out;
}

export async function aiReview(
  payload: AiReviewPayload,
  deps: AiDeps = {},
  delivery?: AiReviewDelivery,
): Promise<void> {
  const { reportId } = payload;
  const svc = getServiceClient();

  const { data: report, error: reportError } = await svc
    .from('reports')
    .select(
      'spec_id, variant, spreadsheet_path, extracted_data, extracted_number_formats, operator_overrides, operator_number_formats, extraction_issues, status, data_revision, ai_review',
    )
    .eq('id', reportId)
    .is('deleted_at', null)
    .maybeSingle();
  if (reportError)
    throw new RetryableAiReviewError(
      'Não foi possível consultar a revisão de IA.',
    );
  const r = report as {
    spec_id: string;
    variant: string | null;
    spreadsheet_path: string | null;
    extracted_data: Record<string, FieldValue> | null;
    extracted_number_formats: NumberFormatMap | null;
    extraction_issues: Issue[] | null;
    operator_overrides: Record<string, FieldValue> | null;
    operator_number_formats: NumberFormatMap | null;
    data_revision: number;
    ai_review: {
      status?: string;
      runId?: string;
      executionId?: string;
      jobId?: string;
      attempt?: number;
      data?: Record<string, FieldValue>;
      dependencies?: Record<string, string[]>;
      numberFormats?: NumberFormatMap;
    } | null;
    status: string;
  } | null;
  if (!r || !r.extracted_data) return;
  // Só faz sentido antes da edição; não mexe em relatórios já adiantados.
  if (r.status !== 'extracted' && r.status !== 'in_review') return;
  if (
    payload.dataRevision !== undefined &&
    payload.dataRevision !== r.data_revision
  )
    return;
  if (
    payload.runId &&
    (r.ai_review?.runId !== payload.runId ||
      !['queued', 'running'].includes(r.ai_review.status ?? ''))
  )
    return;
  if (delivery && r.ai_review?.status === 'running' && r.ai_review.jobId) {
    // Só uma entrega posterior do mesmo job retoma a execução interrompida.
    // Duplicatas da mesma tentativa (ou de outro job) não repetem a chamada paga.
    if (
      r.ai_review.jobId !== delivery.jobId ||
      (r.ai_review.attempt ?? -1) >= delivery.attempt
    )
      return;
  }
  const runId = payload.runId ?? randomUUID();
  // Cada entrega obtém uma identidade nova. Uma entrega expirada não publica
  // depois que a fila retomou o mesmo runId em outra execução.
  const executionId = randomUUID();
  const baseState = {
    data: r.ai_review?.data,
    dependencies: r.ai_review?.dependencies,
    numberFormats: r.ai_review?.numberFormats,
    runId,
    executionId,
    revision: r.data_revision,
    jobId: delivery?.jobId,
    attempt: delivery?.attempt,
  };
  const claim = svc
    .from('reports')
    .update({
      ai_review: {
        ...baseState,
        status: isAiEnabled() ? 'running' : 'disabled',
        updatedAt: new Date().toISOString(),
      },
    } as never)
    .eq('id', reportId)
    .eq('data_revision', r.data_revision)
    .in('status', ['extracted', 'in_review']);
  if (payload.runId) {
    claim
      .eq('ai_review->>runId', runId)
      .eq('ai_review->>status', r.ai_review!.status!);
    if (r.ai_review?.executionId)
      claim.eq('ai_review->>executionId', r.ai_review.executionId);
    else claim.is('ai_review->>executionId', null);
  }
  const { data: claimed, error: claimError } = await claim
    .select('id')
    .maybeSingle();
  if (claimError)
    throw new RetryableAiReviewError(
      'Não foi possível registrar a análise de IA.',
    );
  if (!claimed || !isAiEnabled()) return;

  const persist = async (patch: Record<string, unknown>) => {
    try {
      const result = await svc
        .from('reports')
        .update(patch as never)
        .eq('id', reportId)
        .eq('data_revision', r.data_revision)
        .eq('ai_review->>runId', runId)
        .eq('ai_review->>executionId', executionId)
        .eq('ai_review->>status', 'running')
        .in('status', ['extracted', 'in_review'])
        .select('id')
        .maybeSingle();
      if (result.error) throw result.error;
      return result;
    } catch {
      throw new RetryableAiReviewError(
        'Não foi possível persistir a revisão de IA.',
      );
    }
  };
  // Consulta fora do tratamento de erro do modelo: indisponibilidade do banco
  // deixa running retomável e é propagada ao retry do pg-boss.
  const { data: specRow, error: specError } = await svc
    .from('report_specs')
    .select('spec')
    .eq('id', r.spec_id)
    .maybeSingle();
  if (specError)
    throw new RetryableAiReviewError(
      'Não foi possível consultar o spec para a revisão de IA.',
    );
  let snapshotState = baseState;
  try {
    const spec = (specRow as { spec: ReportSpec } | null)?.spec;
    if (!spec) throw new Error('spec_missing');
    const cells = new Map<string, string | null>();
    let extracted = r.extracted_data;
    if (
      r.spreadsheet_path === `${reportId}/spreadsheet.xlsx` &&
      needsReportSourceRecovery(spec, r.variant, extracted)
    ) {
      try {
        const { data: blob, error } = await svc.storage.from('reports').download(r.spreadsheet_path);
        if (!error && blob) {
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(await blob.arrayBuffer());
          extracted = recoverReportSourceData(workbook, spec, r.variant, extracted);
        }
      } catch {
        // Mantém os dados extraídos se o arquivo original estiver indisponível.
      }
    }
    const reportData = resolveReportData(spec, r.variant, extracted, r.operator_overrides ?? {});
    const effective: Record<string, FieldValue> = {};
    const numberFormats: NumberFormatMap = {};
    for (const [name, def] of collectFields(spec, r.variant, reportData)) {
      if (def.ai_review === false || !isAiReviewField(name, reportData, spec.report_type))
        continue;
      cells.set(name, def.cell ?? null);
      effective[name] = reportData[name] ?? null;
      const decimals = resolveDisplayDecimals(
        name,
        def,
        r.extracted_number_formats ?? {},
        r.operator_number_formats ?? {},
        r.operator_overrides ?? {},
      );
      if (decimals !== undefined) numberFormats[name] = decimals;
    }
    snapshotState = { ...baseState, data: effective, numberFormats };
    const nonAiIssues = (r.extraction_issues ?? []).filter(
      (issue) => issue.origin !== 'ai',
    );
    const { data: snapshotted } = await persist({
      extraction_issues: nonAiIssues,
      ai_review: {
        ...snapshotState,
        status: 'running',
        updatedAt: new Date().toISOString(),
      },
    });
    if (!snapshotted) return;
    const valid = new Set(cells.keys());
    const { system, userText } = buildReviewPrompt(
      spec,
      r.variant,
      reportData,
      numberFormats,
    );
    const text = await callLLM(
      {
        purpose: 'ai_review',
        reportId,
        system,
        content: [{ type: 'text', text: userText }],
        maxTokens: 2048,
      },
      deps,
    );
    const warnings = parseJsonFromText<unknown>(text);
    if (!Array.isArray(warnings)) throw new Error('invalid_response');
    // JSON inválido não é um resultado vazio bem-sucedido.
    if (
      warnings.some(
        (w: unknown) =>
          !w ||
          typeof w !== 'object' ||
          typeof (w as AiWarning).field !== 'string' ||
          typeof (w as AiWarning).message !== 'string',
      )
    )
      throw new Error('invalid_response');
    const aiIssues = aiWarningsToIssues(
      warnings,
      valid,
      (f) => cells.get(f) ?? null,
    );
    const dependencies: Record<string, string[]> = {};
    for (const w of warnings as (AiWarning & { related_fields?: unknown })[]) {
      if (!valid.has(w.field)) continue;
      const fields =
        Array.isArray(w.related_fields) &&
        w.related_fields.every((f) => typeof f === 'string' && valid.has(f))
          ? (w.related_fields as string[])
          : [...valid]; // sem proveniência: invalidação conservadora
      dependencies[w.field] = [
        ...new Set([w.field, ...(dependencies[w.field] ?? []), ...fields]),
      ];
    }
    const { data: saved } = await persist({
      extraction_issues: [...nonAiIssues, ...aiIssues],
      ai_review: {
        ...snapshotState,
        status: 'done',
        updatedAt: new Date().toISOString(),
        data: effective,
        dependencies,
      },
    });
    if (!saved) return; // dados/etapa mudaram enquanto a IA respondia
    await svc.from('audit_log').insert({
      report_id: reportId,
      actor: null,
      action: 'ai_review',
      payload: { warnings: aiIssues.length, revision: r.data_revision },
    } as never);
  } catch (error) {
    if (error instanceof RetryableAiReviewError) throw error;
    await persist({
      ai_review: {
        ...snapshotState,
        status: 'error',
        updatedAt: new Date().toISOString(),
        error:
          'A IA não conseguiu concluir a revisão. Tente novamente; o fluxo manual continua disponível.',
      },
    });
  }
}
