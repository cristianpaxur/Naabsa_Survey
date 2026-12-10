/**
 * Trava antes do editor: o Word montado só é publicado se conferir com o
 * modelo do cliente (`templates/*.model-text.json`). Bloqueia dado ausente
 * ("—" ou campo vazio), texto fixo do cliente faltando ou fora de ordem e
 * restos de template. O que o operador editar depois no Collabora não passa
 * por aqui.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  documentDefects,
  documentParagraphs,
  type DocumentDefects,
  type ModelText,
} from './modelTextFidelity';

export type ClientModelType = 'draft_survey' | 'msc';

export function isClientModelType(type: unknown): type is ClientModelType {
  return type === 'draft_survey' || type === 'msc';
}

const models = new Map<ClientModelType, ModelText>();

export function loadClientModel(type: ClientModelType): ModelText {
  let model = models.get(type);
  if (!model) {
    model = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(`../../../../templates/${type}.model-text.json`, import.meta.url),
        ),
        'utf8',
      ),
    ) as ModelText;
    models.set(type, model);
  }
  return model;
}

export function clientModelDefects(
  docx: Buffer,
  type: ClientModelType,
  conditions: readonly string[],
): DocumentDefects {
  return documentDefects(
    documentParagraphs(docx),
    loadClientModel(type),
    new Set(conditions),
  );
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
