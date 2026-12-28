/**
 * BQS v5 — fidelidade ao Word anotado do cliente.
 *
 * `templates/bqs.v5.model-text.json` é gerado por
 * `scripts/build_bqs_template_v5.py` a partir do Word do cliente (hash
 * conferido): texto fixo literal, trechos destacados trocados por campos.
 * Qualquer frase do template ou do documento gerado que se afaste desse texto
 * quebra este teste.
 */
import { readFile } from 'node:fs/promises';
import PizZip from 'pizzip';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { FieldValue } from '@naabsa/core';
import {
  bqsModelValues,
  buildReportDocxBqs,
  type DocxInputBqs,
} from './buildDocxBqs';

interface ModelText {
  source_sha256: string;
  paragraphs: string[];
  contacts: string[];
}

const root = new URL('../../../../', import.meta.url);
const modelText = async (): Promise<ModelText> =>
  JSON.parse(
    await readFile(new URL('templates/bqs.v5.model-text.json', root), 'utf8'),
  );

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/** Texto de cada parágrafo do Word, com tabulação e quebra de linha. */
function paragraphs(docx: Buffer): string[] {
  const xml = new PizZip(docx).file('word/document.xml')!.asText();
  const result: string[] = [];
  let current = '';
  for (const match of xml.matchAll(
    /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<\/w:p>/g,
  )) {
    if (match[0] === '</w:p>') {
      result.push(current);
      current = '';
    } else if (match[0] === '<w:tab/>') current += '\t';
    else if (match[0] === '<w:br/>') current += '\n';
    else current += match[1]!.replace(/&\w+;/g, (e) => ENTITIES[e] ?? e);
  }
  return result;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = (template: string) =>
  new RegExp(
    '^' +
      template
        .split(/(\{[a-z0-9_]+\})/)
        .map((part) => (/^\{[a-z0-9_]+\}$/.test(part) ? '(.+?)' : escape(part)))
        .join('') +
      '$',
  );

/** Cada parágrafo do modelo aparece, na mesma ordem, no documento. */
function expectInOrder(document: string[], expected: RegExp[]) {
  let position = 0;
  for (const regex of expected) {
    const found = document.findIndex((p, i) => i >= position && regex.test(p));
    expect(
      found,
      `parágrafo do modelo ausente: ${regex}`,
    ).toBeGreaterThanOrEqual(0);
    position = found + 1;
  }
}

const tank = (name: string, air: number): FieldValue[] => [
  name,
  'VLSFO',
  1.25,
  24,
  10,
  'Nil',
  0,
  10,
  0.9937,
  0.9716,
  9.9,
  air + 0.1,
  air,
];

/** Vistoria fictícia com a mesma forma da planilha BQS v4/v5. */
function input(data: Record<string, FieldValue> = {}): DocxInputBqs {
  return {
    templateVersion: 5,
    data: {
      report_reference: '329/2026',
      cover_vessel_name: 'ORION STAR',
      vessel_name: 'MV ORION STAR',
      vessel_flag: 'Marshall Islands',
      vessel_imo: '9461453',
      cover_port: 'Paranagua',
      report_date: '2026-11-14',
      client: 'Example Shipmanagement Co.',
      operator: 'John Operator',
      surveyor: 'Jane Surveyor',
      captain: 'Peter Master',
      cover_chief_engineer: 'Paul Engineer',
      supplier: 'Fuel Supplier',
      barge_inspector: 'Barge Inspector',
      cargo_operation: 'load',
      cargo: 'corn in bulk',
      cargo_port: 'Bandar Imam Khomeini, Iran',
      vessel_register_port: 'Majuro',
      vessel_call_sign: 'V7AA1',
      vessel_type: 'Bulk Carrier',
      vessel_delivered: '2011',
      vessel_loa: '228.99',
      arrival_date: '2026-11-13',
      arrival_start: '23:15',
      sounding_person: '3rd Eng',
      vessel_open_date: '2026-11-13',
      vessel_open_start: '23:20',
      vessel_open_end: '23:45',
      vessel_logbook: 848,
      cover_vessel_open_air: 854.231,
      vessel_open_air: 854.231,
      vessel_open_vac: 855.2,
      cover_logbook_difference: 6.231,
      cover_logbook_difference_pct: 0.7348,
      temperature_storage: 'Infrared thermometer',
      temperature_service: 'ECR Display',
      temperature_settling: 'ECR Display',
      temperature_overflow: 'Glass thermometer',
      engine_room_temperature: 34,
      sea_water_temperature: 24,
      bunker_reference_temperature: '15',
      specific_gravity: '0,9716',
      barge_open_date: '2026-11-14',
      barge_open_start: '01:30',
      barge_open_end: '01:50',
      barge_open_declared_air: 1096.279,
      barge_open_air: 1094.547,
      barge_open_vac: 1095.8,
      barge_open_difference_air: -1.732,
      barge_open_flowmeter: null,
      barge_flowmeter_calibration: '2026-05-25',
      barge_flowmeter_seal: '2358671',
      barge_thermometer: 'Glass / Mercury',
      barge_thermometer_seal: '12345678',
      barge_thermometer_calibration: '2026-05-26',
      bdn_density_15: 0.9278,
      bdn_density_20: 0.9245,
      vessel_close_date: '2026-11-14',
      vessel_close_start: '04:25',
      vessel_close_end: '04:30',
      vessel_close_air: 1254.364,
      vessel_close_vac: 1255.8,
      vessel_received: 400.133,
      barge_close_date: '2026-11-14',
      barge_close_start: '04:35',
      barge_close_end: '04:45',
      barge_close_declared_air: 695.727,
      barge_close_air: 694.699,
      barge_close_vac: 695.5,
      barge_close_difference_air: -1.028,
      barge_close_flowmeter: 0,
      bdn_quantity: 400.552,
      delivery_difference: -0.419,
      delivery_difference_pct: -0.1047,
      barge_delivered: 399.848,
      barge_declared_delivered: 400.552,
      barge_delivery_difference: -0.704,
      ...data,
    },
    tables: {
      vessel_open: [tank('FO 1P', 854.231)],
      vessel_close: [tank('FO 1P', 1254.364)],
      barge_open: [tank('1 BB', 1094.547)],
      barge_close: [tank('1 BB', 694.699)],
    },
    numberFormats: { barge_close_flowmeter: 2 },
    photos: {},
    timeLogRows: [],
  };
}

describe('BQS v5 — texto do Word anotado do cliente', () => {
  it('mantém capa, recuos, fonte e as quatro grades editáveis do exemplo do BQS', async () => {
    const docx = new PizZip(await buildReportDocxBqs(input()));
    const xml = docx.file('word/document.xml')!.asText();
    const all = xml.match(/<w:p\b[^>]*>.*?<\/w:p>/gs) ?? [];
    const paragraph = (label: string) => all.find(p => p.includes(label)) ?? '';
    expect(paragraph('>Bunker Quantity Survey</w:t>')).toContain('<w:sz w:val="56"');
    expect(paragraph('>“MV ')).toContain('<w:sz w:val="44"');
    expect(paragraph('PERSON / COMPANIES CONTACTED')).not.toContain('DEEAF6');
    expect(paragraph('>Contents</w:t>')).toContain('<w:jc w:val="center"');
    expect(paragraph('w:anchor="bqs_s1"')).toContain('<w:ind w:left="340"');
    expect(paragraph('w:anchor="bqs_s4_1"')).toContain('<w:ind w:left="1050"');
    expect(paragraph('w:name="bqs_s1"')).toContain('w:ascii="Tahoma"');
    expect(paragraph('Bunker Quantity Survey Report issued')).toContain('<w:keepNext');
    expect(paragraph('Bunker Delivery Note')).toContain('<w:keepNext');
    for (const anchor of ['bqs_s4_2', 'bqs_s4_6']) {
      const heading = paragraph(`w:name="${anchor}"`);
      expect(heading).toContain('<w:vertAlign w:val="superscript"');
      expect(heading.replace(/<[^>]+>/g, '')).toContain('Gross volume - m3');
    }
    expect(xml).not.toContain('Vessel photograph');
    const tanks = (xml.match(/<w:tbl\b[^>]*>.*?<\/w:tbl>/gs) ?? [])
      .filter(table => table.includes('Draft Fore:'));
    expect(tanks).toHaveLength(4);
    for (const table of tanks) {
      expect(table.match(/<w:gridCol\b/g)).toHaveLength(13);
      expect(table.match(/<w:tblHeader\b/g)).toHaveLength(3);
      expect(table).toContain('Trim Correction Applied:');
      expect(table).toContain('Free Water');
      expect(table).toContain('METRIC TONS');
      expect(table).toContain('TOTAL');
      for (const row of table.match(/<w:tr\b[^>]*>.*?<\/w:tr>/gs) ?? []) {
        const width = [...row.matchAll(/<w:tcW\b[^>]*w:w="(\d+)"/g)]
          .reduce((sum, m) => sum + Number(m[1]), 0);
        expect(width).toBe(10260);
      }
    }
  });

  it('usa a medida da capa e dos pares de fotos do cliente sem esticar o retrato', async () => {
    const photo = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: '#245865' },
    }).jpeg().toBuffer();
    const portrait = await sharp(photo).rotate(90).jpeg().toBuffer();
    const docx = new PizZip(await buildReportDocxBqs({
      ...input(), photos: { cover: [photo], vessel_tanks: [photo, photo, portrait], sampling: [photo] },
    }));
    const xml = docx.file('word/document.xml')!.asText();
    const dimensions = [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)]
      .map(([, width, height]) => [Number(width) / 9525, Number(height) / 9525]);
    expect(dimensions.slice(0, 3)).toEqual([[544, 408], [292, 219], [292, 219]]);
    const [width, height] = dimensions[3]!;
    expect(height).toBe(219);
    expect(Math.abs(width! - 219 * 3 / 4)).toBeLessThan(1);
    expect(dimensions[4]).toEqual([302, 227]);
    const gallery = xml.slice(xml.indexOf('w:name="bqs_s7"'), xml.indexOf('w:name="bqs_s8"'));
    expect(gallery.match(/<w:drawing>/g)).toHaveLength(4);
    expect(gallery).not.toContain('<w:tblHeader');
    expect(xml).toContain('<w:tblW w:w="8760" w:type="dxa"');
    expect(xml).toContain('<w:tblW w:w="9060" w:type="dxa"');
  });

  it('o template contém cada parágrafo do modelo, literal e na ordem', async () => {
    const model = await modelText();
    expect(model.source_sha256).toBe(
      '2d847bfea159fe4ea672c57a5e60d2f0d8987c6a126287193ed0557f3d2a9a87',
    );
    const template = paragraphs(
      await readFile(new URL('templates/bqs.v5.clean.docx', root)),
    );
    let position = 0;
    for (const paragraph of [...model.paragraphs]) {
      const found = template.findIndex(
        (p, i) => i >= position && p === paragraph,
      );
      expect(
        found,
        `parágrafo alterado no template: ${paragraph}`,
      ).toBeGreaterThanOrEqual(0);
      position = found + 1;
    }
    for (const line of model.contacts) expect(template).toContain(line);
  });

  it('o documento gerado segue o modelo e preenche todos os campos', async () => {
    const model = await modelText();
    const document = paragraphs(await buildReportDocxBqs(input()));
    expectInOrder(document, model.paragraphs.map(pattern));
    expect(document.join('\n')).not.toMatch(/[{}]/);
  });

  it('escreve o texto exatamente como o cliente, com os dados da planilha', async () => {
    const document = paragraphs(await buildReportDocxBqs(input()));
    for (const line of [
      'Ref: 329/2026',
      '“MV ORION STAR”',
      'Flag Marshall Islands – IMO 9461453',
      'at Paranagua Port/Brazil – November 14th, 2026',
      'The MV ORION STAR called Paranagua Port to load a cargo of corn in bulk bound to Bandar Imam Khomeini, Iran.',
      'Complying with the appointment service from Messrs. EXAMPLE SHIPMANAGEMENT CO., we attended to carry out Bunker Quantity Survey to ascertain the total quantity of fuel delivered.',
      'Flag\t:\tMarshall Islands',
      'LOA\t:\t228.99 m',
      'Master / Chief Engineer',
      'Peter Master / Paul Engineer',
      'Logbook (VLSFO).:    848.000 mt',
      'Difference (mt)....:  + 6.231 mt or + 0.735 %',
      'Storage tanks – Infrared thermometer',
      'Overflow tank – Glass thermometer',
      'Engine Room Temp: 34 º C / Sea Water Temp: 24 º C',
      'Storage tanks – Glass / Mercury / Number – 12345678 / Calibration – 26/05/2026',
      'BDN.......................: 400.552 mt',
      'Difference...............:     - 0.419 mt or - 0.105 %',
      'Bunker Quantity Survey Report issued by undersigned surveyor',
      'Bunker Delivery Note (BDN) issued by Petrobras',
      'Barge Tank Measurement (BTM) issued by Petrobras',
    ])
      expect(document).toContain(line);
    const text = document.join('\n');
    expect(text).toContain(
      'The undersigned surveyor boarded the vessel on November 13th at 23:15 h local time, prior to the arrival of the bunker barge.',
    );
    expect(text).toContain(
      'carried out by the 3rd Eng for each tank on November 13th from 23:20 h to 23:45 h local time.',
    );
    expect(text).toMatch(/Flowmeter readings[^\n]*: Out of order/);
    expect(text).toMatch(/Flowmeter readings[^\n]*: 0\.00/);
    expect(text).toMatch(/Calibration date[^\n]*: 25\/05\/2026/);
    expect(text).toMatch(/Difference…+:\s+- 1\.732 mt/);
    expect(text).toMatch(/Difference…+\.\.:\s+- 1\.028 mt/);
    expect(text).toContain(
      'on November 14th at 04:35 h at 04:45 h local time being the following figures disclosed:',
    );
  });

  it('não contém frases que não existem no modelo do cliente', async () => {
    const text = paragraphs(await buildReportDocxBqs(input())).join('\n');
    for (const invented of [
      'Cargo route',
      'Bunkering commenced',
      'The initial meeting was recorded',
      'final remarks',
      'Attachment references',
      'The vessel ',
      'delivered by',
      'were recorded on',
      'NAABSA opening figures',
      'Barge declared delivered',
    ])
      expect(text).not.toContain(invented);
  });

  it('indica ausências da barcaça sem inventar uma medida e mantém os zeros e códigos explícitos', async () => {
    const text = paragraphs(await buildReportDocxBqs(input({
      barge_close_fore: null, barge_close_aft: 0, temperature_overflow: null,
      barge_flowmeter_calibration: 'N/A', barge_thermometer_calibration: 'N/I',
      barge_thermometer_seal: null, barge_close_flowmeter: 0,
    }))).join('\n');
    expect(text).toContain('Overflow tank – Not reported');
    expect(text).toMatch(/Draft Fore:\s+Not reported\s+Draft Aft:\s+0\.00 m/);
    expect(text).toContain('Number – Not reported / Calibration – N/I');
    expect(text).toMatch(/Calibration date.*: N\/A/);
    expect(text).toMatch(/Flowmeter readings.*: 0\.00/);
    expect(text).not.toContain('Not reported m');
  });

  it('descarga usa "loaded in" e o nome com "MV" na planilha não duplica', async () => {
    const text = paragraphs(
      await buildReportDocxBqs(
        input({
          cargo_operation: 'discharge',
          cover_vessel_name: 'MV ORION STAR',
        }),
      ),
    ).join('\n');
    expect(text).toContain(
      'The MV ORION STAR called Paranagua Port to discharge a cargo of corn in bulk loaded in Bandar Imam Khomeini, Iran.',
    );
    expect(text).toContain('“MV ORION STAR”');
    expect(text).not.toContain('MV MV');
  });
});

describe('BQS v5 — formatos do modelo', () => {
  it.each([
    ['2026-05-01', 'May 1st'],
    ['2026-05-02', 'May 2nd'],
    ['2026-05-03', 'May 3rd'],
    ['2026-05-04', 'May 4th'],
    ['2026-05-11', 'May 11th'],
    ['2026-05-12', 'May 12th'],
    ['2026-05-13', 'May 13th'],
    ['2026-05-21', 'May 21st'],
    ['2026-05-22', 'May 22nd'],
    ['2026-05-23', 'May 23rd'],
    ['2026-05-31', 'May 31st'],
  ])('data %s vira "%s"', (iso, expected) => {
    expect(bqsModelValues(input({ arrival_date: iso })).arrival_date_long).toBe(
      expected,
    );
  });

  it('data da capa leva o ano; data ausente vira travessão', () => {
    const values = bqsModelValues(
      input({ report_date: '2026-05-11', vessel_close_date: null }),
    );
    expect(values.report_date_long).toBe('May 11th, 2026');
    expect(values.vessel_close_date_long).toBe('—');
  });

  it('diferenças levam o sinal separado; zero e ausência ficam sem sinal', () => {
    const values = bqsModelValues(
      input({
        cover_logbook_difference: 0.154,
        delivery_difference: -0.473,
        barge_open_difference_air: 0,
        barge_close_difference_air: -0.0001,
        delivery_difference_pct: null,
      }),
    );
    expect(values.cover_logbook_difference).toBe('+ 0.154');
    expect(values.delivery_difference).toBe('- 0.473');
    expect(values.barge_open_difference_air).toBe('0.000');
    expect(values.barge_close_difference_air).toBe('0.000');
    expect(values.delivery_difference_pct).toBe('—');
  });

  it('operação desconhecida não inventa rota; temperatura com formato do Excel é respeitada', () => {
    const values = bqsModelValues({
      ...input({ cargo_operation: null, engine_room_temperature: 34.5 }),
      numberFormats: { engine_room_temperature: 1 },
    });
    expect(values.cargo_direction).toBe('—');
    expect(values.cargo_preposition).toBe('—');
    expect(values).not.toHaveProperty('engine_room_temperature');
    expect(
      bqsModelValues(input({ sea_water_temperature: 24.25 }))
        .sea_water_temperature,
    ).toBe('24.25');
  });
});
