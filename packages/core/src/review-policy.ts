import type { FieldValue, Issue } from './types';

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
