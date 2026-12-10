import { describe, expect, it } from 'vitest';
import PizZip from 'pizzip';
import { numberPagesAfterContents } from './docx-page-numbering';

const geometry =
  '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="284" w:bottom="284"/>';
const templateSection = (type = '') =>
  `<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:headerReference w:type="first" r:id="cover"/>${type}${geometry}<w:cols w:space="708"/><w:titlePg/><w:docGrid w:linePitch="360"/></w:sectPr>`;
const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const manual = paragraph('Texto revisado pelo operador — não reconstruir.');
const contents = (anchor = 's1') =>
  `${paragraph('Draft Survey')}${paragraph('Contents')}<w:p><w:hyperlink w:anchor="${anchor}"><w:r><w:t>1. Background</w:t></w:r><w:r><w:t>3</w:t></w:r></w:hyperlink></w:p>`;
const heading = (name = 's1', properties = '') =>
  `<w:p><w:pPr>${properties}</w:pPr><w:bookmarkStart w:id="1" w:name="${name}"/><w:r><w:t>Background</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>`;
const spacer =
  '<w:p><w:pPr><w:pStyle w:val="SemEspaamento"/><w:rPr><w:sz w:val="20"/></w:rPr></w:pPr></w:p>';
const numberedFooter =
  '<w:ftr><w:p><w:hyperlink r:id="mail"><w:r><w:t>surveyors@naabsa.com.br</w:t></w:r></w:hyperlink><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE \\* MERGEFORMAT</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>6</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>';
const footerRels =
  '<Relationships><Relationship Id="mail" Target="mailto:surveyors@naabsa.com.br" TargetMode="External"/></Relationships>';

function packageOf(body: string, extra: (zip: PizZip) => void = () => {}) {
  const zip = new PizZip();
  zip.file(
    'word/document.xml',
    `<w:document><w:body>${body}</w:body></w:document>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    '<Relationships><Relationship Id="footer" Type="footer" Target="footer1.xml"/></Relationships>',
  );
  zip.file('[Content_Types].xml', '<Types></Types>');
  zip.file('word/footer1.xml', numberedFooter);
  zip.file('word/_rels/footer1.xml.rels', footerRels);
  zip.file('word/media/manual.png', Buffer.from([1, 4, 7, 9]));
  extra(zip);
  return zip.generate({ type: 'nodebuffer' });
}
const xmlOf = (docx: Buffer) =>
  new PizZip(docx).file('word/document.xml')!.asText();
const sectionsOf = (docx: Buffer) =>
  xmlOf(docx).match(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g)!;
const footerOf = (docx: Buffer, section: string, type = 'default') => {
  const zip = new PizZip(docx);
  const id = new RegExp(
    `<w:footerReference\\b[^>]*w:type="${type}"[^>]*r:id="([^"]+)"`,
  ).exec(section)?.[1];
  const rel = zip
    .file('word/_rels/document.xml.rels')!
    .asText()
    .match(/<Relationship\b[^>]*\/>/g)!
    .find((r) => r.includes(`Id="${id}"`))!;
  const target = /Target="([^"]+)"/.exec(rel)![1]!;
  return zip.file(target.startsWith('/') ? target.slice(1) : `word/${target}`)!
    .asText();
};

/** Shared contract: Cover/Contents counted but unnumbered, body continues. */
function expectNumberedAfterContents(docx: Buffer, name = 's1') {
  const xml = xmlOf(docx);
  const sections = sectionsOf(docx);
  const headingAt = xml.indexOf(`w:name="${name}"`);
  const front = sections.filter((s) => xml.indexOf(s) < headingAt);
  expect(front).toHaveLength(1);
  // A quebra vai na última entrada do sumário: nenhum parágrafo fica sozinho
  // entre o sumário e o título para cair numa página em branco.
  const lastEntry = xml.lastIndexOf('w:anchor=', headingAt);
  const entryStart = Math.max(
    xml.lastIndexOf('<w:p>', lastEntry),
    xml.lastIndexOf('<w:p ', lastEntry),
  );
  expect(xml.indexOf(front[0]!)).toBeGreaterThan(entryStart);
  expect(xml.indexOf(front[0]!)).toBeLessThan(lastEntry);
  const entryEnd = xml.indexOf('</w:p>', lastEntry) + '</w:p>'.length;
  expect(xml.slice(entryEnd, headingAt).match(/<w:p\b/g)).toHaveLength(1);
  expect(front[0]).toContain('<w:titlePg/>');
  expect(front[0]).toContain('r:id="cover"');
  const frontFooter = footerOf(docx, front[0]!);
  expect(frontFooter).toContain('surveyors@naabsa.com.br');
  expect(frontFooter).not.toMatch(/PAGE|<w:t>6<\/w:t>/);
  const body = sections.find((s) => xml.indexOf(s) > headingAt)!;
  expect(body).toContain('<w:type w:val="nextPage"/>');
  expect(body).not.toContain('<w:titlePg');
  expect(body).not.toContain('w:type="first"');
  expect(footerOf(docx, body)).toBe(numberedFooter);
  expect(xml).not.toMatch(/w:start="/);
  for (const s of sections) expect(s).toContain(geometry);
}

describe('numeração contada desde a capa e exibida após o sumário', () => {
  it('Draft Survey: separa Capa/Contents sem número e não reinicia PAGE', () => {
    const original = packageOf(
      `${contents()}<w:p><w:pPr><w:spacing w:after="0"/></w:pPr></w:p>${heading()}${manual}${templateSection()}`,
    );
    const before = new PizZip(original);
    const updated = numberPagesAfterContents(original);
    expectNumberedAfterContents(updated);
    const after = new PizZip(updated);
    expect(xmlOf(updated)).toContain(manual);
    for (const part of ['word/footer1.xml', 'word/media/manual.png'])
      expect(after.file(part)!.asNodeBuffer()).toEqual(
        before.file(part)!.asNodeBuffer(),
      );
    expect(
      after.file('word/_rels/naabsa-front-footer1.xml.rels')!.asText(),
    ).toBe(footerRels);
  });

  it('MSC: tira a sequência de espaçadores e leva a quebra para a última entrada', () => {
    const original = packageOf(
      `${contents()}${spacer.repeat(24)}${heading()}${manual}${templateSection()}<w:sectPr><w:type w:val="continuous"/>${geometry}<w:titlePg/></w:sectPr>`,
    );
    const updated = numberPagesAfterContents(original);
    expectNumberedAfterContents(updated);
    const xml = xmlOf(updated);
    const between = xml.slice(
      xml.lastIndexOf('</w:hyperlink>'),
      xml.indexOf('w:name="s1"'),
    );
    expect(between.match(/<w:p\b/g)).toHaveLength(1); // só o título
    expect(xml).not.toContain('SemEspaamento');
  });

  it('documento da versão anterior: a quebra sozinha depois do sumário vai para a última entrada', () => {
    const front = templateSection().replace('r:id="footer"', 'r:id="naabsaFrontFooter1"');
    const body = templateSection()
      .replace('<w:titlePg/>', '')
      .replace('<w:headerReference w:type="first" r:id="cover"/>', '')
      .replace(geometry, `<w:type w:val="nextPage"/>${geometry}`);
    const entry =
      '<w:p><w:pPr><w:pStyle w:val="SemEspaamento"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="10150"/></w:tabs></w:pPr><w:hyperlink w:anchor="s6"><w:r><w:t>6. Attachment</w:t></w:r></w:hyperlink></w:p>';
    const carrier = `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr>${front}</w:pPr></w:p>`;
    const original = packageOf(
      `${contents()}${entry}${carrier}${heading()}${manual}${body}`,
      (zip) => {
        zip.file(
          'word/_rels/document.xml.rels',
          '<Relationships><Relationship Id="footer" Type="footer" Target="footer1.xml"/><Relationship Id="naabsaFrontFooter1" Type="footer" Target="/word/naabsa-front-footer1.xml"/></Relationships>',
        );
        zip.file(
          'word/naabsa-front-footer1.xml',
          '<w:ftr><w:p><w:r><w:t>surveyors@naabsa.com.br</w:t></w:r></w:p></w:ftr>',
        );
      },
    );
    const updated = numberPagesAfterContents(original);
    expectNumberedAfterContents(updated);
    const xml = xmlOf(updated);
    expect(xml).toContain(
      `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="10150"/></w:tabs>${front}</w:pPr><w:hyperlink w:anchor="s6">`,
    );
    expect(xml).not.toContain('w:lineRule="exact"');
    expect(xml).toContain(manual);
    expect(numberPagesAfterContents(updated)).toBe(updated);
  });

  it('com conteúdo entre o sumário e o título, mantém o parágrafo da quebra', () => {
    const note = paragraph('Nota do operador');
    const original = packageOf(
      `${contents()}${note}${heading()}${manual}${templateSection()}`,
    );
    const xml = xmlOf(numberPagesAfterContents(original));
    const between = xml.slice(xml.indexOf(note), xml.indexOf('w:name="s1"'));
    expect(between).toContain('<w:sectPr');
    expect(xml.slice(0, xml.indexOf(note))).not.toContain('<w:sectPr');
  });

  it('BQS: título com pageBreakBefore logo após o sumário e seções contínuas', () => {
    const original = packageOf(
      `${contents('bqs_s1')}${heading('bqs_s1', '<w:keepNext/><w:pageBreakBefore/>')}${manual}${templateSection('<w:type w:val="continuous"/>')}`,
    );
    const updated = numberPagesAfterContents(original);
    expectNumberedAfterContents(updated, 'bqs_s1');
    expect(xmlOf(updated)).not.toContain('<w:pageBreakBefore/>');
    expect(xmlOf(updated)).toContain('<w:keepNext/>');
  });

  it('formato da 021: mantém a divisão e remove apenas o reinício em 1', () => {
    const front = templateSection().replace(
      'r:id="footer"',
      'r:id="naabsaFrontFooter1"',
    );
    const body = templateSection()
      .replace('<w:titlePg/>', '')
      .replace('<w:headerReference w:type="first" r:id="cover"/>', '')
      .replace(geometry, `<w:type w:val="nextPage"/>${geometry}`)
      .replace('<w:cols', '<w:pgNumType w:fmt="decimal" w:start="1"/><w:cols');
    const original = packageOf(
      `${contents()}<w:p><w:pPr>${front}</w:pPr></w:p>${heading()}${manual}${body}`,
      (zip) => {
        zip.file(
          'word/_rels/document.xml.rels',
          '<Relationships><Relationship Id="footer" Type="footer" Target="footer1.xml"/><Relationship Id="naabsaFrontFooter1" Type="footer" Target="/word/naabsa-front-footer1.xml"/></Relationships>',
        );
        zip.file(
          'word/naabsa-front-footer1.xml',
          '<w:ftr><w:p><w:r><w:t>surveyors@naabsa.com.br</w:t></w:r></w:p></w:ftr>',
        );
      },
    );
    const updated = numberPagesAfterContents(original);
    const sections = sectionsOf(updated);
    expect(sections[0]).toBe(front);
    expect(sections[1]).toContain('<w:pgNumType w:fmt="decimal"/>');
    expect(xmlOf(updated)).not.toMatch(/w:start="/);
    expect(new PizZip(updated).file('word/naabsa-front-footer2.xml')).toBeNull();
  });

  it('remove PAGE deixado na parte inicial de um documento já dividido', () => {
    const original = packageOf(
      `${contents()}<w:p><w:pPr>${templateSection()}</w:pPr></w:p>${heading()}${manual}${templateSection().replace('<w:titlePg/>', '')}`,
    );
    const sections = sectionsOf(numberPagesAfterContents(original));
    expect(sections[0]).toContain('r:id="naabsaFrontFooter1"');
    expect(sections[1]).toContain('r:id="footer"');
  });

  it('reabrir um documento já ajustado mantém exatamente os mesmos bytes', () => {
    const converted = numberPagesAfterContents(
      packageOf(`${contents()}${spacer}${heading()}${manual}${templateSection()}`),
    );
    expect(numberPagesAfterContents(converted)).toBe(converted);
  });

  it('não altera documentos sem sumário ou sem rodapé padrão para reaproveitar', () => {
    const withoutContents = packageOf(
      `${paragraph('Draft Survey')}${heading()}${manual}${templateSection()}`,
    );
    expect(numberPagesAfterContents(withoutContents)).toBe(withoutContents);
    const withoutFooter = packageOf(
      `${contents()}${heading()}${manual}${templateSection().replace(/<w:footerReference\b[^>]*\/>/, '')}`,
    );
    expect(numberPagesAfterContents(withoutFooter)).toBe(withoutFooter);
  });

  it('não sobrescreve partes ou relacionamentos com o nome escolhido', () => {
    const original = packageOf(
      `${contents()}${heading()}${manual}${templateSection()}`,
      (zip) =>
        zip.file('word/naabsa-front-footer1.xml', 'preservar rodapé existente'),
    );
    const updated = new PizZip(numberPagesAfterContents(original));
    expect(updated.file('word/naabsa-front-footer1.xml')!.asText()).toBe(
      'preservar rodapé existente',
    );
    expect(updated.file('word/naabsa-front-footer2.xml')!.asText()).not.toMatch(
      /PAGE/,
    );
  });
});
