import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import sharp from 'sharp';
import { buildReportDocxFromTemplate } from './buildDocxFromTemplate';
import { buildReportDocx, buildReportDocxLegacy } from './buildDocx';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQI12NQSpv5HwAD8AIho+x3HQAAAABJRU5ErkJggg==',
  'base64',
);

function documentText(docx: Buffer): string {
  const xml = new PizZip(docx).file('word/document.xml')!.asText();
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>(.*?)<\/w:t>/gs)]
    .map((match) => match[1]).join('\n');
}

it.each([
  ['template', buildReportDocx],
  ['rollback nativo', buildReportDocxLegacy],
] as const)('mostra a data de término após a meia-noite no DOCX (%s)', async (_name, build) => {
  const text = documentText(await build({
    data: {
      terminal: 'TEG',
      initial_date: '2026-10-26', initial_start: '23:20', initial_end: '02:00',
      intermediate_date: '2026-10-31', intermediate_start: '22:30', intermediate_end: '00:00',
      intermediate_cargo_quantity: 60000,
      final_date: '2026-12-31', final_start: '23:00', final_end: '01:30',
    },
    variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {}, acting: {},
  }));

  expect(text).toContain('The initial Draft Survey was carried out on October 26th, 2026, upon berthing at TEG Terminal');
  expect(text).toContain('from 23:20h up to 02:00h on October 27th, 2026 (local time)');
  expect(text).toContain('The intermediate Draft Survey was carried out on October 31st, 2026, from 22:30 up to 00:00 h on November 1st, 2026 (local time)');
  expect(text).toContain('The final Draft Survey was carried out on December 31st, 2026, from 23:00 up to 01:30 h on January 1st, 2027 (local time)');
});

describe.each([
  ['template', buildReportDocxFromTemplate],
  ['rollback nativo', buildReportDocxLegacy],
] as const)('precisão Draft Survey: %s', (_name, build) => {
  it('aplica precisão ao campo numérico Delivered, antes exibido como texto', async () => {
    const text = documentText(await build({
      data: { delivered: 1981 }, numberFormats: { delivered: 1 },
      variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {}, acting: {},
    }));
    expect(text.split('\n').filter((value) => /^1981(?:\.\d+)?$/.test(value))).toEqual(['1981.0']);
  });
  it.each([[0, '81'], [1, '81.0'], [2, '81.00'], [3, '81.000']] as const)(
    'renderiza Summer DWT com %i casas sem outro literal concorrente',
    async (decimals, expected) => {
      const docx = await build({
        data: { summer_dwt: 81 }, numberFormats: { summer_dwt: decimals },
        variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {}, acting: {},
      });
      const xml = new PizZip(docx).file('word/document.xml')!.asText();
      const row = (xml.match(/<w:tr\b[^>]*>.*?<\/w:tr>/gs) ?? [])
        .find((entry) => entry.includes('Summer DWT'));
      expect(row).toBeDefined();
      const text = [...row!.matchAll(/<w:t(?:\s[^>]*)?>(.*?)<\/w:t>/gs)]
        .map((match) => match[1]).join('');
      expect(text.match(/81(?:\.\d+)?/g)).toEqual([expected]);
    },
  );

  it('aplica o mapa em particulares, leituras e figures sem alterar acting-as', async () => {
    const docx = await build({
      data: { loa: 228.9, net_tonnage: 12345, init_fwd_mean: 4.5,
        init_fwd_corr: 4.5, init_heel: 0, init_deflection: 2,
        fin_fig_shore_scale: 1250, fin_fig_naabsa: 1250, fin_fig_vessel: 1250,
        fin_fig_diff_mt: -1.5, fin_fig_diff_pct: 0.12 },
      numberFormats: { loa: 3, net_tonnage: 0, init_fwd_mean: 1,
        init_fwd_corr: 2, init_heel: 0, init_deflection: 2,
        fin_fig_shore_scale: 1, fin_fig_naabsa: 1, fin_fig_vessel: 1,
        fin_fig_diff_mt: 1, fin_fig_diff_pct: 2 },
      variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {},
      acting: { final: [['Role'], ["Terminal's Surveyor", '', '', '', '', '', '', '', '5000']] },
    });
    const text = documentText(docx);
    const xml = new PizZip(docx).file('word/document.xml')!.asText();
    const rows = (xml.match(/<w:tr\b[^>]*>.*?<\/w:tr>/gs) ?? []).map((row) =>
      [...row.matchAll(/<w:tc\b[^>]*>(.*?)<\/w:tc>/gs)].map((cell) =>
        [...cell[1]!.matchAll(/<w:t(?:\s[^>]*)?>(.*?)<\/w:t>/gs)].map((match) => match[1]).join('')).join(' '));
    const numbersInRow = (label: string) => rows.find((row) => row.includes(label))
      ?.match(/-?\d+(?:,\d{3})*(?:\.\d+)?/g);
    expect(numbersInRow('LOA')).toEqual(['228.900']);
    expect(numbersInRow('Net tonnage')).toEqual(['12,345']);
    expect(numbersInRow('Fwd')).toEqual(['4.5', '4.50']);
    expect(numbersInRow('Ms')).toEqual(['0']);
    expect(numbersInRow('Aft')).toEqual(['2.00']);
    for (const expected of ['1,250.0 MT', '- 1.5 MT', '+ 0.12 %', '5,000.000 MT']) expect(text).toContain(expected);
    expect(text).not.toContain('1,250.000 MT');
    expect(text).not.toContain('- 1.500 MT');
  });

  it('omite números não finitos e aceita mapas ausentes', async () => {
    const text = documentText(await build({
      data: { delivered: Number.NaN, summer_dwt: Number.NaN, loa: Infinity, init_fwd_mean: null,
        init_heel: -Infinity, fin_fig_diff_mt: Infinity },
      variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {}, acting: {},
    }));
    expect(text).not.toMatch(/NaN|Infinity|null|undefined/);
  });
});

describe('buildReportDocxFromTemplate', () => {
  it('remove os espaçadores depois do sumário e põe a quebra de seção na última entrada', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: { intermediate_date: '2026-11-23' },
      variant: 'loading',
      logo: null,
      sheetImages: {},
      phasePhotos: {},
      acting: {},
    });
    const xml = new PizZip(docx).file('word/document.xml')!.asText();
    const heading = xml.indexOf('w:name="s1"');
    const lastTocEntry = xml.lastIndexOf('w:anchor="s7"', heading);
    expect(lastTocEntry).toBeGreaterThan(-1);
    const startOfEntry = xml.lastIndexOf('<w:p ', lastTocEntry);
    const endOfEntry = xml.indexOf('</w:p>', lastTocEntry) + '</w:p>'.length;
    // The last entry ends the front section: nothing can fall onto a blank page.
    expect(xml.slice(startOfEntry, lastTocEntry)).toContain('<w:sectPr');
    const between = xml.slice(endOfEntry, heading);
    expect(between).not.toContain('<w:sectPr');
    expect(between.match(/<w:p\b/g)).toHaveLength(1);
  });

  it('usa só o nome do porto na capa e preserva Delivered textual e os horários das fases', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: {
        port: 'PARANAGUA, BRAZIL', delivered: '2023',
        initial_date: '2026-08-13', initial_start: '07:10', initial_end: '08:50',
        final_date: '2026-08-18', final_start: '06:30', final_end: '08:00',
      },
      variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {}, acting: {},
    });
    const text = documentText(docx);
    expect(text).toContain('PARANAGUA');
    expect(text).not.toContain('PARANAGUA, BRAZIL');
    expect(text).toContain('2023');
    expect(text).toContain('August 13th, 2026, upon berthing');
    expect(text).toContain('from 07:10h up to 08:50h');
    expect(text).toContain('August 18th, 2026, from 06:30 up to 08:00 h');
  });

  it('mantém a grade original e impede a divisão das três tabelas Draft readings', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: { intermediate_date: '2026-08-15', intermediate_cargo_quantity: 60000 },
      variant: 'loading', logo: null, sheetImages: {}, phasePhotos: {}, acting: {},
    });
    const xml = new PizZip(docx).file('word/document.xml')!.asText();
    for (const bookmark of ['s3_1', 's4_1', 's5_1']) {
      const table = xml.match(new RegExp(`w:name="${bookmark}"(?:(?!<\\/w:p>).)*<\\/w:p>(<w:tbl\\b.*?<\\/w:tbl>)`, 's'))?.[1] ?? '';
      expect(table, bookmark).toContain('<w:tblStyle w:val="Tabelacomgrade"/>');
      // O original só mostra a grade em Initial. Nas demais, o próprio
      // Word define seis bordas "none" sobre o estilo Table Grid.
      if (bookmark === 's3_1') expect(table).not.toContain('<w:tblBorders>');
      else {
        const borders = table.match(/<w:tblBorders>.*?<\/w:tblBorders>/s)?.[0] ?? '';
        expect(borders.match(/w:val="none"/g), bookmark).toHaveLength(6);
      }
      expect(table.match(/<w:cantSplit\/>/g)).toHaveLength(4);
    }
  });

  it.each([false, true])('excludes the reference vessel and source worksheets from the DOCX package (with photos: %s)', async (withPhotos) => {
    const zip = new PizZip(await buildReportDocxFromTemplate({
      data: {}, variant: 'loading', logo: null, acting: {},
      coverPhoto: withPhotos ? PNG : null,
      sheetImages: { initial: PNG, final: PNG },
      phasePhotos: withPhotos ? { initial: [PNG], final: [PNG] } : {},
    }));
    const rels = zip.file('word/_rels/document.xml.rels')!.asText();
    const body = zip.file('word/document.xml')!.asText();
    const cover = body.slice(0, body.indexOf('>Contents</w:t>'));
    // Word and Collabora must fit the same contacts below the full frame.
    expect(cover.match(/w:lineRule="exact"/g)).toHaveLength(33);
    expect(cover).toContain('<wp:extent cx="5181600" cy="3886200"/>');
    const picture = cover.match(/<w:p\b[^>]*>.*?<\/w:p>/gs)?.find(p => p.includes('<w:drawing>'));
    expect(picture).toBeDefined();
    expect(picture).not.toContain('w:lineRule="exact"');
    for (const original of ['image1.jpeg', 'image2.emf', 'image3.png']) {
      expect(zip.file('word/media/' + original), original).toBeNull();
      expect(rels).not.toContain('media/' + original);
    }
    const media = Object.keys(zip.files).filter((name) => /^word\/media\/.+/.test(name));
    expect(media).toContain('word/media/image4.jpg');
    const embeds = [...body.matchAll(/r:embed="([^"]+)"/g)];
    expect(embeds).toHaveLength(withPhotos ? 5 : 3);
    const used = new Set(['word/media/image4.jpg']);
    for (const [index, [, id]] of embeds.entries()) {
      const rel = rels.match(new RegExp(`<Relationship [^>]*Id="${id}"[^>]*>`))![0];
      const file = 'word/' + rel.match(/Target="([^"]+)"/)![1];
      used.add(file);
      const image = zip.file(file)!.asNodeBuffer();
      const { width, height } = await sharp(image).metadata();
      const pixel = await sharp(image)
        .extract({ left: Math.floor(width! / 2), top: Math.floor(height! / 2), width: 1, height: 1 })
        .ensureAlpha().raw().toBuffer();
      expect([...pixel]).toEqual(!withPhotos && index === 0
        ? [0, 0, 0, 0] : [34, 102, 153, 255]);
    }
    expect(new Set(media)).toEqual(used);
  });

  it('leaves empty photo and sheet frames transparent in an editable draft', async () => {
    const zip = new PizZip(await buildReportDocxFromTemplate({
      data: {}, variant: 'loading', logo: null, acting: {}, sheetImages: {}, phasePhotos: {},
    }));
    const frames = zip.file(/^word\/media\/image_generated_\d+\.png$/);
    expect(frames).toHaveLength(3);
    for (const frame of frames) {
      const pixel = await sharp(frame.asNodeBuffer()).ensureAlpha().raw().toBuffer();
      expect([...pixel]).toEqual([0, 0, 0, 0]);
    }
  });

  it('does not embed a damaged PNG merely because it has the image signature', async () => {
    const broken = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lW8UqAAAAABJRU5ErkJggg==',
      'base64',
    );
    await expect(buildReportDocxFromTemplate({
      data: {}, variant: 'loading', logo: null, acting: {}, sheetImages: {}, phasePhotos: {},
      coverPhoto: broken,
    })).rejects.toThrow(/foto de capa/i);
  });

  it('renders image paragraphs as valid sibling paragraphs for Collabora', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: { intermediate_date: '2026-09-14', intermediate_cargo_quantity: 60000 },
      variant: 'loading',
      logo: null,
      coverPhoto: PNG,
      sheetImages: { initial: PNG, intermediate: PNG, final: PNG },
      phasePhotos: { initial: [PNG], intermediate: [PNG], final: [PNG] },
      acting: {},
    });

    const zip = new PizZip(docx);
    const documentXml = zip.file('word/document.xml')!.asText();

    expect(documentXml.match(/<w:drawing>/g)).toHaveLength(7);
    expect(documentXml).not.toMatch(
      /<w:r(?:\s[^>]*)?>(?:(?!<\/w:r>).)*<w:p(?:\s|>)/s,
    );
    const imageParagraphs =
      documentXml.match(/<w:p\b[^>]*>.*?<w:drawing>.*?<\/w:p>/gs) ?? [];
    expect(imageParagraphs).toHaveLength(7);
    expect(
      imageParagraphs.every((paragraph) =>
        paragraph.includes('<w:jc w:val="center"/>'),
      ),
    ).toBe(true);
    expect(documentXml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
    const contentsParagraph =
      documentXml.match(
        /<w:p\b[^>]*>(?:(?!<\/w:p>).)*<w:t>Contents<\/w:t>(?:(?!<\/w:p>).)*<\/w:p>/s,
      )?.[0] ?? '';
    expect(contentsParagraph).toContain('<w:pageBreakBefore/>');
    const backgroundParagraph =
      documentXml.match(
        /<w:p\b[^>]*>(?:(?!<\/w:p>).)*w:name="s1"(?:(?!<\/w:p>).)*<\/w:p>/s,
      )?.[0] ?? '';
    expect(backgroundParagraph).not.toContain('<w:pageBreakBefore/>');
    expect(documentXml).toContain('<wp:extent cx="5181600" cy="3886200"/>');

    const paragraphs =
      documentXml.match(/<w:p\b[^>]*>(?:(?!<\/w:p>).)*<\/w:p>/gs) ?? [];
    const sheetHeadings = paragraphs.filter((paragraph) =>
      /w:name="s[345]_5"/.test(paragraph),
    );
    expect(sheetHeadings).toHaveLength(3);
    for (const heading of sheetHeadings) {
      expect(heading).toContain('<w:keepNext/>');
      expect(heading).not.toContain('<w:pageBreakBefore/>');
    }
    for (const phase of [3, 4, 5]) {
      const readingsEnd = documentXml.indexOf(
        '</w:p>',
        documentXml.indexOf(`w:name="s${phase}_1"`),
      );
      expect(documentXml.slice(readingsEnd + 6)).toMatch(/^<w:tbl\b/);

      const detailsEnd = documentXml.indexOf(
        '</w:p>',
        documentXml.indexOf(`w:name="s${phase}_5"`),
      );
      expect(documentXml.slice(detailsEnd + 6)).toMatch(
        /^<w:p\b(?:(?!<\/w:p>).)*<w:drawing>/s,
      );
    }
    const initialReadingsTable =
      documentXml.match(
        /w:name="s3_1"(?:(?!<\/w:p>).)*<\/w:p>(<w:tbl\b.*?<\/w:tbl>)/s,
      )?.[1] ?? '';
    const readingRows =
      initialReadingsTable.match(/<w:tr\b[^>]*>.*?<\/w:tr>/gs) ?? [];
    expect(readingRows).toHaveLength(4);
    for (const row of readingRows) expect(row).toContain('<w:cantSplit/>');
    for (const row of readingRows.slice(0, -1)) {
      expect(row).toContain('<w:keepNext/>');
    }
    expect(
      sheetHeadings.map((paragraph) => paragraph.includes('<w:keepNext/>')),
    ).toEqual([true, true, true]);

    const headingsThatCannotBeOrphans = paragraphs.filter((paragraph) =>
      /w:name="(?:s[345](?:_1)?|s6(?:_[123])?|s7)"/.test(paragraph),
    );
    expect(headingsThatCannotBeOrphans).toHaveLength(11);
    expect(
      headingsThatCannotBeOrphans.every((paragraph) =>
        paragraph.includes('<w:keepNext/>'),
      ),
    ).toBe(true);

    for (const bookmark of ['s6', 's6_1', 's6_2', 's6_3', 's7']) {
      expect(documentXml).toContain(`w:name="${bookmark}"`);
      expect(documentXml).toContain(`w:anchor="${bookmark}"`);
    }
    expect(documentXml).not.toMatch(/w:(?:name|anchor)="s[345]_6"/);
    expect(documentXml.match(/Photographic Report/g)).toHaveLength(2);
    expect(documentXml).toContain('6.1. Initial');
    expect(documentXml).toContain('6.2. Intermediate');
    expect(documentXml).toContain('6.3. Final');
    expect(documentXml).not.toMatch(/\{(?:photo|toc)_/);

    const paragraphIndex = (marker: string) =>
      paragraphs.findIndex((paragraph) => paragraph.includes(marker));
    const drawings = paragraphs
      .map((paragraph, index) =>
        paragraph.includes('<w:drawing>') ? index : -1,
      )
      .filter((index) => index >= 0);
    const order = [
      paragraphIndex('w:name="s3_5"'),
      drawings[1]!,
      paragraphIndex('w:name="s4_5"'),
      drawings[2]!,
      paragraphIndex('w:name="s5_5"'),
      drawings[3]!,
      paragraphIndex('w:name="s6"'),
      paragraphIndex('w:name="s6_1"'),
      drawings[4]!,
      paragraphIndex('w:name="s6_2"'),
      drawings[5]!,
      paragraphIndex('w:name="s6_3"'),
      drawings[6]!,
      paragraphIndex('w:name="s7"'),
    ];
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('omits the intermediate photographic report when the phase is absent', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: {},
      variant: 'loading',
      logo: null,
      coverPhoto: PNG,
      sheetImages: { initial: PNG, intermediate: PNG, final: PNG },
      phasePhotos: { initial: [PNG], intermediate: [PNG], final: [PNG] },
      acting: {},
    });

    const documentXml = new PizZip(docx).file('word/document.xml')!.asText();
    expect(documentXml.match(/<w:drawing>/g)).toHaveLength(5);
    expect(documentXml).toContain('w:name="s6_1"');
    expect(documentXml).not.toMatch(/w:(?:name|anchor)="s6_2"/);
    expect(documentXml).toContain('w:name="s6_3"');
    expect(documentXml).toContain('5.1. Initial');
    expect(documentXml).toContain('5.2. Final');
    expect(documentXml).not.toContain('5.3. Final');
    expect(documentXml).not.toContain('Intermediate');
    expect(documentXml.match(/Photographic Report/g)).toHaveLength(2);
  });

  it('uses at most two photo columns and preserves the single-photo layout', async () => {
    const docx = await buildReportDocxFromTemplate({
      data: { intermediate_date: '2026-09-14', intermediate_cargo_quantity: 60000 },
      variant: 'loading',
      logo: null,
      coverPhoto: PNG,
      sheetImages: { initial: PNG, intermediate: PNG, final: PNG },
      phasePhotos: {
        initial: [PNG, PNG, PNG, PNG, PNG, PNG],
        intermediate: [PNG, PNG],
        final: [PNG],
      },
      acting: {},
    });

    const documentXml = new PizZip(docx).file('word/document.xml')!.asText();
    const phaseXml = (start: string, end: string) => {
      const from = documentXml.indexOf(`w:name="${start}"`);
      const to = documentXml.indexOf(`w:name="${end}"`, from + 1);
      return documentXml.slice(from, to);
    };
    const initial = phaseXml('s6_1', 's6_2');
    const intermediate = phaseXml('s6_2', 's6_3');
    const final = phaseXml('s6_3', 's7');

    expect(initial.match(/<w:tbl>/g)).toHaveLength(1);
    expect(initial.match(/<w:tr>/g)).toHaveLength(3);
    expect(initial.match(/<w:tc>/g)).toHaveLength(6);
    expect(initial.match(/<w:drawing>/g)).toHaveLength(6);
    expect(initial).toContain('<w:jc w:val="center"/>');
    expect(intermediate.match(/<w:tbl>/g)).toHaveLength(1);
    expect(intermediate.match(/<w:tr>/g)).toHaveLength(1);
    expect(intermediate.match(/<w:tc>/g)).toHaveLength(2);
    expect(final).not.toContain('<w:tbl>');
    expect(final.match(/<w:drawing>/g)).toHaveLength(1);
    expect(initial).toContain('<w:tblW w:w="9360" w:type="dxa"/>');
    expect(initial).toContain('<w:gridCol w:w="4680"/>');
    expect(intermediate).toContain('<w:tblW w:w="10260" w:type="dxa"/>');
    expect(intermediate).toContain('<w:gridCol w:w="5130"/>');
    expect(documentXml).toContain('<wp:extent cx="2571750" cy="1933575"/>');
    expect(documentXml).toContain('<wp:extent cx="3143250" cy="2362200"/>');
    expect(documentXml).toContain('<wp:extent cx="5181600" cy="3886200"/>');
    expect(documentXml.match(/<w:cantSplit\/>/g)).toHaveLength(16);
    const initialPhotoHeading =
      documentXml.match(
        /<w:p\b[^>]*>(?:(?!<\/w:p>).)*w:name="s6_1"(?:(?!<\/w:p>).)*<\/w:p>/s,
      )?.[0] ?? '';
    expect(initialPhotoHeading).not.toContain('<w:pageBreakBefore/>');
    const intermediateHeading =
      documentXml.match(
        /<w:p\b[^>]*>(?:(?!<\/w:p>).)*w:name="s4"(?:(?!<\/w:p>).)*<\/w:p>/s,
      )?.[0] ?? '';
    expect(intermediateHeading).not.toContain('<w:pageBreakBefore/>');
  });

  it('encaixa fotos verticais sem esticar ou cortar e mantém a ordem em uma grade ímpar', async () => {
    const portrait = await sharp({
      create: { width: 540, height: 1080, channels: 3, background: '#ee2200' },
    }).png().toBuffer();
    const wide = await sharp({
      create: { width: 1200, height: 600, channels: 3, background: '#0033cc' },
    }).png().toBuffer();
    const zip = new PizZip(await buildReportDocxFromTemplate({
      data: {}, variant: 'loading', logo: null, acting: {}, sheetImages: {},
      phasePhotos: { initial: [portrait, wide, portrait], final: [wide] },
    }));
    const xml = zip.file('word/document.xml')!.asText();
    const gallery = xml.slice(xml.indexOf('w:name="s6_1"'), xml.indexOf('w:name="s7"'));
    expect(gallery.match(/<w:tr>/g)).toHaveLength(2);
    const rels = zip.file('word/_rels/document.xml.rels')!.asText();
    const colors = [];
    for (const [, id] of gallery.matchAll(/r:embed="([^"]+)"/g)) {
      const target = rels.match(new RegExp(`<Relationship(?=[^>]*Id="${id}")[^>]*Target="([^"]+)"`))![1]!;
      const bytes = zip.file('word/' + target)!.asNodeBuffer();
      const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const pixel = (x: number, y: number) => {
        const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 3;
        return data.subarray(i, i + 3).toString('hex');
      };
      const color = pixel(0.5, 0.5);
      colors.push(color);
      expect(info.width / info.height).toBeCloseTo(4 / 3, 2);
      expect(pixel(0.1, 0.5)).toBe(color === 'ee2200' ? 'ffffff' : color);
      expect(pixel(0.5, 0.1)).toBe(color === '0033cc' ? 'ffffff' : color);
    }
    expect(colors).toEqual(['ee2200', '0033cc', 'ee2200', '0033cc']);
  });

  it('limits embedded photo pixels and supports a compact physical scale', async () => {
    const largeJpeg = await sharp({
      create: {
        width: 2500,
        height: 1875,
        channels: 3,
        background: { r: 80, g: 120, b: 160 },
      },
    })
      .jpeg({ quality: 82 })
      .toBuffer();
    const docx = await buildReportDocxFromTemplate({
      data: {},
      variant: 'loading',
      logo: null,
      coverPhoto: largeJpeg,
      sheetImages: { initial: PNG, final: PNG },
      phasePhotos: { initial: [largeJpeg], final: [largeJpeg] },
      acting: {},
      photoScale: 0.92,
    });

    const zip = new PizZip(docx);
    const media = Object.keys(zip.files).filter((name) =>
      /^word\/media\/image_generated_\d+\.png$/.test(name),
    );
    const largeMedia = await Promise.all(
      media.map(async (name) => {
        const bytes = zip.file(name)!.asNodeBuffer();
        const meta = await sharp(bytes).metadata();
        return { bytes, width: meta.width ?? 0, height: meta.height ?? 0 };
      }),
    );
    expect(
      largeMedia.some((image) => image.width === 1000 && image.height === 750),
    ).toBe(true);
    expect(
      Math.max(...largeMedia.map((image) => image.width)),
    ).toBeLessThanOrEqual(1368);
    const documentXml = zip.file('word/document.xml')!.asText();
    expect(documentXml).toContain('<wp:extent cx="4762500" cy="3571875"/>');
  });
});
