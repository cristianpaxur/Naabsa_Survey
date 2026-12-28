export const DRAFT_SURVEY_SHEET_PHASES = [
  'initial',
  'intermediate',
  'final',
] as const;

export type DraftSurveySheetPhase = (typeof DRAFT_SURVEY_SHEET_PHASES)[number];

function spreadsheetKey(id: string, path: string | null | undefined): string | undefined {
  if (!path?.startsWith(id + '/')) return undefined;
  return /^spreadsheets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.xlsx$/.exec(path.slice(id.length + 1))?.[1];
}

export function isReportSpreadsheet(id: string, path: string | null | undefined): path is string {
  return path === `${id}/spreadsheet.xlsx` || spreadsheetKey(id, path) !== undefined;
}

export function draftSurveySheetImagePath(
  reportId: string,
  phase: DraftSurveySheetPhase,
  spreadsheetPath?: string | null,
): string {
  // Jobs demorados da planilha anterior só podem escrever no próprio cache.
  const key = spreadsheetKey(reportId, spreadsheetPath);
  if (key) return `${reportId}/sheets/${phase}-v2-${key}.png`;
  // Invalidate images generated before the header date and time fix.
  return `${reportId}/sheets/${phase}-v2.png`;
}
