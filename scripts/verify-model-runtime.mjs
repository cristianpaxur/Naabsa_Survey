// Prova isolada do motor de produção. Fonte, fotos, storage e o relatório são
// locais e descartáveis. Não importa a fila, não usa credenciais e não escreve
// no banco. Execute com tsx a partir da raiz (implementation/025).
import assert from 'node:assert/strict';
import { Blob } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { cases, sample } from './report-flow-samples.mjs';

const runtime = process.env.MODEL_RUNTIME_DIR || process.cwd();
const load = (name) => import(pathToFileURL(resolve(runtime, name)).href);
const worker = (name) => load('apps/worker/src/' + name + '.ts');
const PizZip = createRequire(resolve(runtime, 'apps/worker/package.json'))(
  'pizzip',
);
const { resolveReportData, resolveVariant, runExtraction, reviewIssues } =
  await load('packages/core/src/index.ts');
const { buildWorkingDocx } = await worker('jobs/generatePdf');
const { assertClientModelDocument } = await worker('lib/clientModelGate');
const { assertBqsPdfPagination } = await worker('lib/bqsDocument');
const { extractPdfText } = await worker('lib/pdfText');
const { validateDocumentLayout } = await worker('lib/documentLayoutQa');
const { collaboraConversionUrl, convertDocxToPdfWithCollabora } = await worker(
  'lib/collaboraConversion',
);
const endpoint = collaboraConversionUrl();
assert.ok(endpoint, 'A homologação requer o conversor Collabora configurado.');

const groups = {
  bqs: { cover: 1, vessel_tanks: 8, barge_tanks: 8, sampling: 4 },
  msc: { cover: 1, vessel: 8, engine_room: 6, survey_attendance: 12, ecr: 4 },
  parties: {
    cover: 1,
    photos_initial: 3,
    photos_intermediate: 2,
    photos_final: 1,
  },
  anchorage: { cover: 1, photos_initial: 1, photos_final: 2 },
};

async function check(name) {
  assert.ok(Object.hasOwn(groups, name), 'Amostra desconhecida');
  const { slug, spec: version } = cases[name];
  const spec = JSON.parse(
    await readFile(
      'tests/fixtures/specs/' + slug + '.' + version + '.json',
      'utf8',
    ),
  );
  const { buffer } = await sample(name);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const { variant } = resolveVariant(wb, spec);
  const result = runExtraction(wb, spec, variant);
  const data = resolveReportData(spec, variant, result.data, {});
  const issues = reviewIssues(data, spec, variant, result.issues, {});
  assert.deepEqual(
    issues.filter((i) => i.level === 'error').map((i) => i.field),
    [],
  );

  const id = 'local-test';
  const spreadsheet =
    id + '/spreadsheets/00000000-0000-4000-8000-000000000002.xlsx';
  const files = new Map([[spreadsheet, buffer]]);
  const photos = [];
  for (const [slot, count] of Object.entries(groups[name])) {
    for (let index = 0; index < count; index++) {
      const path = id + '/photos/processed/' + slot + index + '.jpg';
      const background = { r: 20 + photos.length * 5, g: 80, b: 130 };
      files.set(
        path,
        await sharp({
          create: { width: 640, height: 480, channels: 3, background },
        })
          .jpeg()
          .toBuffer(),
      );
      photos.push({
        slot_id: slot,
        position: index,
        processed_path: path,
        status: 'done',
        ai_suggested: false,
        crop: null,
      });
    }
  }
  const svc = {
    from(table) {
      assert.ok(['report_specs', 'report_photos'].includes(table));
      const query = {
        select: () => query,
        eq: () => query,
        not: () => query,
        is: () => query,
        single: async () => ({ data: { spec }, error: null }),
        order: async () => ({ data: photos, error: null }),
      };
      return query;
    },
    storage: {
      from: () => ({
        download: async (path) =>
          files.has(path)
            ? { data: new Blob([files.get(path)]), error: null }
            : { data: null, error: 'not found' },
        upload: async (path, bytes) => {
          assert.ok(path.startsWith(id + '/sheets/'));
          files.set(path, bytes);
          return { error: null };
        },
      }),
    },
  };
  const assembled = await buildWorkingDocx(svc, id, {
    type_slug: slug,
    status: 'editing',
    variant,
    spec_id: 'sample',
    spreadsheet_path: spreadsheet,
    extracted_data: result.data,
    extracted_number_formats: result.numberFormats,
    operator_overrides: {},
  });
  const { docx, modelConditions } = assembled;
  assertClientModelDocument(docx, slug, modelConditions);
  const xml = new PizZip(docx).file('word/document.xml').asText();
  const sheets = name === 'parties' ? 3 : name === 'anchorage' ? 2 : 0;
  assert.equal(
    (xml.match(/<w:drawing\b/g) || []).length,
    photos.length + sheets,
  );
  if (slug === 'draft_survey') {
    const order = [
      's5_5',
      's6',
      's6_1',
      ...(name === 'parties' ? ['s6_2'] : []),
      's6_3',
      's7',
    ];
    const pos = order.map((key) => xml.indexOf('w:name="' + key + '"'));
    assert.ok(pos.every((v, i) => v >= 0 && (!i || v > pos[i - 1])));
  }
  // Chamada explícita para que o fallback local jamais aprove um CODE indisponível.
  const pdf = await convertDocxToPdfWithCollabora(docx, endpoint);
  const qa = await validateDocumentLayout(pdf);
  assert.ok(qa.ok && qa.blankPages.length === 0);
  const pdfText = await extractPdfText(pdf);
  assert.doesNotMatch(pdfText, /NaN|undefined|Invalid Date|\{[a-z_]+\}/);
  if (slug === 'bqs') {
    assertBqsPdfPagination(docx, pdfText);
    assert.ok(pdfText.includes('N/I') && pdfText.includes('N/A'));
  }
  if (name === 'anchorage') {
    assert.match(pdfText, /Inner Anchorage/);
    assert.doesNotMatch(pdfText, /from shore|from boat|Intermediate/i);
  }
  console.log(
    'MODEL_OK',
    name,
    JSON.stringify({
      fields: Object.keys(result.data).length,
      photos: photos.length,
      pages: qa.pageCount,
      docx: docx.length,
      pdf: pdf.length,
    }),
  );
}

const requested = process.argv.slice(2);
for (const name of requested.length ? requested : Object.keys(groups))
  await check(name);
