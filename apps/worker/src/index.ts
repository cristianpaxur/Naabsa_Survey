/**
 * Entrypoint do worker Naabsa.
 *
 * Filas de fotos, Word, PDF e retenção. A única integração com IA fica
 * na classificação das fotos processadas e é opcional.
 *
 * Em modo smoke (WORKER_SMOKE=1) sobe e encerra imediatamente sem conectar ao
 * pg-boss — usado para verificação automatizada sem DATABASE_URL.
 */
import { validateEnv } from './lib/env';
import { startWorkerHeartbeat } from './lib/heartbeat';
import {
  getBoss,
  stopBoss,
  PROCESS_PHOTO_QUEUE,
  PROCESS_PHOTO_CONCURRENCY,
  PROCESS_PHOTO_RETRY_LIMIT,
} from './lib/boss';
import {
  processPhoto,
  markPhotoError,
  type ProcessPhotoPayload,
} from './jobs/processPhoto';
import {
  generatePdf,
  GENERATE_PDF_QUEUE,
  GENERATE_PDF_CONCURRENCY,
  GENERATE_PDF_RETRY_LIMIT,
  type GeneratePdfPayload,
} from './jobs/generatePdf';
import {
  previewPdf,
  PREVIEW_PDF_QUEUE,
  PREVIEW_PDF_CONCURRENCY,
  PREVIEW_PDF_RETRY_LIMIT,
  type PreviewPdfPayload,
} from './jobs/previewPdf';
import {
  buildWorkingDocx,
  BUILD_WORKING_DOCX_QUEUE,
  BUILD_WORKING_DOCX_CONCURRENCY,
  BUILD_WORKING_DOCX_RETRY_LIMIT,
  type BuildWorkingDocxPayload,
} from './jobs/buildWorkingDocx';
import {
  renderSheets,
  RENDER_SHEETS_QUEUE,
  RENDER_SHEETS_CONCURRENCY,
  RENDER_SHEETS_RETRY_LIMIT,
  type RenderSheetsPayload,
} from './jobs/renderSheets';
import { closeBrowser } from './lib/browser';
import { auditJobFailure } from './lib/deadLetter';
import { ClientModelGateError } from './lib/clientModelGate';
import {
  retentionPurge,
  RETENTION_PURGE_QUEUE,
  RETENTION_PURGE_CRON,
} from './jobs/retentionPurge';
import {
  classifyPhotos,
  schedulePhotoClassification,
  CLASSIFY_PHOTOS_QUEUE,
  type ClassifyPhotosPayload,
} from './jobs/classifyPhotos';

/** Mapa nome-da-fila → handler. Usado também no diagnóstico. */
const JOBS = {
  process_photo: processPhoto,
  generate_pdf: generatePdf,
  preview_pdf: previewPdf,
  build_working_docx: buildWorkingDocx,
  render_sheets: renderSheets,
  retention_purge: retentionPurge,
  classify_photos: classifyPhotos,
} as const;

async function registerJobs(): Promise<void> {
  const boss = await getBoss();
  // A fila de análise deve existir antes que a primeira foto termine.
  await boss.createQueue(CLASSIFY_PHOTOS_QUEUE, { retryLimit: 1 });

  // Garante a fila (pg-boss v12 exige createQueue antes de work/send) com a
  // política de retry. retryLimit aqui vale para todos os jobs enfileirados.
  await boss.createQueue(PROCESS_PHOTO_QUEUE, {
    retryLimit: PROCESS_PHOTO_RETRY_LIMIT,
    retryDelay: 2,
    retryBackoff: true,
  });

  // includeMetadata: true expõe retryCount/retryLimit para decidir o dead-letter.
  await boss.work<ProcessPhotoPayload>(
    PROCESS_PHOTO_QUEUE,
    { localConcurrency: PROCESS_PHOTO_CONCURRENCY, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await processPhoto(job.data);
          await schedulePhotoClassification(job.data, (payload) => boss.send(
            CLASSIFY_PHOTOS_QUEUE,
            payload,
          ));
        } catch (err) {
          // Última tentativa esgotada: marca a foto com erro recuperável e NÃO
          // relança (o lote segue). Caso contrário, propaga para o retry.
          const isLastAttempt = job.retryCount >= job.retryLimit;
          if (isLastAttempt) {
            await markPhotoError(
              job.data.photoId,
              err instanceof Error ? err.message : String(err),
            );
          } else {
            throw err;
          }
        }
      }
    },
  );

  console.log(
    `[worker] consumindo '${PROCESS_PHOTO_QUEUE}' (localConcurrency ${PROCESS_PHOTO_CONCURRENCY})`,
  );

  // generate_pdf — concorrência 1 (RNF-04)
  await boss.createQueue(GENERATE_PDF_QUEUE, {
    retryLimit: GENERATE_PDF_RETRY_LIMIT,
    retryDelay: 5,
    retryBackoff: true,
  });
  await boss.work<GeneratePdfPayload>(
    GENERATE_PDF_QUEUE,
    { localConcurrency: GENERATE_PDF_CONCURRENCY, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await generatePdf(job.data);
        } catch (err) {
          console.error(`[worker][generate_pdf] erro no job ${job.id}:`, err);
          // Última tentativa: audita a falha (014/RF-001) — a UI em `approved`
          // mostra o motivo e oferece "Tentar gerar novamente". Não relança.
          if (job.retryCount >= job.retryLimit) {
            await auditJobFailure('generate_pdf', job.data.reportId, err, job.id);
          } else {
            throw err; // pg-boss faz retry
          }
        }
      }
    },
  );
  console.log(
    `[worker] consumindo '${GENERATE_PDF_QUEUE}' (localConcurrency ${GENERATE_PDF_CONCURRENCY})`,
  );

  // preview_pdf — gera o PDF real para pré-visualização (serializado com generate_pdf)
  await boss.createQueue(PREVIEW_PDF_QUEUE, {
    retryLimit: PREVIEW_PDF_RETRY_LIMIT,
    retryDelay: 3,
    retryBackoff: true,
  });
  await boss.work<PreviewPdfPayload>(
    PREVIEW_PDF_QUEUE,
    { localConcurrency: PREVIEW_PDF_CONCURRENCY, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await previewPdf(job.data);
        } catch (err) {
          console.error(`[worker][preview_pdf] erro no job ${job.id}:`, err);
          if (job.retryCount >= job.retryLimit) {
            await auditJobFailure('preview_pdf', job.data.reportId, err, job.id);
          } else {
            throw err;
          }
        }
      }
    },
  );
  console.log(
    `[worker] consumindo '${PREVIEW_PDF_QUEUE}' (localConcurrency ${PREVIEW_PDF_CONCURRENCY})`,
  );

  // build_working_docx — monta o .docx editável ao entrar em editing (012). Conc. 1 (LibreOffice no 2-pass).
  await boss.createQueue(BUILD_WORKING_DOCX_QUEUE, {
    retryLimit: BUILD_WORKING_DOCX_RETRY_LIMIT,
    retryDelay: 5,
    retryBackoff: true,
  });
  await boss.work<BuildWorkingDocxPayload>(
    BUILD_WORKING_DOCX_QUEUE,
    { localConcurrency: BUILD_WORKING_DOCX_CONCURRENCY, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await buildWorkingDocx(job.data);
        } catch (err) {
          console.error(`[worker][build_working_docx] erro no job ${job.id}:`, err);
          // Última tentativa: audita (014/RF-001) — o editor sai do polling e
          // mostra o motivo com "Tentar de novo" (re-enfileira). Não relança.
          // A trava do modelo do cliente é determinística: repetir não muda.
          if (
            job.retryCount >= job.retryLimit ||
            err instanceof ClientModelGateError
          ) {
            await auditJobFailure('build_working_docx', job.data.reportId, err, job.id);
          } else {
            throw err; // pg-boss faz retry
          }
        }
      }
    },
  );
  console.log(
    `[worker] consumindo '${BUILD_WORKING_DOCX_QUEUE}' (localConcurrency ${BUILD_WORKING_DOCX_CONCURRENCY})`,
  );

  // render_sheets — concorrência 1 (LibreOffice é pesado)
  await boss.createQueue(RENDER_SHEETS_QUEUE, {
    retryLimit: RENDER_SHEETS_RETRY_LIMIT,
    retryDelay: 5,
    retryBackoff: true,
  });
  await boss.work<RenderSheetsPayload>(
    RENDER_SHEETS_QUEUE,
    { localConcurrency: RENDER_SHEETS_CONCURRENCY, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await renderSheets(job.data);
        } catch (err) {
          console.error(`[worker][render_sheets] erro no job ${job.id}:`, err);
          throw err;
        }
      }
    },
  );
  console.log(
    `[worker] consumindo '${RENDER_SHEETS_QUEUE}' (localConcurrency ${RENDER_SHEETS_CONCURRENCY})`,
  );

  // retention_purge — cron diário (010/T-001): purga blobs de relatórios antigos.
  await boss.createQueue(RETENTION_PURGE_QUEUE, { retryLimit: 1 });
  await boss.work(RETENTION_PURGE_QUEUE, async () => {
    try {
      await retentionPurge();
    } catch (err) {
      console.error('[worker][retention_purge] erro:', err);
      throw err;
    }
  });
  await boss.schedule(RETENTION_PURGE_QUEUE, RETENTION_PURGE_CRON);
  console.log(`[worker] cron '${RETENTION_PURGE_QUEUE}' agendado (${RETENTION_PURGE_CRON})`);

  // classify_photos — sugestão de slot/qualidade por visão (010/T-008); no-op se off.
  await boss.createQueue(CLASSIFY_PHOTOS_QUEUE, { retryLimit: 1 });
  await boss.work<ClassifyPhotosPayload>(
    CLASSIFY_PHOTOS_QUEUE,
    { localConcurrency: 1, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await classifyPhotos(job.data, {}, { jobId: job.id, retryCount: job.retryCount });
        } catch (err) {
          console.error(`[worker][classify_photos] erro no job ${job.id}:`, err);
          throw err;
        }
      }
    },
  );
  console.log(`[worker] consumindo '${CLASSIFY_PHOTOS_QUEUE}' (localConcurrency 1)`);
}

async function main(): Promise<void> {
  validateEnv();
  console.log(`[worker] jobs disponíveis: ${Object.keys(JOBS).join(', ')}`);

  if (process.env.WORKER_SMOKE === '1') {
    console.log('[worker] modo smoke — sem pg-boss; encerrando');
    return;
  }

  await registerJobs();
  const stopHeartbeat = await startWorkerHeartbeat();
  console.log('[worker] worker pronto');

  await new Promise<void>((resolve) => {
    const stop = (signal: string): void => {
      stopHeartbeat();
      console.log(`[worker] recebido ${signal}, encerrando…`);
      Promise.all([
        stopBoss().catch((err: unknown) => console.error('[worker] erro ao parar pg-boss:', err)),
        closeBrowser().catch((err: unknown) => console.error('[worker] erro ao fechar browser:', err)),
      ]).finally(resolve);
    };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
  });

  console.log('[worker] encerrado com sucesso');
}

main().catch((err: unknown) => {
  console.error('[worker] falha no boot:', err);
  process.exit(1);
});
