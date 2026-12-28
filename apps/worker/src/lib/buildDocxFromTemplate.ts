import { readFile } from 'node:fs/promises';
import { renderFromTemplate, type DocxInput } from '@naabsa/report-docx/draft';

export * from '@naabsa/report-docx/draft';

export async function buildReportDocxFromTemplate(input: DocxInput): Promise<Buffer> {
  const template = await readFile(new URL('../../../../templates/draft_survey.clean.docx', import.meta.url));
  return renderFromTemplate(input, template);
}
