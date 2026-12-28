import type { FieldValue } from './types';

type Data = Record<string, FieldValue>;

export const DRAFT_SURVEY_POSITIONS = ['Port Side', 'Starboard', 'Inner Anchorage'] as const;

/** Capa!C31. As planilhas usam "Starboard Side" e as specs antigas, "Starboard". */
export function draftPosition(value: unknown): (typeof DRAFT_SURVEY_POSITIONS)[number] | null {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (text === 'inner anchorage') return 'Inner Anchorage';
  if (text === 'port' || text === 'port side') return 'Port Side';
  if (text === 'starboard' || text === 'starboard side') return 'Starboard';
  return null;
}

/** O local pode vir em C6 quando não há bordo em C31. */
export function isInnerAnchorage(data: Data): boolean {
  return draftPosition(data.berthing_side) === 'Inner Anchorage' ||
    (draftPosition(data.terminal) === 'Inner Anchorage' && !draftPosition(data.berthing_side));
}

/** No fundeio a planilha não informa como cada bordo foi lido. */
export function draftReadingsText(data: Data): string {
  if (isInnerAnchorage(data)) return 'Inner Anchorage.';
  switch (draftPosition(data.berthing_side)) {
    case 'Port Side': return 'Port side from shore, alongside vessel and Starboard side from boat.';
    case 'Starboard': return 'Starboard side from shore, alongside vessel and Port side from boat.';
    default: return '—';
  }
}

export function draftCargo(value: FieldValue | undefined): string {
  return String(value ?? '').trim().replace(/\s+in\s+bulk[.]?$/i, '') || '—';
}

/** DS FINAL/INTERMEDIATE!I38 admite esta declaração explícita do navio.
 * Célula em branco e número inválido continuam exigindo conferência. */
export function vesselFigureNotInformed(name: string, raw: unknown): boolean {
  return /^(?:int|fin)_fig_vessel$/.test(name) && typeof raw === 'string' &&
    /^not\s+informed\.?$/i.test(raw.trim());
}

/**
 * Coluna J das tabelas "Acting as". O ExcelJS entrega números nativos, o
 * gerador também recebe a matriz serializada. Não converter "" em zero.
 */
export function partyFigure(raw: FieldValue | undefined): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  let decimal: string;
  if (/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) decimal = text.replace(',', '.');
  else if (/^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/.test(text))
    decimal = text.replace(/\./g, '').replace(',', '.');
  else if (/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(text))
    decimal = text.replace(/,/g, '');
  else return null;
  const value = Number(decimal);
  return Number.isFinite(value) ? value : null;
}

/** As partes citadas participam da vistoria mesmo quando não declaram peso. */
export function draftPartyFigures(rows: FieldValue[][] = []) {
  return rows.slice(1, 4).flatMap((row) => {
    const role = String(row[0] ?? '').trim();
    const amount = partyFigure(row[8]);
    return role && amount !== null ? [{ role, amount }] : [];
  });
}
