import type { FieldDef } from '../types';
import type { RawCellValue } from './coerce';

export function isDeliveryYear(name: string, field: FieldDef): boolean {
  return name === 'delivered' && field.type === 'number' && !field.row_anchor &&
    field.sheet === 'Capa' && field.cell === 'C19';
}

// ExcelJS converte um ano numérico (ex. 2016) em data quando C19 tem estilo
// de data. Reverter o serial apenas nesse campo. Datas completas fornecem o ano.
export function deliveryYear(raw: RawCellValue, date1904: boolean): RawCellValue {
  if (!(raw instanceof Date)) return raw;
  const serial = raw.getTime() / 86400000 + (date1904 ? 24107 : 25569);
  if (Number.isInteger(serial) && serial >= 1800 && serial <= 2199) return serial;
  return raw.getUTCFullYear();
}
