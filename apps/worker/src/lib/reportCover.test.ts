import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { paginateBqsDocx } from './bqsDocument';
import sharp from 'sharp';
import { buildReportDocxMsc } from './buildDocxMsc';
import { stabilizeReportCover } from '@naabsa/report-docx/cover';

const getXml = (b: Buffer) => new PizZip(b).file('word/document.xml')!.asText();
const packageOf = (xml: string) =>
  new PizZip()
    .file('word/document.xml', xml)
    .file('word/media/untouched', 'photo')
    .generate({ type: 'nodebuffer' });
const frame = (width: number, height: number) =>
  `<w:drawing><wp:inline><wp:extent cx="${width}" cy="${height}"/><a:blip r:embed="rId5"/><a:srcRect l="20"/><a:xfrm><a:ext cx="${width}" cy="${height}"/></a:xfrm></wp:inline></w:drawing>`;
const paragraph = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`;
const documentOf = (contact: string, kind = 'msc') => {
  const mark = kind === 'msc' ? '<w:bookmarkStart w:name="msc_cover"/>' : '';
  const name = {
    msc: 'Survey',
    bqs: 'Bunker Quantity Survey',
    draft: 'Draft Survey',
  }[kind];
  return (
    '<w:document xmlns:w="w" xmlns:wp="wp" xmlns:a="a" xmlns:r="r"><w:body>' +
    paragraph('Survey Report') +
    paragraph(name!) +
    '<w:p><w:pPr><w:pStyle w:val="NoSpacing"/></w:pPr>' +
    mark +
    '<w:r>' +
    frame(5760000, 4320000) +
    '</w:r></w:p>' +
    paragraph('PERSON / COMPANIES CONTACTED') +
    '<w:tbl><w:tr><w:tc>' +
    paragraph('Vessel’s Command') +
    '</w:tc><w:tc>' +
    paragraph(contact) +
    '</w:tc></w:tr></w:tbl>' +
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' +
    paragraph('Contents') +
    '<w:p><w:r>' +
    frame(5760000, 4320000) +
    '</w:r></w:p></w:body></w:document>'
  );
};

describe('Capa depois do salvamento nativo', () => {
  it('reserva espaço antes da primeira medição, mesmo quando a foto 4:3 cabe na primeira exportação', async () => {
    const coverPhoto = await sharp({
      create: { width: 800, height: 600, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    const docx = await buildReportDocxMsc({
      data: {},
      logo: null,
      coverPhoto,
      photos: {},
      timeLogRows: [],
    });
    const height = Number(
      getXml(docx).match(/<wp:extent [^>]*cy="(\d+)"/)?.[1],
    );
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThanOrEqual(96 * 36000);
    expect(stabilizeReportCover(docx)).toBe(docx);
  });
  it.each(['msc', 'draft', 'bqs'])(
    'limita somente o quadro da foto de capa em %s, inclusive após edição',
    (kind) => {
      const xml = documentOf('Operador ' + 'texto longo '.repeat(17), kind);
      const saved = stabilizeReportCover(packageOf(xml));
      const updated = getXml(saved);
      const [, width, height] = updated.match(
        /<wp:extent cx="(\d+)" cy="(\d+)"/,
      )!;
      expect(Number(height)).toBeLessThan(96 * 36000);
      expect(Number(width) / Number(height)).toBeCloseTo(4 / 3, 5);
      expect(updated).toContain(`<a:ext cx="${width}" cy="${height}"/>`);
      expect(updated).toContain('<a:srcRect l="20"/>');
      expect(updated.slice(updated.indexOf('PERSON'))).toBe(
        xml.slice(xml.indexOf('PERSON')),
      );
      expect(new PizZip(saved).file('word/media/untouched')!.asText()).toBe(
        'photo',
      );
      expect(stabilizeReportCover(saved)).toBe(saved);
    },
  );
  it('ancora o sumário antigo que dependia só do espaço ocupado pela capa', () => {
    const legacy = documentOf('Operador')
      .replace(frame(5760000, 4320000), frame(3200000, 2400000))
      .replace('<w:p><w:r><w:br w:type="page"/></w:r></w:p>', '');
    for (const props of [
      '',
      '<w:pPr><w:pStyle w:val="NoSpacing"/><w:pageBreakBefore w:val="0"/><w:spacing w:after="0"/></w:pPr>',
    ]) {
      const input = packageOf(
        legacy.replace(
          paragraph('Contents'),
          '<w:p>' + props + '<w:r><w:t>Contents</w:t></w:r></w:p>',
        ),
      );
      const saved = stabilizeReportCover(input);
      const body = getXml(saved);
      expect(body.match(/<w:pageBreakBefore/g)).toHaveLength(1);
      expect(body).not.toContain('w:val="0"');
      expect(body).toContain('cy="2400000"');
      expect(stabilizeReportCover(saved)).toBe(saved);
    }
  });
  it('reserva o espaço de dois parágrafos de capa antes do sumário no Draft antigo', () => {
    const original = documentOf('Operador', 'draft').replace(
      '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
      '<w:p/><w:p/>',
    );
    const saved = stabilizeReportCover(packageOf(original));
    expect(getXml(saved)).toContain('cy="3456000"');
    expect(getXml(saved).match(/<w:pageBreakBefore/g)).toHaveLength(1);
    expect(stabilizeReportCover(saved)).toBe(saved);
  });
  it('descarta apenas a seção vazia duplicada após a última entrada do sumário', () => {
    const section =
      '<w:pPr><w:sectPr><w:type w:val="nextPage"/></w:sectPr></w:pPr>';
    const entry =
      '<w:p>' +
      section +
      '<w:hyperlink w:anchor="s6"><w:r><w:instrText> PAGEREF s6 </w:instrText><w:t>Attachment</w:t></w:r></w:hyperlink></w:p>';
    const empty =
      '<w:p>' + section + '<w:r><w:rPr><w:sz w:val="2"/></w:rPr></w:r></w:p>';
    const first =
      '<w:p><w:bookmarkStart w:name="s1"/><w:r><w:t>Background</w:t></w:r></w:p>';
    const base = documentOf('Operador', 'draft').replace(
      frame(5760000, 4320000),
      frame(3200000, 2400000),
    );
    const build = (middle: string) =>
      base.replace(
        paragraph('Contents'),
        paragraph('Contents') + entry + middle + first,
      );
    const fixed = stabilizeReportCover(packageOf(build(empty)));
    expect(getXml(fixed)).toBe(build(''));
    expect(stabilizeReportCover(fixed)).toBe(fixed);
    for (const other of [
      empty.replace('</w:r>', '<w:t>Nota</w:t></w:r>'),
      empty.replace('</w:r>', '<w:drawing/></w:r>'),
      empty.replace('nextPage', 'continuous'),
      empty.replace('</w:p>', '<w:bookmarkStart w:name="manual"/></w:p>'),
    ]) {
      const original = packageOf(build(other));
      expect(stabilizeReportCover(original)).toBe(original);
    }
  });
  it('respeita quebras do Writer mesmo com espaço antes do sumário', () => {
    const base = documentOf('Operador').replace(
      frame(5760000, 4320000),
      frame(3200000, 2400000),
    );
    for (const sep of [
      '<w:pPr><w:pageBreakBefore/></w:pPr>',
      '<w:pPr><w:sectPr/></w:pPr>',
      '<w:r><w:br w:type="page"/></w:r>',
    ]) {
      const input = packageOf(
        base
          .replace('<w:r><w:br w:type="page"/></w:r>', sep)
          .replace(paragraph('Contents'), '<w:p/>' + paragraph('Contents')),
      );
      expect(stabilizeReportCover(input)).toBe(input);
    }
  });
  it('refaz a medição BQS quando os contatos ainda excedem a capa', async () => {
    const b = packageOf(documentOf('Operador', 'bqs'));
    const heights: number[] = [];
    const fitted = await paginateBqsDocx(b, async (docx) => {
      const h =
        Number(getXml(docx).match(/<wp:extent [^>]*cy="(\d+)"/)?.[1]) / 36000;
      heights.push(h);
      return { bqs_cover_end: h <= 80 ? 1 : 2 };
    });
    expect(heights).toEqual([108, 96, 80, 80]);
    expect(getXml(fitted)).toContain('cy="2880000"');
    await expect(
      paginateBqsDocx(b, async () => ({ bqs_cover_end: 2 })),
    ).rejects.toThrow(/capa/);
  });
  it('não altera documentos sem a assinatura da capa, fotos pequenas ou capítulos do corpo', () => {
    const xml = documentOf('Tripulação');
    for (const s of [
      xml.replace('Contents', 'Outro'),
      xml.replace('COMPANIES CONTACTED', 'EMPRESAS'),
      xml.replace(frame(5760000, 4320000), frame(3200000, 2400000)),
      xml.replace(frame(5760000, 4320000), ''),
      xml.replace('msc_cover', 'msc_photos_vessel'),
    ]) {
      const original = packageOf(s);
      expect(stabilizeReportCover(original)).toBe(original);
    }
  });
});
