/**
 * Coerção de tipos (PRD RF-06). Recebe o valor primitivo já resolvido da célula
 * (o `extract.ts` normaliza a célula do ExcelJS antes de chamar aqui) e converte
 * para o tipo do campo. Determinístico (RNF-01): sem `Date` local nem locale.
 *
 * Política de números-como-texto (pt-BR): `.` é separador de milhar e `,` é
 * decimal — "208.450" → 208450; "1.025,50" → 1025.50. Texto inequivocamente
 * inglês ("24,158.9") ou com ponto decimal inequívoco ("0.991", "12.50") também é aceito.
 * Datas saem em ISO `YYYY-MM-DD` (o `format` do spec é só para exibição).
 */
import type { FieldDef, FieldValue } from '../types';

/** Valor cru de uma célula após normalização do ExcelJS. */
export type RawCellValue = string | number | boolean | Date | null;

export interface CoerceOptions {
  /** Sistema de datas 1904 do workbook (raro). */
  date1904?: boolean;
}

export interface CoerceResult {
  value: FieldValue;
  /** Mensagem pt-BR quando a coerção falha (vira Issue de erro). */
  error?: string;
}

export function isTimeValue(value: FieldValue): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isEmptyCell(raw: RawCellValue): boolean {
  if (raw === null) return true;
  if (typeof raw === 'string' && raw.trim() === '') return true;
  // Invalid Date (fórmula não avaliada pelo ExcelJS) conta como vazio.
  if (raw instanceof Date && Number.isNaN(raw.getTime())) return true;
  return false;
}

export function coerceField(
  raw: RawCellValue,
  field: FieldDef,
  opts: CoerceOptions = {},
): CoerceResult {
  if (isEmptyCell(raw)) return { value: null };
  if (
    !field.required &&
    (field.type === 'date' || field.type === 'time') &&
    typeof raw === 'string' &&
    /^(?:-|n\/a|n\/i)$/i.test(raw.trim())
  )
    return { value: null };
  switch (field.type) {
    case 'string':
      return coerceString(raw);
    case 'number':
      return coerceNumber(raw);
    case 'date':
      return coerceDate(raw, opts.date1904 ?? false);
    case 'enum':
      return coerceEnum(raw, field.options);
    case 'boolean':
      return coerceBoolean(raw);
    case 'time':
      return coerceTime(raw);
  }
}

function coerceString(raw: RawCellValue): CoerceResult {
  if (raw instanceof Date) return { value: dateToISO(raw) };
  return { value: String(raw).trim() };
}

function coerceNumber(raw: RawCellValue): CoerceResult {
  if (typeof raw === 'number' && Number.isFinite(raw)) return { value: raw };
  if (typeof raw === 'string') {
    const text = raw.trim().replace(/\s/g, '');
    let parsed = NaN;
    if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(text))
      parsed = Number(text.replace(/\./g, '').replace(',', '.'));
    else if (/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(text))
      parsed = Number(text.replace(/,/g, ''));
    else if (/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(text))
      parsed = Number(text.replace(',', '.'));
    if (Number.isFinite(parsed)) return { value: parsed };
  }
  return { value: null, error: `Valor não numérico: '${describe(raw)}'.` };
}

function coerceDate(raw: RawCellValue, date1904: boolean): CoerceResult {
  if (raw instanceof Date) return { value: dateToISO(raw) };
  if (typeof raw === 'number') {
    // O Excel não representa datas após 31/12/9999. Validar antes da
    // conversão impede que NaN/Infinity ou uma data impossível entrem no Word.
    if (!Number.isFinite(raw) || raw < 0 || raw >= (date1904 ? 2957004 : 2958466))
      return { value: null, error: `Serial de data inválido: ${raw}.` };
    return { value: excelSerialToISO(raw, date1904) };
  }
  if (typeof raw === 'string') {
    const iso = parseDateString(raw.trim());
    if (iso) return { value: iso };
    return { value: null, error: `Data inválida: '${raw.trim()}'.` };
  }
  return { value: null, error: 'Data inválida.' };
}

function coerceEnum(raw: RawCellValue, options: string[]): CoerceResult {
  const s = String(raw).trim();
  const match = options.find((o) => o.toLowerCase() === s.toLowerCase());
  if (match !== undefined) return { value: match };
  return {
    value: s,
    error: `Valor '${s}' fora das opções: ${options.join(', ')}.`,
  };
}

const TRUTHY = new Set([
  'sim',
  's',
  'yes',
  'y',
  'true',
  'verdadeiro',
  '1',
  'x',
]);
const FALSY = new Set(['não', 'nao', 'n', 'no', 'false', 'falso', '0']);

function coerceBoolean(raw: RawCellValue): CoerceResult {
  if (typeof raw === 'boolean') return { value: raw };
  if (typeof raw === 'number') {
    if (raw === 1) return { value: true };
    if (raw === 0) return { value: false };
    return { value: null, error: `Booleano inválido: ${raw}.` };
  }
  const s = String(raw).trim().toLowerCase();
  if (TRUTHY.has(s)) return { value: true };
  if (FALSY.has(s)) return { value: false };
  return { value: null, error: `Booleano inválido: '${String(raw).trim()}'.` };
}

// ── Helpers ──

function dateToISO(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Serial do Excel → ISO. Base 1899-12-30 corrige o bug do "29/02/1900" para
 * serials ≥ 61 (sistema 1900); base 1904-01-01 para o sistema 1904.
 */
export function excelSerialToISO(serial: number, date1904 = false): string {
  const baseUTC = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const ms = baseUTC + Math.floor(serial) * 86_400_000;
  return dateToISO(new Date(ms));
}

export function parseDateString(s: string): string | null {
  const english =
    /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})$/i.exec(
      s,
    );
  if (english) {
    const months = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december',
    ];
    const month = months.indexOf(english[1]!.toLowerCase()) + 1;
    const day = Number(english[2]),
      year = Number(english[3]);
    if (!isValidYMD(year, month, day)) return null;
    return `${english[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    const [, y, m, d] = iso;
    if (y && m && d && isValidYMD(+y, +m, +d)) return `${y}-${m}-${d}`;
    return null;
  }
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // DD/MM/YYYY (pt-BR)
  if (br) {
    const [, dd, mm, yyyy] = br;
    if (dd && mm && yyyy && isValidYMD(+yyyy, +mm, +dd)) {
      return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    }
  }
  return null;
}

function isValidYMD(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Coerção de horário (RF-011). Converte serial de tempo do Excel (fração de dia),
 * objeto Date (usa horas/minutos UTC) ou string "HH:MM" → "HH:MM".
 * Datetime serials (parte inteira > 0) → usa só a fração.
 */
function coerceTime(raw: RawCellValue): CoerceResult {
  if (raw instanceof Date) {
    const h = String(raw.getUTCHours()).padStart(2, '0');
    const m = String(raw.getUTCMinutes()).padStart(2, '0');
    return { value: `${h}:${m}` };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return { value: null, error: 'Hora inválida.' };
    const frac = raw - Math.floor(raw); // descarta parte de data se vier junto
    const totalMinutes = Math.round(frac * 24 * 60);
    const h = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
    const m = String(totalMinutes % 60).padStart(2, '0');
    return { value: `${h}:${m}` };
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    const match = /(?:^|[T\s])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?=$|\s|h$)/i.exec(s);
    if (match) {
      const [, hh, mm] = match;
      return { value: `${hh!.padStart(2, '0')}:${mm}` };
    }
    return { value: null, error: `Hora inválida: '${s}'.` };
  }
  return { value: null, error: 'Hora inválida.' };
}

function describe(raw: RawCellValue): string {
  if (raw instanceof Date) return dateToISO(raw);
  return String(raw);
}
