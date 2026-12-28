/**
 * Draft Survey — fidelidade ao Word anotado do cliente (MV PERSEUS I).
 *
 * `templates/draft_survey.model-text.json` é gerado por
 * `scripts/build_draft_survey_model_text.py` a partir do Word do cliente
 * (hash conferido): texto fixo literal, trechos destacados trocados por `{*}`.
 * Cada parágrafo do modelo precisa aparecer, inteiro e na ordem, no documento
 * gerado com a planilha real. Qualquer frase fixa alterada quebra este teste.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { runExtraction, validateSpec, type FieldValue } from '@naabsa/core';
import type { DocxInput } from './buildDocx';
import { buildReportDocxFromTemplate, draftSurveyModelConditions } from './buildDocxFromTemplate';
import { clientModelDefects } from './clientModelGate';
import {
  documentParagraphs,
  missingModelParagraphs,
  normalize,
  type ModelParagraph,
} from './modelTextFidelity';

const SOURCE_SHA256 =
  '3afd6eb8d51192f557367bd831cf275012c67d1454584901b991cd05c396a384';
const root = new URL('../../../../', import.meta.url);

interface ModelText {
  source_sha256: string;
  paragraphs: ModelParagraph[];
}

const modelText = async (): Promise<ModelText> =>
  JSON.parse(
    await readFile(new URL('templates/draft_survey.model-text.json', root), 'utf8'),
  );

const strings = (matrix: FieldValue[][] | undefined): string[][] =>
  (matrix ?? []).map((row) => row.map((cell) => (cell == null ? '' : String(cell))));

/** Planilha real do cliente, extraída como no pipeline. */
async function fixtureInput(
  variant: DocxInput['variant'],
  data: Record<string, FieldValue> = {},
): Promise<DocxInput> {
  const spec = validateSpec(
    JSON.parse(
      await readFile(new URL('tests/fixtures/specs/draft_survey.v1.json', root), 'utf8'),
    ),
  );
  if (!spec.valid) throw new Error('spec draft_survey.v1 inválido');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(
    fileURLToPath(
      new URL('tests/fixtures/planilhas/draft_survey/draft_survey.real.v1.xlsx', root),
    ),
  );
  const extraction = runExtraction(workbook, spec.spec, variant);
  // A planilha de exemplo deixa cliente e operador em branco; a revisão os
  // exige (o modelo os imprime na capa) — ver clientModelGate.test.ts.
  expect(extraction.issues.map((issue) => `${issue.level}:${issue.field}`)).toEqual([
    'error:client',
    'error:operator',
  ]);
  // O modelo traz três partes atuantes por fase; a planilha de exemplo, duas.
  const thirdParty = (role: string): string[] => [role, ...Array(7).fill(''), '30182.100'];
  return {
    data: { ...extraction.data, ...data },
    numberFormats: extraction.numberFormats,
    variant,
    logo: null,
    sheetImages: {},
    phasePhotos: {},
    acting: {
      intermediate: [
        ...strings(extraction.tables['int_figures_acting_as']),
        thirdParty("Customs' Surveyor"),
      ],
      final: [
        ...strings(extraction.tables['fin_figures_acting_as']),
        thirdParty("Terminal's Surveyor"),
      ],
    },
  };
}

describe('Draft Survey — texto do Word anotado do cliente', () => {
  const complete = { client: 'Client', operator: 'Operator' };
  it.each([true, false])('WINNER ancorado, com intermediária %s, não declara bordo, cais ou método de leitura', async (intermediate) => {
    const input = await fixtureInput('loading', {
      ...complete, vessel_name: 'WINNER', berthing_side: 'Inner Anchorage',
      terminal: null, shed: null, ...(!intermediate && { intermediate_cargo_quantity: null }),
    });
    const docx = await buildReportDocxFromTemplate(input);
    const texts = documentParagraphs(docx).map(p => normalize(p.text));
    const readings = texts.filter(t => t.startsWith('Draft readings:'));
    expect(readings).toEqual(Array(intermediate ? 3 : 2).fill('Draft readings: Inner Anchorage.'));
    const narrative = texts.find(t => t.startsWith('The initial Draft Survey'));
    expect(narrative).toContain('at Inner Anchorage from');
    expect(narrative).not.toMatch(/berthing|Terminal, shed|—/);
    expect(clientModelDefects(docx, 'draft_survey', draftSurveyModelConditions(input)))
      .toEqual({ missingData: [], missingText: [], leftovers: [] });
    expect(clientModelDefects(docx, 'draft_survey', ['intermediate']).missingText.length).toBeGreaterThan(0);
  });

  it('VERBIER mantém participantes sem inventar tonelagem e confere apenas as figuras informadas', async () => {
    const input = await fixtureInput('loading', { ...complete, vessel_name: 'VERBIER', intermediate_cargo_quantity: null });
    input.acting.final = [['Acting as'], ["Buyer's Surveyor", ...Array(7).fill(''), 'N/I'],
      ["Terminal's Surveyor", ...Array(7).fill(''), '—'], ["Customs' Surveyor", ...Array(7).fill(''), '']];
    const docx = await buildReportDocxFromTemplate(input);
    const text = documentParagraphs(docx).map(p => normalize(p.text)).join('\n');
    expect(text).toContain("buyer's surveyor, terminal's surveyor");
    expect(text).not.toMatch(/(?:Buyer|Terminal|Customs)['’]s? figures/);
    expect(text).not.toMatch(/in bulk in bulk/i);
    expect(clientModelDefects(docx, 'draft_survey', draftSurveyModelConditions(input)))
      .toEqual({ missingData: [], missingText: [], leftovers: [] });
  });

  it('não confunde zero real, número localizado e valor inválido entre participantes', async () => {
    const input = await fixtureInput('discharge', complete);
    input.acting.final = [['Acting as'], ['Buyer', ...Array(7).fill(''), '0'],
      ['Terminal', ...Array(7).fill(''), '12.345,678'], ['Shipper', ...Array(7).fill(''), 'não consta']];
    const docx = await buildReportDocxFromTemplate(input);
    const text = documentParagraphs(docx).map(p => normalize(p.text));
    expect(text).toContain('Buyer’s figures…: 0.000 MT');
    expect(text).toContain('Terminal’s figures…: 12,345.678 MT');
    expect(text.some(t => t.startsWith('Shipper’s figures'))).toBe(false);
    expect(clientModelDefects(docx, 'draft_survey', draftSurveyModelConditions(input)))
      .toEqual({ missingData: [], missingText: [], leftovers: [] });
  });

  it('o oráculo vem do Word do cliente versionado nas fixtures', async () => {
    const model = await modelText();
    expect(model.source_sha256).toBe(SOURCE_SHA256);
    const reference = await readFile(
      new URL('tests/fixtures/reports/draft_survey/MV-PERSEUS-I.model.docx', root),
    );
    expect(createHash('sha256').update(reference).digest('hex')).toBe(SOURCE_SHA256);
    expect(model.paragraphs.length).toBeGreaterThan(150);
  });

  it.each(['loading', 'discharge'] as const)(
    'o documento gerado com a planilha real (%s) traz cada parágrafo do modelo, na ordem',
    async (variant) => {
      const model = await modelText();
      const document = documentParagraphs(
        await buildReportDocxFromTemplate(await fixtureInput(variant)),
      );
      expect(missingModelParagraphs(document, model.paragraphs)).toEqual([]);
    },
  );

  it('sem fase intermediária, o restante do modelo continua literal e na ordem', async () => {
    const model = await modelText();
    const document = documentParagraphs(
      await buildReportDocxFromTemplate(
        await fixtureInput('loading', { intermediate_cargo_quantity: null }),
      ),
    );
    expect(
      missingModelParagraphs(
        document,
        model.paragraphs.filter((paragraph) => !paragraph.when?.startsWith('intermediate')),
      ),
    ).toEqual([]);
    expect(document.map((p) => normalize(p.text))).not.toContain('Intermediate');
  });

  it('a fase Final usa as frases curtas do modelo, não as da Inicial', async () => {
    const text = documentParagraphs(
      await buildReportDocxFromTemplate(await fixtureInput('loading')),
    ).map((paragraph) => normalize(paragraph.text));
    const count = (line: string) => text.filter((p) => p === line).length;
    expect(
      count('Sea water density: A water sample was collected in front of the mid draft, sea side.'),
    ).toBe(1);
    expect(count('The vessel hydrometer was considered as official.')).toBe(1);
    expect(
      count(
        'Ballast water and fresh water: The ballast quantity and fresh water was informed by Chief Officer.',
      ),
    ).toBe(1);
    // Inicial e Intermediária mantêm o texto longo do modelo; a Final não.
    expect(
      text.filter((p) => p.startsWith('Sea water density: A seawater sample')),
    ).toHaveLength(2);
    expect(
      text.filter((p) => p.startsWith('Ballast water and fresh water: All ballast water tanks')),
    ).toHaveLength(2);
    const final = text.lastIndexOf('Final');
    expect(text.slice(final).join('\n')).not.toContain('A seawater sample');
  });
});
