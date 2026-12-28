/**
 * A prévia usa somente o Word da revisão solicitada. O caminho inclui a revisão
 * e o hash dos bytes para que outra edição não reaproveite uma prévia antiga.
 *
 * Concorrência: 1 (LibreOffice). O mutex em lib/soffice.ts serializa com o
 * generate_pdf (perfil de macro compartilhado).
 */
import { getServiceClient } from '../lib/supabase';
import { hasPdfEnvelope } from '../lib/pdfIntegrity';
import { loadReport, convertWorkingDocxToPdf, isDuplicateObject } from './generatePdf';

export interface PreviewPdfPayload {
  reportId: string;
  revision: number;
}

export const PREVIEW_PDF_QUEUE = 'preview_pdf';
export const PREVIEW_PDF_CONCURRENCY = 1;
// 2 tolera falha transitória (rede/storage) sem matar o preview (014/RF-006).
export const PREVIEW_PDF_RETRY_LIMIT = 2;

const BUCKET = 'reports';

export async function previewPdf(payload: PreviewPdfPayload): Promise<void> {
  const { reportId } = payload;
  const svc = getServiceClient();

  const row = await loadReport(svc, reportId);
  if (!row) throw new Error(`[preview_pdf] relatório ${reportId} não encontrado.`);

  if (row.status !== 'editing' || !row.working_docx_path ||
      !Number.isInteger(payload.revision) || row.working_docx_revision !== payload.revision) return;
  const { pdf, docHash } = await convertWorkingDocxToPdf(svc, reportId, row);
  if (!hasPdfEnvelope(pdf)) throw new Error('[preview_pdf] A conversão da prévia está incompleta.');
  const storage = svc.storage.from(BUCKET);
  const path = `${reportId}/previews/r${payload.revision}-${docHash}.pdf`;
  const { error } = await storage.upload(path, pdf, { contentType: 'application/pdf', upsert: false });
  if (error) {
    if (!isDuplicateObject(error)) throw new Error(`[preview_pdf] falha no upload do preview: ${error.message}`);
    // Reparar somente a cópia ilegível da mesma revisão e mesmo DOCX.
    const current = await storage.download(path);
    if (current.error || !current.data)
      throw new Error('[preview_pdf] Não foi possível conferir a prévia existente.');
    if (hasPdfEnvelope(Buffer.from(await current.data.arrayBuffer()))) return;
    const repair = await storage.upload(path, pdf, { contentType: 'application/pdf', upsert: true });
    if (repair.error) throw new Error('[preview_pdf] Não foi possível recuperar a prévia incompleta.');
  }

  console.log(`[preview_pdf] preview gerado para ${reportId}`);
}
