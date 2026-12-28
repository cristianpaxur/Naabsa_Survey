import type ExcelJS from 'exceljs';
import type { Issue } from '../types';
import { coerceField } from './coerce';
import { normalizeWorksheetCell } from './extract';

export interface MscTimeLogRow {
  event: string;
  date: string | null;
  start: string | null;
  flag: string | null;
  end: string | null;
}

/** B e H vêm pré-impressas. Só F, G ou I preenchidas evidenciam um evento. */
export function readMscTimeLog(workbook: ExcelJS.Workbook): {
  rows: MscTimeLogRow[];
  issues: Issue[];
} {
  const sheet = workbook.getWorksheet('Time Log');
  const rows: MscTimeLogRow[] = [], issues: Issue[] = [];
  if (!sheet) return { rows, issues }; // aba já verificada em extract
  const warn = (cell: string, message: string) => issues.push({
    field: 'time_log', origin: 'extraction', level: 'warning', cell,
    message: `Time Log!${cell} — ${message}`,
  });
  for (let r = 5; r <= 16; r++) {
    const raw = (column: string) => normalizeWorksheetCell(sheet.getCell(column + r));
    const value = (column: 'F' | 'G' | 'I'): string | null => {
      const cell = column + r;
      const source = { cell, label: column, section: 'Time Log' };
      const result = coerceField(raw(column), column === 'F'
        ? { ...source, type: 'date', format: 'DD/MM/YYYY' }
        : { ...source, type: 'time' },
        { date1904: workbook.properties.date1904 });
      if (result.error) warn(cell, result.error);
      return typeof result.value === 'string' ? result.value : null;
    };
    const date = value('F'), start = value('G'), end = value('I');
    if (!date && !start && !end) continue;
    const event = String(raw('B') ?? '').trim();
    const flag = String(raw('H') ?? '').trim() || null;
    if (!event || !date || !(start || end))
      warn(`B${r}:I${r}`, 'Registro incompleto. Confira o evento, a data e o horário no Word.');
    rows.push({ event: event || 'Not reported', date, start, end, flag });
  }
  if (!rows.length)
    warn('F5:I16', 'Não há eventos com data ou horário. A tabela indicará “Not reported”. Confira antes de aprovar.');
  return { rows, issues };
}
