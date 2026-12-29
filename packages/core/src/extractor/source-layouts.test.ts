import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ReportSpec } from '../types';
import { collectFields, needsReportSourceRecovery, recoverReportSourceData, resolveReportData } from './extract';
import { runExtraction } from './pipeline';
import { reviewIssues } from './validate';

function specFor(type: string): ReportSpec {
  return JSON.parse(readFileSync(new URL(
    `../../../../tests/fixtures/specs/${type}.v1.json`, import.meta.url,
  ), 'utf8'));
}

async function quantities() {
  const spec = specFor('msc');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(fileURLToPath(new URL('../../../../tests/fixtures/planilhas/msc/msc.real.v1.xlsx', import.meta.url)));
  wb.removeWorksheet(wb.getWorksheet('Qtt Sumary')!.id);
  const q = wb.addWorksheet('Qtt Sumary');
  const summary = wb.getWorksheet('Summary')!;
  for (const [key, value] of Object.entries({ B10: 'R VLS', B11: 'DISTILLATES', C9: 'NO', C10: 'YES', C11: 'YES', C12: 'NO' }))
    summary.getCell(key).value = value;
  for (const [n, name, ref, qty, base] of [
    [12, 'R VLS', 'Summary!B10', 125, 100],
    [17, 'DISTILLATES', "'Summary'!$B$11", 12, 20],
    [22, 'SLUDGE', '', 15, 15],
  ] as const) {
    q.getCell('E' + n).value = ref ? { formula: ref, result: name } : name;
    for (const [j, label] of ['Actual quantity as per surveyor', 'Berthing Report', 'Difference', 'Percentage'].entries()) {
      q.getCell('A' + (n + j)).value = label;
      q.getCell('F' + (n + j)).value = [qty, base, qty - base, 100 * (qty - base) / base][j]!;
    }
  }
  q.getCell('F24').value = { formula: 'F22-F23', result: 0 };
  q.getCell('F26').value = new Date('2026-03-17');
  q.getCell('F31').value = 4.56;
  q.getCell('F34').value = 'NI';
  return { wb, spec, q, summary };
}

describe('MSC · quadro de dois combustíveis', () => {
  it('localiza as medições pela referência de grade, inclusive diferenças zero, sem ler data e taxa como quantidade', async () => {
    const { wb, spec } = await quantities();
    const { data, issues } = runExtraction(wb, spec);
    expect(data).toMatchObject({ grade_2_surveyor: 125, grade_2_vrs: 100, grade_2_difference: 25,
      grade_2_percentage: 25, grade_3_surveyor: 12, grade_3_vrs: 20, grade_3_difference: -8,
      grade_3_percentage: -40, sludge_surveyor: 15, sludge_berthing: 15, sludge_difference: 0,
      sludge_percentage: 0 });
    expect(data.grade_1_vrs).toBeUndefined();
    expect(data.grade_4_surveyor).toBeUndefined();
    expect(issues.filter(i => /^(grade_|sludge_percentage)/.test(i.field))).toEqual([]);
    expect(Object.fromEntries(collectFields(spec, null, data)).grade_3_percentage?.cell).toBe('F20');
    expect(spec.source.common.fields.grade_3_percentage?.cell).toBe('F24');
  });
  it('recupera o quadro antigo e respeita a revisão explícita, inclusive zero', async () => {
    const { wb, spec } = await quantities();
    const old = { grade_2_surveyor: null, grade_3_surveyor: null, grade_2_vrs: 12,
      sludge_surveyor: 4.56, captain: 'Revisado', __msc_compact: true };
    expect(needsReportSourceRecovery(spec, null, old)).toBe(true);
    const values = recoverReportSourceData(wb, spec, null, old);
    const result = resolveReportData(spec, null, values, { grade_2_surveyor: 0 });
    expect(result).toMatchObject({ grade_2_surveyor: 0, grade_2_vrs: 100, grade_3_surveyor: 12,
      sludge_surveyor: 15, captain: 'Revisado' });
    expect(old.grade_2_vrs).toBe(12);
    expect(Object.fromEntries(collectFields(spec, null, result)).sludge_surveyor?.cell).toBe('F22');
  });
  it('remove resíduos da segunda leitura ao recuperar o quadro compacto e conserva os zeros da fonte', async () => {
    const { wb, spec } = await quantities();
    const fields = spec.source.common.fields;
    for (const [index, name] of ['flowmeter_logbook_total', 'flowmeter_total', 'flowmeter_difference', 'flowmeter_accuracy'].entries()) {
      fields[name] = { type: 'number', sheet: 'LOG Audit', cell: 'E' + (36 + index), label: name, section: 'Flowmeter' };
    }
    const set = (sheet: string, entries: Record<string, ExcelJS.CellValue>) => {
      const ws = wb.getWorksheet(sheet)!;
      for (const [addr, value] of Object.entries(entries)) {
        ws.unMergeCells(addr);
        ws.getCell(addr).value = value;
        ws.getCell(addr).numFmt = 'General';
      }
    };
    set('LOG Audit', { B30: 'Per Logbook', B31: 'Per Flowmeter', B32: 'Flowmeter Discrepancy',
      B33: 'Flowmeter Accourancy', B36: 'REMARKS:', E30: 1825.08, E31: 1.85458338,
      E32: -1823.22541662, E33: -98309.16400318439 });
    set('Sludge', { B37: 'SURVEYOR FIGURES', B40: 'Log book Consumption', B41: 'Difference btw logbook and FLM',
      B42: 'Sludge Rate Production', B43: 'Sludge retained', D41: 0, D42: 2.09, D43: 47.84 });
    fields.consumption_flowmeter_difference = { type: 'number', sheet: 'Sludge', cell: 'D43', label: 'Dif', section: 'Flowmeter' };
    const saved = { __msc_compact: true, flowmeter_surveyor_total: 2.09, consumption_flowmeter_difference: 47.84,
      consumption_flowmeter_percentage: null, flowmeter_total: null, grade_2_surveyor: null };
    expect(needsReportSourceRecovery(spec, null, { ...saved, flowmeter_total: 1, grade_2_surveyor: 2 })).toBe(true);
    const recovered = recoverReportSourceData(wb, spec, null, saved);
    expect(recovered).toMatchObject({ __msc_compact: true, flowmeter_logbook_total: 1825.08,
      flowmeter_total: 1.85458338, grade_2_surveyor: 125, sludge_difference_surveyor: 0 });
    expect(recovered).not.toHaveProperty('flowmeter_surveyor_total');
    expect(recovered).not.toHaveProperty('consumption_flowmeter_difference');
    expect(recovered).not.toHaveProperty('consumption_flowmeter_percentage');
    expect(saved.flowmeter_surveyor_total).toBe(2.09);
  });
  it('aponta conflito com Summary sem atribuir os valores de R VLS a R HS', async () => {
    const { wb, spec, summary } = await quantities();
    summary.getCell('C9').value = 'YES';
    summary.getCell('C10').value = 'NO';
    const { data, issues } = runExtraction(wb, spec);
    expect(data.grade_1_surveyor).toBeUndefined();
    expect(data.grade_2_surveyor).toBe(125);
    expect(issues).toContainEqual(expect.objectContaining({ field: 'grade_1_present', level: 'error' }));
    const effective = resolveReportData(spec, null, data, { grade_1_present: 'NO', grade_2_present: 'YES' });
    expect(reviewIssues(effective, spec, null, issues, {}).filter(i => /grade_/.test(i.field))).toEqual([]);
  });
  it('rejeita assinatura parcial, inclusive com um total apontando para outra grade', async () => {
    const { wb, spec, q } = await quantities();
    q.getCell('E12').value = { formula: 'Summary!B9', result: 'R VLS' };
    expect(runExtraction(wb, spec).issues).toContainEqual(expect.objectContaining({ field: '__fingerprint__' }));
  });
});

describe('Draft · ano de entrega da capa', () => {
  it.each([[false, 25569], [true, 24107]] as const)('separa ano com estilo de data e data real, date1904=%s', (date1904, epoch) => {
    const spec = specFor('draft_survey');
    const wb = new ExcelJS.Workbook();
    wb.properties.date1904 = date1904;
    const c = wb.addWorksheet('Capa').getCell('C19');
    const old = { delivered: null, captain: 'Original' };
    const read = () => recoverReportSourceData(wb, spec, null, old);
    c.value = { formula: '"2016"', result: new Date((2016 - epoch) * 86400000) };
    expect(read()).toMatchObject({ delivered: 2016, captain: 'Original' });
    c.value = new Date('2002-01-16T00:00:00Z');
    expect(read().delivered).toBe(2002);
    expect(resolveReportData(spec, null, read(), { delivered: 2004 }).delivered).toBe(2004);
    c.value = null;
    expect(read().delivered).toBeNull();
  });
});

describe('MSC · medições em planilhas anteriores', () => {
  it('aceita data textual válida no último atendimento sem liberar texto inválido', async () => {
    const { wb, spec, summary } = await quantities();
    const fields = spec.source.common.fields;
    fields.last_attendance = { ...fields.last_attendance!, type: 'enum', options: ['Yes', 'No'] };
    summary.getCell('B16').value = 'June 24, 2026';
    const valid = runExtraction(wb, spec);
    expect(valid.data.last_attendance).toBe('June 24, 2026');
    expect(valid.issues.some(i => i.field === 'last_attendance')).toBe(false);
    summary.getCell('B16').value = 'June 31, 2026';
    expect(runExtraction(wb, spec).issues.some(i => i.field === 'last_attendance')).toBe(true);
  });

  it('separa LOG completo de Sludge sem medidor independente e aceita data em Summary', async () => {
    const { wb, spec } = await quantities();
    const fields = spec.source.common.fields;
    fields.last_attendance = { ...fields.last_attendance!, type: 'enum', options: ['Yes', 'No'] };
    fields.flowmeter_total = { ...fields.flowmeter_total!, type: 'number', sheet: 'LOG Audit', cell: 'E42' };
    fields.flowmeter_surveyor_total = { ...fields.flowmeter_total, sheet: 'Sludge', cell: 'D42' };
    fields.consumption_flowmeter_percentage = { ...fields.flowmeter_total, sheet: 'Sludge', cell: 'D44' };
    const set = (sheet: string, values: Record<string, ExcelJS.CellValue>) => {
      const ws = wb.getWorksheet(sheet)!;
      for (const [key, value] of Object.entries(values)) {
        ws.unMergeCells(key);
        ws.getCell(key).value = value;
        ws.getCell(key).numFmt = 'General';
      }
    };
    set('Summary', { B16: new Date('2026-10-16'), B33: '25.6', B34: '13.70' });
    set('LOG Audit', { B41: 'Per Logbook', B42: 'Per Flowmeter', B43: 'Flowmeter Discrepancy',
      B44: 'Flowmeter Accourancy', E41: 120, E42: 115, E43: -5, E44: -4.35 });
    set('Sludge', { B39: 'SURVEYOR FIGURES', B42: 'Log book Consumption',
      B43: 'Difference btw logbook and FLM', B44: 'Sludge Rate Production', B45: 'Sludge retained',
      D42: 112, D43: -3, D44: 2.64, D45: 43.42 });
    const { data, issues } = runExtraction(wb, spec);
    expect(issues.some(i => i.field === 'last_attendance')).toBe(false);
    expect(data).toMatchObject({ last_attendance: '2026-10-16', flowmeter_total: 115,
      sludge_rate_surveyor: 2.64, retained_after_discharge: 43.42 });
    expect(data.sludge_difference_surveyor).toBe(-3);
    expect(data).not.toHaveProperty('flowmeter_surveyor_total');
    expect(data).not.toHaveProperty('consumption_flowmeter_percentage');
    const saved = { breadth: 256, depth: 1370, last_attendance: null, flowmeter_total: 82, sludge_rate_surveyor: 43.42 };
    const restored = recoverReportSourceData(wb, spec, null, saved);
    expect(restored).toMatchObject({ breadth: 25.6, depth: 13.7, flowmeter_total: 115, sludge_rate_surveyor: 2.64 });
    expect(resolveReportData(spec, null, restored, { depth: 0 }).depth).toBe(0);
    set('Sludge', { B44: 'Other' });
    expect(runExtraction(wb, spec).issues).toContainEqual(expect.objectContaining({ field: '__fingerprint__' }));
  });
});

describe('MSC · modelo anterior à migração 0026', () => {
  it('busca os rótulos em Sludge mesmo quando o relatório ainda usa posições fixas', async () => {
    const { wb, spec } = await quantities();
    const fields = spec.source.common.fields;
    for (const f of Object.values(fields)) if (f?.sheet === 'Sludge') delete f.row_anchor;
    const ws = wb.getWorksheet('Sludge')!;
    for (const col of ['B', 'D']) {
      for (const [from, to] of [[27, 28], [41, 42]] as const) {
        const a = ws.getCell(col + from), b = ws.getCell(col + to);
        const tmp = a.value;
        a.value = b.value;
        b.value = tmp;
      }
    }
    ws.getCell('D41').value = 22;
    ws.getCell('D42').value = 7;
    const { data } = runExtraction(wb, spec);
    expect(data).toMatchObject({ last_discharge_date: '2026-05-15', last_discharge_quantity: 50,
      sludge_rate_surveyor: 7, retained_after_discharge: 22 });
    const old = { sludge_rate_surveyor: 22, retained_after_discharge: 7 };
    expect(needsReportSourceRecovery(spec, null, old)).toBe(true);
    const repaired = recoverReportSourceData(wb, spec, null, old);
    expect(resolveReportData(spec, null, repaired, { retained_after_discharge: 0 }))
      .toMatchObject({ sludge_rate_surveyor: 7, retained_after_discharge: 0 });
    expect(fields.last_discharge_date?.row_anchor).toBeUndefined();
    fields.last_discharge_date!.cell = 'F27';
    expect(Object.fromEntries(collectFields(spec, null, data)).last_discharge_date?.row_anchor).toBeUndefined();
  });
});
