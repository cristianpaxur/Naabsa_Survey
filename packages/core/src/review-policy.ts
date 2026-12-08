import { isTimeValue } from './extractor/coerce';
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

const BQS_POINT_EVENT_ENDS = new Set([
  'arrival_end',
  'barge_arrival_end',
  'departure_end',
]);

export function isAiReviewField(
  field: string,
  data: Record<string, FieldValue>,
  reportType?: string,
): boolean {
  if (isCalculatedDifferenceField(field)) return false;
  if (reportType === 'bqs' && data[field] == null) {
    if (BQS_POINT_EVENT_ENDS.has(field)) return false;
    if (
      field === 'bunkering_end' &&
      typeof data.bunkering_completed_date === 'string' &&
      data.bunkering_completed_date !== '' &&
      isTimeValue(data.bunkering_completed_start ?? null)
    )
      return false;
  }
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
