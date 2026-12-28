import PizZip from 'pizzip';
import { resolveFieldValue, type FieldValue, type Issue } from '@naabsa/core';
import type { EffectiveSection } from './effective-values';

const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const escapeText = (text: string) => text
  .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function line(text: string, size = 21, color = '182A40', fill = '', before = 0, page = false): string {
  return `<w:p><w:pPr>${page ? '<w:pageBreakBefore/>' : ''}${fill ? `<w:shd w:fill="${fill}"/>` : ''}<w:spacing w:before="${before}" w:after="90"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${size > 21 ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeText(text)}</w:t></w:r></w:p>`;
}

const draftMark = line('  RASCUNHO PARA REVISÃO     /     Sem fotos e anexos', 22, '774000', 'FFEBBC');
const checklist = (issues: Issue[], page = true) =>
  line('Conferência antes da emissão', 32, '163455', '', 180, page) +
  line('Esta cópia contém os dados salvos na revisão. Confira as medições, complete as fotos e os anexos e atualize o sumário no Word. Alterações feitas no editor on-line ficam no Word salvo separadamente.') +
  [...issues].sort((a, b) => Number(a.level !== 'error') - Number(b.level !== 'error'))
    .map(i => line(`${i.level === 'error' ? 'Corrigir' : 'Conferir'}  •  ${i.message}`, 21, i.level === 'error' ? '992F24' : '734600', '', 90))
    .join('');

/** Marca apenas uma cópia temporária. O XML original e suas seções permanecem intactos. */
export function markReviewCopy(bytes: Buffer, issues: Issue[]): Buffer {
  const zip = new PizZip(bytes);
  const xml = zip.file('word/document.xml')!.asText();
  const start = /<w:body\b[^>]*>/.exec(xml);
  const props = xml.lastIndexOf('<w:sectPr');
  const end = props > xml.lastIndexOf('</w:p>') ? props : xml.lastIndexOf('</w:body>');
  if (!start || end < start.index) throw new Error('Word sem corpo de documento.');
  const at = start.index + start[0].length;
  zip.file('word/document.xml',
    xml.slice(0, at) + draftMark + xml.slice(at, end) + checklist(issues) + xml.slice(end));
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Recurso independente de modelo para uma spec antiga, ausente ou incompatível. */
export function fieldReviewCopy(
  extracted: Record<string, FieldValue>,
  overrides: Record<string, FieldValue>,
  issues: Issue[],
  sections?: EffectiveSection[],
): Buffer {
  const zip = new PizZip();
  const groups = sections?.length ? sections : [{
    section: 'Dados salvos',
    fields: [...new Set([...Object.keys(extracted), ...Object.keys(overrides)])].map(name => ({
      name, value: resolveFieldValue(name, overrides, extracted), def: { label: name, unit: '' },
    })),
  }];
  let body = draftMark + line('Ficha de dados do relatório', 34, '163455', '', 200)
    + line('O modelo completo não pôde ser montado. Esta ficha preserva os dados para conferência e edição.');
  for (const group of groups) {
    body += line('  ' + group.section, 24, '163455', 'E2ECF6', 180);
    for (const { def, value } of group.fields) {
      const absent = value == null || String(value).trim() === '';
      const text = absent ? 'Não informado' : String(value) + (def.unit ? ' ' + def.unit : '');
      body += line(def.label, 18, '4E6279', '', 90) + line(text, 21, absent ? '845300' : '17283A');
    }
  }
  body += checklist(issues, false);
  zip.file('[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml',
    `<w:document xmlns:w="${NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1250" w:bottom="1134" w:left="1250"/></w:sectPr></w:body></w:document>`);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
