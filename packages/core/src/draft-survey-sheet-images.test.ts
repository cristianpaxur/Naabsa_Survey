import { describe, expect, it } from 'vitest';
import { draftSurveySheetImagePath, isReportSpreadsheet } from './draft-survey-sheet-images';

describe('isolamento de planilhas por envio', () => {
  const key = '00000000-0000-4000-8000-000000000001';
  const path = `r1/spreadsheets/${key}.xlsx`;
  it('aceita somente fontes do próprio relatório, inclusive legadas', () => {
    expect(isReportSpreadsheet('r1', path)).toBe(true);
    expect(isReportSpreadsheet('r1', 'r1/spreadsheet.xlsx')).toBe(true);
    for (const invalid of [null, undefined, path.replace('r1', 'r2'), 'r1/working.docx',
      'r1/spreadsheets/../../r2/spreadsheet.xlsx', 'r1/spreadsheets/not-valid.xlsx'])
      expect(isReportSpreadsheet('r1', invalid)).toBe(false);
  });
  it('distingue o cache de cada upload e conserva a origem v2 antiga', () => {
    expect(draftSurveySheetImagePath('r1', 'final', path)).toBe(`r1/sheets/final-v2-${key}.png`);
    expect(draftSurveySheetImagePath('r1', 'final', 'r1/spreadsheet.xlsx')).toBe('r1/sheets/final-v2.png');
  });
});
