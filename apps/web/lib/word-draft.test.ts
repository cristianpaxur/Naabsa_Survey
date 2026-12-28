import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import { resolveVariant, runExtraction } from '@naabsa/core';
import { buildWordDraft } from './word-draft';

const download = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({
  storage: { from: () => ({ download }) },
}) }));

const fixture = new URL('../../../tests/fixtures/', import.meta.url);
const xml = (docx: Buffer) => new PizZip(docx).file('word/document.xml')!.asText();
describe('Word para revisão sem depender de fila, Collabora ou LibreOffice', () => {
  it.each([
    ['draft_survey', 'v1', 'v1', 'Draft Survey'],
    ['msc', 'v1', 'v1', 'Purifiers'],
    ['bqs', 'v3', 'v4', 'Background'],
    ['bqs', 'v5', 'v4', 'Background'],
  ])('usa o modelo %s, os dados corrigidos e mantém explícitas as pendências', async (type, version, versionBook, title) => {
    const spec = JSON.parse(await readFile(new URL(`specs/${type}.${version}.json`, fixture), 'utf8'));
    const xlsx = await readFile(new URL(`planilhas/${type}/${type}.real.${versionBook}.xlsx`, fixture));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    const variant = resolveVariant(wb, spec).variant;
    const result = runExtraction(wb, spec, variant);
    download.mockResolvedValue({ data: new Blob([new Uint8Array(xlsx)]) });
    const { kind, docx } = await buildWordDraft({
      id: 'r1', spreadsheet_path: 'r1/spreadsheet.xlsx', variant, report_specs: { spec },
      extracted_data: result.data, extracted_number_formats: result.numberFormats,
      operator_overrides: { captain: 'Review & Test' },
      extraction_issues: [...result.issues, {
        field: 'x', level: 'error', origin: 'ai', cell: null, message: 'Alerta IA antigo',
      }],
    });
    expect(kind).toBe('draft');
    const body = xml(docx);
    expect(body).toContain('RASCUNHO');
    expect(body).toContain('Conferência');
    expect(body).toContain(title);
    if (type === 'bqs' && version === 'v3') {
      const text = body.replace(/<[^>]+>/g, '');
      expect(text).toMatch(/Barge inspector opening figures \(mt\):\s*0\.000/);
      expect(text).toMatch(/Barge inspector closing figures \(mt\):\s*0\.000/);
      expect(text).toMatch(/Opening difference \(mt\):\s*2,917\.968/);
      expect(text).toMatch(/Closing difference \(mt\):\s*2,419\.093/);
    }
    expect(body).not.toContain('Alerta IA antigo');
    expect(body).not.toContain('[object Object]');
    expect(body.replace(/<[^>]+>/g, '')).toMatch(/Review &amp; Test/i);
    expect(download).toHaveBeenCalledWith('r1/spreadsheet.xlsx');
  }, 30_000);

  it('sem fonte e sem modelo compatível preserva as correções em uma ficha editável', async () => {
    download.mockClear();
    const { kind, docx } = await buildWordDraft({
      id: 'r1', spreadsheet_path: 'outro/spreadsheet.xlsx', variant: null,
      report_specs: null, extracted_data: { vessel_name: 'AAA', qty: 2, notes: '<Texto & teste>' },
      operator_overrides: { qty: 0, vessel_name: 'Correção' },
    });
    expect(kind).toBe('fields');
    expect(download).not.toHaveBeenCalled();
    const body = xml(docx);
    expect(body).toContain('Correção');
    expect(body).toContain('>0<');
    expect(body).toContain('&lt;Texto &amp; teste&gt;');
    expect(body).not.toContain('AAA');
  });
});
