import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import { readFile } from 'node:fs/promises';
import { beforeAll, expect, it } from 'vitest';
import {
  runExtraction,
  validateClientModelFields,
  validateSpec,
  type ReportSpec,
} from '@naabsa/core';
import {
  auditBqsCalculations,
  buildReportDocxBqs,
  type DocxInputBqs,
} from './buildDocxBqs';

let spec: ReportSpec;
beforeAll(async () => {
  const result = validateSpec(
    JSON.parse(
      await readFile(
        new URL(
          '../../../../tests/fixtures/specs/bqs.v4.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  if (!result.valid) throw new Error(result.errors.join('\n'));
  spec = result.spec;
});

function sourceWithBarge() {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Capa').getCell('B18').value = 'VESSEL DETAILS';
  for (const name of ['Vessel', 'Sample Report', 'Time Log'])
    workbook.addWorksheet(name);
  return { workbook, barge: workbook.addWorksheet('Barge') };
}

function set(
  sheet: ExcelJS.Worksheet,
  cells: Record<string, ExcelJS.CellValue>,
) {
  for (const [cell, value] of Object.entries(cells))
    sheet.getCell(cell).value = value;
}

const tank = (name: string, vac: number, air: number) => [
  name,
  'VLSFO',
  1,
  20,
  30,
  'Nil',
  0,
  30,
  0.99,
  0.94,
  29.7,
  vac,
  air,
];

function currentWorkbook() {
  const { workbook, barge } = sourceWithBarge();
  set(barge, {
    F30: 'Total',
    B35: 'AFTER RECEIVING',
    F49: 'Total',
    M30: 900,
    N30: 899,
    M49: 598,
    N49: 597,
    M32: 891.25,
    M33: 7.75,
    M51: 0,
    M52: 597,
    M53: 305,
    M54: 302,
    M55: -3,
    B55: 0.9512,
    E55: 0.9471,
    K16: null,
    K35: 0,
    C36: 1.24,
    F36: 4.56,
    I36: 0,
    L36: 'Yes',
    D58: 'Electronic',
    D59: '25/05/2026',
    D60: '000742',
    M58: 92,
    D62: 'Glass / Mercury',
    D63: '26/05/2026',
    D64: '0008219',
  });
  barge.getRow(20).values = [undefined, ...tank('OPEN FIRST', 800, 799)];
  barge.getRow(29).values = [undefined, ...tank('OPEN TANK TEN', 100, 100)];
  barge.getRow(39).values = [undefined, ...tank('CLOSE FIRST', 500, 499)];
  barge.getRow(48).values = [undefined, ...tank('CLOSE TANK TEN', 98, 98)];
  return { workbook, barge };
}

it('lê os dez tanques, totais, declarações por etapa e instrumentos da planilha nova', async () => {
  const { workbook } = currentWorkbook();
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(await workbook.xlsx.writeBuffer());
  const result = runExtraction(reloaded, spec);
  expect(result.data).toMatchObject({
    barge_open_air: 899,
    barge_open_vac: 900,
    barge_close_air: 597,
    barge_close_vac: 598,
    barge_open_declared_air: 891.25,
    barge_open_difference_air: 7.75,
    barge_close_declared_air: 0,
    barge_close_difference_air: 597,
    barge_declared_delivered: 305,
    barge_delivered: 302,
    barge_delivery_difference: -3,
    bdn_density_15: 0.9512,
    bdn_density_20: 0.9471,
    barge_open_flowmeter: null,
    barge_close_flowmeter: 0,
    barge_close_fore: 1.24,
    barge_close_aft: 4.56,
    barge_close_list: 0,
    barge_close_trim_corrected: 'Yes',
    barge_flowmeter_type: 'Electronic',
    barge_flowmeter_calibration: '2026-05-25',
    barge_flowmeter_seal: '000742',
    barge_flowmeter_quantity: '92',
    barge_thermometer: 'Glass / Mercury',
    barge_thermometer_calibration: '2026-05-26',
    barge_thermometer_seal: '0008219',
  });
  expect(result.tables.barge_open).toHaveLength(10);
  expect(result.tables.barge_close).toHaveLength(10);
  expect(result.tables.barge_open?.at(-1)).toEqual(
    tank('OPEN TANK TEN', 100, 100),
  );
  expect(result.tables.barge_close?.at(-1)).toEqual(
    tank('CLOSE TANK TEN', 98, 98),
  );
});

it('reconhece a planilha anterior e recusa coordenadas desconhecidas antes de extrair', () => {
  const { workbook, barge } = sourceWithBarge();
  set(barge, {
    F28: 'Total',
    B31: 'AFTER RECEIVING',
    F43: 'Total',
    N28: 899,
    N43: 597,
    K31: 0,
    M46: 302,
  });
  const legacy = runExtraction(workbook, spec);
  expect(legacy.data).toMatchObject({
    __legacy_layout: true,
    barge_open_air: 899,
    barge_close_air: 597,
    barge_delivered: 302,
    barge_close_flowmeter: 0,
  });
  expect(legacy.data).not.toHaveProperty('barge_open_declared_air');
  expect(legacy.tables.barge_open).toHaveLength(8);
  expect(legacy.tables.barge_close).toHaveLength(8);

  barge.getCell('B31').value = null;
  const unknown = runExtraction(workbook, spec);
  expect(unknown.issues).toEqual([
    expect.objectContaining({ field: '__fingerprint__' }),
  ]);
  expect(unknown.tables).toEqual({});
});

it.each([
  ['SUM(L60:L77)', 0.375, 124.5],
  ['SUM($L$60:$L$77)', 0, 124.125],
  ['SUM(L61:L77)', 0.375, 0.375],
  ['SUM(L60:L77)', 0.376, 0.376],
])(
  'confere o total IN VAC com fórmula %s e cache %d',
  async (formula, result, expected) => {
    const { workbook } = currentWorkbook();
    const vessel = workbook.getWorksheet('Vessel')!;
    set(vessel, {
      A53: 'TANQUE ANTES DA LINHA 60',
      L53: 124.125,
      A61: 'TANQUE DEPOIS DA LINHA 60',
      L61: result === 0 ? 0 : 0.375,
      L62: { formula: 'IF(A62="","",10)' },
      L78: { formula, result },
      M78: 124.2,
    });
    vessel.getCell('L78').numFmt = '#,##0.000';
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(await workbook.xlsx.writeBuffer());

    const extracted = runExtraction(reloaded, spec);
    expect(extracted.data.vessel_close_vac).toBeCloseTo(expected, 6);
    expect(extracted.data.vessel_close_air).toBe(124.2);
    expect(extracted.numberFormats.vessel_close_vac).toBe(3);
    expect(reloaded.getWorksheet('Vessel')!.getCell('L78').result).toBe(result);
  },
);

it('preenche o Word com valores independentes por etapa e mantém zero e ausências', async () => {
  const { workbook } = currentWorkbook();
  const { data, tables } = runExtraction(workbook, spec);
  const input: DocxInputBqs = {
    templateVersion: 4,
    data: {
      ...data,
      vessel_open_vac: 100,
      vessel_open_air: 99,
      vessel_close_vac: 402,
      vessel_close_air: 400,
      bdn_quantity: 300,
      vessel_received: 301,
      delivery_difference: 1,
      delivery_difference_pct: 100 / 301,
      vessel_logbook: 90,
      cover_vessel_open_air: 99,
      cover_logbook_difference: 9,
      cover_logbook_difference_pct: 10,
    },
    tables: {
      ...tables,
      vessel_open: [tank('VESSEL OPEN', 100, 99)],
      vessel_close: [tank('VESSEL CLOSE', 402, 400)],
    },
    photos: {},
    timeLogRows: [],
  };
  expect(auditBqsCalculations(input)).toEqual([]);
  expect(
    auditBqsCalculations({
      ...input,
      data: { ...input.data, barge_open_difference_air: 305 },
    }),
  ).toContain('barge_open_difference_air: total inconsistente');
  const xml = async (data = input.data) =>
    new PizZip(await buildReportDocxBqs({ ...input, data }))
      .file('word/document.xml')!
      .asText();
  const document = await xml();
  for (const content of [
    '891.250',
    '7.750',
    '597.000',
    'OPEN TANK TEN',
    'CLOSE TANK TEN',
    'Out of order',
    '0.0',
    '26/05/2026',
    '0008219',
  ])
    expect(document).toContain(content);
  expect(document).toMatch(
    /Barge inspector closing figures \(mt\): [\s\S]{0,700}?>0\.000</,
  );
  const noDeclaration = await xml({
    ...input.data,
    barge_open_declared_air: null,
  });
  expect(noDeclaration).toMatch(/Opening difference \(mt\): [\s\S]{0,700}?>—</);
});

it('a v5 lê a planilha exatamente como a v4; só o Word muda', async () => {
  const v5 = validateSpec(
    JSON.parse(
      await readFile(
        new URL(
          '../../../../tests/fixtures/specs/bqs.v5.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  if (!v5.valid) throw new Error(v5.errors.join('\n'));
  const { workbook } = currentWorkbook();
  set(workbook.getWorksheet('Capa')!, { C53: 38, C54: 24.5 });
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(await workbook.xlsx.writeBuffer());
  const before = runExtraction(reloaded, spec);
  const after = runExtraction(reloaded, v5.spec);
  expect(after.data).toEqual(before.data);
  expect(after.tables).toEqual(before.tables);
  // A revisão da v5 também cobra o que o Word do cliente imprime; o resto é igual.
  const clientModel = validateClientModelFields(after.data, v5.spec, null);
  expect(clientModel.length).toBeGreaterThan(0);
  const extra = new Set(clientModel.map((issue) => JSON.stringify(issue)));
  expect(after.issues.filter((issue) => !extra.has(JSON.stringify(issue)))).toEqual(
    before.issues,
  );
  expect(after.data).toMatchObject({
    engine_room_temperature: 38,
    sea_water_temperature: 24.5,
  });
  // Célula em formato Geral: sem casas fixas na v5 ("38 º C", como no modelo).
  const { engine_room_temperature, sea_water_temperature } =
    v5.spec.source.common.fields;
  expect(engine_room_temperature).not.toHaveProperty('decimals');
  expect(sea_water_temperature).not.toHaveProperty('decimals');
});
