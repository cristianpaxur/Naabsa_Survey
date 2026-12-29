import PizZip from 'pizzip';
import {
  bqsXmlTools as xml,
  xmlAll as all,
  type XmlNode,
} from './bqsPhotoRegions';

const EMU_PER_MM = 36000;
const part = 'word/document.xml';
const text = (node: XmlNode) =>
  all(node, 'w:t')
    .map((t) => t.textContent ?? '')
    .join('')
    .trim()
    .replace(/\s+/g, ' ');

/**
 * The first PDF can fit a 120 mm MSC photo. Writer saves different footer
 * margins and cell styles, sometimes moving even the break *after* the last
 * contact onto a new page. Reserve space before that first save. BQS and
 * Draft have their own tighter spacing and a 408 px (107.95 mm) frame.
 */
function coverLimit(table: XmlNode, msc: boolean, gap: XmlNode[]): number {
  // Count explicit breaks and wraps in the wide contact column. Keep text
  // and font sizes intact, spending 5 mm per additional line on the photo.
  let extra = 0;
  for (const row of all(table, 'w:tr')) {
    const cell = all(row, 'w:tc').at(-1);
    if (!cell) continue;
    const paragraphs = all(cell, 'w:p');
    extra += Math.max(0, paragraphs.length - 2);
    for (const p of paragraphs) {
      extra +=
        all(p, 'w:br').length +
        Math.floor(Math.max(0, text(p).length - 1) / 56);
    }
  }
  // Blank paragraphs before a hard break still occupy the cover. A pair
  // of 10 pt lines on an older Draft pushed the break onto a page of its own.
  let spacers = 0;
  for (const block of gap) {
    if (hasPageBreak(block)) break;
    if (block.nodeName === 'w:p' && !text(block)) spacers++;
  }
  return Math.max(40, (msc ? 96 : 108) - extra * 5 - spacers * 6);
}

function hasPageBreak(n: XmlNode): boolean {
  return (
    all(n, 'w:sectPr').length > 0 ||
    all(n, 'w:br').some((b) => b.getAttribute('w:type') === 'page') ||
    all(n, 'w:pageBreakBefore').some(
      (b) => !/^(0|false|off)$/i.test(b.getAttribute('w:val') ?? ''),
    )
  );
}

// Older manually edited Words relied on a full first page. Shrinking the
// picture can pull Contents back onto it. Writer may store a hard break in
// an empty paragraph between the table and the heading, or in the heading.
function anchorContents(gap: XmlNode[], contents: XmlNode): boolean {
  if (gap.some((n) => n.nodeName !== 'w:p' || text(n))) return false;
  if ([...gap, contents].some(hasPageBreak)) return false;
  const existing = all(contents, 'w:pageBreakBefore')[0];
  if (existing) {
    existing.setAttribute('w:val', '1');
    return true;
  }
  const marker = xml.str2xml(
    '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:pPr><w:pageBreakBefore/></w:pPr></w:p>',
  );
  const props = Array.from(contents.childNodes).find(
    (n) => n.nodeName === 'w:pPr',
  );
  if (!props) {
    contents.insertBefore(
      all(marker, 'w:pPr')[0]!,
      contents.childNodes[0] ?? null,
    );
  } else {
    const next = Array.from(props.childNodes).find(
      (n) =>
        n.nodeName.startsWith('w:') &&
        !['w:pStyle', 'w:keepNext', 'w:keepLines'].includes(n.nodeName),
    );
    props.insertBefore(all(marker, 'w:pageBreakBefore')[0]!, next ?? null);
  }
  return true;
}

// A legacy Writer export can retain the 1 pt section carrier even when
// the final PAGEREF already ends the front section. Only that exact empty
// carrier immediately before the first report heading can be discarded.
function removeDuplicateSection(blocks: XmlNode[], contents: number): boolean {
  const first = blocks.findIndex(
    (n, i) =>
      i > contents &&
      n.nodeName === 'w:p' &&
      (all(n, 'w:bookmarkStart').some((mark) =>
        /^(?:[a-z]+_)?s1$/i.test(mark.getAttribute('w:name') ?? ''),
      ) ||
        /^(?:1[.]?\s*)?Background$/i.test(text(n))),
  );
  if (first < contents + 3) return false;
  const entry = blocks[first - 2]!,
    carrier = blocks[first - 1]!;
  if (
    ![entry, carrier].every((n) => {
      const sections = all(n, 'w:sectPr');
      return (
        n.nodeName === 'w:p' &&
        sections.length === 1 &&
        all(sections[0]!, 'w:type')[0]?.getAttribute('w:val') === 'nextPage'
      );
    })
  )
    return false;
  if (
    !all(entry, 'w:instrText').some((n) =>
      /\bPAGEREF\b/i.test(n.textContent ?? ''),
    )
  )
    return false;
  if (!all(carrier, 'w:sz').some((n) => n.getAttribute('w:val') === '2'))
    return false;
  for (const child of Array.from(carrier.childNodes)) {
    if (child.nodeName === 'w:pPr') continue;
    if (
      child.nodeName !== 'w:r' ||
      Array.from(child.childNodes).some((n) => n.nodeName !== 'w:rPr')
    )
      return false;
  }
  carrier.parentNode!.removeChild(carrier);
  return true;
}

/** Keep the contacts on the cover and the index on its own page. Never upscale. */
export function fitReportCover(zip: PizZip, measuredLimit?: number): boolean {
  const source = zip.file(part)?.asText();
  if (!source?.includes('w:body')) return false;
  const doc = xml.str2xml(source);
  const body = all(doc, 'w:body')[0];
  if (!body) return false;
  const blocks = Array.from(body.childNodes).filter((n) =>
    n.nodeName.startsWith('w:'),
  );
  const heading = blocks.findIndex(
    (n) =>
      n.nodeName === 'w:p' &&
      /^person\s*\/\s*companies contacted$/i.test(text(n)),
  );
  if (heading < 1) return false;
  const contents = blocks.findIndex(
    (n) => n.nodeName === 'w:p' && /^contents$/i.test(text(n)),
  );
  if (contents <= heading) return false;
  const tables = blocks
    .slice(heading + 1, contents)
    .filter((n) => n.nodeName === 'w:tbl');
  if (tables.length !== 1 || !tables[0]) return false;
  const front = blocks.slice(0, heading);
  const title = front.findIndex(
    (n) => n.nodeName === 'w:p' && /^survey report$/i.test(text(n)),
  );
  if (title < 0) return false;
  const cover = front.slice(title + 1);
  const msc = cover.some((n) =>
    all(n, 'w:bookmarkStart').some(
      (m) => m.getAttribute('w:name') === 'msc_cover',
    ),
  );
  if (
    !msc &&
    !cover.some((n) => /^(?:draft|bunker quantity) survey$/i.test(text(n)))
  )
    return false;
  const gap = blocks.slice(blocks.indexOf(tables[0]) + 1, contents);
  const anchored = anchorContents(gap, blocks[contents]!);
  const changed = removeDuplicateSection(blocks, contents) || anchored;
  if (changed) zip.file(part, xml.xml2str(doc));
  const drawings = cover.flatMap((n) => all(n, 'w:drawing'));
  const drawing = drawings[0];
  if (drawings.length !== 1 || !drawing || !all(drawing, 'a:blip').length)
    return changed;
  const frame = all(drawing, 'wp:extent')[0];
  if (!frame) return changed;
  const width = Number(frame.getAttribute('cx')),
    height = Number(frame.getAttribute('cy'));
  const limit =
    Math.min(coverLimit(tables[0], msc, gap), measuredLimit ?? Infinity) *
    EMU_PER_MM;
  if (
    ![width, height, limit].every((x) => Number.isFinite(x) && x > 0) ||
    height <= limit
  )
    return changed;
  const fittedWidth = String(Math.round((width * limit) / height));
  const transforms = all(drawing, 'a:xfrm').flatMap((n) => all(n, 'a:ext'));
  for (const size of [frame, ...transforms]) {
    size.setAttribute('cx', fittedWidth);
    size.setAttribute('cy', String(Math.round(limit)));
  }
  zip.file(part, xml.xml2str(doc));
  return true;
}

/** No new revision, stale preview or repeated compression when already safe. */
export function stabilizeReportCover(
  docx: Buffer,
  measuredLimit?: number,
): Buffer {
  if (docx[0] !== 0x50 || docx[1] !== 0x4b) return docx;
  const zip = new PizZip(docx);
  if (!fitReportCover(zip, measuredLimit)) return docx;
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
