import type ExcelJS from 'exceljs';
import type { FieldDef, FieldValue, ReportSpec } from '../types';
import { parseDateString } from './coerce';

export const LONG_LOG = '__msc_long_log';
export const ATTENDANCE_DATE = '__msc_attendance_date';

const logRows = ['flowmeter_logbook_total', 'flowmeter_total', 'flowmeter_difference', 'flowmeter_accuracy'];
const comparison = ['flowmeter_surveyor_total', 'consumption_flowmeter_percentage', 'consumption_flowmeter_difference'];

export function datedAttendance(wb: ExcelJS.Workbook, spec: ReportSpec): boolean {
  const field = spec.source.common.fields.last_attendance;
  if (spec.report_type !== 'msc' || field?.type !== 'enum' || field.sheet !== 'Summary' || field.cell !== 'B16') return false;
  const c = wb.getWorksheet('Summary')?.getCell(field.cell);
  const value = c?.formula ? c.result : c?.value;
  if (typeof value === 'string') return parseDateString(value.trim()) !== null;
  return value instanceof Date && Number.isFinite(value.getTime());
}

// Há planilhas com LOG Audit longo e Sludge sem uma segunda leitura de
// flowmeter. Em D42 está o consumo e em D45, volume, não uma taxa.
export function longLogOnly(wb: ExcelJS.Workbook, spec: ReportSpec): boolean | 'invalid' {
  const field = spec.source.common.fields.flowmeter_total;
  if (spec.report_type !== 'msc' || field?.sheet !== 'LOG Audit' || !['E37', 'E42'].includes(field.cell)) return false;
  const label = (sheet: string, n: number) => {
    const cell = wb.getWorksheet(sheet)?.getCell('B' + n);
    return String(cell?.result ?? cell?.value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  };
  const log = (n: number) => label('LOG Audit', n);
  const sludge = (n: number) => label('Sludge', n);
  if (log(41) !== 'per logbook' && log(42) !== 'per flowmeter') return false;
  if (sludge(39) !== 'surveyor figures' && sludge(45) !== 'sludge retained') return false;
  return log(41) === 'per logbook' && log(42) === 'per flowmeter' &&
    log(43) === 'flowmeter discrepancy' && ['flowmeter accourancy', 'flowmeter accuracy'].includes(log(44)) &&
    sludge(39) === 'surveyor figures' && sludge(42) === 'log book consumption' &&
    sludge(43) === 'difference btw logbook and flm' && sludge(44) === 'sludge rate production' &&
    sludge(45) === 'sludge retained' ? true : 'invalid';
}

export function mscMeasurementFields(
  fields: Record<string, FieldDef | null>, long: boolean, date: boolean, shifted: boolean,
): void {
  const attendance = fields.last_attendance;
  if (date && attendance?.type === 'enum' && attendance.sheet === 'Summary' && attendance.cell === 'B16')
    fields.last_attendance = { ...attendance, type: 'string', label: 'Último atendimento (data)' };
  if (!shifted && !long) return;
  for (const [name, old, cell, range, expect] of [
    ['sludge_disposed', 'K39', 'K27', 'B17:B30', 'TOTAL'],
    ['retained_chief', 'D37', 'D37', 'B26:B40', 'Sludge retained aft actual disposal'],
  ] as const) {
    const f = fields[name];
    if (f?.sheet === 'Sludge' && f.cell === old && !f.row_anchor)
      fields[name] = { ...f, cell, row_anchor: { range, expect } };
  }
  if (!long) return;
  const previous = fields.sludge_difference_surveyor ?? fields.consumption_flowmeter_difference;
  if (previous?.sheet === 'Sludge' && previous.type === 'number') {
    fields.sludge_difference_surveyor = { ...previous, cell: 'D43', row_anchor: undefined };
  }
  for (const name of comparison) delete fields[name];
  for (const [i, name] of logRows.entries()) {
    const f = fields[name];
    if (f?.sheet === 'LOG Audit') fields[name] = { ...f, cell: 'E' + (41 + i) };
  }
  for (const [name, cell] of [['sludge_rate_surveyor', 'D44'], ['retained_after_discharge', 'D45']] as const) {
    const f = fields[name];
    if (f?.sheet === 'Sludge') fields[name] = { ...f, cell, row_anchor: undefined };
  }
}

export function needsMscMeasurements(data: Record<string, FieldValue>): boolean {
  return ((data.__msc_compact === true || data[LONG_LOG] === true) && comparison.some(k => Object.hasOwn(data, k))) ||
    (!data[LONG_LOG] && (data.flowmeter_difference === null || data.flowmeter_accuracy === null ||
    (data.flowmeter_surveyor_total != null && data.flowmeter_surveyor_total === data.consumption_surveyor))) ||
    (!data[ATTENDANCE_DATE] && typeof data.last_attendance === 'string' &&
      parseDateString(data.last_attendance.trim()) !== null) ||
    data.last_attendance === null || data.sludge_disposed === null ||
    (data.grade_2_present != null && data.grade_2_surveyor == null && data.grade_3_surveyor == null) ||
    (typeof data.breadth === 'number' && data.breadth >= 150) ||
    (typeof data.depth === 'number' && data.depth >= 100);
}

export function restoreMscMeasurements(
  wb: ExcelJS.Workbook, saved: Record<string, FieldValue>, fresh: Record<string, FieldValue>,
): Record<string, FieldValue> {
  const result = { ...saved };
  if (fresh[ATTENDANCE_DATE] === true) {
    result[ATTENDANCE_DATE] = true;
    result.last_attendance = fresh.last_attendance ?? null;
  }
  // A previous import may have interpreted rate and retained volume as
  // separate flowmeter readings. They do not belong to either single-meter layout.
  if (fresh[LONG_LOG] === true || fresh.__msc_compact === true) {
    for (const name of comparison) delete result[name];
  }
  if (fresh[LONG_LOG] === true) {
    result[LONG_LOG] = true;
    for (const name of [...logRows, 'sludge_difference_surveyor', 'sludge_rate_surveyor', 'retained_after_discharge'])
      if (Object.hasOwn(fresh, name)) result[name] = fresh[name] ?? null;
  }
  // O importador antigo removia o ponto decimal destes textos como se
  // fosse milhar. Reparar apenas a transformação antiga comprovada.
  for (const key of ['breadth', 'depth']) {
    const n = fresh[key];
    const cell = wb.getWorksheet('Summary')?.getCell(key === 'breadth' ? 'B33' : 'B34');
    const raw = cell?.result ?? cell?.value;
    if (typeof n === 'number' && typeof raw === 'string' && /^\d+\.\d{1,2}$/.test(raw.trim()) &&
        Number(raw) === n && saved[key] === Number(raw.replace('.', '')))
      result[key] = n;
  }
  for (const [name, value] of Object.entries(fresh)) {
    if (typeof value !== 'number' || !/^(grade_[1-4]_|sludge_|flowmeter_|retained_|consumption_)/.test(name)) continue;
    if (result[name] == null || (fresh['__msc_compact'] && name === 'retained_chief')) result[name] = value;
  }
  return result;
}

// Mesmo mapa da migração 0026. Apenas o conjunto original completo de
// endereços fixos pode ser relido sem alterar a definição salva do relatório.
const sludgeSources = [
  ['purifier_temp', 'K29', 'H29:H40', 'Temperature (°C)'],
  ['purifier_flow', 'K30', 'H29:H40', 'Flow setting by each purifier (1 x 1,1m3)'],
  ['purifier_bowl_freq', 'K31', 'H29:H40', 'Bowl disch freq. in minutes (60;120)'],
  ['last_discharge_date', 'D27', 'B26:B36', 'Sludge - Last Disposal Date'],
  ['last_discharge_quantity', 'D28', 'B26:B36', 'Sludge - Last Disposal'],
  ['retained_after_last_discharge', 'D29', 'B26:B36', 'Sludge Retained Aft Last Disposal'],
  ['sludge_generated_chief', 'D31', 'B26:B36', 'Sludge Production'],
  ['consumption_chief', 'D32', 'B26:B36', 'Log book Consumption'],
  ['sludge_rate_chief', 'D33', 'B26:B36', 'Sludge Rate Production'],
  ['retained_surveyor', 'D37', 'B37:B52', 'Sludge ROB at berthing'],
  ['sludge_generated_surveyor', 'D38', 'B37:B52', 'Sludge Production'],
  ['consumption_surveyor', 'D39', 'B37:B52', 'Log book Consumption'],
  ['sludge_difference_surveyor', 'D40', 'B37:B52', 'Difference btw logbook and FLM'],
  ['sludge_rate_surveyor', 'D41', 'B37:B52', 'Sludge Rate Production'],
  ['retained_after_discharge', 'D42', 'B37:B52', 'Sludge retained'],
] as const;

export function fixedSludgeSources(spec: ReportSpec): boolean {
  return spec.report_type === 'msc' && sludgeSources.every(([key, cell]) => {
    const f = spec.source.common.fields[key];
    return f?.sheet === 'Sludge' && f.cell === cell && !f.row_anchor;
  });
}

export function anchorSludgeSources(fields: Record<string, FieldDef | null>): void {
  for (const [name, cell, range, expect] of sludgeSources) {
    const f = fields[name];
    if (f?.sheet !== 'Sludge' || f.cell !== cell || f.row_anchor) continue;
    const aliases = name === 'purifier_bowl_freq' ? ['Bowl disch freq in minutes (60;120)'] : undefined;
    fields[name] = { ...f, row_anchor: { range, expect, ...(aliases && { aliases }) } };
  }
}

export function restoreSludgeSources(data: Record<string, FieldValue>, fresh: Record<string, FieldValue>): void {
  for (const [key] of sludgeSources) {
    if (fresh[key] != null) data[key] = fresh[key];
  }
}
