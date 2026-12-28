'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  approve as approveAction,
  getPdfStatus,
  generatePreview,
  retryGeneratePdf,
} from '@/lib/actions/editor';
import { FinalPdfDownload } from '@/components/reports/FinalPdfDownload';
import { WordDownload } from '@/components/reports/WordDownload';
import { regenerate } from '@/lib/actions/regenerate';
import type { ReportStatus } from '@/lib/state-machine';

/**
 * Painel de preview + aprovação + download (008/T-007 + T-009).
 *
 * O preview mostra o PDF REAL gerado pelo worker (mesmo .docx→PDF do download),
 * via job `preview_pdf` — assim a pré-visualização é IDÊNTICA ao documento final.
 */
type PreviewState = 'generating' | 'ready' | 'error';

async function fetchReportPdf(reportId: string, receipt?: string): Promise<
  { pdf: Blob; receipt?: string } | { pending: true } | { error: string }
> {
  try {
    const response = await fetch(`/api/reports/${reportId}/pdf`, {
      cache: 'no-store',
      headers: receipt ? { 'X-Save-Receipt': receipt } : {},
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 202) return { pending: true };
    if (!response.ok || !response.headers.get('Content-Type')?.includes('application/pdf')) {
      const detail = await response.json().catch(() => null) as { error?: string } | null;
      return { error: detail?.error ?? 'Não foi possível abrir o PDF. Confira sua sessão.' };
    }
    const pdf = await response.blob();
    const proof = response.headers.get('X-Save-Receipt') ?? undefined;
    if (!pdf.size || (receipt && !proof)) return { error: 'Prévia incompleta. Atualize para tentar novamente.' };
    return { pdf, receipt: proof };
  } catch {
    return { error: 'Falha de conexão ao receber o PDF. Tente novamente.' };
  }
}

export function PreviewPanel({
  reportId,
  initialStatus,
  autoApprove = false,
  saveReceipt,
  savedCopy = false,
  onBackToEdit,
}: {
  reportId: string;
  initialStatus: ReportStatus;
  autoApprove?: boolean;
  saveReceipt?: string;
  savedCopy?: boolean;
  onBackToEdit: () => void;
}) {
  const [status, setStatus] = useState<ReportStatus>(initialStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<PreviewState>('generating');
  const [readyReceipt, setReadyReceipt] = useState<string>();
  const previewAttempt = useRef(0);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [pdfRetryNonce, setPdfRetryNonce] = useState(0);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoApprovedRef = useRef(false);

  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  // ── Pré-visualização: gera o PDF real e faz polling até ficar pronto ──
  const runPreview = useCallback(async () => {
    if (previewPollRef.current) clearTimeout(previewPollRef.current);
    const attempt = ++previewAttempt.current;
    setReadyReceipt(undefined);
    setPreviewState('generating');
    setPreviewUrl(null);
    setError(null);
    const res = await generatePreview(reportId, saveReceipt).catch(() => ({ error: 'Falha de conexão ao iniciar a pré-visualização. Tente novamente.' }));
    if (attempt !== previewAttempt.current) return;
    if ('error' in res) {
      setPreviewState('error');
      setError(res.error);
      return;
    }
    let attempts = 0;
    const poll = async () => {
      const r = await fetchReportPdf(reportId, saveReceipt);
      if (attempt !== previewAttempt.current) return;
      if ('pdf' in r) {
        setReadyReceipt(r.receipt);
        setPreviewUrl(URL.createObjectURL(r.pdf));
        setPreviewState('ready');
        return;
      }
      if ('error' in r) {
        setPreviewState('error');
        setError(r.error);
        return;
      }
      if (++attempts > 40) {
        setPreviewState('error');
        setError('Tempo esgotado ao gerar a pré-visualização.');
        return;
      }
      previewPollRef.current = setTimeout(() => void poll(), 1500);
    };
    void poll();
  }, [reportId, saveReceipt]);

  useEffect(() => {
    // Só geramos preview ao estar EDITANDO um rascunho. Em approved/generated o
    // PDF final já existe (ou está sendo gerado pela aprovação) → mostramos ele.
    if (autoApprove || status !== 'editing') return;
    void runPreview();
    return () => {
      previewAttempt.current++;
      if (previewPollRef.current) clearTimeout(previewPollRef.current);
    };
  }, [runPreview, autoApprove, status]);

  // Quando o PDF final fica pronto (generated), exibe-o no preview.
  useEffect(() => {
    if (status !== 'generated') return;
    let cancelled = false;
    void (async () => {
      const res = await fetchReportPdf(reportId);
      if (cancelled) return;
      if ('pdf' in res) {
        setPreviewUrl(URL.createObjectURL(res.pdf));
        setPreviewState('ready');
      } else {
        setPreviewUrl(null);
        setPreviewState('error');
        setError('error' in res ? res.error : 'PDF ainda não disponível.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, reportId]);

  // ── Polling do PDF FINAL após aprovação (status approved → generated) ──
  useEffect(() => {
    if (status !== 'approved') return;
    let cancelled = false;
    let delay = 2000;
    let attempts = 0;
    const tick = async () => {
      const res = await getPdfStatus(reportId).catch(() => ({ error: 'Falha de conexão ao consultar o PDF. Tente novamente.' }));
      if (cancelled) return;
      if ('error' in res) {
        setError(res.error);
        setPdfFailed(true);
        return;
      }
      if (res.status === 'generated') {
        setStatus('generated');
        return;
      }
      // Dead-letter do generate_pdf (014/RF-002): para o polling e oferece a
      // retentativa — sem isso o relatório ficava preso em `approved`.
      if (res.failed) {
        setPdfFailed(true);
        setError(
          res.failReason
            ? `A geração do PDF falhou: ${res.failReason}`
            : 'A geração do PDF falhou.',
        );
        return;
      }
      if (++attempts >= 90) {
        setPdfFailed(true);
        setError('O PDF está demorando além do esperado. Você pode tentar gerar novamente com segurança.');
        return;
      }
      delay = Math.min(delay + 500, 4000);
      pollRef.current = setTimeout(() => void tick(), delay);
    };
    pollRef.current = setTimeout(() => void tick(), delay);
    return () => {
      cancelled = true;
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [status, reportId, pdfRetryNonce]);

  // Retentativa (014/T-004): re-enfileira e retoma o polling.
  const onRetryPdf = useCallback(async () => {
    setBusy(true);
    const res = await retryGeneratePdf(reportId).catch(() => ({ error: 'Falha de conexão ao tentar gerar o PDF.' }));
    setBusy(false);
    if ('error' in res) {
      setError(res.error);
      return;
    }
    setPdfFailed(false);
    setError(null);
    setPdfRetryNonce((n) => n + 1);
  }, [reportId]);

  const onApprove = useCallback(async () => {
    setBusy(true);
    setError(null);
    const res = await approveAction(reportId, readyReceipt ?? saveReceipt).catch(async () => {
      const current = await getPdfStatus(reportId).catch(() => null);
      if (current && 'status' in current && (current.status === 'approved' || current.status === 'generated')) {
        setStatus(current.status);
        return { error: 'A aprovação foi registrada. Confira a geração do PDF e tente novamente se necessário.', approved: current.status === 'approved' };
      }
      return { error: 'Falha de conexão ao aprovar. Reabra o relatório para conferir o estado.', approved: false };
    });
    setBusy(false);
    if ('error' in res) {
      setError(res.error);
      if (res.approved) { setStatus('approved'); setPdfFailed(true); }
      return;
    }
    setStatus('approved');
  }, [reportId, saveReceipt, readyReceipt]);

  useEffect(() => {
    if (autoApprove && !savedCopy && !autoApprovedRef.current && status === 'editing') {
      autoApprovedRef.current = true;
      void onApprove();
    }
  }, [autoApprove, savedCopy, status, onApprove]);

  // Regenerar (010/T-004): reabre em edição; recarrega para o editor voltar ao modo edit.
  async function onRegenerate() {
    setBusy(true);
    setError(null);
    const res = await regenerate(reportId).catch(() => ({ error: 'Falha de conexão. Recarregue o relatório.' }));
    if ('error' in res) {
      setBusy(false);
      setError(res.error);
      return;
    }
    window.location.reload();
  }

  const badge =
    status === 'approved' && pdfFailed ? (
      <span className="ed-preview__badge ed-preview__badge--generating">⚠ Falha na geração do PDF</span>
    ) : status === 'approved' ? (
      <span className="ed-preview__badge ed-preview__badge--generating">
        <span className="ed-spinner" /> Gerando PDF final…
      </span>
    ) : status === 'generated' ? (
      <span className="ed-preview__badge ed-preview__badge--ready">✓ PDF pronto</span>
    ) : previewState === 'error' ? (
      <span className="ed-preview__badge ed-preview__badge--generating">Pré-visualização indisponível</span>
    ) : previewState === 'ready' ? (
      <span className="ed-preview__badge ed-preview__badge--ready">
        ✓ PDF disponível para conferência
      </span>
    ) : (
      <span className="ed-preview__badge ed-preview__badge--generating">
        <span className="ed-spinner" /> Gerando pré-visualização…
      </span>
    );

  return (
    <div className="ed-preview">
      <div className="ed-preview__bar">
        <h2>{savedCopy && status === 'editing' ? 'Prévia do Word salvo' : 'Preview'}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {badge}
          {previewState === 'ready' && previewUrl && status === 'editing' && (
            <a className="ed-btn" style={{ color: '#fff', background: 'transparent', borderColor: '#fff' }}
              href={previewUrl} download="previa-para-conferencia.pdf">
              Baixar prévia
            </a>
          )}
          <WordDownload reportId={reportId} contrast receipt={status === 'editing' ? saveReceipt : undefined} />
          <button
            className="ed-btn"
            style={{ borderColor: '#fff', color: '#fff', background: 'transparent' }}
            onClick={() => void runPreview()}
            disabled={previewState === 'generating' || status !== 'editing'}
          >
            Atualizar preview
          </button>
          {status === 'editing' && (
            <>
              <button
                className="ed-btn"
                style={{ borderColor: '#fff', color: '#fff', background: 'transparent' }}
                onClick={onBackToEdit}
                disabled={busy}
              >
                {savedCopy ? 'Voltar' : 'Voltar a editar'}
              </button>
              <button
                className="ed-btn ed-btn--primary"
                style={{ background: '#fff', color: 'var(--navy)', borderColor: '#fff' }}
                onClick={() => void onApprove()}
                disabled={busy || (savedCopy && (!readyReceipt || previewState !== 'ready'))}
              >
                {busy ? 'Aprovando…' : 'Aprovar e gerar PDF'}
              </button>
            </>
          )}
          {status === 'generated' && (
            <button
              className="ed-btn"
              style={{ borderColor: '#fff', color: '#fff', background: 'transparent' }}
              onClick={() => void onRegenerate()}
              disabled={busy}
              title="Reabrir para edição e gerar uma nova versão do PDF"
            >
              Gerar novamente
            </button>
          )}
          {status === 'generated' && <FinalPdfDownload reportId={reportId} disabled={busy} contrast />}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          style={{ background: '#fbeceb', color: '#9b2a2c', padding: '8px 24px', fontSize: 13 }}
        >
          {error}{' '}
          {pdfFailed ? (
            <button
              onClick={() => void onRetryPdf()}
              disabled={busy}
              style={{ marginLeft: 8, textDecoration: 'underline', background: 'none', border: 'none', color: '#9b2a2c', cursor: 'pointer' }}
            >
              Tentar gerar novamente
            </button>
          ) : status === 'editing' ? (
            <button
              onClick={onBackToEdit}
              style={{ marginLeft: 8, textDecoration: 'underline', background: 'none', border: 'none', color: '#9b2a2c', cursor: 'pointer' }}
            >
              {savedCopy ? 'Voltar ao Word salvo' : 'Voltar ao editor e salvar'}
            </button>
          ) : null}
        </div>
      )}

      {savedCopy && status === 'editing' && !error && (
        <p className="ed-preview__saved" role="status">
          Confira a versão salva antes de aprovar. Se o PDF não aparecer, use “Baixar prévia”. Esta cópia exclui edições ainda abertas no editor.
        </p>
      )}
      {previewState === 'ready' && previewUrl ? (
        <iframe className="ed-preview__frame" title="Preview do relatório" src={previewUrl} />
      ) : previewState === 'error' ? (
        <div className="ed-preview__placeholder">Não foi possível gerar a pré-visualização.</div>
      ) : (
        <div className="ed-preview__placeholder">
          <span className="ed-spinner" /> Gerando o PDF real… isso leva alguns segundos.
        </div>
      )}
    </div>
  );
}
