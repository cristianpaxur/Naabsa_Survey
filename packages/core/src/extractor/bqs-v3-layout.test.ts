import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ReportSpec } from '../types';
import {
  collectFields,
  needsReportSourceRecovery,
  recoverReportSourceData,
  resolveReportData,
  reviewIssues,
  runExtraction,
} from './index';

const fixture = (path: string) =>
  readFileSync(new URL('../../../../tests/fixtures/' + path, import.meta.url));
const spec = (v: number) =>
  JSON.parse(fixture('specs/bqs.v' + v + '.json').toString()) as ReportSpec;
const v3 = spec(3);
const v4 = spec(4);
const wb = new ExcelJS.Workbook();
beforeAll(async () => {
  await wb.xlsx.load(fixture('planilhas/bqs/bqs.real.v4.xlsx') as never);
});

describe('BQS v3 congelado com aba Barge de dez tanques', () => {
  it('lê todos os campos comuns e as duas tabelas nas coordenadas da v4 sem mudar a versão do relatório', () => {
    const expanded = runExtraction(wb, v4);
    const result = runExtraction(wb, v3);
    expect(result.tables.barge_open).toHaveLength(10);
    expect(result.tables.barge_close).toHaveLength(10);
    expect(result.tables).toEqual(expanded.tables);
    const fields = new Map(
      collectFields(v3, null, resolveReportData(v3, null, result.data)),
    );
    for (const field of Object.keys(v4.source.common.fields)) {
      expect(fields.get(field)?.cell, field).toBe(
        v4.source.common.fields[field]?.cell,
      );
      expect(result.data[field], field).toEqual(expanded.data[field]);
      expect(result.numberFormats[field], field).toEqual(
        expanded.numberFormats[field],
      );
    }
    expect(result.data.barge_open_declared_air).toBe(0);
    expect(result.data.barge_close_declared_air).toBe(0);
    expect(result.data.barge_open_difference_air).toBeCloseTo(2917.968, 3);
    expect(result.data.barge_close_difference_air).toBeCloseTo(2419.093, 3);
    expect(v3).toEqual(spec(3));
  });

  it('recupera relatórios já extraídos sob a v3 e preserva a correção do operador', () => {
    const previous = {
      bdn_density_15: null,
      barge_thermometer_seal: 'ANTIGO',
      barge_close_air: 0,
      captain: 'Operador',
    };
    expect(needsReportSourceRecovery(v3, null, previous)).toBe(true);
    const source = recoverReportSourceData(wb, v3, null, previous);
    const correct = runExtraction(wb, v4);
    expect(source.bdn_density_15).toBe(correct.data.bdn_density_15);
    expect(source.barge_close_air).toBe(correct.data.barge_close_air);
    expect(source.barge_open_declared_air).toBe(0);
    expect(source.captain).toBe('Operador');
    const data = resolveReportData(v3, null, source, {
      barge_thermometer_seal: 'MANUAL',
    });
    expect(data.barge_thermometer_seal).toBe('MANUAL');
    const stale = {
      field: 'bdn_density_15',
      cell: 'B47',
      level: 'error',
      origin: 'extraction',
      message: 'origem antiga',
    } as const;
    const issues = reviewIssues(
      data,
      v3,
      null,
      [stale, { ...stale, cell: 'B55', message: 'origem atual' }],
      {},
    );
    expect(
      issues.filter((i) => i.field === 'bdn_density_15').map((i) => i.message),
    ).toEqual(['origem atual']);
    expect(previous.barge_close_air).toBe(0);
  });

  it('não mistura um layout incompleto com os oito tanques do arquivo antigo', async () => {
    const broken = new ExcelJS.Workbook();
    await broken.xlsx.load(fixture('planilhas/bqs/bqs.real.v4.xlsx') as never);
    broken.getWorksheet('Barge')!.getCell('F49').value = null;
    const result = runExtraction(broken, v3);
    expect(result.issues).toEqual([
      expect.objectContaining({ field: '__fingerprint__', level: 'error' }),
    ]);
    expect(result.tables).toEqual({});
  });
});

describe('BQS v5 · leituras e instrumentos', () => {
  it('recupera o N/A perdido na leitura da célula de fórmula com formato de data', async () => {
    const copy = new ExcelJS.Workbook();
    await copy.xlsx.load(fixture('planilhas/bqs/bqs.real.v4.xlsx') as never);
    const barge = copy.getWorksheet('Barge')!;
    const v5 = spec(5);
    const calibration = () => runExtraction(copy, v5).data.barge_flowmeter_calibration;
    expect(calibration()).toBe('N/A');
    barge.getCell('K35').value = 2;
    expect(calibration()).toBeNull();
    barge.getCell('K35').value = 0;
    barge.getCell('D59').value = { formula: 'IF(N($K$31)=0,"N/A","")' };
    expect(calibration()).toBeNull();
    barge.getCell('D59').value = null;
    expect(calibration()).toBeNull();
  });

  it('preserva os códigos de calibração da fórmula e do inspetor, sem mudar versões antigas', async () => {
    const copy = new ExcelJS.Workbook();
    await copy.xlsx.load(fixture('planilhas/bqs/bqs.real.v4.xlsx') as never);
    const barge = copy.getWorksheet('Barge')!;
    barge.getCell('D59').value = { formula: 'IF(N($K$35)=0,"N/A","")', result: 'N/A' };
    barge.getCell('D63').value = ' n/i ';
    const v5 = spec(5);
    const result = runExtraction(copy, v5);
    expect(result.data.barge_flowmeter_calibration).toBe('N/A');
    expect(result.data.barge_thermometer_calibration).toBe('N/I');
    expect(result.issues.filter(i => i.field.endsWith('_calibration'))).toEqual([]);
    expect(runExtraction(copy, v4).data.barge_flowmeter_calibration).toBeNull();
    barge.getCell('D63').value = '31/02/2026';
    expect(runExtraction(copy, v5).issues).toContainEqual(expect.objectContaining({
      field: 'barge_thermometer_calibration', level: 'error', origin: 'extraction',
    }));
  });
});
