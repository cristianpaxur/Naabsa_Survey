import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import { beforeAll, describe, expect, it } from 'vitest';
import { runExtraction, validateSpec, type ReportSpec } from '@naabsa/core';
import {
  auditBqsCalculations,
  bqsTemplateForSource,
  buildReportDocxBqs,
  readBqsTimeLog,
  type DocxInputBqs,
} from './buildDocxBqs';

let spec: ReportSpec;
let workbook: ExcelJS.Workbook;
let input: DocxInputBqs;

beforeAll(async () => {
  const checked = validateSpec(
    JSON.parse(
      await readFile(
        new URL(
          '../../../../tests/fixtures/specs/bqs.v3.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  if (!checked.valid) throw new Error(checked.errors.join('; '));
  spec = checked.spec;

  const source = new ExcelJS.Workbook();
  for (const name of ['Capa', 'Vessel', 'Barge', 'Sample Report', 'Time Log'])
    source.addWorksheet(name);

  const fill = (sheet: string, cells: Record<string, ExcelJS.CellValue>) => {
    for (const [address, value] of Object.entries(cells))
      source.getWorksheet(sheet)!.getCell(address).value = value;
  };

  fill('Capa', {
    B18: 'VESSEL DETAILS',
    C10: 'QA/2026',
    C11: 'Test Harbour',
    C12: 'Terminal 2',
    C14: { formula: "'Time Log'!E20", result: 0.83 },
    C15: { formula: "'Time Log'!D34", result: 46024 },
    C17: 'Surveyor Test',
    C19: 'QA TEST VESSEL',
    C20: 'Test Flag',
    C23: '1234567',
    C27: 'discharge',
    C28: 'test cargo in bulk',
    C29: { formula: 'IF(C27="discharge","loaded","bound")', result: 'loaded' },
    C30: 'Origin Harbour',
    C33: 'Chief Test',
    C34: 'Third Engineer',
    C36: 90,
    C37: { formula: 'Vessel!M45', result: 111.125 },
    C38: { formula: 'Vessel!M47', result: 21.125 },
    C39: { formula: '(C38*100)/C36', result: 23.47222222222222 },
    C49: 'ECR Display',
    C50: 'Glass Thermometer',
    C51: 'Infrared thermometer',
    C52: 'Sea water temperature',
    C53: 34.5,
    C54: 21,
    C56: '15 °C',
    C57: { formula: 'TEXTJOIN(" / ",TRUE,Vessel!J20)', result: '0.9448' },
    C59: 'Client Test',
    C60: 'Operator Test',
  });

  fill('Vessel', {
    A6: 'VESSEL´S SOUNDING/ULLAGE REPORT',
    C8: 'QA TEST VESSEL',
    I8: 'VLSFO',
    I9: 'Test Harbour Port/Brazil - Terminal 2',
    C10: 'TEST BARGE',
    D99: 'Chief Test',
    K99: 'Surveyor Test',
    M45: 111.125,
    L45: 112.25,
    L78: 446.5,
    M78: 444.875,
    L83: 335.25,
    L84: 333.75,
    M84: 'MT',
    L85: -1.5,
    L86: (-1.5 / 333.75) * 100,
  });

  fill('Barge', {
    K31: 0,
    B47: 0.941,
    E47: 0.9377,
    D54: 'Glass / Mercury',
    D55: '25/05/2026',
    D56: '00008219',
    M28: 902.5,
    N28: 900.75,
    M43: 580,
    N43: 578.25,
    M45: 325,
    M46: 322.5,
    M47: -2.5,
  });

  const tank = (name: string, vac: number, air: number) => [
    name,
    'VLSFO',
    1,
    21,
    30,
    'Nil',
    0,
    30,
    0.99,
    0.9448,
    29.7,
    vac,
    air,
  ];
  source.getWorksheet('Vessel')!.getRow(20).values = tank(
    'OPENING',
    112.25,
    111.125,
  );
  source.getWorksheet('Vessel')!.getRow(53).values = tank(
    'CLOSING FIRST',
    100,
    99,
  );
  source.getWorksheet('Vessel')!.getRow(77).values = tank(
    'CLOSING LAST',
    346.5,
    345.875,
  );
  source.getWorksheet('Barge')!.getRow(20).values = [
    undefined,
    ...tank('BARGE OPEN', 902.5, 900.75),
  ];
  source.getWorksheet('Barge')!.getRow(35).values = [
    undefined,
    ...tank('BARGE CLOSE', 580, 578.25),
  ];
  fill('Vessel', { F29: 'Nil', G29: 0 });
  fill('Vessel', { F66: 'Nil', G66: 0 });

  fill('Sample Report', { F26: '0009876' });
  fill('Time Log', {
    A15: 'Operation',
    A20: 'Surveyor embarked',
    D20: 46023,
    E20: '20:00',
    A21: 'Bunker Barge arrived',
    D21: 46023,
    E21: '20:05',
    A22: 'Meeting between Chief Engineer and Surveyor',
    D22: 46023,
    E22: '20:10',
    F22: '20:12',
    A23: 'Initial soundings / Ullage - Vessel',
    D23: 46023,
    E23: '20:20',
    F23: '20:45',
    A25: 'Initial soundings / Ullage - Barge',
    D25: 46023,
    E25: '21:00',
    F25: '21:09',
    A27: 'Commenced Bunkering operation',
    D27: 46023,
    E27: '23:55',
    A28: 'Completed Bunkering Operation',
    D28: 46024,
    E28: 0,
    A29: 'Final soundings / Ullage - Barge',
    D29: 46024,
    E29: '00:30',
    F29: '00:35',
    A30: 'Final soundings / Ullage - Vessel',
    D30: 46024,
    E30: '00:40',
    F30: '00:46',
    A34: 'Surveyor disembarked',
    D34: 46024,
    E34: '01:00',
    A37: 'Stoppages / Delays :',
  });

  workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await source.xlsx.writeBuffer()) as never);
  const extracted = runExtraction(workbook, spec);
  input = {
    templateVersion: 3,
    data: extracted.data,
    tables: extracted.tables,
    photos: {},
    timeLogRows: readBqsTimeLog(workbook, extracted.data),
  };
});

describe('BQS v3 — planilha e relatório de dezembro', () => {
  it('mantém o Word de oito tanques na v3 sem o marcador de dez tanques', () => {
    const result = runExtraction(workbook, spec);
    expect(bqsTemplateForSource(3, result.data)).toBe(3);
    expect(result.data).not.toHaveProperty('barge_open_declared_air');
    expect(result.tables.barge_open).toHaveLength(8);
    expect(result.tables.barge_close).toHaveLength(8);
  });
  it('extrai campos realocados, mantém os totais distintos e lê o Time Log que cruza a meia-noite', () => {
    const extracted = runExtraction(workbook, spec);
    expect(extracted.issues).toEqual([]);
    expect(extracted.data).toMatchObject({
      cover_vessel_name: 'QA TEST VESSEL',
      cover_port: 'Test Harbour',
      report_date: '2026-01-02',
      arrival_start: '20:00',
      vessel_open_start: '20:20',
      vessel_close_start: '00:40',
      vessel_open_air: 111.125,
      vessel_close_air: 444.875,
      vessel_received: 333.75,
      delivery_difference: -1.5,
      cover_logbook_difference: 21.125,
      cover_logbook_difference_pct: 23.47222222222222,
      barge_open_flowmeter: null,
      barge_close_flowmeter: 0,
      barge_thermometer_calibration: '2026-05-25',
      barge_thermometer_seal: '00008219',
      sample_barge_chief: '0009876',
    });
    expect(extracted.tables.vessel_close).toHaveLength(25);
    expect(extracted.tables.vessel_close!.at(-1)?.[0]).toBe('CLOSING LAST');
    const rows = readBqsTimeLog(workbook, {
      ...extracted.data,
      bunkering_completed_start: '00:08',
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          event: 'Commenced Bunkering operation',
          date: '01/01/2026',
          start: '23:55',
          end: '—',
        },
        {
          event: 'Completed Bunkering Operation',
          date: '02/01/2026',
          start: '00:08',
          end: '—',
        },
      ]),
    );
    expect(extracted.data.bunkering_completed_start).toBe('00:00');
  });

  it('rejeita planilha v2 e distingue linhas padrão de tanque sem identificação', async () => {
    const legacy = new ExcelJS.Workbook();
    await legacy.xlsx.load(
      (await readFile(
        new URL(
          '../../../../tests/fixtures/planilhas/bqs/synthetic-v2.xlsx',
          import.meta.url,
        ),
      )) as never,
    );
    expect(runExtraction(legacy, spec).issues).toEqual([
      expect.objectContaining({ field: '__fingerprint__', level: 'error' }),
    ]);
    expect(auditBqsCalculations(input)).toEqual([]);

    const tables = structuredClone(input.tables);
    tables.vessel_open![9]![7] = 10;
    expect(auditBqsCalculations({ ...input, tables })).toEqual(
      expect.arrayContaining([
        expect.stringContaining('sem identificação de tanque'),
      ]),
    );
  });

  it('detecta totais parciais, divergência de valores espelhados e percentual com denominador incorreto', () => {
    const data = {
      ...input.data,
      vessel_close_vac: 346.5,
      cover_vessel_open_air: 111.2,
      cover_logbook_difference_pct: 19.01012373453318,
    };
    expect(auditBqsCalculations({ ...input, data })).toEqual(
      expect.arrayContaining([
        'vessel_close_vac: total inconsistente',
        'cover_vessel_open_air: total inconsistente',
        'cover_logbook_difference_pct: total inconsistente',
      ]),
    );
  });

  it('gera o Word com novos campos, mostra Out of order apenas para falta de leitura e conserva zero', async () => {
    const zip = new PizZip(await buildReportDocxBqs(input));
    const xml = zip.file('word/document.xml')!.asText();
    expect(xml).toContain('Opening flowmeter reading (m³): Out of order');
    expect(xml).toContain('Closing flowmeter reading (m³): 0.0');
    expect(xml).toContain('loaded in Origin Harbour');
    expect(xml).toContain('+21.125 mt');
    expect(xml).toContain('+23.472%');
    expect(xml).toContain('Overflow tank: Sea water temperature');
    expect(xml).toContain('Thermometer seal: 00008219');
    expect(xml).toContain('Thermometer calibration date: 25/05/2026');
    expect(xml).toContain('CLOSING LAST');
    expect(xml).not.toMatch(/\(Capa\s*[–-]|Obs\.:|\{cover_logbook/);
    expect(xml.match(/w:name="bqs_s/g)).toHaveLength(21);
    expect(xml.match(/w:val="bqs_photos_/g)).toHaveLength(5);
  });

  it('exibe os dois dias do abastecimento e deriva a rota da operação revisada', async () => {
    const revised = {
      ...input,
      data: {
        ...input.data,
        cargo_operation: 'load',
        bunkering_completed_start: '00:08',
      },
    };
    const zip = new PizZip(await buildReportDocxBqs(revised));
    const xml = zip.file('word/document.xml')!.asText();
    expect(xml).toContain('bound for Origin Harbour');
    expect(xml).toContain(
      'Bunkering commenced on 01/01/2026 at 23:55 and was completed on 02/01/2026 at 00:08 local time.',
    );
  });

  it('resolve o percentual sem cache e mantém percentual ausente com logbook zero', async () => {
    const missingCache = {
      ...input,
      data: { ...input.data, cover_logbook_difference_pct: null },
    };
    expect(auditBqsCalculations(missingCache)).toEqual([]);
    const derived = new PizZip(await buildReportDocxBqs(missingCache));
    expect(
      derived.file('word/document.xml')!.asText().includes('+23.472%'),
    ).toBe(true);

    const zeroLogbook = {
      ...missingCache,
      data: {
        ...missingCache.data,
        vessel_logbook: 0,
        cover_logbook_difference: 111.125,
      },
    };
    expect(auditBqsCalculations(zeroLogbook)).toEqual([]);
    const zero = new PizZip(await buildReportDocxBqs(zeroLogbook));
    expect(
      zero.file('word/document.xml')!.asText().includes('+111.125 mt / —'),
    ).toBe(true);
  });
});
