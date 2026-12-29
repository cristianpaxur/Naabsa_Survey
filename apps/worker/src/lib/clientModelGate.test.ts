/**
 * Trava antes do editor (Draft Survey, MSC e BQS v5): o Word só chega ao
 * Collabora se conferir com o modelo anotado do cliente — sem dado ausente,
 * sem texto fixo faltando, sem resto de template.
 *
 * A garantia principal: a revisão dos dados (core, `validateClientModelFields`)
 * e a trava sobre o Word montado concordam campo a campo nas planilhas reais.
 * Dado que passa na revisão gera documento que passa na trava; dado que a
 * trava recusaria já é barrado na revisão, com a célula de origem.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import {
  bqsClientModelConditions,
  collectFields,
  resolveReportData,
  runExtraction,
  validate,
  validateSpec,
  type FieldValue,
  type ReportSpec,
} from '@naabsa/core';
import { buildReportDocxFromTemplate, draftSurveyModelConditions } from './buildDocxFromTemplate';
import { buildReportDocxMsc, mscModelConditions } from './buildDocxMsc';
import { buildReportDocxBqs, readBqsTimeLog } from './buildDocxBqs';
import type { DocxInput } from './buildDocx';
import {
  assertClientModelDocument,
  ClientModelGateError,
  clientModelDefects,
  clientModelFor,
  loadClientModel,
} from './clientModelGate';
import { documentDefects, documentParagraphs, type DocumentParagraph, type ModelText } from './modelTextFidelity';

/**
 * Prova por mutação: com `template.mutate` ligado, o builder do BQS lê o
 * `bqs.v5.clean.docx` com uma frase fixa do cliente alterada.
 */
const template = vi.hoisted(() => ({ mutate: null as null | [string, string] }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const PizZip = (await import('pizzip')).default;
  const readFile = (async (...args: Parameters<typeof fs.readFile>) => {
    const content = await fs.readFile(...args);
    if (!template.mutate || !String(args[0]).endsWith('templates/bqs.v5.clean.docx')) return content;
    const zip = new PizZip(content as Buffer);
    const xml = zip.file('word/document.xml')!.asText();
    const [from, to] = template.mutate;
    if (!xml.includes(from)) throw new Error(`frase ausente do template: ${from}`);
    zip.file('word/document.xml', xml.replace(from, to));
    return zip.generate({ type: 'nodebuffer' });
  }) as typeof fs.readFile;
  return { ...fs, readFile, default: { ...fs, readFile } };
});

const root = new URL('../../../../', import.meta.url);
type Type = 'draft_survey' | 'msc' | 'bqs';
type Data = Record<string, FieldValue>;

const FIXTURE: Record<Type, string> = {
  draft_survey: 'tests/fixtures/planilhas/draft_survey/draft_survey.real.v1.xlsx',
  msc: 'tests/fixtures/planilhas/msc/msc.real.v1.xlsx',
  // Amostra real do cliente, anonimizada (scripts/build_bqs_real_fixture.mjs).
  bqs: 'tests/fixtures/planilhas/bqs/bqs.real.v4.xlsx',
};
const SPEC: Record<Type, string> = {
  draft_survey: 'draft_survey.v1',
  msc: 'msc.v1',
  // A v5 lê a planilha como a v4; só o Word segue o modelo do cliente.
  bqs: 'bqs.v5',
};
/** Dados que as planilhas de exemplo deixam em branco e o modelo imprime. */
const COMPLETE: Record<Type, Data> = {
  draft_survey: { client: 'Langlois Enterprises Ltd', operator: 'Mr. Alex Mantzavinos' },
  msc: { surveyed_by: '2nd Engineer' },
  bqs: {
    client: 'Example Shipmanagement Co.',
    operator: 'John Operator',
    barge_flowmeter_calibration: '2026-05-25',
    barge_thermometer_seal: '12345678',
    barge_thermometer_calibration: '2026-05-26',
  },
};

const fixtures = new Map<
  string,
  Promise<{ spec: ReportSpec; workbook: ExcelJS.Workbook; extraction: ReturnType<typeof runExtraction> }>
>();
function fixture(type: Type, variant: string | null) {
  const key = `${type}:${variant}`;
  if (!fixtures.has(key))
    fixtures.set(
      key,
      (async () => {
        const parsed = validateSpec(
          JSON.parse(await readFile(new URL(`tests/fixtures/specs/${SPEC[type]}.json`, root), 'utf8')),
        );
        if (!parsed.valid) throw new Error(`spec ${SPEC[type]} inválido`);
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.readFile(fileURLToPath(new URL(FIXTURE[type], root)));
        return { spec: parsed.spec, workbook, extraction: runExtraction(workbook, parsed.spec, variant) };
      })(),
    );
  return fixtures.get(key)!;
}

/** O job mede as páginas no LibreOffice; aqui todo item do sumário tem página. */
const anyPage = new Proxy({} as Record<string, number>, { get: () => 3 });

const strings = (matrix: FieldValue[][] | undefined): string[][] =>
  (matrix ?? []).map((row) => row.map((cell) => (cell == null ? '' : String(cell))));

/** Monta o Word como o job e devolve o que a trava acusaria. */
async function report(type: Type, variant: string | null, changes: Data = {}) {
  const { spec, workbook, extraction } = await fixture(type, variant);
  const data = resolveReportData(spec, variant, { ...extraction.data, ...changes }, {});
  const build = async (values: Data) => {
    if (type === 'bqs') {
      const docx = await buildReportDocxBqs({
        templateVersion: 5,
        data: values,
        tables: extraction.tables,
        numberFormats: extraction.numberFormats,
        photos: {},
        timeLogRows: readBqsTimeLog(workbook, values),
        tocPages: anyPage,
      });
      return { docx, conditions: bqsClientModelConditions(values) };
    }
    if (type === 'msc') {
      const docx = await buildReportDocxMsc({
        data: values,
        numberFormats: extraction.numberFormats,
        logo: null,
        photos: {},
        timeLogRows: [],
      });
      return { docx, conditions: mscModelConditions(values) };
    }
    const input: DocxInput = {
      data: values,
      numberFormats: extraction.numberFormats,
      variant: variant as DocxInput['variant'],
      logo: null,
      sheetImages: {},
      phasePhotos: {},
      acting: {
        intermediate: strings(extraction.tables['int_figures_acting_as']),
        final: strings(extraction.tables['fin_figures_acting_as']),
      },
    };
    return {
      docx: await buildReportDocxFromTemplate(input),
      conditions: draftSurveyModelConditions(input),
    };
  };
  const blocking = (values: Data) =>
    validate(values, spec, variant).filter((issue) => issue.level === 'error');
  return { spec, data, build, blocking };
}

const defectCount = (defects: ReturnType<typeof clientModelDefects>) =>
  defects.missingData.length + defects.missingText.length + defects.leftovers.length;

/**
 * Remove um campo por vez: a revisão bloqueia exatamente quando a trava
 * recusaria o Word. Devolve as divergências.
 */
async function disagreements(
  type: Type,
  variant: string | null,
  changes: Data,
  only: RegExp = /./,
) {
  const { spec, data, build, blocking } = await report(type, variant, changes);
  const found: string[] = [];
  for (const [name] of collectFields(spec, variant, data)) {
    if (!only.test(name) || data[name] == null || data[name] === '') continue;
    const without = { ...data, [name]: null };
    const review = blocking(without).some((issue) => issue.field === name);
    const { docx, conditions } = await build(without);
    const gate = defectCount(clientModelDefects(docx, type, conditions)) > 0;
    if (review !== gate)
      found.push(`${name}: revisão ${review ? 'bloqueia' : 'passa'}, trava ${gate ? 'recusa' : 'aceita'}`);
  }
  return found;
}

const paragraphs = (...texts: string[]): DocumentParagraph[] =>
  texts.map((text) => ({ text, toc: false }));

describe('documentDefects — regras da trava', () => {
  const model: ModelText = {
    source_sha256: 'x',
    empty_slots: 'error',
    tolerated: [{ pattern: ' on \\w+ \\d+ \\(local time\\)', replacement: ' local time', reason: 'teste' }],
    manual_regions: [{ when: 'extra', reason: 'teste' }],
    paragraphs: [
      { source: 1, text: 'Client' },
      { source: 2, text: 'Vessel {*} arrived at {*} local time.' },
      { source: 3, text: 'Parties{*} and master.', optional_slots: [0] },
      { source: 4, text: 'Sludge: {*} m3', blank_unless: 'sludge' },
      { source: 5, text: 'Extra', when: 'extra' },
      { source: 6, text: 'Figures…: {*} MT' },
      { source: 7, text: 'Closing text.' },
    ],
  };
  const complete = [
    'Client',
    'ACME',
    'Vessel HG ANTWERP arrived at 10:00 local time.',
    'Parties and master.',
    'Sludge: 1.5 m3',
    'Figures……: 12,000.000 MT',
    'Closing text.',
  ];

  it('documento completo passa', () => {
    expect(documentDefects(paragraphs(...complete), model, new Set(['sludge']))).toEqual({
      missingData: [],
      missingText: [],
      leftovers: [],
    });
  });

  it('acusa "—" com o rótulo anterior e {*} vazio fora dos opcionais', () => {
    const document = [...complete];
    document[1] = '—';
    document[2] = 'Vessel arrived at 10:00 local time.';
    const defects = documentDefects(paragraphs(...document), model, new Set(['sludge']));
    expect(defects.missingData).toEqual(['Client: —', 'Client: Vessel arrived at 10:00 local time.']);
  });

  it('distingue o travessão em nomes de um campo de dados ausente', () => {
    const doc = [...complete];
    doc[1] = 'ACME — Brasil';
    doc[2] = 'Vessel São Luís — ação arrived at 10:00 local time.';
    expect(documentDefects(paragraphs(...doc), model, new Set(['sludge'])).missingData).toEqual([]);
    doc[2] = 'Vessel — arrived at 10:00 local time.';
    expect(documentDefects(paragraphs(...doc), model, new Set(['sludge'])).missingData).toEqual([doc[2]]);
  });

  it('não perde um marcador antes de campos consecutivos de carga e rota', () => {
    const line = 'a cargo of — bound to Salvador.';
    expect(documentDefects(paragraphs(line), {
      source_sha256: 'x', empty_slots: 'ignore',
      paragraphs: [{ source: 1, text: 'a cargo of {*} {*} {*} {*}.' }],
    }, new Set()).missingData).toEqual([line]);
  });

  it('linha sem o dado e a unidade é dado ausente; frase alterada é texto ausente', () => {
    const document = [...complete];
    document[5] = 'Figures……:';
    document[6] = 'Closing words.';
    const defects = documentDefects(paragraphs(...document), model, new Set(['sludge']));
    expect(defects.missingData).toEqual(['Figures…:']);
    expect(defects.missingText).toEqual(['#7: Closing text.']);
  });

  it('aceita a variação registrada (fim no dia seguinte)', () => {
    const document = [...complete];
    document[2] = 'Vessel HG ANTWERP arrived at 01:30 on December 10 (local time).';
    expect(documentDefects(paragraphs(...document), model, new Set(['sludge'])).missingText).toEqual([]);
  });

  it('"—" só passa onde o modelo permite: sem sludge e na região manual', () => {
    const document = [...complete];
    document[4] = 'Sludge: — m3';
    expect(documentDefects(paragraphs(...document), model, new Set(['sludge'])).missingData).toEqual([
      'Sludge: — m3',
    ]);
    expect(documentDefects(paragraphs(...document), model, new Set()).missingData).toEqual([]);
    const withExtra = [...complete.slice(0, 5), 'Extra', '—', ...complete.slice(5)];
    expect(
      documentDefects(paragraphs(...withExtra), model, new Set(['sludge', 'extra'])).missingData,
    ).toEqual([]);
  });

  it('acusa restos de template, valores inválidos e anotações do cliente', () => {
    const document = [...complete, '{vessel_name}', 'Total NaN MT', 'Capa C7'];
    expect(documentDefects(paragraphs(...document), model, new Set(['sludge'])).leftovers).toEqual([
      'campo de template não preenchido: «{vessel_name}» em «{vessel_name}»',
      'valor inválido: «NaN» em «Total NaN MT»',
      'anotação do Word do cliente: «Capa C7» em «Capa C7»',
    ]);
  });
});

describe('Draft Survey — trava com a planilha real', () => {
  it('aceita Not informed só quando a própria planilha o declara para o navio', async () => {
    const { data, build, blocking } = await report('draft_survey', 'loading', {
      ...COMPLETE.draft_survey, fin_fig_vessel: 'Not informed', int_fig_vessel: 'Not informed',
    });
    expect(blocking(data)).toEqual([]);
    const { docx, conditions } = await build(data);
    const lines = documentParagraphs(docx).map(p => p.text).filter(t => /Vessel.s figures.*Not informed/.test(t));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join(' ')).not.toContain('Not informed MT');
    assertClientModelDocument(docx, 'draft_survey', conditions);
    expect(clientModelDefects(docx, 'draft_survey', conditions.filter(c => !c.includes('not_informed'))).missingText.length).toBeGreaterThan(0);
  });

  it('a planilha de exemplo sem cliente e operador para na revisão e na trava', async () => {
    const { data, build, blocking } = await report('draft_survey', 'loading');
    expect(blocking(data).map((issue) => issue.field)).toEqual(['client', 'operator']);
    expect(blocking(data)[0]!.message).toContain('Capa!');
    const { docx, conditions } = await build(data);
    const error = (() => {
      try {
        assertClientModelDocument(docx, 'draft_survey', conditions);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ClientModelGateError);
    expect((error as Error).message).toContain('Client: —');
    expect((error as Error).message).toContain('Messrs. —');
  });

  it.each([
    ['carga', 'loading', {}],
    ['descarga', 'discharge', {}],
    ['sem fase intermediária', 'loading', { intermediate_cargo_quantity: null }],
    ['fim depois da meia-noite', 'loading', { final_start: '22:00', final_end: '01:30' }],
  ] as const)('completa (%s), passa na revisão e na trava', async (_name, variant, changes) => {
    const { data, build, blocking } = await report('draft_survey', variant, {
      ...COMPLETE.draft_survey,
      ...changes,
    });
    expect(blocking(data)).toEqual([]);
    const { docx, conditions } = await build(data);
    expect(() => assertClientModelDocument(docx, 'draft_survey', conditions)).not.toThrow();
  });

  it('revisão e trava concordam campo a campo', { timeout: 300_000 }, async () => {
    const found = await disagreements('draft_survey', 'loading', COMPLETE.draft_survey);
    // Lado e tipo só aparecem com inclinação/deflexão diferente de zero; o
    // modelo admite o espaço vazio, então só a revisão os cobra.
    expect(found).toEqual(
      [
        'init_heel_side',
        'init_deflection_type',
        'int_list_side',
        'int_deflection_type',
        'fin_list_side',
        'fin_deflection_type',
      ].map((name) => `${name}: revisão bloqueia, trava aceita`),
    );
  });
});

describe('MSC — trava com a planilha real', () => {
  it('a planilha de exemplo sem "surveyed by" para na revisão e na trava', async () => {
    const { data, build, blocking } = await report('msc', null);
    expect(blocking(data).map((issue) => issue.field)).toEqual(['surveyed_by']);
    const { docx, conditions } = await build(data);
    expect(() => assertClientModelDocument(docx, 'msc', conditions)).toThrow(
      'The soundings were performed by — .',
    );
  });

  it.each([
    ['completo', {}],
    ['só ROB (sludge "—" não se aplica)', { appointed_service: 'ROB Survey' }],
    ['registros atualizados', { logbook_updated: 'Yes', vrs_updated: 'Yes' }],
    ['último atendimento (tabela manual)', { last_attendance: 'Yes' }],
  ] as const)('%s passa na revisão e na trava', async (_name, changes) => {
    const { data, build, blocking } = await report('msc', null, { ...COMPLETE.msc, ...changes });
    expect(blocking(data)).toEqual([]);
    const { docx, conditions } = await build(data);
    expect(() => assertClientModelDocument(docx, 'msc', conditions)).not.toThrow();
  });

  it.each(['logbook', 'VRS'])('exige a frase correta para atualização só de %s', async (record) => {
    const { data, build } = await report('msc', null, COMPLETE.msc);
    const { docx, conditions } = await build({
      ...data,
      logbook_updated: record === 'logbook' ? 'Yes' : 'No',
      vrs_updated: record === 'VRS' ? 'Yes' : 'No',
    });
    assertClientModelDocument(docx, 'msc', conditions);
    expect(documentParagraphs(docx).some(p => p.text.includes(`the ${record} was updated`))).toBe(true);
    const other = record === 'logbook' ? 'vrs_only' : 'logbook_only';
    expect(() => assertClientModelDocument(docx, 'msc', ['sludge', 'records_updated', other]))
      .toThrow('was updated');
  });

  it('aceita apenas as ausências opcionais do MSC e exibe N/A com divisor zero', async () => {
    const optional = [
      'purifier_temp', 'purifier_flow', 'purifier_bowl_freq', 'temp_storage_infrared',
      'temp_service', 'temp_do', 'temp_engine_room', 'temp_sea_water',
      'last_discharge_date', 'retained_after_last_discharge',
    ];
    const { spec, data, build, blocking } = await report('msc', null, {
      ...COMPLETE.msc, ...Object.fromEntries(optional.map(name => [name, null])),
      consumption_surveyor: 0, flowmeter_total: 0,
    });
    expect(blocking(data)).toEqual([]);
    const issues = validate(data, spec, null);
    for (const field of optional)
      expect(issues).toContainEqual(expect.objectContaining({ field, level: 'warning' }));
    const { docx, conditions } = await build(data);
    const text = documentParagraphs(docx).map(p => p.text).join('\n');
    expect(text).toMatch(/Period: Start date not reported, up to [A-Z]/);
    expect(text).toMatch(/0\.000\s+mt or N\/A/);
    expect(text).not.toMatch(/Not reported\s*(°C|m³|minutes)|N\/A %/);
    expect(text.match(/Not reported/g)?.length).toBeGreaterThanOrEqual(9);
    assertClientModelDocument(docx, 'msc', conditions);
    const broken = await build({ ...data, flowmeter_difference: null, captain: null });
    expect(clientModelDefects(broken.docx, 'msc', broken.conditions).missingData.length).toBeGreaterThanOrEqual(2);
    expect(clientModelDefects(docx, 'msc', ['sludge']).missingText.length).toBeGreaterThan(0);
  });

  it('último atendimento avisa na revisão que a tabela vai em branco', async () => {
    const { spec, data } = await report('msc', null, { ...COMPLETE.msc, last_attendance: 'Yes' });
    expect(
      validate(data, spec, null).filter((issue) => issue.field === 'last_attendance'),
    ).toMatchObject([{ level: 'warning' }]);
  });

  it('revisão e trava concordam campo a campo', { timeout: 300_000 }, async () => {
    expect(await disagreements('msc', null, COMPLETE.msc)).toEqual([]);
  });

  it('só ROB: revisão e trava concordam nos campos de sludge', { timeout: 120_000 }, async () => {
    // O serviço só de ROB muda apenas a seção de sludge (MSC_ROB_ONLY_BLANK).
    expect(
      await disagreements(
        'msc',
        null,
        { ...COMPLETE.msc, appointed_service: 'ROB Survey' },
        /^(sludge_|retained_|consumption_)/,
      ),
    ).toEqual([]);
  });
});

/**
 * Campos que a spec do BQS exige (contrato da extração, igual na v4) e que o
 * Word v5 não imprime: a revisão os cobra, a trava não os vê.
 */
const BQS_NOT_PRINTED = [
  'vessel_name',
  'fuel_grade',
  'survey_location',
  'chief_engineer',
  'barge_delivered',
  'survey_date',
  'meeting_date',
  'meeting_start',
  'barge_arrival_date',
  'barge_arrival_start',
  'bunkering_date',
  'bunkering_start',
  'departure_date',
  'departure_start',
  'bunkering_completed_date',
  'bunkering_completed_start',
];
const reviewOnly = (names: string[]) =>
  names.map((name) => `${name}: revisão bloqueia, trava aceita`);
/** Sem a declaração do inspetor (planilha antiga de oito tanques). */
const NO_DECLARATION: Data = {
  barge_open_declared_air: null,
  barge_open_difference_air: null,
  barge_close_declared_air: null,
  barge_close_difference_air: null,
};

describe('BQS v5 — trava com a planilha real', () => {
  it('só a v5 passa pela trava; a v3 (ativa) e a v4 seguem sem conferência', () => {
    expect(clientModelFor('bqs', 3)).toBeNull();
    expect(clientModelFor('bqs', 4)).toBeNull();
    expect(clientModelFor('bqs', undefined)).toBeNull();
    expect(clientModelFor('bqs', 5)).toBe('bqs');
    expect(clientModelFor('draft_survey')).toBe('draft_survey');
    expect(clientModelFor('msc')).toBe('msc');
    expect(clientModelFor('outro', 5)).toBeNull();
  });

  it('o oráculo vira o formato comum, com os contatos depois do porto', () => {
    const model = loadClientModel('bqs');
    const texts = model.paragraphs.map((paragraph) => paragraph.text);
    const port = texts.indexOf('at {*} Port/Brazil – {*}');
    expect(texts.slice(port + 1, port + 5)).toEqual([
      'Undersigned Surveyor',
      'Vessel’s Command',
      'Master / Chief Engineer',
      '{*} / {*}',
    ]);
    expect(texts.join('\n')).not.toMatch(/\{[a-z]/);
    expect(
      model.paragraphs
        .filter((paragraph) => paragraph.blank_unless)
        .map((paragraph) => [paragraph.blank_unless, paragraph.text]),
    ).toEqual([
      ['cargo_operation', 'The MV {*} called {*} Port to {*} a cargo of {*} {*} {*} {*}.'],
      ['barge_open_declared', 'Barge’s inspector figures…: {*} mt'],
      ['barge_open_declared', 'Difference…: {*} mt'],
      ['barge_close_declared', 'Barge’s inspector figures…: {*} mt'],
      ['barge_close_declared', 'Difference…: {*} mt'],
    ]);
  });

  it('acusa as notas vermelhas do Word do BQS', () => {
    const defects = documentDefects(
      paragraphs('Vessel arrived (Capa C19)', 'Received (Vessel L84) mt', 'Obs.: check the barge figures'),
      loadClientModel('bqs'),
      new Set(),
    );
    expect(defects.leftovers).toEqual([
      'anotação do Word do cliente: «Capa C19» em «Vessel arrived (Capa C19)»',
      'anotação do Word do cliente: «(Vessel L84» em «Received (Vessel L84) mt»',
      'anotação do Word do cliente: «Obs.:» em «Obs.: check the barge figures»',
    ]);
  });

  it('a amostra preserva N/A e sinaliza instrumentos em branco, mas sem cliente e operador para na revisão e na trava', { timeout: 60_000 }, async () => {
    const { data, build, blocking } = await report('bqs', null);
    expect(blocking(data).map((issue) => issue.field)).toEqual([
      'client',
      'operator',
    ]);
    expect(blocking(data).find((issue) => issue.field === 'client')!.message).toContain('Capa!C59');
    const { docx, conditions } = await build(data);
    const error = (() => {
      try {
        assertClientModelDocument(docx, 'bqs', conditions);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ClientModelGateError);
    expect((error as ClientModelGateError).defects.missingText).toEqual([]);
    expect((error as Error).message).toContain('Messrs. —');
    const text = documentParagraphs(docx).map(p => p.text).join('\n');
    expect(text).toMatch(/Calibration date[.…]+: N\/A/);
    expect(text).toContain('Number – Not reported / Calibration – Not reported');
  });

  it.each([
    ['completa (descarga)', {}],
    ['carga', { cargo_operation: 'load' }],
    ['sem declaração do inspetor ("—" na declaração e na diferença)', NO_DECLARATION],
  ] as const)('%s passa na revisão e na trava', { timeout: 60_000 }, async (_name, changes) => {
    const { data, build, blocking } = await report('bqs', null, { ...COMPLETE.bqs, ...changes });
    expect(blocking(data)).toEqual([]);
    const { docx, conditions } = await build(data);
    expect(() => assertClientModelDocument(docx, 'bqs', conditions)).not.toThrow();
  });

  it('operação desconhecida: rota com "—" chega ao editor, com aviso na revisão', { timeout: 60_000 }, async () => {
    const { spec, data, build, blocking } = await report('bqs', null, {
      ...COMPLETE.bqs,
      cargo_operation: null,
    });
    expect(blocking(data)).toEqual([]);
    expect(validate(data, spec, null).filter((issue) => issue.field === 'cargo_operation')).toMatchObject([
      { level: 'warning', cell: 'C27' },
    ]);
    const { docx, conditions } = await build(data);
    expect(conditions).not.toContain('cargo_operation');
    expect(() => assertClientModelDocument(docx, 'bqs', conditions)).not.toThrow();
  });

  it('revisão e trava concordam campo a campo', { timeout: 300_000 }, async () => {
    expect(await disagreements('bqs', null, COMPLETE.bqs)).toEqual(reviewOnly(BQS_NOT_PRINTED));
  });

  it('sem a declaração do inspetor, concordam nos campos da barcaça', { timeout: 120_000 }, async () => {
    expect(
      await disagreements('bqs', null, { ...COMPLETE.bqs, ...NO_DECLARATION }, /^barge_/),
    ).toEqual(reviewOnly(BQS_NOT_PRINTED.filter((name) => name.startsWith('barge_'))));
  });

  it.each([
    [
      'frase de parágrafo com dados',
      'During this meeting, we ensured that all safety checklists had been duly verified',
      'During this meeting, we confirmed that all safety checklists had been verified',
      '#14: The undersigned surveyor boarded the vessel on {*}',
    ],
    [
      'linha fixa',
      'Total quantity supplied as per the vessel’s tanks',
      'Total quantity received as per the vessel’s tanks',
      '#39: Total quantity supplied as per the vessel’s tanks',
    ],
  ])(
    'mutação revertida no bqs.v5.clean.docx (%s): a trava recusa e volta a aceitar',
    { timeout: 60_000 },
    async (_name, from, to, paragraph) => {
      const { data, build } = await report('bqs', null, COMPLETE.bqs);
      template.mutate = [from, to];
      try {
        const mutated = await build(data);
        const defects = clientModelDefects(mutated.docx, 'bqs', mutated.conditions);
        expect(defects.missingData).toEqual([]);
        expect(defects.missingText).toEqual([expect.stringContaining(paragraph)]);
        expect(() => assertClientModelDocument(mutated.docx, 'bqs', mutated.conditions)).toThrow(
          'Texto do modelo do cliente ausente ou fora de ordem',
        );
      } finally {
        template.mutate = null;
      }
      const reverted = await build(data);
      expect(() => assertClientModelDocument(reverted.docx, 'bqs', reverted.conditions)).not.toThrow();
    },
  );
});
