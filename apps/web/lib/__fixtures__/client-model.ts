/**
 * Dados completos para testes de Draft Survey e MSC: as planilhas reais das
 * fixtures, com os campos que elas deixam em branco e o modelo do cliente
 * imprime (a revisão os exige — `validateClientModelFields`).
 */
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { runExtraction, type FieldValue, type ReportSpec } from '@naabsa/core';
import draftSurveySpec from '../../../../tests/fixtures/specs/draft_survey.v1.json';
import mscSpec from '../../../../tests/fixtures/specs/msc.v1.json';

type Data = Record<string, FieldValue>;

async function extract(path: string, spec: unknown, variant: string | null): Promise<Data> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(
    fileURLToPath(new URL(`../../../../tests/fixtures/planilhas/${path}`, import.meta.url)),
  );
  return runExtraction(workbook, spec as ReportSpec, variant).data;
}

/** Draft Survey completo (com a fase intermediária da planilha real). */
export async function completeDraftSurveyData(): Promise<Data> {
  return {
    ...(await extract('draft_survey/draft_survey.real.v1.xlsx', draftSurveySpec, 'loading')),
    client: 'Langlois Enterprises Ltd',
    operator: 'Mr. Alex Mantzavinos',
  };
}

/** Draft Survey completo sem nada da fase intermediária. */
export async function completeDraftSurveyDataWithoutIntermediate(): Promise<Data> {
  return Object.fromEntries(
    Object.entries(await completeDraftSurveyData()).filter(
      ([name]) => !name.startsWith('intermediate_') && !name.startsWith('int_'),
    ),
  );
}

/** MSC completo. */
export async function completeMscData(): Promise<Data> {
  return {
    ...(await extract('msc/msc.real.v1.xlsx', mscSpec, null)),
    surveyed_by: '2nd Engineer',
  };
}
