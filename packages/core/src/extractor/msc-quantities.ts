import type ExcelJS from 'exceljs';
import type { FieldDef, FieldValue, Issue, ReportSpec } from '../types';

// A forma de Qtt Sumary é independente da versão do quadro de LOG Audit.
export const TWO_GRADES = '__msc_two_grades';
const quantitySheet = 'Qtt Sumary';
const rows = { grade_2: 12, grade_3: 17, sludge: 22 } as const;
const labels = ['actual quantity as per surveyor', 'berthing report', 'difference', 'percentage'];
const suffixes = ['surveyor', 'vrs', 'difference', 'percentage'];

export function supportsMscQuantities(spec: ReportSpec): boolean {
  const f = spec.source.common.fields;
  return spec.report_type === 'msc' && f.grade_2_surveyor?.sheet === quantitySheet &&
    f.grade_2_surveyor.cell === 'F16' && f.grade_3_surveyor?.cell === 'F21' &&
    f.sludge_surveyor?.cell === 'F31';
}

export function twoGradeLayout(wb: ExcelJS.Workbook, spec: ReportSpec): boolean | 'invalid' {
  if (!supportsMscQuantities(spec)) return false;
  const sheet = wb.getWorksheet(quantitySheet);
  if (!sheet) return false;
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const text = (address: string) => {
    const cell = sheet.getCell(address);
    return norm(String(cell.result ?? cell.value ?? ''));
  };
  if (![12, 17, 22].some(n => text('A' + n) === labels[0]) && text('E22') !== 'sludge') return false;
  for (const start of Object.values(rows)) {
    if (labels.some((label, offset) => text('A' + (start + offset)) !== label)) return 'invalid';
  }
  if (text('E22') !== 'sludge' || text('A26') === labels[0]) return 'invalid';
  // Não use a ordem dos YES. Uma marcação contraditória deve ir para revisão.
  for (const [qty, source] of [['E12', 'B10'], ['E17', 'B11']] as const) {
    const ref = sheet.getCell(qty).formula?.replace(/['$]/g, '').toUpperCase();
    const header = wb.getWorksheet('Summary')?.getCell(source);
    const grade = String(header?.result ?? header?.value ?? '');
    if (!grade || !text(qty) || ref !== 'SUMMARY!' + source || text(qty) !== norm(grade))
      return 'invalid';
  }
  return true;
}

export function remapMscQuantities(fields: Record<string, FieldDef | null>): void {
  for (const [name, field] of Object.entries(fields)) {
    if (field?.sheet !== quantitySheet) continue;
    if (/^grade_[14]_(surveyor|vrs|difference|percentage)$/.test(name)) {
      delete fields[name];
      continue;
    }
    for (const [prefix, row] of Object.entries(rows)) {
      const offset = suffixes.findIndex(s =>
        name === prefix + '_' + (prefix === 'sludge' && s === 'vrs' ? 'berthing' : s));
      if (offset >= 0) fields[name] = { ...field, cell: 'F' + (row + offset) };
    }
  }
}

export function recoverQuantities(data: Record<string, FieldValue>, fresh: Record<string, FieldValue>) {
  if (fresh[TWO_GRADES] !== true) return;
  data[TWO_GRADES] = true;
  for (const name of new Set([...Object.keys(data), ...Object.keys(fresh)])) {
    if (!/^(grade_[1-4]_(surveyor|vrs|difference|percentage)|sludge_(surveyor|berthing|difference|percentage))$/.test(name)) continue;
    if (Object.hasOwn(fresh, name)) data[name] = fresh[name] ?? null;
    else delete data[name];
  }
}

export function gradeSelectionIssues(data: Record<string, FieldValue>): Issue[] {
  if (data[TWO_GRADES] !== true) return [];
  const issues: Issue[] = [];
  for (const i of [1, 2, 3, 4]) {
    const field = 'grade_' + i + '_present';
    const expected = i === 2 || i === 3;
    const present = String(data[field] ?? '').trim().toUpperCase();
    if (present === (expected ? 'YES' : 'NO')) continue;
    const cell = 'C' + (8 + i);
    issues.push({ field, cell, origin: 'validation', level: 'error',
      message: `Confira Summary!${cell}. As leituras de Qtt Sumary!E12 e E17 correspondem a Summary!B10 e B11. Confirme os combustíveis na revisão.` });
  }
  return issues;
}
