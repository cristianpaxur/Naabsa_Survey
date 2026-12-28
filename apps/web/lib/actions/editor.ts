'use server';

import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import type { ServerClient } from '@/lib/supabase/server';
import { audit } from '@/lib/audit';
import type { ReportStatus } from '@/lib/state-machine';
import { readSaveProof, signSaveProof } from '@/lib/document-save-proof';
import { enqueueBuildWorkingDocx, enqueueGeneratePdf, enqueuePreviewPdf } from '@/lib/queue';
import { describeQueueFailure } from '@/lib/queue-error';
import { latestJobOutcome, type AuditEventRow, type JobOutcome } from '@/lib/job-failure';
import { signToken, WOPI_TOKEN_TTL_SECONDS } from '@/lib/wopi/token';
import { currentLock } from '@/lib/wopi/lock';
import { belongsToReport } from '@/lib/word-versions';
import { getEditorUrlSrc } from '@/lib/wopi/discovery';
import { prepareWorkingToc, type TocReport } from '@/lib/working-toc';

export type ApproveResult = { ok: true } | { error: string; approved?: boolean };

export interface PdfStatus {
  status: ReportStatus;
  hasPdf: boolean;
  /** Falha DEFINITIVA do generate_pdf (dead-letter do worker — 014/RF-002). */
  failed: boolean;
  failReason?: string;
}

interface ReportRow {
  id: string;
  status: string;
  pdf_paths: string[] | null;
  working_docx_path: string | null;
  working_docx_revision: number;
  working_docx_generation: string;
  approved_docx_revision: number | null;
  wopi_lock: string | null;
  wopi_lock_expires_at: string | null;
}

async function loadReport(
  supabase: ServerClient,
  reportId: string,
): Promise<ReportRow | null> {
  const { data } = await supabase
    .from('reports')
    .select('id,status,pdf_paths,working_docx_path,working_docx_revision,working_docx_generation,approved_docx_revision,wopi_lock,wopi_lock_expires_at')
    .eq('id', reportId)
    .is('deleted_at', null)
    .maybeSingle();
  return (data as ReportRow | null) ?? null;
}

/** Começa o save forçado antes de enviar Action_Save ao Collabora. */
export async function beginDocumentSave(reportId: string): Promise<{ token: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const report = await loadReport(supabase, reportId);
  if (report?.status !== 'editing' || !belongsToReport(reportId, report.working_docx_path)) return { error: 'Documento não disponível para salvar.' };
  return { token: signSaveProof({ kind: 'request', reportId, userId: user.id,
    generation: report.working_docx_generation,
    revision: report.working_docx_revision, path: report.working_docx_path }) };
}

/** Confirma nova revisão WOPI ou a versão estável explicitamente não modificada. */
export async function confirmDocumentSave(reportId: string, token: string, outcome: 'saved' | 'unmodified' = 'saved'): Promise<{ receipt: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const request = readSaveProof(token, 'request', reportId, user.id);
  if (!request) {
    return { error: 'O servidor ainda não confirmou o salvamento. Volte ao editor e tente salvar novamente.' };
  }

  // O Action_Save_Resp chega antes de o PutFile terminar. Aguarda a revisão
  // persistida em vez de rejeitar imediatamente uma gravação ainda em voo.
  const attempts = outcome === 'saved' ? 20 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const report = await loadReport(supabase, reportId);
    if (report?.status !== 'editing' || !belongsToReport(reportId, report.working_docx_path) ||
        report.working_docx_generation !== request.generation) break;
    const confirmed = outcome === 'unmodified'
      ? report.working_docx_revision === request.revision && report.working_docx_path === request.path
      : report.working_docx_revision > request.revision;
    if (confirmed) {
      return { receipt: signSaveProof({ kind: 'saved', reportId, userId: user.id,
        revision: report.working_docx_revision, path: report.working_docx_path }) };
    }
    if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { error: 'O servidor ainda não confirmou o salvamento. Volte ao editor e tente salvar novamente.' };
}

/** Congela exatamente a revisão confirmada; um save concorrente invalida o recibo. */
export async function approve(reportId: string, receipt?: string): Promise<ApproveResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const proof = readSaveProof(receipt, 'saved', reportId, user.id);
  if (!proof || !belongsToReport(reportId, proof.path)) return { error: 'Salve o documento no editor antes de aprovar.' };
  if (proof.savedCopy === 'awaiting-preview')
    return { error: 'Confira primeiro a prévia do Word salvo.' };
  let update = supabase.from('reports').update({
    status: 'approved', approved_docx_path: proof.path, approved_docx_revision: proof.revision,
  } as never, { count: 'exact' }).eq('id', reportId).eq('status', 'editing')
    .is('deleted_at', null)
    .eq('working_docx_revision', proof.revision).eq('working_docx_path', proof.path);
  if (proof.savedCopy === 'preview-ready') {
    const row = await loadReport(supabase, reportId);
    if (!row || currentLock(row)) return { error: 'Há uma edição ativa. Confira o Word antes de aprovar.' };
    for (const field of ['wopi_lock', 'wopi_lock_expires_at'] as const) {
      const value = row[field];
      update = value == null ? update.is(field, null) : update.eq(field, value);
    }
  }
  const { error, count } = await update;
  if (error || count !== 1) return { error: 'O documento mudou ou não está em edição. Volte ao editor e salve novamente.' };

  // O próprio objeto imutável é o snapshot. Nenhuma cópia posterior à aprovação
  // pode falhar ou observar bytes diferentes dos confirmados pelo operador.
  await audit(supabase, { reportId, actor: user.id, action: 'transition', payload: { from: 'editing', to: 'approved' } });
  await audit(supabase, { reportId, actor: user.id, action: 'document_snapshot',
    payload: { snapshot_path: proof.path, revision: proof.revision } });
  try {
    const job = await enqueueGeneratePdf({ reportId, approvedRevision: proof.revision });
    if (!job) throw new Error('A fila não aceitou a geração do PDF.');
    await audit(supabase, { reportId, actor: user.id, action: 'pdf_enqueued', payload: { revision: proof.revision } });
  } catch (err) {
    const failure = describeQueueFailure(err);
    await audit(supabase, { reportId, actor: user.id, action: 'pdf_enqueue_failed',
      payload: { message: failure.message, code: failure.code, revision: proof.revision } });
    return { error: 'Documento aprovado. Não foi possível iniciar o PDF; tente gerar novamente.', approved: true };
  }
  return { ok: true };
}

/**
 * URL do editor Collabora embutido (012/T-003 + 014/T-005). Verifica o usuário e
 * garante que o `working.docx` já existe. Se não existe: distingue build EM
 * ANDAMENTO (`pending` — o polling continua) de build FALHADO no dead-letter
 * (`error` + `canRetry` — a UI mostra o motivo e re-enfileira). `canWrite` só em
 * `editing`; approved/generated abrem em leitura.
 */
export async function getEditorUrl(
  reportId: string,
): Promise<{ url: string } | { pending: true } | { error: string; canRetry?: boolean; hasSavedWord?: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const { data } = await supabase
    .from('reports')
    .select('status, working_docx_path, working_docx_revision, wopi_lock, wopi_lock_expires_at')
    .eq('id', reportId)
    .is('deleted_at', null)
    .maybeSingle();
  const report = data as TocReport | null;
  if (!report) return { error: 'Relatório não encontrado.' };

  if (!report.working_docx_path) {
    const rows = await loadJobEvents(supabase, reportId, [
      'working_docx_enqueued',
      'working_docx_failed',
      'working_docx_enqueue_failed',
    ]);
    const outcome = latestJobOutcome(rows, 'working_docx_enqueued', ['working_docx_failed', 'working_docx_enqueue_failed']);
    if (outcome.failed || rows.length === 0) {
      return {
        error: `Falha ao montar o documento${outcome.reason ? `: ${outcome.reason}` : '.'}`,
        canRetry: true,
      };
    }
    return { pending: true };
  }

  if (!belongsToReport(reportId, report.working_docx_path))
    return { error: 'O Word salvo não corresponde ao relatório. Volte à revisão para conferir os dados.' };
  try {
    await prepareWorkingToc(supabase, reportId, report);
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Não foi possível atualizar o índice.', hasSavedWord: true };
  }

  try {
    const canWrite = report.status === 'editing';
    const accessTokenTtl = (Math.floor(Date.now() / 1000) + WOPI_TOKEN_TTL_SECONDS) * 1000;
    const token = signToken({ reportId, userId: user.id, canWrite }, WOPI_TOKEN_TTL_SECONDS);
    const urlsrc = await getEditorUrlSrc('docx');
    const wopiSrc = `${process.env['WOPI_PUBLIC_URL'] ?? ''}/api/wopi/files/${reportId}`;
    const sep = urlsrc.endsWith('?') || urlsrc.endsWith('&') ? '' : urlsrc.includes('?') ? '&' : '?';
    const url = `${urlsrc}${sep}WOPISrc=${encodeURIComponent(wopiSrc)}&access_token=${encodeURIComponent(token)}&access_token_ttl=${accessTokenTtl}&lang=pt-BR`;
    return { url };
  } catch {
    return {
      error: 'O editor on-line está indisponível. Você pode baixar o Word salvo e tentar abrir o editor novamente.',
      hasSavedWord: true,
    };
  }
}

/**
 * Encerra um lock WOPI órfão antes de recriar o iframe do editor.
 *
 * O Collabora mantém o lock por até 30 minutos. Se o iframe, navegador ou
 * container for interrompido antes do UNLOCK, uma nova sessão recebe 409 e é
 * aberta somente para leitura. Esta ação só é chamada pelo botão explícito
 * "Reabrir editor", depois que o iframe anterior é desmontado.
 */
export async function reopenDocumentEditor(
  reportId: string,
): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (report?.status !== 'editing' || !report.working_docx_path) {
    return { error: 'Documento não disponível para reabrir em edição.' };
  }

  const { error, count } = await supabase
    .from('reports')
    .update({ wopi_lock: null, wopi_lock_expires_at: null } as never, { count: 'exact' })
    .eq('id', reportId)
    .is('deleted_at', null)
    .eq('status', 'editing');
  if (error || count !== 1) {
    return { error: 'Não foi possível liberar a sessão anterior do editor. Tente novamente.' };
  }

  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'wopi_lock_released',
    payload: { reason: 'explicit_editor_reopen' },
  });
  return { ok: true };
}

/**
 * O editor não abriu. Só autoriza conferir os bytes persistidos, sem simular
 * um salvamento WOPI nem autorizar a aprovação antes de existir a prévia.
 */
export async function beginSavedPreview(reportId: string): Promise<{ receipt: string } | { error: string }> {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const row = await loadReport(client, reportId);
  if (row?.status !== 'editing' || !belongsToReport(reportId, row.working_docx_path))
    return { error: 'O Word salvo não está disponível para conferência.' };
  if (currentLock(row))
    return { error: 'Há uma sessão de edição ativa. Feche o editor antes de conferir a cópia salva.' };
  return { receipt: signSaveProof({
    kind: 'saved', reportId, userId: user.id,
    revision: row.working_docx_revision, path: row.working_docx_path,
    savedCopy: 'awaiting-preview',
  }) };
}

async function previewSource(reportId: string, receipt?: string) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };
  const proof = readSaveProof(receipt, 'saved', reportId, user.id);
  const row = await loadReport(client, reportId);
  if (!proof || row?.status !== 'editing' || row.working_docx_path !== proof.path ||
      row.working_docx_revision !== proof.revision || !belongsToReport(reportId, proof.path))
    return { error: 'A versão do documento mudou. Volte ao editor e confira o Word salvo.' };
  if (proof.savedCopy && currentLock(row))
    return { error: 'Há uma sessão de edição ativa. Confira a versão atual antes de prosseguir.' };
  return { client, proof, user };
}

/** A prévia de outra revisão nunca é apagada nem reutilizada aqui. */
export async function generatePreview(
  reportId: string,
  receipt?: string,
): Promise<{ ok: true } | { error: string }> {
  const source = await previewSource(reportId, receipt);
  if ('error' in source) return { error: source.error! };
  try {
    const id = await enqueuePreviewPdf({ reportId, revision: source.proof.revision });
    if (!id) throw new Error('A fila não aceitou a prévia.');
  } catch (err) {
    const failure = describeQueueFailure(err);
    await audit(source.client, { reportId, actor: source.user.id, action: 'preview_enqueue_failed',
      payload: { message: failure.message, code: failure.code, revision: source.proof.revision } });
    return { error: failure.message };
  }
  return { ok: true };
}

async function readPdfObject(path: string): Promise<Blob | null> {
  const { data, error } = await createServiceClient().storage.from('reports').download(path);
  if (error || !data || await data.slice(0, 5).text() !== '%PDF-' ||
      !(await data.slice(-1024).text()).includes('%%EOF')) return null;
  return data;
}

/** A rota local entrega o PDF por inteiro. Uma chave listada no Storage, sem
 * arquivo disponível, ainda não autoriza a aprovação da cópia salva. */
export async function readReportPdf(
  reportId: string,
  receipt?: string,
): Promise<{ pdf: Blob; receipt?: string } | { pending: true } | { error: string }> {
  if (receipt === undefined) {
    const result = await finalPdfPath(reportId);
    if ('error' in result) return result;
    const pdf = await readPdfObject(result.path);
    return pdf ? { pdf } : { error: 'Não foi possível ler o PDF final. Confira o arquivo e tente novamente.' };
  }
  const source = await previewSource(reportId, receipt);
  if ('error' in source) return { error: source.error! };
  const { proof } = source;
  const storage = createServiceClient().storage.from('reports');
  const dir = `${reportId}/previews`;
  const prefix = `r${proof.revision}-`;
  const { data: files, error: listError } = await storage.list(dir, { search: prefix, limit: 10 });
  if (listError) return { error: 'Não foi possível consultar a prévia. Tente novamente.' };
  const file = files?.find(f => f.name.startsWith(prefix) && /^[0-9a-f]{64}\.pdf$/.test(f.name.slice(prefix.length)));
  if (!file) return { pending: true };
  const pdf = await readPdfObject(`${dir}/${file.name}`);
  if (!pdf) return { error: 'A prévia está indisponível ou incompleta. Gere uma nova prévia.' };
  return {
    pdf,
    receipt: proof.savedCopy ? signSaveProof({
      kind: 'saved', userId: source.user.id, reportId, path: proof.path,
      revision: proof.revision, savedCopy: 'preview-ready',
    }) : receipt!,
  };
}

/** Últimos eventos de um par enfileirado/falhou no audit_log (mais recente 1º). */
async function loadJobEvents(
  supabase: ServerClient,
  reportId: string,
  actions: string[],
): Promise<AuditEventRow[]> {
  const { data } = await supabase
    .from('audit_log')
    .select('action,payload')
    .eq('report_id', reportId)
    .in('action', actions)
    .order('created_at', { ascending: false })
    .limit(10);
  return (data ?? []) as AuditEventRow[];
}

/**
 * Status do PDF para o polling (008/T-009, RF-29 + 014/T-003). Além do status,
 * reporta falha DEFINITIVA do generate_pdf (dead-letter) para a UI oferecer a
 * retentativa em vez de girar para sempre.
 */
export async function getPdfStatus(reportId: string): Promise<PdfStatus | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };

  let outcome: JobOutcome = { failed: false };
  if (report.status === 'approved') {
    const rows = await loadJobEvents(supabase, reportId, ['pdf_enqueued', 'pdf_generation_failed', 'pdf_enqueue_failed']);
    outcome = rows.length ? latestJobOutcome(rows, 'pdf_enqueued', ['pdf_generation_failed', 'pdf_enqueue_failed']) : { failed: true, reason: 'O PDF ainda não foi enfileirado.' };
  }

  return {
    status: report.status as ReportStatus,
    hasPdf: (report.pdf_paths?.length ?? 0) > 0,
    failed: outcome.failed,
    ...(outcome.reason ? { failReason: outcome.reason } : {}),
  };
}

/**
 * Retentativa da geração do PDF (014/T-004, RF-002). Em `approved` com o job
 * morto no dead-letter, re-enfileira o generate_pdf e audita — o novo
 * `pdf_enqueued` supera o `pdf_generation_failed` e o polling volta ao normal.
 */
export async function retryGeneratePdf(reportId: string): Promise<ApproveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'approved') {
    return { error: 'A retentativa só vale para relatórios aprovados aguardando PDF.' };
  }

  try {
    const job = await enqueueGeneratePdf({ reportId, approvedRevision: report.approved_docx_revision ?? report.working_docx_revision });
    if (!job) throw new Error('A fila não aceitou a geração do PDF.');
  } catch (err) {
    const failure = describeQueueFailure(err);
    await audit(supabase, { reportId, actor: user.id, action: 'pdf_enqueue_failed', payload: { message: failure.message, code: failure.code } });
    return { error: failure.message };
  }
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'pdf_enqueued',
    payload: { retry: true },
  });
  return { ok: true };
}

/**
 * Retentativa da montagem do working.docx (014/T-005, RF-003). Em `editing` com
 * o build morto no dead-letter, re-enfileira SEM dedupe (singleton bloquearia o
 * job novo dentro da janela) e audita.
 */
export async function retryBuildWorkingDocx(reportId: string): Promise<ApproveResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'editing') {
    return { error: 'O documento só é montado no estado de edição.' };
  }

  try {
    if (report.working_docx_path) return { ok: true };
    const job = await enqueueBuildWorkingDocx({ reportId, generation: report.working_docx_generation }, { dedupe: false });
    if (!job) throw new Error('A fila não aceitou a montagem do Word.');
  } catch (err) {
    const failure = describeQueueFailure(err);
    await audit(supabase, { reportId, actor: user.id, action: 'working_docx_enqueue_failed', payload: { message: failure.message, code: failure.code } });
    return { error: failure.message };
  }
  await audit(supabase, {
    reportId,
    actor: user.id,
    action: 'working_docx_enqueued',
    payload: { retry: true },
  });
  return { ok: true };
}

async function finalPdfPath(reportId: string): Promise<{ path: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sessão expirada.' };

  const report = await loadReport(supabase, reportId);
  if (!report) return { error: 'Relatório não encontrado.' };
  if (report.status !== 'generated' && report.status !== 'purged') {
    return { error: 'O PDF ainda não está pronto.' };
  }
  // Versão mais recente (pdf_paths acumula final-v{n}.pdf — 010/T-005).
  const path = report.pdf_paths?.[report.pdf_paths.length - 1];
  if (!path?.startsWith(reportId + '/') ||
      !/^final(?:-v\d+(?:-r\d+)?)?\.pdf$/.test(path.slice(reportId.length + 1)))
    return { error: 'PDF final não encontrado neste relatório.' };

  return { path };
}

/**
 * URL assinada de download do PDF final (008/T-009, RNF-05). Só disponível em
 * `generated` ou após retenção dos insumos. TTL ≤ 10 min. Assina com service role (bucket privado).
 */
export async function getDownloadUrl(
  reportId: string,
  download = false,
): Promise<{ url: string } | { error: string }> {
  const result = await finalPdfPath(reportId);
  if ('error' in result) return result;
  const { path } = result;
  const svc = createServiceClient();
  const { data, error } = await svc.storage
    .from('reports')
    .createSignedUrl(path, 600, { download });
  if (error || !data?.signedUrl) {
    return { error: 'Falha ao gerar o link de download.' };
  }
  return { url: data.signedUrl };
}
