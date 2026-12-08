/**
 * Job `ai_review` — implementação 010/T-007 (RF-36), atrás da flag `AI_ENABLED`.
 *
 * Pós-extração: envia os DADOS EXTRAÍDOS + metadados do spec (rótulo/tipo/limites)
 * — nunca a planilha bruta (RF-38). A IA não escreve avisos: ela só pode
 * afirmar que um valor numérico está fora da faixa plausível `[min, max]`.
 * O código confere essa afirmação com o valor real (`violatesAiRange`) e
 * escreve a mensagem; qualquer outra resposta é descartada. Datas, cronologia,
 * IMO e campos vazios são checados de forma determinística na validação.
 * Off ou falha/timeout → no-op (fluxo idêntico; RNF-06). Idempotente.
 */
import { getServiceClient } from '../lib/supabase';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import {
  AI_RANGE_FACTOR,
  collectFields,
  formatNumberWithDecimals,
  isAiReviewField,
  needsReportSourceRecovery,
  parseAiRangeClaim,
  recoverReportSourceData,
  resolveDisplayDecimals,
  resolveReportData,
  violatesAiRange,
  type AiRangeClaim,
  type FieldDef,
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
      ([name, def]) => def.ai_review !== false && isAiReviewField(name, data),
    )
    .map(([name, def]) => {
      const value = data[name] ?? null;
      const decimals =
        def.type === 'number' ? displayDecimals[name] : undefined;
      return {
        field: name,
        label: def.label,
        type: def.type,
        ...(def.section ? { section: def.section } : {}),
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
  const context =
    spec.report_type === 'bqs'
      ? 'Você revisa dados de BQS (vistoria de quantidade de combustível entregue por barcaça). '
      : spec.report_type === 'draft_survey'
        ? 'Você revisa dados de Draft Survey (vistoria marítima de calado). '
        : 'Você revisa dados de um relatório de vistoria marítima. ';
  const system =
    context +
    'Receberá campos extraídos de uma planilha (rótulo, seção, tipo, unidade, limites, precisão de exibição e valor). ' +
    'Sua ÚNICA tarefa: apontar campos do tipo number cujo valor pareça errado por ORDEM DE GRANDEZA — ' +
    'vírgula ou casa decimal deslocada, dígito a mais ou a menos, unidade trocada. ' +
    'Para cada um, informe a faixa plausível [min, max] desse campo nesta operação, com 0 < min < max. ' +
    `O sistema só mostra o aviso se o valor estiver mais de ${AI_RANGE_FACTOR}× fora da faixa, e escreve a mensagem sozinho. ` +
    'Não avalie datas, horários, textos, campos vazios, obrigatoriedade, limites do spec, arredondamento, ' +
    'precisão decimal nem diferenças entre campos: isso é verificado pelo sistema. ' +
    'Zeros decimais à direita são metadados de exibição (81 e 81.000 são o mesmo valor). ' +
    'Na dúvida, não aponte. Não invente campos.';
  const userText =
    `Campos:
${JSON.stringify(fields)}

` +
    'Responda SOMENTE um array JSON de objetos {"field":"<nome exato de um campo number>","min":<número>,"max":<número>}. ' +
    'Array vazio [] se nenhum valor estiver fora da ordem de grandeza.';
  return { system, userText };
}

function formatPtBr(value: number, decimals?: number): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits: decimals ?? 6,
  }).format(value);
}

/** Mensagem escrita pelo código com os valores verificados (nunca pelo modelo). */
export function rangeMessage(
  def: FieldDef,
  value: number,
  claim: AiRangeClaim,
  decimals?: number,
): string {
  const unit = def.unit ? ` ${def.unit}` : '';
  return (
    `${def.label}: ${formatPtBr(value, decimals)}${unit} está muito fora da faixa plausível ` +
    `(${formatPtBr(claim.min)} a ${formatPtBr(claim.max)}${unit}). Confira vírgula, casas decimais e unidade.`
  );
}

/**
 * Converte a resposta da IA em avisos verificados. Só passa a afirmação de
 * faixa sobre campo numérico enviado cujo valor real está de fato fora dela;
 * campo inexistente, texto livre e faixa malformada são descartados.
 */
export function selectAiClaims(
  replies: unknown[],
  fieldDefs: ReadonlyMap<string, FieldDef>,
  data: Record<string, FieldValue>,
  displayDecimals: NumberFormatMap = {},
): Issue[] {
  const out = new Map<string, Issue>();
  for (const reply of replies) {
    if (!reply || typeof reply !== 'object') continue;
    const field = (reply as { field?: unknown }).field;
    if (typeof field !== 'string' || out.has(field)) continue;
    const def = fieldDefs.get(field);
    const value = data[field];
    if (def?.type !== 'number' || typeof value !== 'number') continue;
    if (!isAiReviewField(field, data)) continue;
    const claim = parseAiRangeClaim(reply);
    if (!claim || !violatesAiRange(value, claim)) continue;
    out.set(field, {
      field,
      cell: def.cell ?? null,
      level: 'warning',
      origin: 'ai',
      message: rangeMessage(def, value, claim, displayDecimals[field]),
      claim,
    });
  }
  return [...out.values()];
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
    const fieldDefs = new Map<string, FieldDef>();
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
      if (def.ai_review === false || !isAiReviewField(name, reportData))
        continue;
      fieldDefs.set(name, def);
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
          typeof (w as { field?: unknown }).field !== 'string',
      )
    )
      throw new Error('invalid_response');
    const aiIssues = selectAiClaims(
      warnings,
      fieldDefs,
      reportData,
      numberFormats,
    );
    // A verificação depende só do valor do próprio campo.
    const dependencies: Record<string, string[]> = Object.fromEntries(
      aiIssues.map((issue) => [issue.field, [issue.field]]),
    );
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
