import { readFile } from 'node:fs/promises';
import { renderBqs, bqsTemplateName, type DocxInputBqs } from '@naabsa/report-docx/bqs';

export * from '@naabsa/report-docx/bqs';

export async function buildReportDocxBqs(input: DocxInputBqs): Promise<Buffer> {
  const template = await readFile(new URL(`../../../../templates/${bqsTemplateName(input.templateVersion)}`, import.meta.url));
  return renderBqs(input, template);
}
