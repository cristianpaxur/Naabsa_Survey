import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { runExtraction, type ReportSpec } from '@naabsa/core';
import { buildReportDocxFromTemplate } from './buildDocxFromTemplate';
import { buildReportDocxMsc } from './buildDocxMsc';
import { buildReportDocxBqs, readBqsTimeLog } from './buildDocxBqs';

const PAGE = /\bw:instr="\s*PAGE(?:\s|&quot;|")|<w:instrText\b[^>]*>\s*PAGE(?:\s|<)/;

function footer(zip: PizZip, section: string, type: string): string | null {
  const id = new RegExp(
    `<w:footerReference\\b[^>]*w:type="${type}"[^>]*r:id="([^"]+)"`,
  ).exec(section)?.[1];
  if (!id) return null;
  const rel = (
    zip.file('word/_rels/document.xml.rels')!.asText().match(
      /<Relationship\b[^>]*\/>/g,
    ) ?? []
  ).find((r) => r.includes(`Id="${id}"`))!;
  const target = /Target="([^"]+)"/.exec(rel)![1]!;
  return zip
    .file(target.startsWith('/') ? target.slice(1) : `word/${target}`)!
    .asText();
}

/** Cover = 1 and Contents = 2 are counted but unnumbered; section 1 shows 3. */
function expectNumberedAfterContents(docx: Buffer, heading: string) {
  const zip = new PizZip(docx);
  const xml = zip.file('word/document.xml')!.asText();
  const sections = [...xml.matchAll(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g)];
  const headingAt = xml.indexOf(`w:name="${heading}"`);
  expect(headingAt).toBeGreaterThan(0);
  const front = sections.filter((s) => s.index! < headingAt);
  expect(front).toHaveLength(1);
  // A quebra vai na última entrada do sumário: nenhum parágrafo fica sozinho
  // entre o sumário e o título para cair numa página em branco no editor.
  const lastEntry = xml.lastIndexOf('w:anchor=', headingAt);
  const entryStart = Math.max(
    xml.lastIndexOf('<w:p>', lastEntry),
    xml.lastIndexOf('<w:p ', lastEntry),
  );
  expect(front[0]!.index).toBeGreaterThan(entryStart);
  expect(front[0]!.index).toBeLessThan(lastEntry);
  const entryEnd = xml.indexOf('</w:p>', lastEntry) + '</w:p>'.length;
  expect(xml.slice(entryEnd, headingAt).match(/<w:p\b/g)).toHaveLength(1);
  expect(front[0]![0]).toContain('<w:titlePg/>');
  for (const type of ['default', 'first']) {
    const text = footer(zip, front[0]![0], type);
    if (text != null) expect(text).not.toMatch(PAGE);
  }
  expect(footer(zip, front[0]![0], 'default')).toMatch(/naabsa\.com/);
  const body = sections.find((s) => s.index! > headingAt)![0];
  expect(body).toContain('<w:type w:val="nextPage"/>');
  expect(body).not.toContain('<w:titlePg');
  expect(footer(zip, body, 'default')).toMatch(PAGE);
  expect(xml).not.toMatch(/<w:pgNumType\b[^>]*w:start=/);
}

describe('numeração exibida somente após o sumário em todos os relatórios', () => {
  it('Draft Survey', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: {},
      variant: 'loading',
      logo: null,
      sheetImages: {},
      phasePhotos: {},
      acting: {},
    });
    expectNumberedAfterContents(docx, 's1');
  });

  it('MSC', async () => {
    const docx = await buildReportDocxMsc({
      data: {},
      logo: null,
      photos: {},
      timeLogRows: [],
    });
    expectNumberedAfterContents(docx, 's1');
  });

  it('BQS', async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      readFileSync(
        new URL(
          '../../../../tests/fixtures/planilhas/bqs/synthetic-v2.xlsx',
          import.meta.url,
        ),
      ) as never,
    );
    const spec = JSON.parse(
      readFileSync(
        new URL('../../../../tests/fixtures/specs/bqs.v2.json', import.meta.url),
        'utf8',
      ),
    ) as ReportSpec;
    const extracted = runExtraction(workbook, spec);
    const docx = await buildReportDocxBqs({
      templateVersion: 2,
      data: extracted.data,
      tables: extracted.tables,
      photos: {},
      timeLogRows: readBqsTimeLog(workbook, extracted.data),
    });
    expectNumberedAfterContents(docx, 'bqs_s1');
  });
});
