import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readBqsTimeLog } from './buildDocxBqs';

describe('cronologia BQS no documento', () => {
  it('usa os valores revisados mesmo com maiúsculas ou espaços diferentes no rótulo', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Time Log');
    ws.getCell('A15').value = 'operation';
    ws.getCell('A16').value = 'surveyor  Embarked';
    ws.getCell('D16').value = new Date(Date.UTC(2026, 10, 13));
    ws.getCell('E16').value = 0.5; // 12:00 na planilha

    const rows = readBqsTimeLog(wb, {
      arrival_date: '2026-11-13',
      arrival_start: '23:15', // correção do operador na revisão
      arrival_end: null,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        event: 'surveyor  Embarked',
        start: '23:15',
        date: '13/11/2026',
        end: '—',
      }),
    ]);
  });
});
