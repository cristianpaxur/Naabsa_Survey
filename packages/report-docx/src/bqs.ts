/** BQS adapter. All cell addresses live in the spec; Word owns the layout. */
import { pendingExtractionIssues } from '@naabsa/core/review-policy';
import type ExcelJS from 'exceljs';
import Docxtemplater from 'docxtemplater';
import ImageModule from 'docxtemplater-image-module-free';
import PizZip from 'pizzip';
import { fitReportCover } from './cover';
import { numberPagesAfterContents } from '@naabsa/core/docx-page-numbering';
import {
  addBqsPhotoBookmarks,
  BQS_PHOTO_SLOTS,
  type BqsPhotoSlot,
} from './bqsPhotoRegions';
export { BQS_PHOTO_SLOTS, type BqsPhotoSlot } from './bqsPhotoRegions';
import {
  BQS_TEN_TANKS,
  bqsUnreported,
  coerceField,
  normalizeRowLabel,
  normalizeWorksheetCell,
  validate,
  type ReportSpec,
  type Issue,
  type FieldValue,
  type NumberFormatMap,
} from '@naabsa/core';

export interface BqsTimeLogRow {
  event: string;
  date: string;
  start: string;
  end: string;
}
type BqsTemplateVersion = 1 | 2 | 3 | 4 | 5;

export function isBqsTemplateVersion(
  value: number,
): value is BqsTemplateVersion {
  return (
    value === 1 || value === 2 || value === 3 || value === 4 || value === 5
  );
}

export const bqsTemplateName = (version: BqsTemplateVersion = 1) =>
  version === 1 ? 'bqs.clean.docx' : `bqs.v${version}.clean.docx`;

// O mesmo Word com quatro traços das declarações substituídos por campos.
// Somente uma planilha de dez tanques reconhecida disponibiliza essas fontes na v3.
export function bqsTemplateForSource(version: BqsTemplateVersion, data: Record<string, FieldValue>): BqsTemplateVersion {
  return version === 3 && data[BQS_TEN_TANKS] === true ? 4 : version;
}

export interface DocxInputBqs {
  templateVersion?: BqsTemplateVersion;
  data: Record<string, FieldValue>;
  tables: Record<string, FieldValue[][]>;
  numberFormats?: NumberFormatMap;
  photos: Partial<Record<BqsPhotoSlot, Buffer[]>>;
  timeLogRows: BqsTimeLogRow[];
  tocPages?: Record<string, number>;
}
const BARGE_PHASES = ['open', 'close'] as const;
const DASH = '—';
const string = (value: unknown) =>
  value == null || value === '' ? DASH : String(value);
const num = (value: FieldValue | undefined, decimals = 3) =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : string(value);
const date = (value: FieldValue | undefined) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : string(value);
};
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const ordinal = (day: number) =>
  day % 10 === 1 && day !== 11
    ? 'st'
    : day % 10 === 2 && day !== 12
      ? 'nd'
      : day % 10 === 3 && day !== 13
        ? 'rd'
        : 'th';
/** Data por extenso, como no Word do cliente: "May 10th" ou "May 11th, 2026". */
const englishDate = (value: FieldValue | undefined, withYear: boolean) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  const month = match && MONTHS[Number(match[2]) - 1];
  if (!match || !month) return string(value);
  const day = Number(match[3]);
  return `${month} ${day}${ordinal(day)}${withYear ? `, ${match[1]}` : ''}`;
};
/** Diferença com o sinal separado, como no Word do cliente: "+ 0.154", "- 5.080". */
const signed = (value: FieldValue | undefined, decimals: number) => {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return string(value);
  const display = num(Math.abs(value), decimals);
  if (!/[1-9]/.test(display)) return display;
  return `${value > 0 ? '+' : '-'} ${display}`;
};

/** Extraction errors require an explicit correction; comparisons use current values. */
export function getBqsBlockingIssues(
  extractedIssues: Issue[],
  data: Record<string, FieldValue>,
  spec: ReportSpec,
  overrides: Record<string, FieldValue>,
): Issue[] {
  return [
    ...pendingExtractionIssues(extractedIssues, overrides),
    ...validate(data, spec, null),
  ].filter((i) => i.level === 'error');
}

/** Preserve the table's event order. Apply the same reviewed values used by prose. */
export function readBqsTimeLog(
  wb: ExcelJS.Workbook,
  data: Record<string, FieldValue>,
): BqsTimeLogRow[] {
  const ws = wb.getWorksheet('Time Log');
  if (!ws) throw new Error('BQS: aba Time Log ausente.');
  const mapped: Record<string, string> = {
    'Surveyor onboard': 'arrival',
    'Meeting between C/E and surveyor': 'meeting',
    'Initial Soundings/Ullage - Vessel': 'vessel_open',
    'Bunker Barge arrived': 'barge_arrival',
    'Initial Soundings/Ullage - Barge': 'barge_open',
    'Bunkering operation': 'bunkering',
    'Commenced Bunkering operation': 'bunkering',
    'Completed Bunkering Operation': 'bunkering_completed',
    'Final Soundings/Ullage - Barge': 'barge_close',
    'Final Soundings/Ullage - Vessel': 'vessel_close',
    'Surveyor off board': 'departure',
    'Surveyor embarked': 'arrival',
    'Meeting between Chief Engineer and Surveyor': 'meeting',
    'Initial soundings / Ullage - Vessel': 'vessel_open',
    'Initial soundings / Ullage - Barge': 'barge_open',
    'Final soundings / Ullage - Barge': 'barge_close',
    'Final soundings / Ullage - Vessel': 'vessel_close',
    'Surveyor disembarked': 'departure',
  };
  // Mesma regra do extrator: o rótulo não depende de maiúsculas ou espaços.
  const prefixes = new Map(
    Object.entries(mapped).map(([label, prefix]) => [
      normalizeRowLabel(label),
      prefix,
    ]),
  );
  const rows: BqsTimeLogRow[] = [];
  let reading = false;
  for (let r = 1; r <= Math.min(ws.rowCount, 200); r++) {
    const event = string(normalizeWorksheetCell(ws.getCell(r, 1))).trim();
    if (normalizeRowLabel(event) === 'operation') {
      reading = true;
      continue;
    }
    if (/^Stoppages\s*\/\s*Delays\s*:?$/i.test(event)) break;
    if (!reading || event === DASH) continue;
    const prefix = prefixes.get(normalizeRowLabel(event));
    const read = (col: number, kind: 'date' | 'time', suffix: string) => {
      const key = prefix && `${prefix}_${suffix}`;
      if (key && Object.hasOwn(data, key)) return data[key] ?? null;
      const result = coerceField(
        normalizeWorksheetCell(ws.getCell(r, col)),
        kind === 'date'
          ? {
              type: 'date',
              cell: `D${r}`,
              label: event,
              section: 'Time log',
              format: 'DD/MM/YYYY',
            }
          : {
              type: 'time',
              cell: `${col === 5 ? 'E' : 'F'}${r}`,
              label: event,
              section: 'Time log',
            },
        { date1904: Boolean(wb.properties.date1904) },
      );
      if (result.error) throw new Error(`BQS Time Log: ${result.error}`);
      return result.value;
    };
    rows.push({
      event,
      date: date(read(4, 'date', 'date')),
      start: string(read(5, 'time', 'start')),
      end: string(read(6, 'time', 'end')),
    });
  }
  if (!rows.length) throw new Error('BQS: Time Log sem eventos.');
  return rows;
}

function hasTankData(row: FieldValue[], version: BqsTemplateVersion): boolean {
  return row.some((value, column) => {
    if (value == null || value === '') return false;
    if (version >= 3) {
      return !(
        (column === 5 && value === 'Nil') ||
        (column === 6 && value === 0)
      );
    }
    return true;
  });
}

function openingLogbookPercent(
  data: Record<string, FieldValue>,
): number | null {
  const logbook = data.vessel_logbook;
  const difference = data.cover_logbook_difference;
  if (
    typeof logbook !== 'number' ||
    logbook === 0 ||
    typeof difference !== 'number'
  )
    return null;
  return (difference * 100) / logbook;
}

/** Independent reconciliation of cached results; no workbook recalculation or rounding early. */
export function auditBqsCalculations(
  input: Pick<DocxInputBqs, 'data' | 'tables' | 'templateVersion'>,
): string[] {
  const version = input.templateVersion ?? 1;
  const openingDifferenceField =
    version === 1 ? 'vessel_logbook_difference' : 'cover_logbook_difference';
  const issues: string[] = [];
  const number = (name: string) => {
    const value = input.data[name];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issues.push(`${name}: valor ausente ou inválido`);
      return null;
    }
    return value;
  };
  const eq = (
    name: string,
    actual: number | null,
    wanted: number | null,
    tolerance = 0.000001,
  ) => {
    if (
      actual != null &&
      wanted != null &&
      Math.abs(actual - wanted) > tolerance
    )
      issues.push(`${name}: total inconsistente`);
  };
  const values = Object.fromEntries(
    [
      'vessel_open_air',
      'vessel_close_air',
      'barge_open_air',
      'barge_close_air',
      'vessel_open_vac',
      'vessel_close_vac',
      'barge_open_vac',
      'barge_close_vac',
      'bdn_quantity',
      'vessel_received',
      'barge_delivered',
      'delivery_difference',
      'delivery_difference_pct',
      'vessel_logbook',
      openingDifferenceField,
      ...(version >= 2
        ? ['barge_declared_delivered', 'barge_delivery_difference']
        : []),
    ].map((name) => [name, number(name)]),
  );
  const difference = (a: string, b: string) =>
    values[a] != null && values[b] != null ? values[a]! - values[b]! : null;
  eq(
    'vessel_received',
    values.vessel_received!,
    difference('vessel_close_air', 'vessel_open_air'),
  );
  eq(
    'barge_delivered',
    values.barge_delivered!,
    difference('barge_open_air', 'barge_close_air'),
  );
  eq(
    'delivery_difference',
    values.delivery_difference!,
    difference('vessel_received', 'bdn_quantity'),
  );
  eq(
    openingDifferenceField,
    values[openingDifferenceField]!,
    version === 2
      ? difference('vessel_logbook', 'vessel_open_air')
      : difference('vessel_open_air', 'vessel_logbook'),
  );
  if (version >= 3) {
    eq(
      'cover_vessel_open_air',
      number('cover_vessel_open_air'),
      values.vessel_open_air!,
    );
    const expected = openingLogbookPercent(input.data);
    if (expected != null && input.data.cover_logbook_difference_pct != null)
      eq(
        'cover_logbook_difference_pct',
        number('cover_logbook_difference_pct'),
        expected,
      );
  }
  if (version >= 2)
    eq(
      'barge_delivery_difference',
      values.barge_delivery_difference!,
      difference('barge_delivered', 'barge_declared_delivered'),
    );
  if (version >= 4) {
    for (const phase of BARGE_PHASES) {
      const declared = input.data[`barge_${phase}_declared_air`];
      const differenceField = `barge_${phase}_difference_air`;
      const reported = input.data[differenceField];
      const measured = values[`barge_${phase}_air`];
      if (
        typeof declared === 'number' && typeof reported === 'number' && measured != null
      ) {
        eq(differenceField, reported, measured - declared);
      }
    }
  }
  const percentBase =
    version === 1 ? values.bdn_quantity : values.vessel_received;
  if (
    percentBase != null &&
    percentBase !== 0 &&
    values.delivery_difference != null
  )
    eq(
      'delivery_difference_pct',
      values.delivery_difference_pct!,
      (values.delivery_difference / percentBase) * 100,
    );
  for (const key of [
    'vessel_open',
    'vessel_close',
    'barge_open',
    'barge_close',
  ]) {
    const rows = input.tables[key];
    if (!rows?.length) {
      issues.push(`${key}: tabela ausente`);
      continue;
    }
    let total = 0;
    let totalVac = 0;
    for (const [i, row] of rows.entries()) {
      if (!hasTankData(row, version)) continue;
      if (version >= 3 && (row[0] == null || row[0] === '')) {
        issues.push(`${key}: linha ${i + 1} sem identificação de tanque`);
        continue;
      }
      for (const c of [3, 4, 6, 7, 8, 9, 10, 11, 12])
        if (typeof row[c] !== 'number' || !Number.isFinite(row[c]))
          issues.push(
            `${key}: linha ${i + 1}, coluna ${c + 1} sem valor numérico/cache`,
          );
      if (typeof row[12] === 'number') total += row[12];
      if (typeof row[11] === 'number') totalVac += row[11];
    }
    eq(`${key}_air`, values[`${key}_air`] ?? null, total);
    eq(`${key}_vac`, values[`${key}_vac`] ?? null, totalVac);
  }
  return [...new Set(issues)];
}

/**
 * Valores da v5 no formato do Word anotado do cliente. O texto em volta vem do
 * template (scripts/build_bqs_template_v5.py); aqui só se formata o dado.
 */
export function bqsModelValues(input: DocxInputBqs): Record<string, string> {
  const data = input.data;
  const formats = input.numberFormats ?? {};
  // Capa!C29 é função de C27: load → "bound to", discharge → "loaded in".
  const route =
    data.cargo_operation === 'load'
      ? (['bound', 'to'] as const)
      : data.cargo_operation === 'discharge'
        ? (['loaded', 'in'] as const)
        : ([DASH, DASH] as const);
  const values: Record<string, string> = {
    // O modelo escreve "MV" antes do nome; a célula pode já trazê-lo.
    cover_vessel_name_bare:
      string(data.cover_vessel_name)
        .replace(/^\s*(?:M\/V|M\.\s?V\.?|MV)\s+/i, '')
        .trim() || DASH,
    client_upper: string(data.client).toUpperCase(),
    cargo_direction: route[0],
    cargo_preposition: route[1],
    report_date_long: englishDate(data.report_date, true),
  };
  for (const prefix of [
    'arrival',
    'vessel_open',
    'barge_open',
    'vessel_close',
    'barge_close',
  ])
    values[`${prefix}_date_long`] = englishDate(
      data[`${prefix}_date`],
      false,
    );
  for (const name of [
    'cover_logbook_difference',
    'barge_open_difference_air',
    'barge_close_difference_air',
    'delivery_difference',
    'delivery_difference_pct',
  ])
    values[name] = signed(data[name], formats[name] ?? 3);
  const expected = openingLogbookPercent(data);
  const cached = data.cover_logbook_difference_pct;
  const percent =
    expected == null ? null : typeof cached === 'number' ? cached : expected;
  values.cover_logbook_percent =
    percent == null
      ? DASH
      : signed(percent, formats.cover_logbook_difference_pct ?? 3);
  // Capa!C53/C54 em formato Geral: o modelo mostra "38 ° C", não "38.000".
  for (const name of ['engine_room_temperature', 'sea_water_temperature']) {
    const value = data[name];
    if (typeof value === 'number' && formats[name] === undefined)
      values[name] = value.toLocaleString('en-US', {
        maximumFractionDigits: 2,
        useGrouping: false,
      });
  }
  return values;
}

export async function renderBqs(input: DocxInputBqs, template: Buffer): Promise<Buffer> {
  const version = input.templateVersion ?? 1;
  const tableIssues = auditBqsCalculations(input).filter((issue) =>
    /tabela ausente|sem valor numérico|sem identificação de tanque/.test(issue),
  );
  if (tableIssues.length) throw new Error(`BQS: ${tableIssues.join('; ')}`);
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input.data)) {
    const fallback = /density/.test(key)
      ? 4
      : /_(?:fore|aft|list)$/.test(key)
        ? 2
        : 3;
    values[key] = /_date$|calibration$/.test(key)
      ? date(value)
      : typeof value === 'number'
        ? num(value, input.numberFormats?.[key] ?? fallback)
        : string(value);
  }
  for (const name of [
    'vessel_logbook_difference',
    ...(version >= 3 ? ['cover_logbook_difference'] : []),
    'delivery_difference',
    'delivery_difference_pct',
  ]) {
    const raw = input.data[name];
    if (typeof raw === 'number' && raw > 0) values[name] = `+${values[name]}`;
  }
  if (version >= 3) {
    for (const field of ['barge_open_flowmeter', 'barge_close_flowmeter']) {
      const reading = input.data[field];
      values[field] =
        reading == null || reading === ''
          ? 'Out of order'
          : num(reading, input.numberFormats?.[field] ?? 1);
    }
    const port = string(input.data.cargo_port);
    const operation = input.data.cargo_operation;
    const preposition =
      operation === 'load'
        ? 'bound for '
        : operation === 'discharge'
          ? 'loaded in '
          : '';
    values.cargo_route = port === DASH ? DASH : preposition + port;
    const expected = openingLogbookPercent(input.data);
    const cached = input.data.cover_logbook_difference_pct;
    const percent =
      expected == null ? null : typeof cached === 'number' ? cached : expected;
    values.cover_logbook_percent = DASH;
    if (percent != null) {
      const display = num(
        percent,
        input.numberFormats?.cover_logbook_difference_pct ?? 3,
      );
      values.cover_logbook_percent = (percent > 0 ? '+' : '') + display + '%';
    }
  }
  if (version >= 5) {
    Object.assign(values, bqsModelValues(input));
    const unreported = bqsUnreported(input.data);
    for (const name of unreported) values[name] = 'Not reported';
    for (const phase of ['open', 'close']) {
      for (const side of ['fore', 'aft']) {
        const name = `barge_${phase}_${side}`;
        values[`${name}_display`] = unreported.includes(name) ? values[name] : `${values[name]} m`;
      }
    }
  }
  if (version >= 4) {
    for (const phase of BARGE_PHASES) {
      if (typeof input.data[`barge_${phase}_declared_air`] !== 'number') {
        values[`barge_${phase}_difference_air`] = DASH;
      }
    }
  }
  for (const key of [
    'vessel_open',
    'vessel_close',
    'barge_open',
    'barge_close',
  ]) {
    const rows = input.tables[key]!.filter((row) => hasTankData(row, version));
    values[`${key}_rows`] = rows.map((row) =>
      Object.fromEntries(
        row.map((v, i) => [
          `c${i}`,
          typeof v !== 'number'
            ? string(v)
            : num(
                v,
                [0].includes(i) ? 0 : i === 3 ? 1 : [8, 9].includes(i) ? 4 : 3,
              ),
        ]),
      ),
    );
    values[`${key}_gross`] = num(
      rows.reduce((sum, row) => sum + (row[7] as number), 0),
    );
    values[`${key}_standard`] = num(
      rows.reduce((sum, row) => sum + (row[10] as number), 0),
    );
  }
  // Density on rows with zero measured volume remains in the table but does not
  // imply that this fuel was physically present in an opening tank.
  values.vessel_densities = [
    ...new Set(
      input.tables
        .vessel_open!.filter((row) => typeof row[7] === 'number' && row[7] > 0)
        .map((row) => num(row[9], 4)),
    ),
  ].join(' / ');
  values.time_log = input.timeLogRows;
  for (const id of [
    's1',
    's2',
    's3',
    's4',
    's4_1',
    's4_2',
    's4_3',
    's4_4',
    's4_5',
    's4_6',
    's4_7',
    's4_8',
    's5',
    's5_1',
    's5_2',
    's6',
    's7',
    's7_1',
    's7_2',
    's7_3',
    's8',
    's8_1',
    's8_2',
  ])
    values[`toc_${id}`] = input.tocPages?.[`bqs_${id}`] ?? DASH;
  // Match the 5.66 × 4.25 in client photograph. Older versions retain
  // their own geometry. The v5 photo stays inside the frame even in portrait.
  const coverSize = version >= 5 ? [544, 408] as const
    : version === 1 ? [640, 385] as const : [540, 330] as const;
  const images = new Map<string, { buffer: Buffer; size: [number, number] }>();
  for (const slot of BQS_PHOTO_SLOTS) {
    const photos = input.photos[slot] ?? [];
    if (slot === 'cover' && photos.length > 1)
      throw new Error('BQS: capa aceita uma foto.');
    const [width, height] = slot === 'cover' ? coverSize
      : version < 5 ? [325, 245] as const
      : slot === 'sampling' ? [302, 227] as const : [292, 219] as const;
    const prepared = await Promise.all(
      photos.map(async (buffer, i) => {
        const { default: sharp } = await import('sharp');
        const source = sharp(buffer).rotate();
        if (version >= 5) source.resize({
          width: width * 2, height: height * 2, fit: 'inside', withoutEnlargement: true,
        });
        const { data: png, info: meta } = await source.png().toBuffer({ resolveWithObject: true });
        const scale = Math.min(width / meta.width, height / meta.height);
        const key = `${slot}_${i}`;
        images.set(key, {
          buffer: png,
          size: [
            Math.round(meta.width * scale),
            Math.round(meta.height * scale),
          ],
        });
        return { image: key };
      }),
    );
    values[`photos_${slot}`] =
      slot === 'cover'
        ? prepared
        : prepared
            .filter((_photo, i) => i % 2 === 0)
            .map((left, i) => ({
              ...left,
              right: prepared[2 * i + 1] ? [prepared[2 * i + 1]] : [],
            }));
  }
  const imageModule = new ImageModule({
    centered: false,
    fileType: 'docx',
    getImage: (key) => {
      const value = images.get(String(key));
      if (!value) throw new Error('BQS: imagem alocada ausente.');
      return value.buffer;
    },
    getSize: (_buffer, key) => images.get(String(key))!.size,
  });
  const rendered = new Docxtemplater(
    new PizZip(template),
    {
      modules: [imageModule],
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => DASH,
    },
  );
  rendered.render(values);
  addBqsPhotoBookmarks(rendered.getZip());
  fitReportCover(rendered.getZip());
  // Cover/Contents are counted but unnumbered; section 1 shows page 3.
  return numberPagesAfterContents(
    rendered.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }),
  );
}
