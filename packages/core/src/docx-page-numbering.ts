import PizZip from 'pizzip';

const SECTION = /<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g;
const FOOTER_REFERENCE = /<w:footerReference\b[^>]*\/>/g;
const PAGE_NUMBER_TYPE = /<w:pgNumType\b([^>]*?)\s*(?:\/>|>\s*<\/w:pgNumType>)/g;
/** A single top-level paragraph: no nested (text box) paragraphs inside. */
const ONE_PARAGRAPH = /^<w:p\b[^>]*>(?:(?!<\/?w:p\b)[\s\S])*<\/w:p>$/;
const PAGE_BREAK = /<w:br\b[^>]*w:type="page"[^>]*\/>|<w:lastRenderedPageBreak\/>/g;
/** Minimal paragraph that carries the section break on the Contents page. */
const BOUNDARY_PROPERTIES =
  '<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr>';

const attribute = (xml: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1];
const textOf = (xml: string) =>
  [...xml.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)]
    .map((match) => match[1])
    .join('')
    .trim();
/** Simple (`w:fldSimple`) or complex (`w:instrText`) PAGE field; not PAGEREF/NUMPAGES. */
const hasPageField = (xml: string): boolean =>
  /\bw:instr="\s*PAGE(?:\s|&quot;|")/.test(xml) ||
  /<w:instrText\b[^>]*>\s*PAGE(?:\s|<)/.test(xml);

function withoutPageNumber(xml: string): string {
  return xml
    .replace(/<w:fldSimple\b[^>]*(?:\/>|>[\s\S]*?<\/w:fldSimple>)/g, (field) =>
      /\bw:instr="\s*PAGE(?:\s|&quot;|")/.test(field) ? '' : field,
    )
    .replace(
      /<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:fldChar\b[^>]*w:fldCharType="begin"[^>]*\/>[\s\S]*?<w:fldChar\b[^>]*w:fldCharType="end"[^>]*\/>[\s\S]*?<\/w:r>/g,
      (field) =>
        /<w:instrText\b[^>]*>\s*PAGE(?:\s|<)/.test(field) ? '' : field,
    );
}

const paragraphStart = (xml: string, before: number): number =>
  Math.max(xml.lastIndexOf('<w:p>', before), xml.lastIndexOf('<w:p ', before));

/** Empty template padding: no text, fields, bookmarks, drawings or sections. */
const isSpacer = (paragraph: string): boolean => {
  const content = paragraph.replace(PAGE_BREAK, '');
  return (
    ONE_PARAGRAPH.test(content) &&
    textOf(content) === '' &&
    !/<w:(?:br|drawing|pict|object|bookmarkStart|bookmarkEnd|sectPr|fldSimple|fldChar|instrText|hyperlink|ins|del)\b/.test(
      content,
    )
  );
};

/** Top-level paragraphs (self-closing or with content) of a body fragment. */
const PARAGRAPHS = /<w:p\b[^>]*\/>|<w:p\b[^>]*>(?:(?!<\/?w:p\b)[\s\S])*<\/w:p>/g;

/**
 * Put the section break that ends Cover/Contents on the last Contents entry.
 * A separate paragraph carrying it, however small, falls alone onto a new
 * page whenever Contents fills its page, leaving a blank page before the
 * first numbered heading.
 * Only empty padding and the break carrier may sit between the last entry and
 * the heading; anything else is left as is.
 */
function breakOnLastEntry(xml: string, headingStart: number): string {
  const lastEntry = xml.lastIndexOf('w:anchor="', headingStart);
  if (lastEntry < 0) return xml;
  const entryStart = paragraphStart(xml, lastEntry);
  const entryEnd = xml.indexOf('</w:p>', lastEntry) + '</w:p>'.length;
  if (entryStart < 0 || entryEnd <= lastEntry || entryEnd > headingStart)
    return xml;
  const entry = xml.slice(entryStart, entryEnd);
  if (!ONE_PARAGRAPH.test(entry) || /<w:(?:sectPr|pPrChange)\b/.test(entry))
    return xml;
  const between = xml.slice(entryEnd, headingStart);
  const sections = between.match(SECTION) ?? [];
  const paragraphs = between.match(PARAGRAPHS) ?? [];
  if (
    sections.length !== 1 ||
    between.replace(PARAGRAPHS, '').trim() !== '' ||
    !paragraphs.every((paragraph) => isSpacer(paragraph.replace(SECTION, '')))
  )
    return xml;
  const close = entry.lastIndexOf('</w:pPr>');
  const merged =
    close >= 0
      ? entry.slice(0, close) + sections[0] + entry.slice(close)
      : entry.replace(/^<w:p\b[^>]*>/, (open) => `${open}<w:pPr>${sections[0]}</w:pPr>`);
  return xml.slice(0, entryStart) + merged + xml.slice(headingStart);
}

/** Remove only the PAGE restart; keep number format and other attributes. */
const withoutRestart = (section: string): string =>
  section.replace(PAGE_NUMBER_TYPE, (_element, attributes: string) => {
    const kept = attributes.replace(/\s+w:start="[^"]*"/, '');
    return kept.trim() ? `<w:pgNumType${kept}/>` : '';
  });

/**
 * Count pages from the cover, but show the number only after Contents, in
 * every report type (Draft Survey, MSC, BQS):
 *
 * - Cover and Contents form a front section whose footers keep contacts and
 *   links but have no PAGE field; the cover keeps its first-page layout.
 * - The first numbered heading (target of the first Contents entry, `s1` or
 *   `<type>_s1`) starts the next section on a new page without restarting
 *   PAGE, so it shows its physical page number (3 after Cover and Contents).
 * - Empty template padding between Contents and that heading is removed and the
 *   section break rides on the last Contents entry, so no paragraph can fall
 *   alone onto a blank page (`breakOnLastEntry`).
 *
 * Already split documents (including the former Draft Survey layout that
 * restarted PAGE at 1) only lose the restart and any PAGE field left in front
 * footers; a separate break paragraph left by an earlier version moves onto
 * the last entry. Body text, images and unrelated parts are preserved, and a compliant
 * document is returned unchanged (byte-for-byte no-op).
 */
export function numberPagesAfterContents(docx: Buffer): Buffer {
  const zip = new PizZip(docx);
  const original = zip.file('word/document.xml')?.asText();
  if (!original) throw new Error('Documento sem word/document.xml.');
  const entry = /<w:hyperlink\b[^>]*\bw:anchor="((?:[A-Za-z]+_)?s1)"/.exec(
    original,
  );
  if (!entry) return docx;
  const target = new RegExp(
    `<w:bookmarkStart\\b[^>]*\\bw:name="${entry[1]}"`,
    'g',
  );
  target.lastIndex = entry.index;
  const mark = target.exec(original);
  if (!mark) return docx;
  const headingStart = paragraphStart(original, mark.index);
  if (headingStart < entry.index) return docx;
  const headingEnd = original.indexOf('</w:p>', mark.index) + '</w:p>'.length;
  const lastEntry = original.lastIndexOf('w:anchor="', headingStart);
  const sections = [...original.matchAll(SECTION)];
  const container = sections.find((section) => section.index! > headingStart);
  if (!container || container.index! < headingEnd) return docx;

  let rels = zip.file('word/_rels/document.xml.rels')?.asText();
  let types = zip.file('[Content_Types].xml')?.asText();
  if (!rels || !types)
    throw new Error('Documento sem relacionamentos de rodapé.');
  const footerPath = (reference: string): string | undefined => {
    const id = attribute(reference, 'r:id');
    const rel = (rels!.match(/<Relationship\b[^>]*\/>/g) ?? []).find(
      (r) => attribute(r, 'Id') === id,
    );
    const href = rel && attribute(rel, 'Target');
    if (!href) return undefined;
    return href.startsWith('/') ? href.slice(1) : `word/${href}`;
  };
  const numbered = (reference: string): boolean => {
    const path = footerPath(reference);
    const footer = path && zip.file(path)?.asText();
    return !!footer && hasPageField(footer);
  };
  const cloneFooter = (reference: string): string => {
    const sourcePath = footerPath(reference);
    const source = sourcePath && zip.file(sourcePath)?.asText();
    if (!sourcePath || !source)
      throw new Error('Rodapé original indisponível para ajustar a numeração.');
    const directory = sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1);
    const filename = sourcePath.slice(directory.length);
    let suffix = 1;
    while (
      zip.file(`${directory}naabsa-front-footer${suffix}.xml`) ||
      rels!.includes(`Id="naabsaFrontFooter${suffix}"`)
    )
      suffix += 1;
    const footer = `naabsa-front-footer${suffix}.xml`;
    const id = `naabsaFrontFooter${suffix}`;
    zip.file(`${directory}${footer}`, withoutPageNumber(source));
    const sourceRels = zip.file(`${directory}_rels/${filename}.rels`);
    if (sourceRels)
      zip.file(`${directory}_rels/${footer}.rels`, sourceRels.asNodeBuffer());
    rels = rels!.replace(
      '</Relationships>',
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="/${directory}${footer}"/></Relationships>`,
    );
    types = types!.replace(
      '</Types>',
      `<Override PartName="/${directory}${footer}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`,
    );
    return reference.replace(/\br:id="[^"]*"/, `r:id="${id}"`);
  };
  /** Front matter never shows PAGE, in either its first or default footer. */
  const unnumbered = (section: string): string =>
    section.replace(FOOTER_REFERENCE, (reference) =>
      numbered(reference) ? cloneFooter(reference) : reference,
    );

  let xml: string;
  // The front section may already end on the last entry itself.
  const lastEntryStart = paragraphStart(original, lastEntry);
  const boundary = sections.find(
    (section) =>
      section.index! > lastEntryStart && section.index! < headingStart,
  );
  if (boundary) {
    // Already split: drop restarts after Contents and PAGE left in front matter.
    xml = original.replace(SECTION, (section, offset: number) =>
      offset < headingStart ? unnumbered(section) : withoutRestart(section),
    );
  } else {
    const section = container[0];
    if (!/<w:footerReference\b[^>]*w:type="default"/.test(section))
      return docx;
    const front = unnumbered(section).replace(PAGE_NUMBER_TYPE, '');
    const body = withoutRestart(section)
      .replace(/<w:(?:titlePg|type)\b[^>]*\/>/g, '')
      .replace(
        /<w:(?:headerReference|footerReference)\b[^>]*w:type="first"[^>]*\/>/g,
        '',
      )
      .replace(/(<w:pgSz\b|<\/w:sectPr>)/, '<w:type w:val="nextPage"/>$1');
    // Collapse the empty padding run right before the heading.
    let padding = headingStart;
    while (padding > lastEntry) {
      const start = paragraphStart(original, padding - 1);
      if (start <= lastEntry || !isSpacer(original.slice(start, padding).trim()))
        break;
      padding = start;
    }
    const heading = original
      .slice(headingStart, headingEnd)
      .replace(/<w:pageBreakBefore\b[^>]*\/>/g, '');
    const rest = original.slice(headingEnd);
    const containerOffset = container.index! - headingEnd;
    xml =
      original.slice(0, padding) +
      `<w:p><w:pPr>${BOUNDARY_PROPERTIES}${front}</w:pPr></w:p>` +
      heading +
      rest.slice(0, containerOffset) +
      body +
      rest.slice(containerOffset + section.length);
  }
  // Heading position in the adjusted XML: front-matter edits shift offsets.
  target.lastIndex = entry.index;
  const moved = target.exec(xml);
  if (moved) xml = breakOnLastEntry(xml, paragraphStart(xml, moved.index));
  if (xml === original) return docx;
  zip.file('word/document.xml', xml);
  zip.file('word/_rels/document.xml.rels', rels);
  zip.file('[Content_Types].xml', types);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
