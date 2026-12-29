/**
 * Pipeline de extração (PRD RF-06, RF-09). Lê a planilha guiado pelo spec:
 * localiza a aba → confere o fingerprint → lê os campos (common + by_variant) →
 * coage os tipos. Produz `{ data, issues }` com issues de nível `error` de
 * extração (aba/fingerprint/coerção). As validações de campo e cruzadas entram
 * no `validate.ts` (T-007), compostas em `runExtraction`.
 *
 * Recebe um `ExcelJS.Workbook` já carregado — o I/O (ler o arquivo do upload/
 * Storage) fica no chamador (app/worker), que faz
 * `new ExcelJS.Workbook().xlsx.load(buffer)`. Mantém o core desacoplado de
 * Buffer/Storage e 100% testável.
 */
import type ExcelJS from 'exceljs';
import {
  ATTENDANCE_DATE, LONG_LOG, datedAttendance, longLogOnly, mscMeasurementFields,
  fixedSludgeSources, anchorSludgeSources, restoreSludgeSources,
  needsMscMeasurements, restoreMscMeasurements,
} from './msc-measurements';
import { isDeliveryYear, deliveryYear } from './draft-delivery';
import { TWO_GRADES, recoverQuantities, remapMscQuantities, supportsMscQuantities, twoGradeLayout } from './msc-quantities';
import type {
  ReportSpec,
  FieldDef,
  Issue,
  ExtractionResult,
  FieldValue,
  Fingerprint,
  NumberFormatMap,
} from '../types';
import { excelPercentToPoints, inferExcelDisplayDecimals } from '../number-format';
import {
  DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD,
  draftSurveyIntermediateCargo,
  draftSurveyIntermediateCargoSource,
  hasDraftSurveyIntermediate,
  isDraftSurveyIntermediateField,
} from '../draft-survey-intermediate';
import { bqsCalibrationCode, hasBqsClientModel } from './bqs-model';
import { resolveFieldValue } from '../resolveFieldValue';
import { bargeFields, expandedBargeSpec, supportsBqsTenTanks, tenTankLayout, TEN_TANKS } from './bqs-v3-layout';
import { DRAFT_SURVEY_POSITIONS, draftPosition, partyFigure, vesselFigureNotInformed } from '../draft-survey-operation';
import {
  coerceField,
  isEmptyCell,
  isTimeValue,
  type RawCellValue,
} from './coerce';

// Keep the detected layout with the extracted values for review and rebuilding.
const LEGACY_LAYOUT_FIELD = '__legacy_layout';
const MSC_COMPACT = '__msc_compact';
const compactCells: Record<string, string> = {
  flowmeter_logbook_total: 'E30',
  flowmeter_total: 'E31',
  flowmeter_difference: 'E32',
  flowmeter_accuracy: 'E33',
};

function supportsCompactMsc(spec: ReportSpec): boolean {
  const field = spec.source.common.fields['flowmeter_total'];
  return spec.report_type === 'msc' && field?.sheet === 'LOG Audit' &&
    (field.cell === 'E37' || (field.cell === 'E42' && !!spec.source.legacy_layout));
}

// O quadro compacto tem um único total de flowmeter. D42 e D43 podem
// conter taxa e volume retido, nunca uma segunda medição do flowmeter.
function compactMscLayout(wb: ExcelJS.Workbook, spec: ReportSpec): boolean | 'invalid' {
  if (!supportsCompactMsc(spec)) return false;
  const label = (sheet: string, cell: string) =>
    normalizeRowLabel(wb.getWorksheet(sheet)?.getCell(cell).text ?? '');
  const log = (cell: string) => label('LOG Audit', cell);
  if (log('B30') !== 'per logbook' && log('B31') !== 'per flowmeter') return false;
  if (log('B30') !== 'per logbook' || log('B31') !== 'per flowmeter' ||
      log('B32') !== 'flowmeter discrepancy' ||
      !['flowmeter accourancy', 'flowmeter accuracy'].includes(log('B33')) ||
      log('B36') !== 'remarks:') return 'invalid';
  const matches = [36, 37, 39].filter(row =>
    label('Sludge', 'B' + row) === 'surveyor figures' &&
    label('Sludge', 'B' + (row + 4)) === 'difference btw logbook and flm' &&
    label('Sludge', 'B' + (row + 5)) === 'sludge rate production' &&
    label('Sludge', 'B' + (row + 6)) === 'sludge retained');
  return matches.length === 1 ? true : 'invalid';
}

const BQS_VESSEL_CLOSE_VAC = 'vessel_close_vac';

interface DraftSurveyPhaseTimeSource {
  mirror: string;
  sheet: string;
  cell: string;
}

// Mapeamento da migração 0020. Relatórios antigos mantêm o spec anterior.
const draftSurveyPhaseTimeSources = new Map<string, DraftSurveyPhaseTimeSource>(
  Object.entries({
    initial_start: { mirror: 'M7', sheet: 'Inicial', cell: 'G7' },
    initial_end: { mirror: 'N7', sheet: 'Inicial', cell: 'H7' },
    intermediate_start: { mirror: 'M8', sheet: 'Intermediario', cell: 'G5' },
    intermediate_end: { mirror: 'N8', sheet: 'Intermediario', cell: 'H5' },
    final_start: { mirror: 'M9', sheet: 'final', cell: 'G5' },
    final_end: { mirror: 'N9', sheet: 'final', cell: 'H5' },
  }),
);

export function extract(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
  variant: string | null,
): ExtractionResult {
  const issues: Issue[] = [];
  const data: Record<string, FieldValue> = {};
  const numberFormats: NumberFormatMap = {};

  // Aba do fingerprint: própria (v2) ou a aba única (v1).
  const fp = spec.source.fingerprint;
  const fpSheetName = sheetOf(fp.sheet, spec);
  if (!fpSheetName) {
    issues.push(sheetIssue('Spec sem aba para o fingerprint (defina sheet).'));
    return { data, numberFormats, tables: {}, issues };
  }
  const fpSheet = workbook.getWorksheet(fpSheetName);
  if (!fpSheet) {
    issues.push(sheetIssue(`Aba '${fpSheetName}' não encontrada na planilha.`));
    return { data, numberFormats, tables: {}, issues };
  }

  // Fingerprint (RF-09): confere o tipo da planilha.
  const fpRaw = normalizeCell(fpSheet.getCell(fp.cell).value);
  const fpStr = fpRaw === null ? '' : String(fpRaw).trim();
  if (fpStr !== fp.expect) {
    issues.push({
      field: '__fingerprint__',
      cell: fp.cell,
      level: 'error',
      origin: 'extraction',
      message: `Planilha incompatível: esperado '${fp.expect}' na célula ${fp.cell}, encontrado '${fpStr || '(vazio)'}'.`,
    });
    return { data, numberFormats, tables: {}, issues };
  }

  if (supportsBqsTenTanks(spec)) {
    const barge = workbook.getWorksheet('Barge');
    if (barge) {
      const layout = tenTankLayout(cell => normalizeWorksheetCell(barge.getCell(cell)));
      if (layout === 'ambiguous') {
        issues.push({
          field: '__fingerprint__', cell: 'B35', level: 'error', origin: 'extraction',
          message: 'Confira a aba Barge. Para dez tanques, são necessários AFTER RECEIVING em B35 e Total em F30 e F49.',
        });
        return { data, numberFormats, tables: {}, issues };
      }
      if (layout === 'expanded') {
        spec = expandedBargeSpec(spec);
        data[TEN_TANKS] = true;
      }
    }
  }
  const longLog = longLogOnly(workbook, spec);
  if (longLog === 'invalid') {
    issues.push({ field: '__fingerprint__', cell: 'B41', level: 'error', origin: 'extraction',
      message: 'Confira os rótulos de LOG Audit!B41:B44 e Sludge!B39:B45.' });
    return { data, numberFormats, tables: {}, issues };
  }
  if (longLog) data[LONG_LOG] = true;
  if (datedAttendance(workbook, spec)) data[ATTENDANCE_DATE] = true;
  const twoGrades = twoGradeLayout(workbook, spec);
  if (twoGrades === 'invalid') {
    issues.push({ field: '__fingerprint__', cell: 'E12', level: 'error', origin: 'extraction',
      message: 'Confira o quadro de quantidades e as referências de Qtt Sumary!E12 e E17 em Summary.' });
    return { data, numberFormats, tables: {}, issues };
  }
  if (twoGrades) data[TWO_GRADES] = true;
  const compact = compactMscLayout(workbook, spec);
  if (compact === 'invalid') {
    issues.push({
      field: '__fingerprint__', cell: 'B30', level: 'error', origin: 'extraction',
      message: 'Confira as linhas de consumo em LOG Audit e o quadro SURVEYOR FIGURES de Sludge.',
    });
    return { data, numberFormats, tables: {}, issues };
  }
  if (compact) data[MSC_COMPACT] = true;
  const legacyLayout = !!spec.source.legacy_layout && (compact ||
    spec.source.legacy_layout.fingerprints.every(
      (fingerprint) => matchesSheetLabel(workbook, spec, fingerprint),
    ));
  const layoutMismatch = legacyLayout
    ? undefined
    : spec.source.layout_fingerprints?.find(
        (fingerprint) => !matchesSheetLabel(workbook, spec, fingerprint),
      );
  if (layoutMismatch) {
    issues.push({
      field: '__fingerprint__',
      cell: layoutMismatch.cell,
      level: 'error',
      origin: 'extraction',
      message: `Planilha incompatível: esperado '${layoutMismatch.expect}' em ${sheetOf(layoutMismatch.sheet, spec)}!${layoutMismatch.cell}.`,
    });
    return { data, numberFormats, tables: {}, issues };
  }
  if (legacyLayout) data[LEGACY_LAYOUT_FIELD] = true;

  const cargo = readDraftSurveyIntermediateCargo(workbook, spec);
  if (cargo !== undefined) data[DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD] = cargo;
  const skipIntermediate = cargo !== undefined && !hasDraftSurveyIntermediate(data);
  const activeFields: [string, FieldDef][] = [];

  // Todas as abas necessárias devem existir (RF-08 multi-aba). Uma aba só pode
  // faltar quando todos os seus campos são opcionais e todas as tabelas nela
  // definidas também são opcionais — caso da fase Intermediate do Draft Survey.
  const needed = new Set<string>();
  for (const [name, field] of configuredFields(spec, variant, data)) {
    if (skipIntermediate && isDraftSurveyIntermediateField(name)) {
      data[name] = null;
      continue;
    }
    activeFields.push([name, field]);
    const s = sheetOf(field.sheet, spec);
    if (!s) {
      issues.push(sheetIssue(`Campo '${name}' sem aba (defina sheet).`));
    } else {
      needed.add(s);
    }
  }
  if (issues.length > 0) return { data, numberFormats, tables: {}, issues };
  const missing = [...needed].filter((s) => !workbook.getWorksheet(s));
  const optionalMissing = new Set(
    missing.filter((sheet) => isOptionalSheet(sheet, activeFields, spec)),
  );
  const blockingMissing = missing.filter(
    (sheet) => !optionalMissing.has(sheet),
  );
  if (blockingMissing.length > 0) {
    for (const s of blockingMissing) {
      issues.push(sheetIssue(`Aba '${s}' não encontrada na planilha.`));
    }
    return { data, numberFormats, tables: {}, issues };
  }

  const date1904 = Boolean(workbook.properties?.date1904);

  for (const [name, field] of activeFields) {
    const phaseSource = spec.report_type === 'draft_survey'
      ? draftSurveyPhaseTimeSources.get(name)
      : undefined;
    if (phaseSource && usesLegacyPhaseTime(field, phaseSource, spec)) {
      const time = readDraftSurveyPhaseTime(workbook, field, phaseSource);
      if (time !== null) {
        data[name] = time;
        continue;
      }
    }
    const sheet = sheetOf(field.sheet, spec) as string;
    const ws = workbook.getWorksheet(sheet);
    if (!ws) {
      // Campos de uma aba opcional ausente seguem o mesmo contrato de uma
      // célula vazia: ficam nulos e não impedem a montagem do documento.
      data[name] = null;
      continue;
    }
    const resolved = resolveSourceCell(ws, field);
    if (resolved.error) {
      data[name] = null;
      issues.push({
        field: name,
        cell: null,
        level: 'error',
        origin: 'extraction',
        message: resolved.error,
      });
      continue;
    }
    const cell = ws.getCell(resolved.address);
    const sourceValue = normalizeWorksheetCell(cell);
    const raw = spec.report_type === 'draft_survey' && isDeliveryYear(name, field)
      ? deliveryYear(sourceValue, date1904) : sourceValue;
    if (spec.report_type === 'draft_survey' && vesselFigureNotInformed(name, raw)) {
      data[name] = 'Not informed';
      continue;
    }
    if (hasBqsClientModel(spec) && field.type === 'date') {
      const code = bqsCalibrationCode(name, raw);
      if (code) {
        data[name] = code;
        continue;
      }
      // ExcelJS converte o cache textual desta fórmula em Invalid Date por
      // causa do formato mm-dd-yy. Só recuperamos a fórmula conhecida e a
      // célula da leitura final do MESMO layout (oito ou dez tanques).
      if (name === 'barge_flowmeter_calibration' && raw === null && cell.formula) {
        const reading = activeFields.find(([key]) => key === 'barge_close_flowmeter')?.[1];
        const formula = cell.formula.replace(/\$/g, '').toUpperCase();
        if (reading && reading.sheet === field.sheet &&
            formula === `IF(N(${reading.cell})=0,"N/A","")`) {
          const source = ws.getCell(reading.cell);
          if (source.value == null || normalizeWorksheetCell(source) === 0) {
            data[name] = 'N/A';
            continue;
          }
        }
      }
    }
    const position = spec.report_type === 'draft_survey' && name === 'berthing_side'
      ? draftPosition(raw) : null;
    const res = coerceField(position ?? raw, field, { date1904 });
    data[name] = res.value;
    if (field.type === 'number' && typeof res.value === 'number') {
      const decimals = inferExcelDisplayDecimals(cell.numFmt, res.value);
      if (decimals !== undefined) numberFormats[name] = decimals;
      if (field.excel_percentage && typeof raw === 'number') {
        data[name] = excelPercentToPoints(res.value, cell.numFmt);
      }
    }
    // A posição é validada com o terminal depois da extração e em cada edição.
    if (res.error !== undefined && !(spec.report_type === 'draft_survey' && name === 'berthing_side')) {
      issues.push({
        field: name,
        cell: resolved.address,
        level: 'error',
        origin: 'extraction',
        message: res.error,
      });
    }
  }

  // Tabelas range-based (v2) — erros não bloqueiam os campos já extraídos.
  const tableRanges = legacyLayout ? spec.source.legacy_layout?.table_ranges : undefined;
  const { tables, issues: tableIssues } = extractTables(
    workbook, spec, skipIntermediate, tableRanges,
  );
  return {
    data: recoverBqsVesselCloseVac(workbook, spec, data),
    numberFormats,
    tables,
    issues: [...issues, ...tableIssues],
  };
}

/** undefined indica spec sem fase intermediária. null indica O19 sem quantidade válida. */
export function readDraftSurveyIntermediateCargo(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
): number | null | undefined {
  const source = draftSurveyIntermediateCargoSource(spec);
  if (!source) return undefined;
  const cell = workbook.getWorksheet(source.sheet)?.getCell(source.cell);
  const cargo = cell ? normalizeWorksheetCell(cell) : null;
  return typeof cargo === 'number' && Number.isFinite(cargo) ? cargo : null;
}

function usesLegacyPhaseTime(
  field: FieldDef,
  source: DraftSurveyPhaseTimeSource,
  spec: ReportSpec,
): boolean {
  return field.type === 'time' && !field.row_anchor &&
    sheetOf(field.sheet, spec) === 'Capa' && field.cell === source.mirror;
}

function readDraftSurveyPhaseTime(
  workbook: ExcelJS.Workbook,
  field: FieldDef,
  source: DraftSurveyPhaseTimeSource,
): string | null {
  const cell = workbook.getWorksheet(source.sheet)?.getCell(source.cell);
  if (!cell) return null;
  const { value } = coerceField(normalizeWorksheetCell(cell), field);
  return isTimeValue(value) ? value : null;
}

function hasBqsVesselCloseVacSource(spec: ReportSpec): boolean {
  const field = spec.source.common.fields[BQS_VESSEL_CLOSE_VAC];
  return (
    spec.report_type === 'bqs' &&
    spec.version >= 3 &&
    field?.type === 'number' &&
    !field.row_anchor &&
    field.sheet === 'Vessel' &&
    field.cell === 'L78' &&
    spec.source.tables?.some(
      (table) => table.id === 'vessel_close' && table.sheet === 'Vessel' && table.range === 'A53:M77',
    ) === true
  );
}

function recoverBqsVesselCloseVac(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
  extracted: Record<string, FieldValue>,
): Record<string, FieldValue> {
  const savedTotal = extracted[BQS_VESSEL_CLOSE_VAC];
  if (typeof savedTotal !== 'number' || !hasBqsVesselCloseVacSource(spec))
    return extracted;

  const vessel = workbook.getWorksheet('Vessel');
  if (!vessel) return extracted;
  const totalCell = vessel.getCell('L78');
  const formula = totalCell.formula?.replace(/[\s$]/g, '').toUpperCase();
  if (
    formula !== 'SUM(L60:L77)' ||
    normalizeWorksheetCell(totalCell) !== savedTotal
  )
    return extracted;

  // Confirme o subtotal do modelo antes de incluir as linhas de tanque omitidas.
  let subtotal = 0;
  let total = 0;
  for (let row = 53; row <= 77; row++) {
    const value = normalizeWorksheetCell(vessel.getCell(`L${row}`));
    if (
      isEmptyCell(value) &&
      isEmptyCell(normalizeWorksheetCell(vessel.getCell(`A${row}`)))
    )
      continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) return extracted;
    total += value;
    if (row >= 60) subtotal += value;
  }
  if (
    !Number.isFinite(total) ||
    Math.abs(subtotal - savedTotal) > 0.000001 ||
    total === savedTotal
  )
    return extracted;

  return { ...extracted, [BQS_VESSEL_CLOSE_VAC]: total };
}

// A conversão antiga lia "24,158.9" como 24.1589. Só há risco no padrão
// inglês com um grupo de milhares e de um a três dígitos à esquerda da vírgula.
function possibleLegacyLightShip(value: FieldValue | undefined): value is number {
  return typeof value === 'number' && Math.abs(value) < 1000;
}

function recoverMscLightShip(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
  extracted: Record<string, FieldValue>,
): Record<string, FieldValue> {
  const saved = extracted.light_ship;
  if (!possibleLegacyLightShip(saved)) return extracted;
  const field = collectFields(spec, null).find(([name]) => name === 'light_ship')?.[1];
  if (field?.type !== 'number' || field.row_anchor) return extracted;
  const sheet = sheetOf(field.sheet, spec);
  const cell = sheet && workbook.getWorksheet(sheet)?.getCell(field.cell);
  const raw = cell && normalizeWorksheetCell(cell);
  if (typeof raw !== 'string') return extracted;
  const text = raw.replace(/\s/g, '');
  if (!/^[+-]?\d{1,3},\d{3}\.\d+$/.test(text) ||
      saved !== Number(text.replace('.', '').replace(',', '.'))) return extracted;
  const corrected = coerceField(text, field).value;
  return typeof corrected === 'number' ? { ...extracted, light_ship: corrected } : extracted;
}

export function needsReportSourceRecovery(
  spec: ReportSpec,
  variant: string | null,
  extracted: Record<string, FieldValue>,
): boolean {
  if (spec.report_type === 'msc') return possibleLegacyLightShip(extracted.light_ship) ||
    fixedSludgeSources(spec) || needsMscMeasurements(extracted) ||
    (supportsMscQuantities(spec) && !extracted[TWO_GRADES] &&
      (extracted.grade_2_surveyor === null || extracted.grade_3_surveyor === null)) ||
    (supportsCompactMsc(spec) && !extracted[MSC_COMPACT] && !extracted[LEGACY_LAYOUT_FIELD] &&
      extracted['flowmeter_total'] === null);
  if (spec.report_type === 'bqs')
    return (supportsBqsTenTanks(spec) && !extracted[TEN_TANKS]) || (
      typeof extracted[BQS_VESSEL_CLOSE_VAC] === 'number' &&
      hasBqsVesselCloseVacSource(spec)
    );
  if (spec.report_type !== 'draft_survey') return false;
  if (
    !Object.hasOwn(extracted, DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD) &&
    draftSurveyIntermediateCargoSource(spec)
  ) return true;
  return collectFields(spec, variant, extracted).some(([name, field]) => {
    if (isDeliveryYear(name, field) && (extracted.delivered == null || extracted.delivered === '')) return true;
    if ((name === 'berthing_side' || /^(int|fin)_fig_vessel$/.test(name)) && extracted[name] == null) return true;
    const source = draftSurveyPhaseTimeSources.get(name);
    return source !== undefined && usesLegacyPhaseTime(field, source, spec);
  });
}

/** Recupera os valores da planilha original antes de aplicar as correções do operador. */
export function recoverReportSourceData(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
  variant: string | null,
  extracted: Record<string, FieldValue>,
): Record<string, FieldValue> {
  if (spec.report_type === 'msc') {
    const recovered = recoverMscLightShip(workbook, spec, extracted);
    const latest = extract(workbook, spec, variant);
    if (latest.issues.some(i => ['__sheet__', '__fingerprint__'].includes(i.field))) return recovered;
    const fresh = latest.data;
    const data = restoreMscMeasurements(workbook, recovered, fresh);
    if (fixedSludgeSources(spec)) restoreSludgeSources(data, fresh);
    recoverQuantities(data, fresh);
    if (!fresh[MSC_COMPACT]) return data;
    data[MSC_COMPACT] = true;
    if (fresh[LEGACY_LAYOUT_FIELD]) data[LEGACY_LAYOUT_FIELD] = true;
    for (const name of [...Object.keys(compactCells), 'sludge_pumping_rate',
      'sludge_rate_surveyor', 'retained_after_discharge', 'sludge_difference_surveyor']) {
      if (Object.hasOwn(fresh, name)) data[name] = fresh[name] ?? null;
    }
    return data;
  }
  if (spec.report_type === 'bqs') {
    const recovered = recoverBqsVesselCloseVac(workbook, spec, extracted);
    if (!supportsBqsTenTanks(spec) || extracted[TEN_TANKS] === true) return recovered;
    const current = extract(workbook, spec, variant);
    if (current.data[TEN_TANKS] !== true || !current.tables.barge_close) return recovered;
    // Só as fontes deslocadas. As correções do usuário são aplicadas depois.
    const data = { ...recovered, [TEN_TANKS]: true } as Record<string, FieldValue>;
    for (const name of bargeFields) data[name] = current.data[name] ?? null;
    return data;
  }
  if (spec.report_type !== 'draft_survey') return extracted;
  const data = { ...extracted };
  if (!Object.hasOwn(data, DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD)) {
    const cargo = readDraftSurveyIntermediateCargo(workbook, spec);
    if (cargo !== undefined) data[DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD] = cargo;
  }
  for (const [name, field] of collectFields(spec, variant, data)) {
    if (isDeliveryYear(name, field) && (data[name] == null || data[name] === '')) {
      const cell = workbook.getWorksheet('Capa')?.getCell(field.cell);
      if (cell) {
        const raw = deliveryYear(normalizeWorksheetCell(cell), !!workbook.properties.date1904);
        const result = coerceField(raw, field).value;
        if (typeof result === 'number') data[name] = result;
      }
      continue;
    }
    if ((name === 'berthing_side' || /^(int|fin)_fig_vessel$/.test(name)) && data[name] == null) {
      const sheet = sheetOf(field.sheet, spec);
      const cell = sheet && workbook.getWorksheet(sheet)?.getCell(field.cell);
      if (cell) {
        const raw = normalizeWorksheetCell(cell);
        const position = name === 'berthing_side' && draftPosition(raw);
        if (position) data[name] = position;
        else if (vesselFigureNotInformed(name, raw)) data[name] = 'Not informed';
      }
    }
    const source = draftSurveyPhaseTimeSources.get(name);
    if (!source || field.type !== 'time' || field.row_anchor) continue;
    const matchesSource = sheetOf(field.sheet, spec) === source.sheet && field.cell === source.cell;
    if (!matchesSource && !usesLegacyPhaseTime(field, source, spec)) continue;
    const time = readDraftSurveyPhaseTime(workbook, field, source);
    if (time !== null) data[name] = time;
  }
  return data;
}

/**
 * Rótulo de linha comparável: ignora maiúsculas/minúsculas e espaços extras
 * (inclusive NBSP). "Meeting between Chief Engineer and surveyor" e
 * "Meeting  between Chief Engineer and Surveyor" localizam a mesma linha.
 */
export function normalizeRowLabel(label: string): string {
  return label.replace(/\s+/g, ' ').trim().toLowerCase();
}

function resolveSourceCell(
  ws: ExcelJS.Worksheet,
  field: FieldDef,
): { address: string; error?: string } {
  if (!field.row_anchor) return { address: field.cell };
  const anchor = field.row_anchor;
  const bounds = /^([A-Z]+)([1-9]\d*):\1([1-9]\d*)$/.exec(anchor.range);
  const valueColumn = /^([A-Z]+)\d+$/.exec(field.cell)?.[1];
  if (
    !bounds ||
    !valueColumn ||
    Number(bounds[3]) < Number(bounds[2]) ||
    Number(bounds[3]) - Number(bounds[2]) >= 100 ||
    Number(bounds[3]) > 1048576 ||
    !anchor.expect.trim() ||
    anchor.aliases?.some((label) => !label.trim())
  ) {
    return {
      address: field.cell,
      error: `Campo '${field.label}': busca de rótulo inválida.`,
    };
  }
  const rows: number[] = [];
  const labels = new Set(
    [anchor.expect, ...(anchor.aliases ?? [])].map(normalizeRowLabel),
  );
  for (let row = Number(bounds[2]); row <= Number(bounds[3]); row++) {
    const label = normalizeCell(ws.getCell(`${bounds[1]}${row}`).value);
    if (typeof label === 'string' && labels.has(normalizeRowLabel(label)))
      rows.push(row);
  }
  if (rows.length !== 1) {
    return {
      address: field.cell,
      error: `Campo '${field.label}': rótulo '${anchor.expect}' ${rows.length === 0 ? 'ausente' : 'duplicado'} em ${ws.name}!${anchor.range}. Confira a planilha antes de preencher a revisão.`,
    };
  }
  return { address: `${valueColumn}${rows[0]}` };
}

/** Aba efetiva de um item: a própria (v2) ou a aba única do spec (v1). */
function sheetOf(
  own: string | undefined,
  spec: ReportSpec,
): string | undefined {
  return own ?? spec.source.sheet;
}

function matchesSheetLabel(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
  fingerprint: Fingerprint,
): boolean {
  const sheet = sheetOf(fingerprint.sheet, spec);
  const worksheet = sheet ? workbook.getWorksheet(sheet) : undefined;
  const raw = worksheet
    ? normalizeWorksheetCell(worksheet.getCell(fingerprint.cell))
    : null;
  return typeof raw === 'string' && raw.trim() === fingerprint.expect;
}

function sheetIssue(message: string): Issue {
  return {
    field: '__sheet__',
    cell: null,
    level: 'error',
    origin: 'extraction',
    message,
  };
}

/**
 * Resolve a variante a partir da planilha quando o spec define
 * `source.variant_source` (v2). Lê a célula, mapeia o texto e devolve a variante;
 * valor fora do `map` vira um `Issue` de erro e variante `null` (RF-09 análogo).
 */
export function resolveVariant(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
): { variant: string | null; issue?: Issue } {
  const vs = spec.source.variant_source;
  if (!vs) return { variant: null };

  const ws = workbook.getWorksheet(vs.sheet);
  if (!ws) {
    return {
      variant: null,
      issue: sheetIssue(`Aba '${vs.sheet}' (variant_source) não encontrada.`),
    };
  }
  const raw = normalizeWorksheetCell(ws.getCell(vs.cell));
  const key = raw === null ? '' : String(raw).trim();
  const lookup = (label: string) =>
    Object.entries(vs.map).find(([name]) => name.trim().toLowerCase() === label)?.[1];
  const mapped = lookup(key.toLowerCase()) ??
    (spec.report_type === 'draft_survey' && key.toLowerCase() === 'discharging'
      ? lookup('discharge') : undefined);
  if (mapped === undefined) {
    return {
      variant: null,
      issue: {
        field: '__variant__',
        cell: vs.cell,
        level: 'error',
        origin: 'extraction',
        message: `Tipo de atendimento '${key || '(vazio)'}' na célula ${vs.cell} não reconhecido (esperado: ${Object.keys(vs.map).join(', ')}).`,
      },
    };
  }
  return { variant: mapped };
}

function configuredFields(
  spec: ReportSpec,
  variant: string | null,
  data?: Record<string, FieldValue>,
): [string, FieldDef][] {
  const legacyLayout = data?.[LEGACY_LAYOUT_FIELD] === true;
  const compact = data?.[MSC_COMPACT] === true;
  const twoGrades = data?.[TWO_GRADES] === true;
  const legacyFields = legacyLayout ? spec.source.legacy_layout?.fields : undefined;
  const fields = { ...spec.source.common.fields, ...legacyFields };
  if (fixedSludgeSources(spec)) anchorSludgeSources(fields);
  if (compact && supportsCompactMsc(spec)) {
    const difference = fields.sludge_difference_surveyor ?? fields.consumption_flowmeter_difference;
    if (difference?.sheet === 'Sludge' && difference.type === 'number') {
      fields.sludge_difference_surveyor = {
        ...difference, cell: 'D41',
        row_anchor: { range: 'B37:B52', expect: 'Difference btw logbook and FLM' },
      };
    }
    delete fields.flowmeter_surveyor_total;
    delete fields.consumption_flowmeter_difference;
    delete fields.consumption_flowmeter_percentage;
    for (const [name, cell] of Object.entries(compactCells)) {
      const field = fields[name];
      if (field?.sheet === 'LOG Audit') fields[name] = { ...field, cell };
    }
    for (const [name, expect] of Object.entries({
      sludge_pumping_rate: 'Sludge rate - Pumping - m3/h',
      sludge_rate_surveyor: 'Sludge Rate Production',
      retained_after_discharge: 'Sludge retained',
    })) {
      const field = spec.source.common.fields[name];
      if (field?.sheet !== 'Sludge') continue;
      const pumping = name === 'sludge_pumping_rate';
      fields[name] = {
        ...field, cell: pumping ? 'E53' : name === 'sludge_rate_surveyor' ? 'D42' : 'D43',
        row_anchor: { range: pumping ? 'B50:B56' : 'B37:B52', expect },
      };
    }
  }
  if (spec.report_type === 'msc') {
    mscMeasurementFields(fields, data?.[LONG_LOG] === true, data?.[ATTENDANCE_DATE] === true, legacyLayout || compact);
    if (twoGrades && supportsMscQuantities(spec)) remapMscQuantities(fields);
  }
  const entries = Object.entries(fields).filter(
    (entry): entry is [string, FieldDef] => entry[1] !== null,
  );
  if (variant !== null) {
    const block = spec.source.by_variant?.[variant];
    if (block) entries.push(...Object.entries(block.fields));
  }
  // Também vale para relatórios com a spec congelada antes do suporte ao fundeio.
  if (spec.report_type === 'draft_survey') {
    const position = entries.find(([name]) => name === 'berthing_side');
    if (position?.[1].type === 'enum') {
      position[1] = { ...position[1], label: 'Bordo ou fundeadouro', options: [...DRAFT_SURVEY_POSITIONS] };
    }
  }
  return entries;
}

/** Campos efetivos = common + by_variant[variant] (PRD §8). */
export function collectFields(
  spec: ReportSpec,
  variant: string | null,
  data?: Record<string, FieldValue>,
): [string, FieldDef][] {
  if (data?.[TEN_TANKS] === true) spec = expandedBargeSpec(spec);
  const entries = configuredFields(spec, variant, data);
  return spec.report_type === 'draft_survey' && data && !hasDraftSurveyIntermediate(data)
    ? entries.filter(([name]) => !isDraftSurveyIntermediateField(name))
    : entries;
}

/** Aplica overrides aos campos ativos e preserva a presença da fase da planilha. */
export function resolveReportData(
  spec: ReportSpec,
  variant: string | null,
  extracted: Record<string, FieldValue>,
  overrides: Record<string, FieldValue> = {},
): Record<string, FieldValue> {
  const data: Record<string, FieldValue> = {};
  for (const [name] of collectFields(spec, variant, extracted)) {
    data[name] = resolveFieldValue(name, overrides, extracted);
  }
  if (spec.source.legacy_layout && extracted[LEGACY_LAYOUT_FIELD] === true) {
    data[LEGACY_LAYOUT_FIELD] = true;
  }
  if (supportsCompactMsc(spec) && extracted[MSC_COMPACT] === true) data[MSC_COMPACT] = true;
  if (spec.report_type === 'msc') {
    for (const marker of [LONG_LOG, ATTENDANCE_DATE])
      if (extracted[marker] === true) data[marker] = true;
  }
  if (supportsMscQuantities(spec) && extracted[TWO_GRADES] === true) data[TWO_GRADES] = true;
  if (extracted[TEN_TANKS] === true && supportsBqsTenTanks(spec)) data[TEN_TANKS] = true;
  if (draftSurveyIntermediateCargoSource(spec)) {
    data[DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD] = draftSurveyIntermediateCargo(extracted);
  }
  return data;
}

/**
 * Uma aba ausente é tolerável quando não possui campo obrigatório e todas as
 * tabelas que a referenciam estão marcadas como opcionais no spec.
 */
function isOptionalSheet(
  sheet: string,
  fields: [string, FieldDef][],
  spec: ReportSpec,
): boolean {
  const fieldsOnSheet = fields.filter(
    ([, field]) => sheetOf(field.sheet, spec) === sheet,
  );
  const tablesOnSheet = (spec.source.tables ?? []).filter(
    (table) => table.sheet === sheet,
  );
  return (
    fieldsOnSheet.length > 0 &&
    fieldsOnSheet.every(([, field]) => field.required !== true) &&
    tablesOnSheet.every((table) => table.optional === true)
  );
}

// ── Extração de tabelas range-based (v2, CA-010) ───────────────────────────

/**
 * Lê `source.tables[]` do spec e devolve um mapa id → matriz de FieldValue.
 * Tabelas `optional` com todas as células nulas são omitidas silenciosamente.
 * Erros de aba/range usam field `__table__` (não bloqueante no pipeline).
 */
function extractTables(
  workbook: ExcelJS.Workbook,
  spec: ReportSpec,
  skipIntermediate: boolean,
  ranges?: Record<string, string>,
): { tables: Record<string, FieldValue[][]>; issues: Issue[] } {
  const tables: Record<string, FieldValue[][]> = {};
  const issues: Issue[] = [];

  for (const tableDef of spec.source.tables ?? []) {
    if (skipIntermediate && tableDef.phase === 'intermediate') continue;
    const ws = workbook.getWorksheet(tableDef.sheet);
    if (!ws) {
      if (!tableDef.optional) {
        issues.push({
          field: '__table__',
          cell: null,
          level: 'error',
          origin: 'extraction',
          message: `Tabela '${tableDef.id}': aba '${tableDef.sheet}' não encontrada.`,
        });
      }
      continue;
    }

    const range = ranges?.[tableDef.id] ?? tableDef.range;
    let bounds: ReturnType<typeof parseRange>;
    try {
      bounds = parseRange(range);
    } catch {
      issues.push({
        field: '__table__',
        cell: null,
        level: 'error',
        origin: 'extraction',
        message: `Tabela '${tableDef.id}': intervalo inválido '${range}'.`,
      });
      continue;
    }

    const { startCol, startRow, endCol, endRow } = bounds;
    const acting = spec.report_type === 'draft_survey' &&
      /^(?:int|fin)_figures_acting_as$/.test(tableDef.id) && startCol === 2 && endCol >= 10;
    // Algumas versões têm uma terceira parte logo após o intervalo da spec.
    // Não consumir a linha seguinte se for um rodapé ou outro bloco.
    const hasThird = acting && endRow === startRow + 2 &&
      /\bsurveyor\s*$/i.test(String(normalizeWorksheetCell(ws.getCell(endRow + 1, startCol)) ?? ''));
    const matrix: FieldValue[][] = [];

    for (let r = startRow; r <= endRow + Number(hasThird); r++) {
      const row: FieldValue[] = [];
      for (let c = startCol; c <= endCol; c++) {
        const raw = normalizeWorksheetCell(ws.getCell(r, c));
        row.push(rawToFieldValue(raw));
      }
      if (acting && r > startRow && row[0] && partyFigure(row[8]) === null) {
        issues.push({
          origin: 'extraction', level: 'warning', field: tableDef.id, cell: `J${r}`,
          message: `${tableDef.sheet}!J${r} sem quantidade válida. ${row[0]} será citado sem uma linha de tonelagem. Para incluir o peso, corrija a planilha e substitua o arquivo.`,
        });
      }
      matrix.push(row);
    }

    const isEmpty = matrix.every((row) => row.every((cell) => cell === null));
    if (isEmpty && tableDef.optional) continue;

    tables[tableDef.id] = matrix;
  }

  return { tables, issues };
}

/** Converte o valor cru de uma célula de tabela para FieldValue serializável. */
function rawToFieldValue(raw: RawCellValue): FieldValue {
  if (raw === null) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw;
  if (raw instanceof Date) {
    const y = raw.getUTCFullYear();
    const m = String(raw.getUTCMonth() + 1).padStart(2, '0');
    const d = String(raw.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

// ── Helpers de range A1 ──────────────────────────────────────────────────────

function colLetterToNum(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n;
}

function parseAddress(addr: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/i.exec(addr);
  if (!m) throw new Error(`Referência de célula inválida: ${addr}`);
  return { col: colLetterToNum(m[1]!), row: parseInt(m[2]!, 10) };
}

function parseRange(range: string): {
  startCol: number;
  startRow: number;
  endCol: number;
  endRow: number;
} {
  const parts = range.split(':');
  if (parts.length !== 2) throw new Error(`Intervalo inválido: ${range}`);
  const start = parseAddress(parts[0]!);
  const end = parseAddress(parts[1]!);
  return {
    startCol: start.col,
    startRow: start.row,
    endCol: end.col,
    endRow: end.row,
  };
}

/** ExcelJS omite resultados falsy em cell.value, mas preserva o cache em cell.result. */
export function normalizeWorksheetCell(cell: ExcelJS.Cell): RawCellValue {
  const value = cell.value;
  if (
    value &&
    typeof value === 'object' &&
    ('formula' in value || 'sharedFormula' in value)
  ) {
    return normalizeCell((cell.result ?? null) as ExcelJS.CellValue);
  }
  return normalizeCell(value);
}

/** Resolve o valor de uma célula do ExcelJS a um primitivo. */
export function normalizeCell(value: ExcelJS.CellValue): RawCellValue {
  if (value === null || value === undefined) return null;
  if (
    typeof value === 'number' ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (value instanceof Date) {
    // Fórmulas que o ExcelJS não avalia (ex.: dynamic-array LET) podem cachear
    // o resultado como Invalid Date. Tratamos como célula vazia — nunca como
    // "NaN-NaN-NaN". O dado real deve vir de uma célula-fonte avaliável.
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'object') {
    if ('result' in value) {
      return normalizeCell((value.result ?? null) as ExcelJS.CellValue);
    }
    if ('richText' in value) {
      return value.richText.map((rt) => rt.text).join('');
    }
    if ('text' in value) return String(value.text);
    // CellErrorValue (#REF!, #DIV/0!, …) → tratado como vazio.
  }
  return null;
}
