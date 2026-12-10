/**
 * Planilha BQS real (layout v4/v5), anonimizada, para os testes da trava do
 * modelo do cliente (`apps/worker/src/lib/clientModelGate.test.ts`).
 *
 * Origem: a amostra atualizada do cliente, `Bunker Qauntiy Survey - Atualizado
 * (1).xlsx` (SHA-256 conferido), que fica fora do repositório. Células,
 * fórmulas, valores em cache e formatos são preservados; só mudam pessoas,
 * navio, barcaça, IMO, indicativo de chamada e metadados do arquivo. O script
 * falha se algum desses textos sobrar em qualquer parte do arquivo gerado.
 *
 * Uso (raiz do repositório):
 *   node scripts/build_bqs_real_fixture.mjs "<caminho>/Bunker Qauntiy Survey - Atualizado (1).xlsx"
 *
 * Grava tests/fixtures/planilhas/bqs/bqs.real.v4.xlsx.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../apps/worker/package.json', import.meta.url));
const ExcelJS = require('exceljs');
const PizZip = require('pizzip');

const SOURCE_SHA256 = 'be9744b7445d93e6c2d47982b0ad399e9e2d23276d272bcd09cbb175035f6a49';
const OUTPUT = new URL('../tests/fixtures/planilhas/bqs/bqs.real.v4.xlsx', import.meta.url);

const source = process.argv[2];
if (!source) throw new Error('Informe o caminho da planilha de origem.');
const bytes = readFileSync(source);
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== SOURCE_SHA256) throw new Error(`SHA-256 inesperado: ${sha}`);

const workbook = new ExcelJS.Workbook();
await workbook.xlsx.load(bytes);

// Os valores trocados são lidos das células da spec: nenhum dado do cliente
// fica neste script.
const spec = JSON.parse(
  readFileSync(new URL('../tests/fixtures/specs/bqs.v5.json', import.meta.url), 'utf8'),
);
const FICTITIOUS = {
  surveyor: 'Jane Surveyor',
  captain: 'Peter Master',
  cover_chief_engineer: 'Paul Engineer',
  chief_engineer: 'Paul Engineer',
  barge_inspector: 'Bruno Inspector',
  client: 'Example Shipmanagement Co.',
  operator: 'John Operator',
  cover_vessel_name: 'EXAMPLE STAR',
  vessel_name: 'EXAMPLE STAR',
  barge_name: 'Example Barge',
  vessel_call_sign: 'V7ZZ9',
};
const cellText = (name) => {
  const field = spec.source.common.fields[name];
  const value = workbook.getWorksheet(field.sheet).getCell(field.cell).value;
  const result = value && typeof value === 'object' && 'result' in value ? value.result : value;
  return result == null ? '' : String(result).trim();
};
const REPLACEMENTS = [];
for (const [name, replacement] of Object.entries(FICTITIOUS)) {
  const original = cellText(name);
  if (original && !REPLACEMENTS.some(([known]) => known === original))
    REPLACEMENTS.push([original, replacement]);
}
// O IMO (Capa!C23) é número; vira um IMO fictício com dígito válido.
const imo = workbook.getWorksheet('Capa').getCell(spec.source.common.fields.vessel_imo.cell).value;
if (typeof imo !== 'number') throw new Error('IMO da capa mudou de formato.');
REPLACEMENTS.push([String(imo), '1234567']);
/** Pedaços que não podem sobrar em nenhuma parte do arquivo: nomes e metadados. */
const FORBIDDEN = [
  ...REPLACEMENTS.map(([original]) => original),
  ...REPLACEMENTS.flatMap(([original]) => original.split(/\s+/)).filter((word) => /^\p{L}{5,}$/u.test(word)),
  ...[workbook.creator, workbook.lastModifiedBy, workbook.company, workbook.manager]
    .flatMap((text) => String(text ?? '').split(/[^\p{L}]+/u))
    .filter((word) => /^\p{Lu}\p{Ll}{4,}$/u.test(word) && !/^(?:Naabsa|Surveyors|Planilha|Brasil)$/.test(word)),
];

const replaceText = (text) =>
  REPLACEMENTS.reduce(
    (current, [original, replacement]) =>
      current.replace(new RegExp(original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), replacement),
    text,
  );

let changed = 0;
for (const sheet of workbook.worksheets) {
  sheet.eachRow({ includeEmpty: false }, (row) =>
    row.eachCell({ includeEmpty: false }, (cell) => {
      const value = cell.value;
      let next = value;
      if (typeof value === 'string') next = replaceText(value);
      else if (typeof value === 'number' && value === imo) next = 1234567;
      else if (value && typeof value === 'object') {
        if (Array.isArray(value.richText))
          next = { ...value, richText: value.richText.map((run) => ({ ...run, text: replaceText(run.text) })) };
        else if (('formula' in value || 'sharedFormula' in value) && typeof value.result === 'string')
          next = { ...value, result: replaceText(value.result) };
        else if (('formula' in value || 'sharedFormula' in value) && value.result === imo)
          next = { ...value, result: 1234567 };
      }
      if (JSON.stringify(next) !== JSON.stringify(value)) {
        cell.value = next;
        changed++;
      }
      if (cell.note) cell.note = undefined;
    }),
  );
}
Object.assign(workbook, {
  creator: 'Naabsa tests',
  lastModifiedBy: 'Naabsa tests',
  company: '',
  manager: '',
  title: '',
  subject: '',
  keywords: '',
  category: '',
  description: '',
  created: new Date('2026-12-01T00:00:00Z'),
  modified: new Date('2026-12-01T00:00:00Z'),
});

const output = Buffer.from(await workbook.xlsx.writeBuffer());
const zip = new PizZip(output);
const leaks = [];
for (const name of Object.keys(zip.files)) {
  const file = zip.file(name);
  if (!file || !/\.(?:xml|rels)$/.test(name)) continue;
  const text = file.asText();
  for (const token of FORBIDDEN)
    if (text.toLowerCase().includes(token.toLowerCase())) leaks.push(`${name}: ${token}`);
}
if (leaks.length) throw new Error(`Dados do cliente no arquivo gerado: ${leaks.join('; ')}`);

writeFileSync(fileURLToPath(OUTPUT), output);
console.log(`${fileURLToPath(OUTPUT)}: ${changed} células anonimizadas.`);
