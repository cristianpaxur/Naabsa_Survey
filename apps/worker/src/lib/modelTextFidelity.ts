/**
 * Comparação do documento gerado com o texto do Word anotado do cliente.
 *
 * Os oráculos `templates/*.model-text.json` são gerados por scripts
 * versionados a partir do Word do cliente (hash conferido): cada parágrafo é o
 * texto literal do cliente, com `{*}` onde entra um dado. `normalize` e
 * `tocLabel` repetem as funções de mesmo nome desses scripts — espaços e
 * pontilhados de guia não contam como redação.
 */
import PizZip from 'pizzip';

export interface ModelParagraph {
  /** Índice do parágrafo no Word do cliente (`//w:body//w:p`). */
  source: number;
  /** Texto do cliente; `{*}` marca um dado. */
  text: string;
  /** Entrada do sumário: compara só o rótulo (sem número, guia e página). */
  toc?: boolean;
  /** Parágrafo condicional (por exemplo, fase intermediária). */
  when?: string;
  /** Índices dos `{*}` que o modelo admite vazios (ex.: partes atuantes). */
  optional_slots?: number[];
  /** Os dados podem sair "—" (não se aplica) quando a condição está desligada. */
  blank_unless?: string;
}

export interface ModelText {
  source_sha256: string;
  /**
   * `error`: `{*}` vazio é dado ausente (Draft Survey, cujo builder deixa
   * números ausentes em branco). `ignore`: o builder já escreve "—" (MSC).
   */
  empty_slots?: 'error' | 'ignore';
  /** Variações do app aceitas no documento, cada uma com motivo registrado. */
  tolerated?: { pattern: string; replacement: string; reason: string }[];
  /** Trechos que o sistema ainda não preenche: "—" ali não bloqueia. */
  manual_regions?: { when: string; reason: string }[];
  /** Notas do Word anotado deste modelo (expressões, sem diferenciar maiúsculas). */
  annotations?: string[];
  paragraphs: ModelParagraph[];
}

/** O que impede o documento de chegar ao editor como o modelo do cliente. */
export interface DocumentDefects {
  /** Dados ausentes ("—" ou `{*}` vazio), com o contexto do documento. */
  missingData: string[];
  /** Texto fixo do cliente que não aparece, na ordem. */
  missingText: string[];
  /** Restos de template, anotação do cliente ou valor inválido. */
  leftovers: string[];
}

export interface DocumentParagraph {
  text: string;
  /** Tem link interno para uma seção (entrada do sumário). */
  toc: boolean;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};
const decode = (text: string) =>
  text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity) =>
    entity.startsWith('&#')
      ? String.fromCodePoint(
          entity[2]!.toLowerCase() === 'x'
            ? parseInt(entity.slice(3, -1), 16)
            : parseInt(entity.slice(2, -1), 10),
        )
      : ENTITIES[entity]!,
  );

const TOKEN =
  /<w:p\b[^>]*?(\/)?>|<\/w:p>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<w:cr\/>|<w:hyperlink\b[^>]*\bw:anchor="s\d[^"]*"/g;

/**
 * Parágrafos do corpo na ordem do documento (um parágrafo de caixa de texto
 * vem depois do parágrafo que o contém), sem a cópia `mc:Fallback`.
 */
export function documentParagraphs(docx: Buffer): DocumentParagraph[] {
  return xmlParagraphs(new PizZip(docx).file('word/document.xml')!.asText());
}

/** Como `documentParagraphs`, a partir do `word/document.xml`. */
export function xmlParagraphs(documentXml: string): DocumentParagraph[] {
  const xml = documentXml.replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/g, '');
  const result: DocumentParagraph[] = [];
  const open: DocumentParagraph[] = [];
  for (const [tag, selfClosing, text] of xml.matchAll(TOKEN)) {
    if (tag === '</w:p>') {
      open.pop();
      continue;
    }
    if (tag.startsWith('<w:p')) {
      const paragraph = { text: '', toc: false };
      result.push(paragraph);
      if (!selfClosing) open.push(paragraph);
      continue;
    }
    const current = open.at(-1);
    if (!current) continue;
    if (tag.startsWith('<w:hyperlink')) current.toc = true;
    else if (tag === '<w:tab/>') current.text += '\t';
    else if (tag.startsWith('<w:br') || tag === '<w:cr/>') current.text += '\n';
    else current.text += decode(text ?? '');
  }
  return result;
}

export function normalize(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s*[.…]{2,}/g, '…')
    .trim();
}

export function tocLabel(text: string): string {
  return normalize(text)
    .replace(/^\d+(?:\.\d+)*\.?\s+/, '')
    .replace(/\s*\d+$/, '')
    .replace(/[.… ]+$/, '');
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Texto do cliente como expressão: literal, com `{*}` livre. */
export function modelPattern(text: string): RegExp {
  const parts = text.split('{*}');
  return new RegExp(
    `^${parts
      .map((part, index) => {
        let fixed = part;
        if (index > 0) fixed = fixed.trimStart();
        if (index < parts.length - 1) fixed = fixed.trimEnd();
        return escape(fixed);
      })
      .join('\\s*(.*?)\\s*')}$`,
  );
}

interface ModelMatch {
  paragraph: ModelParagraph;
  /** Índice no documento, ou -1 se não apareceu. */
  index: number;
  /** Valores no lugar de cada `{*}`. */
  values: string[];
  /**
   * Sem casamento exato: parágrafo seguinte que traz só o texto fixo antes do
   * primeiro dado (a linha existe, mas o dado e a unidade não saíram), ou -1.
   */
  partial: number;
}

/**
 * Casa cada parágrafo do modelo com um parágrafo inteiro do documento,
 * depois do anterior; um ausente não move a posição.
 */
function matchModel(
  document: DocumentParagraph[],
  texts: string[],
  model: ModelParagraph[],
): ModelMatch[] {
  const matches: ModelMatch[] = [];
  let position = 0;
  for (const paragraph of model) {
    const pattern = paragraph.toc ? null : modelPattern(paragraph.text);
    let values: string[] = [];
    const index = document.findIndex((candidate, at) => {
      if (at < position || candidate.toc !== Boolean(paragraph.toc)) return false;
      if (!pattern) return tocLabel(candidate.text) === paragraph.text;
      const found = pattern.exec(texts[at]!);
      if (found) values = found.slice(1);
      return Boolean(found);
    });
    const prefix = paragraph.text.split('{*}')[0]!.trim();
    const partial =
      index < 0 && !paragraph.toc && paragraph.text.includes('{*}') && prefix.length >= 4
        ? document.findIndex(
            (candidate, at) => at >= position && !candidate.toc && texts[at] === prefix,
          )
        : -1;
    matches.push({ paragraph, index, values: index < 0 ? [] : values, partial });
    if (index >= 0) position = index + 1;
  }
  return matches;
}

const describeParagraph = (paragraph: ModelParagraph) =>
  `${paragraph.toc ? 'sumário ' : ''}#${paragraph.source}: ${paragraph.text}`;

/**
 * Parágrafos do modelo que não aparecem, na ordem, no documento. Cada
 * parágrafo do modelo precisa casar com um parágrafo inteiro do documento,
 * depois do anterior; um ausente não move a posição.
 */
export function missingModelParagraphs(
  document: DocumentParagraph[],
  model: ModelParagraph[],
): string[] {
  const texts = document.map((paragraph) => normalize(paragraph.text));
  return matchModel(document, texts, model)
    .filter((match) => match.index < 0)
    .map((match) => describeParagraph(match.paragraph));
}

const LEFTOVERS: [RegExp, string][] = [
  [/\{[#/^]?[A-Za-z_][\w:]*\}/, 'campo de template não preenchido'],
  [/\b(?:undefined|NaN|null)\b|Invalid Date|\[object Object\]/, 'valor inválido'],
  [/\b(?:capa|DS ?final|DS ?Int)\s+[A-Z]{1,3}\d+\b/i, 'anotação do Word do cliente'],
];

const snippet = (text: string, size = 90) =>
  text.length > size ? `${text.slice(0, size - 1)}…` : text;

/**
 * Confere o documento montado contra o modelo do cliente, com as condições
 * do relatório (`active`: fase intermediária, partes atuantes, seções do MSC).
 * Parágrafos com `when` desligado não são exigidos.
 */
export function documentDefects(
  document: DocumentParagraph[],
  model: ModelText,
  active: ReadonlySet<string>,
): DocumentDefects {
  const tolerated = (model.tolerated ?? []).map(
    (rule) => [new RegExp(rule.pattern, 'g'), rule.replacement] as const,
  );
  const leftovers: [RegExp, string][] = [
    ...LEFTOVERS,
    ...(model.annotations ?? []).map(
      (pattern) => [new RegExp(pattern, 'i'), 'anotação do Word do cliente'] as [RegExp, string],
    ),
  ];
  const texts = document.map((paragraph) =>
    tolerated.reduce(
      (text, [pattern, replacement]) => text.replace(pattern, replacement),
      normalize(paragraph.text),
    ),
  );
  const required = model.paragraphs.filter(
    (paragraph) => !paragraph.when || active.has(paragraph.when),
  );
  const matches = matchModel(document, texts, required);
  const defects: DocumentDefects = { missingData: [], missingText: [], leftovers: [] };

  // Rótulo do dado: o último texto fixo do modelo antes do parágrafo.
  const label = (paragraph: ModelParagraph) => {
    const at = model.paragraphs.indexOf(paragraph);
    for (let i = at - 1; i >= 0; i--) {
      const text = model.paragraphs[i]!.text;
      if (!text.includes('{*}') && text.replace(/[:\s]/g, '').length > 1) return text;
    }
    return '';
  };
  // Um aviso por parágrafo do documento, na ordem do documento.
  const missingData = new Map<number, string>();
  const dataAt = (index: number, text: string) => {
    if (!missingData.has(index)) missingData.set(index, text);
  };
  for (const match of matches) {
    if (match.index < 0) {
      if (match.partial >= 0) dataAt(match.partial, snippet(texts[match.partial]!));
      else defects.missingText.push(describeParagraph(match.paragraph));
      continue;
    }
    if (model.empty_slots !== 'error') continue;
    const empty = match.values.findIndex(
      (value, slot) =>
        value.trim() === '' && !match.paragraph.optional_slots?.includes(slot),
    );
    if (empty >= 0) {
      const text = texts[match.index]!;
      const name = label(match.paragraph);
      dataAt(match.index, name ? `${snippet(name, 60)}: ${snippet(text) || '(vazio)'}` : snippet(text));
    }
  }

  // Travessão sozinho em um campo indica ausência. Entre palavras do mesmo
  // valor pode ser parte do nome do navio ou da empresa.
  // Com campos consecutivos (carga e rota), a captura também pode começar
  // com o marcador seguido do próximo dado. Examinar cada captura isolada.
  const unfilled = (value: string) => value.includes('—') &&
    value.replace(/([\p{L}\p{N}])\s*—\s*(?=\p{L})/gu, '$1').includes('—');
  const emptyDashes = new Set(matches.filter(match =>
    match.values.some(unfilled),
  ).map(match => match.index));
  const blankable = new Set(
    matches
      .filter(
        (match) =>
          match.index >= 0 &&
          match.paragraph.blank_unless &&
          !active.has(match.paragraph.blank_unless),
      )
      .map((match) => match.index),
  );
  const manual: [number, number][] = [];
  for (const region of model.manual_regions ?? []) {
    if (!active.has(region.when)) continue;
    const inside = matches.filter(
      (match) => match.index >= 0 && match.paragraph.when === region.when,
    );
    if (!inside.length) continue;
    const last = matches.indexOf(inside.at(-1)!);
    const next = matches
      .slice(last + 1)
      .find((match) => match.index >= 0 && match.paragraph.when !== region.when);
    manual.push([inside[0]!.index, next?.index ?? document.length]);
  }
  let previous = '';
  for (const [index, paragraph] of document.entries()) {
    const text = texts[index]!;
    const dashOnly = text.replace(/[—\s]/g, '').length < 3;
    if (
      (emptyDashes.has(index) || unfilled(text)) &&
      !blankable.has(index) &&
      !manual.some(([start, end]) => index >= start && index < end)
    )
      dataAt(index, dashOnly && previous ? `${snippet(previous, 60)}: ${text}` : snippet(text));
    for (const [pattern, reason] of leftovers) {
      const found = pattern.exec(paragraph.text);
      if (found) defects.leftovers.push(`${reason}: «${found[0]}» em «${snippet(text, 60)}»`);
    }
    if (text && !dashOnly) previous = text;
  }
  defects.missingData = [...missingData]
    .sort(([a], [b]) => a - b)
    .map(([, text]) => text);
  return defects;
}
