/**
 * Trava antes do editor: o Word montado só é publicado se conferir com o
 * modelo do cliente (`templates/*.model-text.json`). Bloqueia dado ausente
 * ("—" ou campo vazio), texto fixo do cliente faltando ou fora de ordem e
 * restos de template. O que o operador editar depois no Collabora não passa
 * por aqui.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PizZip from 'pizzip';
import { BQS_CLIENT_MODEL_VERSION } from '@naabsa/core';
import { bqsXmlTools, resolveBqsPhotoRegions } from './bqsPhotoRegions';
import {
  documentDefects,
  documentParagraphs,
  normalize,
  xmlParagraphs,
  type DocumentDefects,
  type DocumentParagraph,
  type ModelParagraph,
  type ModelText,
} from './modelTextFidelity';

export type ClientModelType = 'draft_survey' | 'msc' | 'bqs';

/**
 * Modelo do cliente que confere o Word deste relatório, ou `null`. O BQS só
 * a partir da v5: a v3 (ativa) e a v4 têm texto próprio, não o do cliente.
 */
export function clientModelFor(
  type: unknown,
  templateVersion?: number,
): ClientModelType | null {
  if (type === 'draft_survey' || type === 'msc') return type;
  if (
    type === 'bqs' &&
    templateVersion !== undefined &&
    templateVersion >= BQS_CLIENT_MODEL_VERSION
  )
    return 'bqs';
  return null;
}

/** `templates/bqs.v5.model-text.json`, de `scripts/build_bqs_template_v5.py`. */
interface BqsModelText {
  source_sha256: string;
  paragraphs: string[];
  contacts: string[];
}

/**
 * Campos do BQS que podem sair "—" quando a condição está desligada (core:
 * `bqsClientModelConditions`): sem a declaração do inspetor da barcaça, a
 * declaração e a diferença; sem a operação de carga, a frase de rota.
 */
const BQS_BLANK_UNLESS: Record<string, string> = {
  cargo_operation: 'cargo_operation',
  barge_open_declared_air: 'barge_open_declared',
  barge_open_difference_air: 'barge_open_declared',
  barge_close_declared_air: 'barge_close_declared',
  barge_close_difference_air: 'barge_close_declared',
};

/**
 * Notas vermelhas do Word do BQS (célula ou instrução), como `NOTE` no
 * script; "Capa C19" já é coberta pela regra comum.
 */
const BQS_ANNOTATIONS = [
  String.raw`\((?:time\s*log|barge|vessel)\s*!?\s*[A-Z]{1,3}\d+`,
  String.raw`\bobs\.\s*:`,
];

const BQS_FIELD = /\{([a-z0-9_]+)\}/g;

/**
 * O oráculo do BQS traz o texto do cliente com `{campo}`; aqui vira o formato
 * comum (`{*}`, texto normalizado). `source` é a posição no oráculo. Os
 * contatos da capa entram na ordem do documento: depois de "at {porto} Port",
 * antes do Background.
 */
function bqsClientModel(raw: BqsModelText): ModelText {
  let source = 0;
  const paragraph = (text: string): ModelParagraph => {
    const condition = [...text.matchAll(BQS_FIELD)]
      .map(([, name]) => BQS_BLANK_UNLESS[name!])
      .find(Boolean);
    return {
      source: ++source,
      text: normalize(text.replace(BQS_FIELD, '{*}')),
      ...(condition ? { blank_unless: condition } : {}),
    };
  };
  const paragraphs = raw.paragraphs.map(paragraph);
  const anchor = raw.paragraphs.findIndex((text) =>
    text.startsWith('at {cover_port} Port'),
  );
  if (anchor < 0) throw new Error('BQS: oráculo sem a linha do porto na capa.');
  paragraphs.splice(anchor + 1, 0, ...raw.contacts.map(paragraph));
  return {
    source_sha256: raw.source_sha256,
    // O builder escreve "—" em todo dado ausente; espaços entre dados seguidos
    // (frase de rota) não separam os `{*}`.
    empty_slots: 'ignore',
    annotations: BQS_ANNOTATIONS,
    paragraphs,
  };
}

const MODEL_FILES: Record<ClientModelType, string> = {
  draft_survey: 'draft_survey.model-text.json',
  msc: 'msc.model-text.json',
  bqs: 'bqs.v5.model-text.json',
};
const models = new Map<ClientModelType, ModelText>();

export function loadClientModel(type: ClientModelType): ModelText {
  let model = models.get(type);
  if (!model) {
    const raw: unknown = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(`../../../../templates/${MODEL_FILES[type]}`, import.meta.url),
        ),
        'utf8',
      ),
    );
    model = type === 'bqs' ? bqsClientModel(raw as BqsModelText) : (raw as ModelText);
    models.set(type, model);
  }
  return model;
}

/**
 * Parágrafos do BQS sem as áreas de foto: todas são opcionais e, vazias,
 * mostram "—" (`{^photos_*}`). Fotos não são texto do cliente.
 */
function bqsTextParagraphs(docx: Buffer): DocumentParagraph[] {
  const doc = bqsXmlTools.str2xml(new PizZip(docx).file('word/document.xml')!.asText());
  for (const region of Object.values(resolveBqsPhotoRegions(doc)))
    for (const block of region.blocks) block.parentNode?.removeChild(block);
  return xmlParagraphs(bqsXmlTools.xml2str(doc));
}

export function clientModelDefects(
  docx: Buffer,
  type: ClientModelType,
  conditions: readonly string[],
): DocumentDefects {
  const model = loadClientModel(type);
  const active = new Set(conditions);
  const paragraphs = type === 'msc'
    ? model.paragraphs.map(p => mscParagraph(p, active))
    : type === 'draft_survey'
      ? model.paragraphs.map(p => draftParagraph(p, active))
      : model.paragraphs;
  return documentDefects(
    type === 'bqs' ? bqsTextParagraphs(docx) : documentParagraphs(docx),
    { ...model, paragraphs },
    active,
  );
}

// Números do documento anotado do cliente. As exceções dependem do dado
// efetivo e continuam exigindo os demais números e o texto fixo da linha.
const MSC_MEASUREMENT: Record<number, string> = {
  131: 'purifier_temp', 132: 'purifier_flow', 133: 'purifier_bowl_freq',
  137: 'temp_storage_infrared', 138: 'temp_service', 139: 'temp_do',
  141: 'temp_engine_room', 142: 'temp_sea_water', 195: 'retained_after_last_discharge',
};

function mscParagraph(paragraph: ModelParagraph, active: Set<string>): ModelParagraph {
  const { source, text } = paragraph;
  if (source === 155 && active.has('logbook_only') !== active.has('vrs_only')) {
    const record = active.has('logbook_only') ? 'logbook' : 'VRS';
    return { ...paragraph, text: text.replace('logbook and VRS were', `${record} was`) };
  }
  if (source === 194 && active.has('unreported_last_discharge_date'))
    return { ...paragraph, text: 'Period: Start date not reported, up to {*} {*}, {*} .' };
  if (source === 207 && active.has('percentage_not_applicable'))
    return { ...paragraph, text: text.replace(/\{\*\} %$/, 'N/A') };
  const name = MSC_MEASUREMENT[source];
  if (name && active.has(`unreported_${name}`))
    return { ...paragraph, text: text.replace(/\{\*\}.*$/, 'Not reported') };
  return paragraph;
}

// Somente a narrativa inicial e as leituras mudam no fundeio. Conservar a
// ordem, a fase condicional e todas as demais exigências do Word do cliente.
function draftParagraph(paragraph: ModelParagraph, active: Set<string>): ModelParagraph {
  if ((paragraph.source === 193 && active.has('int_fig_vessel_not_informed')) ||
      (paragraph.source === 243 && active.has('fin_fig_vessel_not_informed')))
    return { ...paragraph, text: 'Vessel’s figures…: Not informed' };
  if (!active.has('inner_anchorage')) return paragraph;
  if (paragraph.source === 145)
    return {
      ...paragraph,
      text: paragraph.text.replace('upon berthing at {*} Terminal, shed {*}', 'at Inner Anchorage'),
      optional_slots: [3], // os dois campos de atracação não fazem parte desta frase
    };
  if ([147, 198, 248].includes(paragraph.source))
    return { ...paragraph, text: 'Draft readings: Inner Anchorage.' };
  return paragraph;
}

export class ClientModelGateError extends Error {
  constructor(
    message: string,
    readonly defects: DocumentDefects,
  ) {
    super(message);
    this.name = 'ClientModelGateError';
  }
}

const LIMIT = 6;
/** Até `LIMIT` itens distintos; repetidos aparecem uma vez, com a contagem. */
function list(items: string[]): string {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  const distinct = [...counts];
  return (
    distinct
      .slice(0, LIMIT)
      .map(([item, count]) => `«${item}»${count > 1 ? ` (${count}×)` : ''}`)
      .join('; ') + (distinct.length > LIMIT ? ` e mais ${distinct.length - LIMIT}` : '')
  );
}

/** Lança `ClientModelGateError` com o motivo em pt-BR se o documento não conferir. */
export function assertClientModelDocument(
  docx: Buffer,
  type: ClientModelType,
  conditions: readonly string[],
): void {
  const defects = clientModelDefects(docx, type, conditions);
  const parts: string[] = [];
  if (defects.missingData.length)
    parts.push(
      `Dados ausentes (preencha na revisão dos dados ou na planilha): ${list(defects.missingData)}.`,
    );
  if (defects.missingText.length)
    parts.push(
      `Texto do modelo do cliente ausente ou fora de ordem (falha do gerador; avise o suporte): ${list(defects.missingText)}.`,
    );
  if (defects.leftovers.length)
    parts.push(`Restos de modelo no documento: ${list(defects.leftovers)}.`);
  if (parts.length)
    throw new ClientModelGateError(
      `O documento não foi aberto no editor porque não confere com o modelo do cliente. ${parts.join(' ')}`,
      defects,
    );
}
