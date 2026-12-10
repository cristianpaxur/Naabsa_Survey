/**
 * Trava antes do editor (Draft Survey e MSC): o Word só chega ao Collabora se
 * conferir com o modelo anotado do cliente — sem dado ausente, sem texto fixo
 * faltando, sem resto de template.
 *
 * A garantia principal: a revisão dos dados (core, `validateClientModelFields`)
 * e a trava sobre o Word montado concordam campo a campo nas planilhas reais.
 * Dado que passa na revisão gera documento que passa na trava; dado que a
 * trava recusaria já é barrado na revisão, com a célula de origem.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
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
import type { DocxInput } from './buildDocx';
import {
  assertClientModelDocument,
  ClientModelGateError,
  clientModelDefects,
} from './clientModelGate';
import { documentDefects, type DocumentParagraph, type ModelText } from './modelTextFidelity';

const root = new URL('../../../../', import.meta.url);
type Type = 'draft_survey' | 'msc';
type Data = Record<string, FieldValue>;

const FIXTURE: Record<Type, string> = {
  draft_survey: 'tests/fixtures/planilhas/draft_survey/draft_survey.real.v1.xlsx',
  msc: 'tests/fixtures/planilhas/msc/msc.real.v1.xlsx',
};
/** Dados que as planilhas de exemplo deixam em branco e o modelo imprime. */
const COMPLETE: Record<Type, Data> = {
  draft_survey: { client: 'Langlois Enterprises Ltd', operator: 'Mr. Alex Mantzavinos' },
  msc: { surveyed_by: '2nd Engineer' },
};

const fixtures = new Map<string, Promise<{ spec: ReportSpec; extraction: ReturnType<typeof runExtraction> }>>();
function fixture(type: Type, variant: string | null) {
  const key = `${type}:${variant}`;
  if (!fixtures.has(key))
    fixtures.set(
      key,
      (async () => {
        const parsed = validateSpec(
          JSON.parse(await readFile(new URL(`tests/fixtures/specs/${type}.v1.json`, root), 'utf8')),
        );
        if (!parsed.valid) throw new Error(`spec ${type}.v1 inválido`);
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.readFile(fileURLToPath(new URL(FIXTURE[type], root)));
        return { spec: parsed.spec, extraction: runExtraction(workbook, parsed.spec, variant) };
      })(),
    );
  return fixtures.get(key)!;
}

const strings = (matrix: FieldValue[][] | undefined): string[][] =>
  (matrix ?? []).map((row) => row.map((cell) => (cell == null ? '' : String(cell))));

/** Monta o Word como o job e devolve o que a trava acusaria. */
async function report(type: Type, variant: string | null, changes: Data = {}) {
  const { spec, extraction } = await fixture(type, variant);
  const data = resolveReportData(spec, variant, { ...extraction.data, ...changes }, {});
  const build = async (values: Data) => {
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
