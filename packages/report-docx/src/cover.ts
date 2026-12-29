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
function coverLimit(table: XmlNode, msc: boolean): number {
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
  return Math.max(40, (msc ? 96 : 108) - extra * 5);
}

/** Change the dimensions of one identified cover image only. Never upscale. */
export function fitReportCover(zip: PizZip, measuredLimit?: number): boolean {
  const source = zip.file(part)?.asText();
  if (!source?.includes('wp:extent')) return false;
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
  const drawings = cover.flatMap((n) => all(n, 'w:drawing'));
  const drawing = drawings[0];
  if (drawings.length !== 1 || !drawing || !all(drawing, 'a:blip').length)
    return false;
  const frame = all(drawing, 'wp:extent')[0];
  if (!frame) return false;
  const width = Number(frame.getAttribute('cx')),
    height = Number(frame.getAttribute('cy'));
  const limit =
    Math.min(coverLimit(tables[0], msc), measuredLimit ?? Infinity) *
    EMU_PER_MM;
  if (
    ![width, height, limit].every((x) => Number.isFinite(x) && x > 0) ||
    height <= limit
  )
    return false;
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
