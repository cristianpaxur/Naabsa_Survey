/**
 * Montagem inicial do Word a partir de planilha e fotos, e geração do PDF
 * final a partir do arquivo imutável aprovado. Nunca refazer o Word aprovado.
 *
 * Concorrência: 1 (RNF-04) — LibreOffice é pesado, registrada em index.ts.
 */
import { createHash } from 'crypto';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { hasPdfEnvelope } from '../lib/pdfIntegrity';
import {
  runExtraction,
  readMscTimeLog,
  collectFields,
  resolveReportData,
  resolveDisplayDecimals,
  resolveVariant,
  normalizeCell,
  recoverReportSourceData,
  DRAFT_SURVEY_SHEET_PHASES,
  DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD,
  draftSurveySheetImagePath,
  isReportSpreadsheet,
  isReportWord,
  isValidPhotoCrop,
  type PhotoCrop,
  hasDraftSurveyIntermediate,
  validateDraftSurveyIntermediate,
  bqsClientModelConditions,
  type DraftSurveySheetPhase as SheetPhase,
  type ReportSpec,
  type FieldValue,
  type NumberFormatMap,
} from '@naabsa/core';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { getServiceClient } from '../lib/supabase';
import { buildReportDocx, type DocxInput } from '../lib/buildDocx';
import { draftSurveyModelConditions } from '../lib/buildDocxFromTemplate';
import type { DocxInputMsc } from '../lib/buildDocxMsc';
import {
  BQS_PHOTO_SLOTS,
  bqsTemplateForSource,
  auditBqsCalculations,
  getBqsBlockingIssues,
  isBqsTemplateVersion,
  readBqsTimeLog,
  type DocxInputBqs,
} from '../lib/buildDocxBqs';
import { convertDocxToPdf, measureBookmarkPages } from '../lib/soffice';
import { renderSheetPng } from '../lib/sheetImage';
import { validateDocumentLayout } from '../lib/documentLayoutQa';

export interface GeneratePdfPayload {
  reportId: string;
  approvedRevision?: number;
}

export const GENERATE_PDF_QUEUE = 'generate_pdf';
export const GENERATE_PDF_CONCURRENCY = 1;
export const GENERATE_PDF_RETRY_LIMIT = 2;
// Orçamento total (.docx 2-pass + LibreOffice). Os limites duros por etapa ficam
// em lib/soffice.ts (medição 90s, conversão 120s) — eles matam processos travados.
export const GENERATE_PDF_TIMEOUT_S = 300;

const BUCKET = 'reports';

export function missingRequiredSheetPhases(
  images: Record<SheetPhase, Buffer | null>,
  hasIntermediate: boolean,
): SheetPhase[] {
  const required: SheetPhase[] = hasIntermediate
    ? ['initial', 'intermediate', 'final']
    : ['initial', 'final'];
  return required.filter((phase) => !images[phase]);
}

/** Logo NAABSA, cacheado. Null se indisponível (header cai em texto). */
let logoCache: Buffer | null | undefined;
async function fetchLogo(): Promise<Buffer | null> {
  if (logoCache !== undefined) return logoCache;
  try {
    // 1) Arquivo EMPACOTADO no worker — robusto, sem depender do web/APP_BASE_URL.
    const localPath = join(import.meta.dirname, '../../assets/naabsa-logo.jpg');
    if (existsSync(localPath)) {
      logoCache = await readFile(localPath);
      return logoCache;
    }
    // 2) Fallback: busca no web via APP_BASE_URL, se configurado.
    const base = process.env['APP_BASE_URL'];
    const res = base ? await fetch(`${base}/naabsa-logo.jpg`, { signal: AbortSignal.timeout(7000) }) : null;
    logoCache = res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
  } catch {
    logoCache = null;
  }
  return logoCache;
}

const toStr = (m: unknown): string[][] =>
  Array.isArray(m)
    ? (m as unknown[][]).map((r) => r.map((c) => (c == null ? '' : String(c))))
    : [];

/** Nunca publicar a imagem inteira se o operador selecionou apenas um recorte. */
async function applyCrop(buf: Buffer, crop: PhotoCrop | null, slot: string): Promise<Buffer> {
  try {
    const meta = await sharp(buf).metadata();
    const W = meta.width ?? 0,
      H = meta.height ?? 0;
    if (!W || !H) throw new Error('Imagem sem dimensões.');
    if (crop == null) return buf;
    if (!isValidPhotoCrop(crop)) throw new Error('Recorte inválido.');
    const left = Math.max(0, Math.min(W - 1, Math.round(crop.x * W)));
    const top = Math.max(0, Math.min(H - 1, Math.round(crop.y * H)));
    const width = Math.max(1, Math.min(W - left, Math.round(crop.width * W)));
    const height = Math.max(1, Math.min(H - top, Math.round(crop.height * H)));
    return await sharp(buf).extract({ left, top, width, height }).toBuffer();
  } catch {
    throw new Error(crop == null
      ? `A foto de ${slot} está ilegível. Substitua ou remova a foto.`
      : `Falha no recorte da foto de ${slot}. Refaça o recorte ou substitua a foto.`);
  }
}

async function download(
  svc: ReturnType<typeof getServiceClient>,
  path: string,
) {
  const { data, error } = await svc.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

// Uma foto já alocada não pode desaparecer por falha de consulta ou download.
// Fotografias sem posição ficam fora do relatório por decisão do operador.
async function assignedPhotos<Slot extends string>(
  svc: ReturnType<typeof getServiceClient>,
  reportId: string,
  slots: readonly Slot[],
  hasIntermediate = true,
): Promise<Partial<Record<Slot, Buffer[]>>> {
  const { data, error } = await svc
    .from('report_photos')
    .select('slot_id,processed_path,position,crop,status,ai_suggested')
    .eq('report_id', reportId)
    .is('removed_at', null)
    .not('slot_id', 'is', null)
    .order('position', { ascending: true });
  if (error || !data) throw new Error('Não foi possível conferir as fotos. Tente novamente.');
  const photos: Partial<Record<Slot, Buffer[]>> = {};
  for (const photo of data as {
    slot_id: string;
    processed_path: string | null;
    status: string;
    ai_suggested: boolean;
    crop: PhotoCrop | null;
  }[]) {
    const slot = photo.slot_id as Slot;
    if (slot === 'photos_intermediate' && !hasIntermediate) continue;
    if (!slots.includes(slot) || photo.status !== 'done' ||
        photo.ai_suggested !== false || !photo.processed_path?.startsWith(reportId + '/') ||
        !/^photos\/processed\/[\w-]+\.(jpe?g|png)$/i.test(photo.processed_path.slice(reportId.length + 1)))
      throw new Error(`Confira a foto pendente ou inválida em ${slot} na etapa Fotos.`);
    if (slot === 'cover' && photos[slot]?.length)
      throw new Error('Há mais de uma foto de capa. Selecione somente uma na etapa Fotos.');
    const buffer = await download(svc, photo.processed_path);
    if (!buffer?.length)
      throw new Error(`Falha ao baixar a foto de ${slot}. Tente novamente ou substitua a foto.`);
    (photos[slot] ??= []).push(await applyCrop(buffer, photo.crop, slot));
  }
  return photos;
}

export interface ReportRow {
  status: string;
  working_docx_path: string | null;
  working_docx_revision: number;
  working_docx_generation: string;
  approved_docx_path: string | null;
  approved_docx_revision: number | null;
  variant: string | null;
  spec_id: string;
  extracted_data: unknown;
  operator_overrides: unknown;
  extracted_number_formats?: NumberFormatMap | null;
  operator_number_formats?: NumberFormatMap | null;
  spreadsheet_path: string | null;
  created_by: string | null;
  pdf_paths: string[] | null;
  /** Slug do report_type — usado para escolher o builder (msc, draft_survey). */
  type_slug?: string | null;
  photo_assignment_revision?: number;
  data_revision?: number;
}

export async function loadReport(
  svc: ReturnType<typeof getServiceClient>,
  reportId: string,
): Promise<ReportRow | null> {
  const { data, error } = await svc
    .from('reports')
    .select(
      'status, working_docx_path, working_docx_revision, working_docx_generation, approved_docx_path, approved_docx_revision, variant, spec_id, extracted_data, operator_overrides, extracted_number_formats, operator_number_formats, spreadsheet_path, created_by, pdf_paths, photo_assignment_revision, data_revision, report_types(slug)',
    )
    .eq('id', reportId)
    .is('deleted_at', null)
    .single();
  if (error || !data) return null;
  const row = data as unknown as ReportRow & {
    report_types: { slug: string } | null;
  };
  return { ...row, type_slug: row.report_types?.slug ?? null };
}

/** Próxima versão do PDF a partir dos caminhos existentes (final-v{n}.pdf). */
export function nextPdfVersion(paths: string[]): number {
  let max = 0;
  for (const p of paths) {
    const m = /final-v(\d+)(?:-r\d+)?\.pdf$/.exec(p);
    if (m) max = Math.max(max, parseInt(m[1]!, 10));
  }
  return max + 1;
}

/**
 * Monta o `working.docx` a partir dos dados efetivos + planilha + fotos (2 passes:
 * mede páginas dos bookmarks → sumário com nº reais). É o documento editável aberto
 * no Collabora (012) e a base do PDF. NÃO converte nem persiste — quem chama decide.
 *
 * Despacha por `row.type_slug`: `msc` → buildReportDocxMsc (sem variante, sem phases);
 * draft_survey → buildReportDocx (com fases), bqs → buildPaginatedDocxBqs.
 */
export interface BuiltWorkingDocx {
  docx: Buffer;
  data: Record<string, FieldValue>;
  variant: 'loading' | 'discharge' | null;
  /** Condições do modelo do cliente (Draft Survey, MSC e BQS) para `clientModelGate`. */
  modelConditions?: string[];
  /** Versão do template do BQS: só a v5 segue o modelo do cliente (`clientModelFor`). */
  templateVersion?: number;
}
export async function buildWorkingDocx(
  svc: ReturnType<typeof getServiceClient>,
  reportId: string,
  row: ReportRow,
): Promise<BuiltWorkingDocx> {
  // Spec congelado.
  const { data: specRow } = await svc
    .from('report_specs')
    .select('spec')
    .eq('id', row.spec_id)
    .single();
  const spec = (specRow as { spec: ReportSpec } | null)?.spec;
  if (!spec)
    throw new Error(`[generate_pdf] spec ${row.spec_id} não encontrado.`);

  if (!row.type_slug || !['bqs', 'msc', 'draft_survey'].includes(row.type_slug) ||
      row.type_slug !== spec.report_type)
    throw new Error('Tipo de relatório desconhecido ou incompatível com o modelo.');

  // Planilha → variante AUTORITATIVA (spec resolve de Capa!L4) + tabelas (figures).
  let wb: ExcelJS.Workbook | null = null;
  let spreadsheetBuf: Buffer | null = null;
  if (row.spreadsheet_path) {
    if (!isReportSpreadsheet(reportId, row.spreadsheet_path))
      throw new Error('Caminho da planilha incompatível com o relatório.');
    const xlsx = await download(svc, row.spreadsheet_path);
    if (!xlsx?.length)
      throw new Error('Não foi possível baixar a planilha original. Tente novamente.');
    spreadsheetBuf = xlsx;
    wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as Parameters<typeof wb.xlsx.load>[0]);
  }
  const resolved = wb && resolveVariant(wb, spec);
  if (resolved?.issue) throw new Error(resolved.issue.message);
  const variant = resolved?.variant ?? row.variant;
  const extracted = (row.extracted_data ?? {}) as unknown as Record<
    string,
    FieldValue
  >;
  const overrides = (row.operator_overrides ?? {}) as unknown as Record<
    string,
    FieldValue
  >;
  const currentExtraction = wb ? runExtraction(wb, spec, variant) : null;
  const legacyDraftSurvey =
    row.type_slug === 'draft_survey' &&
    !Object.hasOwn(extracted, DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD) &&
    Object.hasOwn(currentExtraction?.data ?? {}, DRAFT_SURVEY_INTERMEDIATE_CARGO_FIELD);
  // Campos ausentes das extrações antigas podem ser recuperados da planilha.
  const assemblyExtracted =
    row.type_slug === 'msc' || legacyDraftSurvey
      ? { ...currentExtraction?.data, ...extracted }
      : extracted;
  const sourceData = wb
    ? recoverReportSourceData(wb, spec, variant, assemblyExtracted)
    : assemblyExtracted;
  const data = resolveReportData(spec, variant, sourceData, overrides);
  const hasIntermediate = hasDraftSurveyIntermediate(data);
  if (row.type_slug === 'draft_survey') {
    const intermediateIssues = validateDraftSurveyIntermediate(data, spec, variant);
    if (intermediateIssues.length > 0) {
      throw new Error(intermediateIssues.map((issue) => issue.message).join(' '));
    }
  }
  if (row.type_slug === 'draft_survey' && wb) {
    if (
      !Object.hasOwn(overrides, 'delivered') &&
      (data['delivered'] == null || data['delivered'] === '')
    ) {
      const raw = normalizeCell(
        wb.getWorksheet('Capa')?.getCell('C19').value ?? null,
      );
      if (raw instanceof Date) data['delivered'] = raw.getUTCFullYear();
      else if (typeof raw === 'number' || typeof raw === 'string')
        data['delivered'] = raw;
    }
  }
  const numberFormats: NumberFormatMap = {};
  const formatFields = collectFields(
    spec, variant, spec.report_type === 'bqs' || spec.source.legacy_layout ? data : undefined,
  );
  for (const [name, def] of formatFields) {
    const decimals = resolveDisplayDecimals(
      name,
      def,
      row.type_slug === 'msc'
        ? {
            ...currentExtraction?.numberFormats,
            ...row.extracted_number_formats,
          }
        : (row.extracted_number_formats ?? {}),
      row.operator_number_formats ?? {},
      overrides,
    );
    if (decimals !== undefined) numberFormats[name] = decimals;
  }
  const tables: Record<string, FieldValue[][]> =
    currentExtraction?.tables ?? {};

  const logo = await fetchLogo();

  if (row.type_slug === 'bqs') {
    if (!isBqsTemplateVersion(spec.version))
      throw new Error('BQS: versão de modelo não suportada.');
    if (!wb || !currentExtraction)
      throw new Error('BQS: planilha original indisponível.');
    const issues = getBqsBlockingIssues(
      currentExtraction.issues,
      data,
      spec,
      overrides,
    );
    if (issues.length)
      throw new Error(
        `BQS: revise os campos: ${issues.map((issue) => issue.field).join(', ')}.`,
      );
    const photos = await assignedPhotos(svc, reportId, BQS_PHOTO_SLOTS);
    const templateVersion = bqsTemplateForSource(spec.version, data);
    const base: DocxInputBqs = {
      templateVersion,
      data,
      tables,
      numberFormats,
      photos,
      timeLogRows: readBqsTimeLog(wb, data),
    };
    const audit = auditBqsCalculations(base);
    if (audit.length) throw new Error(`BQS: ${audit.join('; ')}`);
    const { buildPaginatedDocxBqs } = await import('../lib/bqsDocument');
    return {
      docx: await buildPaginatedDocxBqs(base),
      data,
      variant: null,
      templateVersion,
      modelConditions: bqsClientModelConditions(data),
    };
  }

  // ── MSC: builder dedicado (sem variantes, sem sheetImages, sem phases). ──
  if (row.type_slug === 'msc') {
    const { buildPaginatedDocxMsc } = await import('../lib/mscPagination');
    const { cover, ...photos } = await assignedPhotos(svc, reportId, [
      'cover', 'vessel', 'engine_room', 'survey_attendance', 'ecr', 'hull',
    ] as const);
    // Sem slot de capa na spec histórica, o modelo usa a primeira foto do navio.
    const coverPhoto = cover?.[0] ??
      (spec.photo_slots?.some((slot) => slot.id === 'cover') ? null : undefined);
    const timeLogRows = wb ? readMscTimeLog(wb).rows : [];
    const base: DocxInputMsc = {
      data,
      numberFormats,
      logo,
      coverPhoto,
      photos,
      timeLogRows,
    };
    const docx = await buildPaginatedDocxMsc(base);
    const { mscModelConditions } = await import('../lib/buildDocxMsc');
    return { docx, data, variant: null, modelConditions: mscModelConditions(data) };
  }

  // ── Draft Survey ──
  if (variant !== 'loading' && variant !== 'discharge')
    throw new Error('Confira a operação de embarque ou descarga na planilha.');
  // Prints das abas (render_sheets) + fotos por slot (com crop).
  // Fallback: se algum PNG ainda não foi gerado pelo job render_sheets, renderiza
  // inline para garantir que a imagem apareça no docx.
  const sheetImagePath = (phase: SheetPhase) =>
    draftSurveySheetImagePath(reportId, phase, row.spreadsheet_path);
  const sheetImages: {
    initial: Buffer | null;
    intermediate: Buffer | null;
    final: Buffer | null;
  } = {
    initial: await download(svc, sheetImagePath('initial')),
    intermediate: hasIntermediate
      ? await download(svc, sheetImagePath('intermediate'))
      : null,
    final: await download(svc, sheetImagePath('final')),
  };
  // Pega a lista de sheets do spec para mapear phase→sheet.
  let phaseMap: Record<SheetPhase, string | null> = {
    initial: 'Inicial',
    intermediate: 'Intermediario',
    final: 'final',
  };
  if (spec.source.tables) {
    const t = (id: string) =>
      spec.source.tables?.find((x) => x.id === id)?.sheet ?? null;
    phaseMap = {
      initial: t('init_draft_marks'),
      intermediate: t('int_draft_marks'),
      final: t('fin_draft_marks'),
    };
  }
  for (const phase of DRAFT_SURVEY_SHEET_PHASES) {
    if (sheetImages[phase]) continue; // já existe
    if (phase === 'intermediate' && !hasIntermediate) continue; // fase ausente
    const sheet = phaseMap[phase];
    if (!sheet) continue;
    const buf = spreadsheetBuf;
    if (!buf) continue;
    try {
      const png = await renderSheetPng(buf, sheet);
      sheetImages[phase] = png;
      // Sobe também para o storage (cache para o render_sheets job).
      await svc.storage.from('reports').upload(sheetImagePath(phase), png, {
        contentType: 'image/png',
        upsert: true,
      });
    } catch (err) {
      console.error(
        `[generate_pdf] render inline de ${phase}/${sheet} falhou:`,
        err,
      );
    }
  }
  const missingSheets = missingRequiredSheetPhases(
    sheetImages,
    hasIntermediate,
  );
  if (missingSheets.length > 0) {
    throw new Error(
      `[generate_pdf] prints obrigatórios da planilha ausentes: ${missingSheets.join(', ')}. ` +
        'O relatório não será montado sem essas imagens.',
    );
  }
  const bySlot = await assignedPhotos(svc, reportId, [
    'cover', 'photos_initial', 'photos_intermediate', 'photos_final',
  ] as const, hasIntermediate);

  // Monta o .docx em 2 passes (mede páginas dos bookmarks → sumário com nº reais).
  // Fotografias começam 8% menores que no template. O PDF intermediário passa por
  // um gate visual; se houver página vazia/quebra causada por foto, reconstruímos
  // uma vez com escala mais compacta antes de publicar o working.docx.
  const base: DocxInput = {
    data,
    numberFormats,
    variant,
    logo,
    coverPhoto: bySlot['cover']?.[0] ?? null,
    sheetImages,
    phasePhotos: {
      initial: bySlot['photos_initial'],
      intermediate: bySlot['photos_intermediate'],
      final: bySlot['photos_final'],
    },
    acting: {
      intermediate: toStr(tables['int_figures_acting_as']),
      final: toStr(tables['fin_figures_acting_as']),
    },
  };
  const modelConditions = draftSurveyModelConditions(base);
  // Start with the client's original frame. Only shrink on a failed layout check.
  const photoScales = [1, 0.92, 0.84] as const;
  for (const [index, photoScale] of photoScales.entries()) {
    const candidate = { ...base, photoScale };
    const pass1 = await buildReportDocx(candidate);
    const pages = await measureBookmarkPages(pass1);
    const isLast = index === photoScales.length - 1;
    // A long name can move the last contact onto page 2. That page is
    // non-empty, so the ink check alone cannot detect this overflow.
    if (!isLast && (pages['s1'] ?? 3) > 3) continue;
    const docx = await buildReportDocx({ ...candidate, tocPages: pages });
    const qaPdf = await convertDocxToPdf(docx);
    const qa = await validateDocumentLayout(qaPdf);
    console.log(
      `[build_working_docx] layout ${reportId}: escala=${photoScale}, páginas=${qa.pageCount}, ` +
        `vazias=${qa.blankPages.join(',') || 'nenhuma'}`,
    );
    if (qa.ok)
      return { docx, data, variant, modelConditions };

    if (!isLast) continue;
    if (qa.blankPages.length > 0) {
      throw new Error(
        `[build_working_docx] validação visual reprovou páginas vazias: ${qa.blankPages.join(', ')}.`,
      );
    }
    return { docx, data, variant, modelConditions };
  }
  throw new Error(
    '[build_working_docx] nenhuma variante de layout foi gerada.',
  );
}

/**
 * Converte o `working.docx` EDITADO (no Collabora, 012) em PDF — é o documento que
 * o operador finalizou, não um rebuild dos dados. Se o objeto estiver ausente,
 * falha de forma recuperável: jamais troca uma edição por dados reconstruídos.
 * `docHash` = sha256 dos bytes do .docx (identidade do que virou PDF).
 * NÃO checa status nem transiciona — quem chama decide o que fazer com o PDF.
 */
export async function convertWorkingDocxToPdf(
  svc: ReturnType<typeof getServiceClient>,
  reportId: string,
  row: ReportRow,
): Promise<{ pdf: Buffer; docx: Buffer; docHash: string }> {
  const path =
    row.status === 'approved' || row.status === 'generated'
      ? row.approved_docx_path
      : row.working_docx_path;
  if (!isReportWord(reportId, path))
    throw new Error(
      '[generate_pdf] Documento salvo não encontrado. Abra o editor antes de gerar.',
    );
  const docx = await download(svc, path);
  if (!docx)
    throw new Error(
      '[generate_pdf] Não foi possível ler a versão salva. Tente novamente.',
    );
  const docHash = createHash('sha256').update(docx).digest('hex');
  // Quando houve prévia, preservar o PDF que o operador de fato viu, mesmo
  // se o mecanismo de conversão mudar ou estiver temporariamente fora do ar.
  const revision = row.approved_docx_revision;
  const preview = row.status === 'approved' && revision != null
    ? await download(svc, `${reportId}/previews/r${revision}-${docHash}.pdf`).catch(() => null)
    : null;
  let pdf: Buffer;
  try {
    pdf = preview && hasPdfEnvelope(preview) ? preview : await convertDocxToPdf(docx);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[generate_pdf] Não foi possível converter o documento salvo em PDF. ` +
        `Confirme se o serviço de conversão está disponível e tente novamente. Detalhe: ${detail}`,
    );
  }
  if (row.type_slug === 'bqs') {
    const { assertBqsPdfPagination } = await import('../lib/bqsDocument');
    const { extractPdfText } = await import('../lib/pdfText');
    assertBqsPdfPagination(docx, await extractPdfText(pdf));
  }
  return { pdf, docx, docHash };
}

export async function generatePdf(payload: GeneratePdfPayload): Promise<void> {
  const { reportId } = payload;
  const svc = getServiceClient();

  const row = await loadReport(svc, reportId);
  if (!row)
    throw new Error(`[generate_pdf] relatório ${reportId} não encontrado.`);
  if (
    row.status !== 'approved' ||
    payload.approvedRevision === undefined ||
    payload.approvedRevision !== row.approved_docx_revision
  ) {
    await auditLog(svc, reportId, null, 'pdf_rejected', {
      reason: `status inválido: ${row.status} (esperado approved)`,
    });
    return;
  }

  const { pdf, docx, docHash } = await convertWorkingDocxToPdf(
    svc,
    reportId,
    row,
  );
  if (!row.approved_docx_path)
    throw new Error('[generate_pdf] Snapshot aprovado ausente.');

  // Upload: PDF VERSIONADO (final-v{n}.pdf, 010/T-005) + .docx editável (mais recente).
  const version = nextPdfVersion(row.pdf_paths ?? []);
  const pdfPath = `${reportId}/final-v${version}-r${payload.approvedRevision}.pdf`;
  const docxPath = `${reportId}/final-v${version}-r${payload.approvedRevision}.docx`;
  const up1 = await svc.storage
    .from(BUCKET)
    .upload(pdfPath, pdf, { contentType: 'application/pdf', upsert: false });
  if (up1.error && !isDuplicateObject(up1.error))
    throw new Error(
      `[generate_pdf] falha no upload do PDF: ${up1.error.message}`,
    );
  const up2 = await svc.storage.from(BUCKET).upload(docxPath, docx, {
    contentType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    upsert: false,
  });
  if (up2.error && !isDuplicateObject(up2.error))
    throw new Error(
      `[generate_pdf] falha no upload DOCX: ${up2.error.message}`,
    );

  // Transição → generated + auditoria. pdf_paths acumula as versões (download = última).
  const pdfPaths = [...(row.pdf_paths ?? []), pdfPath];
  const { error: updateErr, count } = await svc
    .from('reports')
    .update(
      {
        status: 'generated',
        document_hash: docHash,
        pdf_paths: pdfPaths,
      } as never,
      { count: 'exact' },
    )
    .eq('id', reportId)
    .eq('status', 'approved')
    .is('deleted_at', null)
    .eq('approved_docx_revision', payload.approvedRevision)
    .eq('approved_docx_path', row.approved_docx_path);
  if (updateErr)
    throw new Error(
      `[generate_pdf] falha ao atualizar relatório: ${updateErr.message}`,
    );
  if (count !== 1) return;

  await auditLog(svc, reportId, row.created_by, 'pdf_generated', {
    document_hash: docHash,
    storage_path: pdfPath,
    docx_path: docxPath,
    version,
  });
  console.log(
    `[generate_pdf] PDF v${version} (.docx nativo) gerado para ${reportId} (hash ${docHash.slice(0, 8)}…)`,
  );
}

async function auditLog(
  svc: ReturnType<typeof getServiceClient>,
  reportId: string,
  userId: string | null,
  action: string,
  details?: Record<string, unknown>,
): Promise<void> {
  await svc.from('audit_log').insert({
    report_id: reportId,
    actor: userId,
    action,
    payload: details ?? null,
  } as never);
}

export function isDuplicateObject(error: {
  message: string;
  statusCode?: string | number;
}): boolean {
  return (
    String(error.statusCode) === '409' ||
    /already exists|duplicate/i.test(error.message)
  );
}
