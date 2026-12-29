import 'server-only';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import {
  isReportSpreadsheet, readMscTimeLog, recoverReportSourceData, resolveReportData, reviewIssues, runExtraction,
  type FieldValue, type Issue, type NumberFormatMap, type ReportSpec,
} from '@naabsa/core';
import { createServiceClient } from './supabase/service';
import { groupBySectionOrdered, type EffectiveSection } from './effective-values';
import { fieldReviewCopy, markReviewCopy } from './word-review-copy';

export interface DraftSource {
  id: string;
  spreadsheet_path: string | null;
  variant: string | null;
  extracted_data: Record<string, FieldValue> | null;
  operator_overrides?: Record<string, FieldValue> | null;
  extracted_number_formats?: NumberFormatMap | null;
  operator_number_formats?: NumberFormatMap | null;
  extraction_issues?: Issue[] | null;
  report_specs: { spec: ReportSpec } | { spec: ReportSpec }[] | null;
}

async function readSource(row: DraftSource): Promise<ExcelJS.Workbook | null> {
  if (!isReportSpreadsheet(row.id, row.spreadsheet_path)) return null;
  try {
    const { data } = await createServiceClient().storage.from('reports').download(row.spreadsheet_path);
    if (!data) return null;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await data.arrayBuffer());
    return workbook;
  } catch {
    return null;
  }
}

// Apenas nomes internos selecionados por tipo e versão. Next standalone roda em apps/web.
const template = (name: string) => readFile(resolve(process.cwd(), '../../templates', name));

/** Montagem sob demanda a partir da revisão salva, sem fila, aprovação ou escrita no Storage.
 * Não depende de edição on-line, conversão, imagens das planilhas ou classificação de fotos. */
export async function buildWordDraft(row: DraftSource): Promise<{
  docx: Buffer; kind: 'draft' | 'fields';
}> {
  const spec = (Array.isArray(row.report_specs) ? row.report_specs[0] : row.report_specs)?.spec;
  const extracted = row.extracted_data ?? {};
  const overrides = row.operator_overrides ?? {};
  const { variant } = row;
  let issues: Issue[] = [];
  let sections: EffectiveSection[] | undefined;
  try {
    if (!spec) throw new Error('Modelo indisponível.');
    const workbook = await readSource(row);
    const current = workbook ? runExtraction(workbook, spec, variant) : null;
    const source = workbook
      ? recoverReportSourceData(workbook, spec, variant, spec.report_type === 'bqs' && row.extracted_data
          ? extracted : { ...current?.data, ...extracted })
      : extracted;
    const data = resolveReportData(spec, variant, source, overrides);
    issues = reviewIssues(data, spec, variant, current?.issues ?? row.extraction_issues, overrides);
    if (!workbook) issues.push({
      level: 'warning', origin: 'extraction', field: '__sheet__', cell: null,
      message: 'Planilha indisponível. Confira os dados salvos e complete as tabelas do relatório.',
    });
    sections = groupBySectionOrdered(spec, variant, source, overrides,
      { ...current?.numberFormats, ...row.extracted_number_formats,
        ...(data.__msc_two_grades || data.__msc_long_log ? current?.numberFormats : {}) },
      row.operator_number_formats ?? {});
    const numberFormats: NumberFormatMap = {};
    for (const section of sections)
      for (const field of section.fields)
        if (field.displayDecimals !== undefined) numberFormats[field.name] = field.displayDecimals;

    const tables = current?.tables ?? {};
    let body: Buffer;
    if (spec.report_type === 'msc') {
      const { renderMsc } = await import('@naabsa/report-docx/msc');
      body = await renderMsc({
        data, numberFormats, logo: null, photos: {},
        timeLogRows: workbook ? readMscTimeLog(workbook).rows : [],
      }, await template('msc.clean.docx'));
    } else if (spec.report_type === 'draft_survey' && (variant === 'loading' || variant === 'discharge')) {
      const { renderFromTemplate } = await import('@naabsa/report-docx/draft');
      const acting = (key: string) => (tables[key] ?? []).map(r => r.map(c => String(c ?? '')));
      body = await renderFromTemplate({
        variant, data, numberFormats, logo: null, sheetImages: {}, phasePhotos: {},
        acting: { intermediate: acting('int_figures_acting_as'), final: acting('fin_figures_acting_as') },
      }, await template('draft_survey.clean.docx'));
    } else if (spec.report_type === 'bqs' && workbook) {
      const { renderBqs, bqsTemplateForSource, bqsTemplateName, isBqsTemplateVersion, readBqsTimeLog } = await import('@naabsa/report-docx/bqs');
      if (!isBqsTemplateVersion(spec.version)) throw new Error('Modelo BQS incompatível.');
      const templateVersion = bqsTemplateForSource(spec.version, data);
      body = await renderBqs({
        templateVersion, data, numberFormats, photos: {}, tables,
        timeLogRows: readBqsTimeLog(workbook, data),
      }, await template(bqsTemplateName(templateVersion)));
    } else {
      throw new Error('Versão ou planilha incompatível.');
    }
    return { docx: markReviewCopy(body, issues), kind: 'draft' };
  } catch (error) {
    // Não registrar entradas da planilha, mensagens do motor ou dados do relatório.
    console.warn('[word] Ficha de revisão solicitada', spec?.report_type, error instanceof Error ? error.name : 'erro');
    return { docx: fieldReviewCopy(extracted, overrides, issues, sections), kind: 'fields' };
  }
}
