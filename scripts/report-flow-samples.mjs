// Variações de teste sobre cópias em memória das planilhas do repositório.
import ExcelJS from 'exceljs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const PizZip = createRequire(resolve('apps/web/package.json'))('pizzip');

export const cases = {
  msc: { slug: 'msc', book: 'v1', spec: 'v1' },
  anchorage: { slug: 'draft_survey', book: 'v1', spec: 'v1' },
  parties: { slug: 'draft_survey', book: 'v1', spec: 'v1' },
  bqs: { slug: 'bqs', book: 'v4', spec: 'v5' },
  'bqs-v3': { slug: 'bqs', book: 'v4', spec: 'v3' },
};

export async function sample(scenario) {
  const { slug, book } = cases[scenario];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(
    `tests/fixtures/planilhas/${slug}/${slug}.real.${book}.xlsx`,
  );
  const fill = (sheet, values) => {
    for (const [cell, value] of Object.entries(values)) {
      wb.getWorksheet(sheet).getCell(cell).value = value;
    }
  };
  if (slug === 'draft_survey') {
    fill('Capa', { C33: 'Test Company', C34: 'Test Operator' });
    if (scenario === 'anchorage') {
      fill('Capa', { C6: null, C7: null, C31: 'Inner Anchorage' });
      fill('Intermediario', { O19: 0 });
    } else {
      fill('DS FINAL', {
        B49: "Buyer's Surveyor",
        B50: "Terminal's Surveyor",
        J49: null,
        J50: null,
      });
    }
  } else if (slug === 'bqs') {
    fill('Capa', { C59: 'Test Company', C60: 'Test Operator' });
    if (scenario === 'bqs') {
      // O Excel grava texto no cache da fórmula mesmo na coluna de datas.
      // Reponha o cache no lugar do Invalid Date lido pelo ExcelJS.
      const formula = wb.getWorksheet('Barge').getCell('D59').formula;
      fill('Barge', { D59: { formula, result: 'N/A' }, D63: 'N/I', D64: null });
    } else {
      fill('Barge', {
        D59: new Date('2026-05-25'),
        D63: new Date('2026-05-26'),
        D64: '12345678',
      });
    }
  } else {
    fill('Summary', { B39: '2nd Engineer' });
    fill('Sludge', { K29: null, K30: null, K31: null });
  }
  const bytes = await wb.xlsx.writeBuffer();
  if (slug !== 'msc') {
    return {
      name: 'teste.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(bytes),
    };
  }
  const zip = new PizZip(bytes);
  // Marcador inerte para confirmar que o upload não persiste o projeto VBA.
  zip.file('xl/vbaProject.bin', 'fixture');
  return {
    name: 'teste.xlsm',
    mimeType: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    buffer: zip.generate({ type: 'nodebuffer' }),
  };
}
