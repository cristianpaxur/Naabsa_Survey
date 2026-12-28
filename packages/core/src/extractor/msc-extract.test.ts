import { beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { runExtraction } from './pipeline';
import { validateSpec } from '../spec-schema/validateSpec';
import { validate } from './validate';
import { resolveFieldValue } from '../resolveFieldValue';
import type { FieldValue } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '../../../../tests/fixtures');
const xlsxPath = join(fixtures, 'planilhas/msc/msc.real.v1.xlsx');
const specPath = join(fixtures, 'specs/msc.v1.json');

let workbook: ExcelJS.Workbook;
let spec: ReturnType<typeof validateSpec> & { valid: true };

const expectedVideoFields = {
  voy: 'MM623R',
  purifier_temp: 98,
  purifier_flow: '1 x 2,0',
  purifier_bowl_freq: 60,
};
const videoSources = [
  ['voy', 'Summary', 'B8'],
  ['purifier_temp', 'Sludge', 'K29'],
  ['purifier_flow', 'Sludge', 'K30'],
  ['purifier_bowl_freq', 'Sludge', 'K31'],
] as const;

async function readFixtureWorkbook(): Promise<ExcelJS.Workbook> {
  const fixtureWorkbook = new ExcelJS.Workbook();
  await fixtureWorkbook.xlsx.readFile(xlsxPath);
  return fixtureWorkbook;
}

beforeAll(async () => {
  const result = validateSpec(
    JSON.parse(readFileSync(specPath, 'utf8')) as unknown,
  );
  if (!result.valid) throw new Error(result.errors.join('; '));
  spec = result as typeof spec;
  workbook = await readFixtureWorkbook();
});

describe('MSC — contrato da planilha SABRINA', () => {
  it('extrai descarte dos tanques e retenção do comandante pelos rótulos após deslocar linhas', async () => {
    const baseline = runExtraction(workbook, spec.spec);
    expect(baseline.data.sludge_disposed).toBeCloseTo(47.02, 9);
    expect(baseline.data.retained_chief).toBeCloseTo(16.68, 9);
    const shifted = await readFixtureWorkbook();
    shifted.getWorksheet('Sludge')!.spliceRows(17, 0, [], []);
    const result = runExtraction(shifted, spec.spec);
    for (const field of ['sludge_disposed', 'retained_chief']) {
      expect(result.data[field]).toEqual(baseline.data[field]);
      expect(result.numberFormats[field]).toEqual(
        baseline.numberFormats[field],
      );
      expect(result.issues.filter((issue) => issue.field === field)).toEqual(
        [],
      );
    }
  });

  it('extrai Light ship textual em inglês com escala e precisão preservadas', async () => {
    const carolina = await readFixtureWorkbook();
    const cell = carolina.getWorksheet('Summary')!.getCell('B35');
    cell.value = '24,158.9';
    cell.numFmt = '#,##0.00';
    const result = runExtraction(carolina, spec.spec);
    expect(result.data.light_ship).toBe(24158.9);
    expect(result.numberFormats.light_ship).toBe(2);
    expect(
      result.issues.filter((issue) => issue.field === 'light_ship'),
    ).toEqual([]);
  });

  it('aceita data de último atendimento e preserva o Yes/No das planilhas anteriores', async () => {
    const baseline = runExtraction(workbook, spec.spec).data.last_attendance;
    expect(typeof baseline).toBe('string');
    const dated = await readFixtureWorkbook();
    dated.getWorksheet('Summary')!.getCell('B16').value = new Date(
      '2026-05-28T00:00:00Z',
    );
    const result = runExtraction(dated, spec.spec);
    expect(result.data.last_attendance).toBe('2026-05-28');
    expect(
      result.issues.filter((issue) => issue.field === 'last_attendance'),
    ).toEqual([]);
    expect(runExtraction(workbook, spec.spec).data.last_attendance).toBe(
      baseline,
    );
  });

  it.each([1, 3])(
    'mantém os valores de Sludge após inserir %i linha(s) antes dos registros',
    async (count) => {
      const baseline = runExtraction(workbook, spec.spec);
      const shifted = await readFixtureWorkbook();
      shifted
        .getWorksheet('Sludge')!
        .spliceRows(26, 0, ...Array.from({ length: count }, () => []));
      const result = runExtraction(shifted, spec.spec);
      for (const [key, field] of Object.entries(
        spec.spec.source.common.fields,
      )) {
        if (field.sheet === 'Sludge' && field.row_anchor) {
          expect(result.data[key], key).toEqual(baseline.data[key]);
          expect(result.numberFormats[key], key).toEqual(
            baseline.numberFormats[key],
          );
          expect(result.issues.filter((issue) => issue.field === key)).toEqual(
            [],
          );
        }
      }
      expect(result.data.last_discharge_date).toBeTruthy();
    },
  );

  it('extrai os purificadores quando três linhas adicionais deslocam o bloco como no DAMLA', async () => {
    const shifted = await readFixtureWorkbook();
    shifted.getWorksheet('Sludge')!.spliceRows(28, 0, [], [], []);
    const result = runExtraction(shifted, spec.spec);
    expect(result.data).toMatchObject({
      voy: 'MM623R',
      purifier_temp: 98,
      purifier_flow: '1 x 2,0',
      purifier_bowl_freq: 60,
    });
    expect(
      result.issues.filter((issue) => issue.field.startsWith('purifier_')),
    ).toEqual([]);
  });

  it('aceita o spec e a planilha com todas as abas de origem', () => {
    expect(spec.valid).toBe(true);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(
      expect.arrayContaining([
        'Summary',
        'Time Log',
        'Sludge',
        'Qtt Sumary',
        'LOG Audit',
      ]),
    );
  });

  it('extrai as seções que alimentam o relatório; só "surveyed by" falta', () => {
    const { data, issues } = runExtraction(workbook, spec.spec);
    // A planilha real deixa "surveyed by" em branco e o modelo do cliente o
    // imprime ("The soundings were performed by …"): a revisão o exige.
    expect(
      issues.filter((issue) => issue.level === 'error').map((issue) => issue.field),
    ).toEqual(['surveyed_by']);
    expect(data.vessel_name).toBeTruthy();
    expect(data.loa).not.toBeNull();
    expect(data.lbp).not.toBeNull();
    expect(Object.keys(data)).toEqual(
      expect.arrayContaining([
        'grade_1_surveyor',
        'sludge_surveyor',
        'flowmeter_accuracy',
        'logbook_updated',
        'vrs_updated',
      ]),
    );
  });

  it('extrai os valores exatos de viagem e purificadores usados no documento (RF-007)', () => {
    expect(runExtraction(workbook, spec.spec).data).toMatchObject(
      expectedVideoFields,
    );
  });

  it.each([
    ['purifier_temp', 'K29'],
    ['purifier_bowl_freq', 'K31'],
  ] as const)(
    'preserva zero em %s sem alterar a fixture compartilhada',
    async (field, cell) => {
      const caseWorkbook = await readFixtureWorkbook();
      caseWorkbook.getWorksheet('Sludge')!.getCell(cell).value = 0;

      const { data, issues } = runExtraction(caseWorkbook, spec.spec);

      expect(data).toMatchObject({ ...expectedVideoFields, [field]: 0 });
      expect(issues.filter((issue) => issue.field === field)).toEqual([]);
      expect(runExtraction(workbook, spec.spec).data).toMatchObject(
        expectedVideoFields,
      );
    },
  );

  it.each(videoSources)(
    'mantém ausência quando a célula de %s está realmente vazia',
    async (field, sheet, cell) => {
      const caseWorkbook = await readFixtureWorkbook();
      const sourceCell = caseWorkbook.getWorksheet(sheet)!.getCell(cell);
      sourceCell.value = null;
      expect(sourceCell.type).toBe(ExcelJS.ValueType.Null);

      const { data, issues } = runExtraction(caseWorkbook, spec.spec);

      expect(data).toMatchObject({ ...expectedVideoFields, [field]: null });
      expect(issues.filter((issue) => issue.field === field)).toEqual([
        expect.objectContaining({
          field,
          cell,
          level: field === 'voy' ? 'error' : 'warning',
          origin: 'validation',
        }),
      ]);
      expect(runExtraction(workbook, spec.spec).data).toMatchObject(
        expectedVideoFields,
      );
    },
  );
});

describe('MSC — viagem e purificadores que o modelo do cliente imprime (RF-007)', () => {
  // A planilha real deixa "surveyed by" em branco; aqui ele vem preenchido
  // para isolar os campos de viagem e purificadores.
  const complete = (): Record<string, FieldValue> => ({
    ...runExtraction(workbook, spec.spec).data,
    surveyed_by: '2nd Engineer',
  });

  it.each([null, undefined, '', ' \t\n '])(
    'informa origem e preenchimento quando o valor efetivo está ausente: %j',
    (value) => {
      const data = { ...complete() };
      for (const [field] of videoSources) {
        if (value === undefined) delete data[field];
        else data[field] = value;
      }

      const issues = validate(data, spec.spec, null);

      expect(issues).toHaveLength(videoSources.length);
      for (const [field, , cell] of videoSources) {
        const fieldIssues = issues.filter((issue) => issue.field === field);
        expect(fieldIssues).toEqual([
          expect.objectContaining({
            field,
            cell,
            level: field === 'voy' ? 'error' : 'warning',
            origin: 'validation',
          }),
        ]);
        expect(fieldIssues[0]!.message).toContain(
          spec.spec.source.common.fields[field]!.label,
        );
        if (field === 'voy')
          expect(fieldIssues[0]!.message).toContain('Summary!B8');
        else {
          expect(fieldIssues[0]!.message).toContain('Sludge!H29:H40');
          expect(fieldIssues[0]!.message).toContain('coluna K');
        }
        expect(fieldIssues[0]!.message).toMatch(field === 'voy' ? /modelo do cliente.*preencha a célula de origem/ : /Not reported/);
      }
      expect(data).not.toMatchObject(expectedVideoFields);
    },
  );

  it.each(videoSources)(
    'remove a pendência de %s após resolver um override válido',
    (field) => {
      const extracted = {
        ...complete(),
        [field]: null,
      };
      expect(
        validate(extracted, spec.spec, null).filter(
          (issue) => issue.field === field,
        ),
      ).toHaveLength(1);
      const effective = {
        ...extracted,
        [field]: resolveFieldValue(
          field,
          { [field]: expectedVideoFields[field] },
          extracted,
        ),
      };

      expect(
        validate(effective, spec.spec, null).filter(
          (issue) => issue.field === field,
        ),
      ).toEqual([]);
      expect(extracted[field]).toBeNull();
      expect(effective[field]).toBe(expectedVideoFields[field]);
    },
  );

  it.each(videoSources)(
    'preserva erro obrigatório de %s sem adicionar aviso duplicado',
    (field, _sheet, cell) => {
      const requiredSpec = structuredClone(spec.spec);
      requiredSpec.source.common.fields[field]!.required = true;
      const data = {
        ...complete(),
        [field]: null,
      };

      expect(
        validate(data, requiredSpec, null).filter(
          (issue) => issue.field === field,
        ),
      ).toEqual([
        expect.objectContaining({
          field,
          cell,
          level: 'error',
          origin: 'validation',
        }),
      ]);
    },
  );

  it('preserva o comportamento de campos opcionais fora do MSC', () => {
    const otherSpec = structuredClone(spec.spec);
    otherSpec.report_type = 'draft_survey';
    const data = { ...complete() };
    for (const [field] of videoSources) data[field] = null;

    expect(validate(data, otherSpec, null)).toEqual([]);
  });

  it('campo opcional que o modelo não imprime não vira pendência', () => {
    const data = { ...complete(), owner: null, berthing_time: null };

    expect(validate(data, spec.spec, null)).toEqual([]);
  });

  it('a temperatura ausente fica explícita e gera aviso na revisão', () => {
    const data = { ...complete(), temp_engine_room: null };

    expect(validate(data, spec.spec, null)).toEqual([
      expect.objectContaining({ field: 'temp_engine_room', level: 'warning' }),
    ]);
  });

  it('usa a aba padrão quando o campo não define uma aba própria', () => {
    const singleSheetSpec = structuredClone(spec.spec);
    singleSheetSpec.source.sheet = 'Summary';
    delete singleSheetSpec.source.common.fields['voy']!.sheet;
    const data = { ...complete(), voy: null };

    const issues = validate(data, singleSheetSpec, null).filter(
      (issue) => issue.field === 'voy',
    );

    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('Summary!B8');
  });

  it('não inventa pendências para campos que não existem no spec congelado', () => {
    const historicalSpec = structuredClone(spec.spec);
    delete historicalSpec.source.common.fields['voy'];
    const data = { ...complete(), voy: null };

    expect(validate(data, historicalSpec, null)).toEqual([]);
  });
});

describe('MSC — registros do Time Log', () => {
  it('não infere eventos a partir dos rótulos e x de uma planilha vazia', async () => {
    const wb = await readFixtureWorkbook();
    const log = wb.getWorksheet('Time Log')!;
    for (let r = 5; r <= 16; r++)
      for (const col of ['F', 'G', 'I']) log.getCell(col + r).value = null;
    const result = runExtraction(wb, spec.spec);
    expect(result.issues).toContainEqual(expect.objectContaining({
      field: 'time_log', level: 'warning', cell: 'F5:I16',
    }));
  });

  it('lê resultados salvos de fórmulas, inclusive meia-noite e data com hora', async () => {
    const { readMscTimeLog } = await import('./msc-time-log');
    const wb = new ExcelJS.Workbook();
    const log = wb.addWorksheet('Time Log');
    log.getCell('B5').value = { formula: 'B30', result: 'Survey started' };
    log.getCell('F5').value = { formula: 'F30', result: new Date('2026-08-15T00:00:00Z') };
    log.getCell('G5').value = { formula: 'G30', result: 0 };
    log.getCell('I5').value = new Date('2026-08-15T07:32:00Z');
    log.getCell('B6').value = 'Not recorded';
    log.getCell('H6').value = 'x';
    log.getCell('B7').value = 'Survey ended';
    log.getCell('G7').value = 0.5;
    log.getCell('I7').value = '08:77';
    const { rows, issues } = readMscTimeLog(wb);
    expect(rows).toEqual([
      { event: 'Survey started', date: '2026-08-15', start: '00:00', end: '07:32', flag: null },
      { event: 'Survey ended', date: null, start: '12:00', end: null, flag: null },
    ]);
    expect(issues).toContainEqual(expect.objectContaining({ cell: 'I7', level: 'warning' }));
  });
});
