import type { FieldValue } from '@naabsa/core';

/** Estado confirmado pelo servidor; ausência de confirmação preserva o rascunho. */
export function numberStateAfterSave(savedField?: {
  value: FieldValue;
  displayDecimals?: number;
  isOverride: boolean;
}) {
  if (!savedField) return null;
  const value = typeof savedField.value === 'number' ? savedField.value : null;
  return { ...savedField, value, draft: formatNumberDraft(value, savedField.displayDecimals) };
}

/**
 * Converte números digitados no formato brasileiro ou internacional.
 * Aceita, por exemplo, 280,54, 280.54, 1.234,56 e 1,234.56.
 */
export function parseLocalizedNumberDraft(raw: string): { value: number | null; decimals?: number } | null {
  const value = raw.trim();
  if (value === '') return { value: null };
  const sign = value.startsWith('-') ? '-' : '';
  const unsigned = value.replace(/^[+-]/, '');
  // Um separador único é decimal. Grupos repetidos exigem três dígitos
  // por milhar e uma marca decimal distinta.
  let compact = unsigned;
  if (/\s/.test(unsigned)) {
    if (!/^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[,.]\d+)?$/.test(unsigned)) return null;
    compact = unsigned.replace(/\s/g, '');
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(unsigned) && /,.*[.,]/.test(unsigned)) {
    compact = unsigned.replace(/,/g, '');
  } else if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(unsigned) && /\..*[.,]/.test(unsigned)) {
    compact = unsigned.replace(/\./g, '');
  }
  if (!/^\d+(?:[.,]\d{1,100})?$/.test(compact)) return null;
  const normalized = compact.replace(',', '.');
  const decimals = normalized.split('.')[1]?.length ?? 0;
  const parsed = Number(`${sign}${normalized}`);
  return Number.isFinite(parsed) ? { value: parsed, decimals } : null;
}

export function parseLocalizedNumber(raw: string): number | null {
  return parseLocalizedNumberDraft(raw)?.value ?? null;
}

/** Decide o valor e a precisão que serão persistidos ao confirmar o rascunho. */
export function resolveNumberDraftCommit(
  draft: string,
  originalDraft: string,
  currentValue: number | null,
): { value: number | null; decimals?: number } | null {
  const parsed = parseLocalizedNumberDraft(draft);
  if (parsed === null || parsed.value === null) return parsed;
  const original = parseLocalizedNumberDraft(originalDraft);
  return original?.value === parsed.value && currentValue !== null
    ? { ...parsed, value: currentValue }
    : parsed;
}

export function formatNumberDraft(
  value: number | null,
  decimals?: number,
): string {
  if (value === null) return '';
  if (decimals === undefined) return String(value);
  return value.toFixed(decimals);
}
