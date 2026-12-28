import { readFile } from 'node:fs/promises';
import { renderMsc, type DocxInputMsc } from '@naabsa/report-docx/msc';

export * from '@naabsa/report-docx/msc';

export async function buildReportDocxMsc(input: DocxInputMsc): Promise<Buffer> {
  const template = await readFile(new URL('../../../../templates/msc.clean.docx', import.meta.url));
  return renderMsc(input, template);
}
