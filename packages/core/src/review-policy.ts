import type { AiRangeClaim, FieldValue, Issue } from './types';

/** Campos calculados pela própria planilha e que não devem gerar avisos. */
const CALCULATED_DIFFERENCE_FIELDS = new Set([
  'int_fig_diff_mt',
  'int_fig_diff_pct',
  'fin_fig_diff_mt',
  'fin_fig_diff_pct',
]);

/** Tonelagens exibidas com a precisão usada pela planilha do cliente. */
const TONNAGE_FIELDS = new Set(['net_tonnage', 'gross_tonnage', 'summer_dwt']);

export function isCalculatedDifferenceField(field: string): boolean {
  return CALCULATED_DIFFERENCE_FIELDS.has(field);
}

/** Marcadores que a planilha usa para "não se aplica / não informado". */
const NOT_INFORMED = /^(?:-|n\/a|n\/i)$/i;

/** Vazio para a IA: nulo, texto em branco ou marcador de não informado. */
function isNotInformed(value: FieldValue | undefined): boolean {
  return (
    value == null ||
    (typeof value === 'string' &&
      (value.trim() === '' || NOT_INFORMED.test(value.trim())))
  );
}

/**
 * Campo entra na revisão por IA? Regra geral, válida para todos os tipos:
 * a IA só opina sobre valores informados. Ausência é responsabilidade da
 * validação determinística (`required` no spec), que é exata e estável —
 * pedir isso ao modelo gerava avisos de "horário ausente" em campos opcionais.
 */
export function isAiReviewField(
  field: string,
  data: Record<string, FieldValue>,
): boolean {
  if (isCalculatedDifferenceField(field)) return false;
  const value = data[field];
  if (isNotInformed(value)) return false;
  // Tonelagem abaixo de 1000 usa a convenção de milhares da planilha: a escala
  // é ambígua, então a IA não julga (já gerou aviso falso de "truncamento").
  if (TONNAGE_FIELDS.has(field) && typeof value === 'number' && Math.abs(value) < 1000)
    return false;
  if (field !== 'barge_flowmeter_quantity') return true;

  const {
    barge_open_flowmeter: opening,
    barge_close_flowmeter: closing,
    barge_flowmeter_type: type,
  } = data;
  // O modelo pode manter um valor digitado na quantidade quando o instrumento não foi usado.
  return (
    typeof opening === 'number' &&
    Number.isFinite(opening) &&
    typeof closing === 'number' &&
    Number.isFinite(closing) &&
    (typeof type !== 'string' ||
      !/^(?:n\/[ai]|out of order)$/i.test(type.trim()))
  );
}

/** Data corrente `YYYY-MM-DD` no fuso operacional (America/Sao_Paulo). */
export function todayIso(now: Date = new Date()): string {
  // en-CA formata como AAAA-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Margem da verificação: o valor precisa estar mais de 3× fora da faixa
 * plausível informada pela IA. Arredondamento, precisão decimal e diferenças
 * normais de vistoria nunca chegam a isso; vírgula deslocada sim (0,991 → 9,91).
 */
export const AI_RANGE_FACTOR = 3;

/** Faixa bem formada: números finitos e 0 < min < max (grandeza física positiva). */
export function parseAiRangeClaim(raw: unknown): AiRangeClaim | null {
  if (!raw || typeof raw !== 'object') return null;
  const { min, max } = raw as { min?: unknown; max?: unknown };
  if (typeof min !== 'number' || typeof max !== 'number') return null;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (!(min > 0 && min < max)) return null;
  return { tipo: 'faixa', min, max };
}

/** Verificação feita pelo código: o valor real está muito fora da faixa? */
export function violatesAiRange(
  value: FieldValue | undefined,
  claim: AiRangeClaim,
): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0)
    return false; // zero costuma ser "não se aplica" nas planilhas
  return (
    value > claim.max * AI_RANGE_FACTOR || value < claim.min / AI_RANGE_FACTOR
  );
}

/**
 * Filtro único dos avisos da IA, aplicado ao gravar (worker) e ao exibir (web).
 * Só passa aviso com afirmação verificável (`claim`) que o código confirma
 * com o valor atual. Texto livre do modelo — inclusive avisos gravados antes
 * desta regra — nunca é exibido.
 */
export function isVerifiedAiIssue(
  issue: Issue,
  data: Record<string, FieldValue>,
): boolean {
  if (issue.origin !== 'ai' || issue.claim?.tipo !== 'faixa') return false;
  const claim = parseAiRangeClaim(issue.claim);
  return (
    claim !== null &&
    isAiReviewField(issue.field, data) &&
    violatesAiRange(data[issue.field], claim)
  );
}

/** Erros da planilha são tratados por um ajuste explícito do operador. */
export function pendingExtractionIssues(
  issues: Issue[] | null | undefined,
  overrides: Record<string, FieldValue>,
): Issue[] {
  return (issues ?? []).filter(
    (issue) =>
      issue.origin === 'extraction' && !Object.hasOwn(overrides, issue.field),
  );
}

export function displayDecimalsForField(
  field: string,
  configured?: number,
): number | undefined {
  return TONNAGE_FIELDS.has(field) ? 3 : configured;
}
