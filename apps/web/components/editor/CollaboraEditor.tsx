'use client';

import './editor.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { beginDocumentSave, beginSavedPreview, confirmDocumentSave, getEditorUrl, reopenDocumentEditor, retryBuildWorkingDocx } from '@/lib/actions/editor';
import { returnToPhotos } from '@/lib/actions/photos';
import type { ReportStatus } from '@/lib/state-machine';
import { ReportProgress } from '@/components/reports/ReportProgress';
import { WordDownload } from '@/components/reports/WordDownload';
import { PreviewPanel } from './PreviewPanel';
import { PreviewShell } from './PreviewShell';
import { isCollaboraSaveSessionInvalid, requestCollaboraSave } from './collabora-save';
import { waitForCollaboraReady } from './collabora-ready';

/**
 * Tela 06 — Editor nativo Collabora (012/T-003). O canvas é o LibreOffice no
 * browser (iframe WOPI) editando o `working.docx` real.
 *
 * Antes de Preview/Aprovar, manda o Collabora SALVAR (Action_Save via postMessage)
 * e só então converte — senão o PDF sairia do .docx ANTES da edição ser persistida.
 */
type LoadState = 'loading' | 'ready' | 'error';

export function CollaboraEditor({
  reportId,
  vesselName,
  specLabel,
  initialStatus,
  initialView = 'edit',
  hasSavedWord = false,
}: {
  reportId: string;
  vesselName: string | null;
  specLabel: string;
  initialStatus: ReportStatus;
  initialView?: 'edit' | 'preview';
  hasSavedWord?: boolean;
}) {
  const router = useRouter();
  const [view, setView] = useState<'edit' | 'preview'>(initialView);
  const [savedCopy, setSavedCopy] = useState(false);
  const [checkingCopy, setCheckingCopy] = useState(false);
  const [autoApprove, setAutoApprove] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveReceipt, setSaveReceipt] = useState<string>();
  const savingRef = useRef(false);
  const saveAbort = useRef<AbortController | null>(null);
  const readyAbort = useRef<AbortController | null>(null);
  useEffect(() => () => { saveAbort.current?.abort(); readyAbort.current?.abort(); }, []);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [needsReopen, setNeedsReopen] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [returningToPhotos, setReturningToPhotos] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [iframeReady, setIframeReady] = useState(false);
  const [wordReady, setWordReady] = useState(hasSavedWord);
  const [buildFailed, setBuildFailed] = useState(false);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const load = useCallback(() => {
    readyAbort.current?.abort();
    if (pollRef.current) clearTimeout(pollRef.current);
    setState('loading');
    setIframeReady(false);
    setError(null);
    setBuildFailed(false);
    let attempts = 0;
    const tick = async (): Promise<void> => {
      const res = await getEditorUrl(reportId).catch(() => ({ error: 'Falha de conexão ao preparar o documento.', canRetry: true }));
      if ('url' in res) {
        setWordReady(true);
        setUrl(res.url);
        setState('ready');
        return;
      }
      if ('error' in res) {
        // Build morto no dead-letter (014/T-005): sem polling cego — mostra o
        // motivo e o "Tentar de novo" re-enfileira a montagem.
        setBuildFailed('canRetry' in res && res.canRetry === true);
        if ('hasSavedWord' in res && res.hasSavedWord) setWordReady(true);
        setError(res.error);
        setState('error');
        return;
      }
      // pending: o worker ainda monta o working.docx — aguarda e tenta de novo.
      if (++attempts > 60) {
        setBuildFailed(true);
        setError('Tempo esgotado ao preparar o documento.');
        setState('error');
        return;
      }
      pollRef.current = setTimeout(() => void tick(), 2000);
    };
    void tick();
  }, [reportId]);

  useEffect(() => {
    if (view !== 'edit') return;
    load();
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
      readyAbort.current?.abort();
    };
  }, [view, load]);

  // Habilita a comunicação postMessage com o Collabora (necessário p/ confirmar o save).
  const onIframeLoad = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!url || !win) return;
    readyAbort.current?.abort();
    const controller = new AbortController();
    readyAbort.current = controller;
    setIframeReady(false);
    setSaveError(null);
    void waitForCollaboraReady(window, win, new URL(url).origin, controller.signal).then((permission) => {
      if (controller.signal.aborted) return;
      if (permission === 'readonly' && initialStatus === 'editing') {
        setSaveError('O editor abriu em modo somente leitura. Reabra o editor para recuperar a edição.');
        setNeedsReopen(true);
        return;
      }
      setIframeReady(true);
    }).catch((err: unknown) => {
      if (controller.signal.aborted) return;
      setSaveError(err instanceof Error ? err.message : 'Não foi possível comunicar com o editor.');
    });
  }, [url, initialStatus]);

  const saveAndThen = useCallback(async (next: (receipt?: string) => void | Promise<void>) => {
    if (savingRef.current || needsReopen) return;
    const win = iframeRef.current?.contentWindow;
    if (!url || !win || !iframeReady) { setSaveError('O editor ainda não está disponível.'); return; }
    if (initialStatus !== 'editing') { await next(); return; }
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    setSaveReceipt(undefined);
    const controller = new AbortController();
    saveAbort.current = controller;
    try {
      const request = await beginDocumentSave(reportId);
      if ('error' in request) throw new Error(request.error);
      const outcome = await requestCollaboraSave(window, win, new URL(url).origin, controller.signal);
      const saved = await confirmDocumentSave(reportId, request.token, outcome);
      if ('error' in saved) throw new Error(saved.error);
      if (!controller.signal.aborted) { setSaveReceipt(saved.receipt); await next(saved.receipt); }
    } catch (err) {
      if (!controller.signal.aborted) {
        setSaveError(err instanceof Error ? err.message : 'Não foi possível salvar. Tente novamente.');
        setNeedsReopen(isCollaboraSaveSessionInvalid(win));
      }
    } finally {
      savingRef.current = false;
      if (!controller.signal.aborted) setSaving(false);
    }
  }, [url, reportId, initialStatus, needsReopen, iframeReady]);

  const goBackToPhotos = useCallback((receipt?: string) => {
    setReturningToPhotos(true);
    void returnToPhotos(reportId, receipt).catch(() => ({ error: 'Falha de conexão ao voltar às fotos.' })).then((result) => {
      if ('error' in result) {
        setSaveError(result.error);
        setReturningToPhotos(false);
        return;
      }
      router.push(`/reports/${reportId}/photos`);
    });
  }, [reportId, router]);

  async function showSavedPreview() {
    setCheckingCopy(true);
    try {
      const result = await beginSavedPreview(reportId);
      if ('error' in result) { setError(result.error); return; }
      setAutoApprove(false);
      setSavedCopy(true);
      setSaveReceipt(result.receipt);
      setView('preview');
    } catch {
      setError('Não foi possível abrir a prévia da cópia salva. Tente novamente.');
    } finally {
      setCheckingCopy(false);
    }
  }

  if (view === 'preview') {
    return (
      <PreviewShell progress={<ReportProgress current="pdf" />}>
        <PreviewPanel
          reportId={reportId}
          initialStatus={initialStatus}
          autoApprove={autoApprove}
          saveReceipt={saveReceipt}
          savedCopy={savedCopy}
          onBackToEdit={() => {
            setSavedCopy(false);
            setAutoApprove(false);
            setIframeReady(false);
            setView('edit');
          }}
        />
      </PreviewShell>
    );
  }

  const readOnly = initialStatus !== 'editing';
  const busy = saving || reopening || returningToPhotos || needsReopen || !iframeReady || state !== 'ready';

  return (
    <div className="ed-shell">
      <div style={{ padding: '24px 28px 0' }}>
        <ReportProgress current="edit" />
      </div>
      <header className="ed-header">
        <div className="ed-header__title">
          <h1>{vesselName ?? 'Relatório'}</h1>
          <span className="ed-header__spec">{specLabel}</span>
        </div>
        <div className="ed-header__actions">
          {!readOnly && (
            <button
              className="ed-btn"
              disabled={busy || returningToPhotos}
              onClick={() => saveAndThen(goBackToPhotos)}
            >
              {returningToPhotos ? 'Voltando…' : '← Voltar para fotos'}
            </button>
          )}
          {saving ? (
            <span className="ed-savechip ed-savechip--saving">
              <span className="ed-spinner" /> Salvando…
            </span>
          ) : state === 'ready' && !needsReopen && iframeReady ? (
            <span className="ed-savechip ed-savechip--saved">✓ Edição nativa · salva automaticamente</span>
          ) : null}
          {state === 'ready' && iframeReady && !needsReopen ? (
            <WordDownload reportId={reportId} disabled={busy} saveFirst={saveAndThen} />
          ) : wordReady ? (
            <WordDownload reportId={reportId} label="Baixar último Word salvo" />
          ) : state === 'loading' ? (
            <WordDownload reportId={reportId} draft />
          ) : null}
          <button
            className="ed-btn"
            disabled={busy}
            onClick={() => saveAndThen(() => { setAutoApprove(false); setView('preview'); })}
          >
            Preview
          </button>
          {!readOnly && (
            <button
              className="ed-btn ed-btn--primary"
              disabled={busy}
              onClick={() => saveAndThen(() => { setAutoApprove(true); setView('preview'); })}
            >
              Aprovar e gerar PDF
            </button>
          )}
        </div>
      </header>

      {saveError && (
        <div
          role="alert"
          style={{ background: '#fbeceb', color: '#9b2a2c', padding: '8px 24px', fontSize: 13 }}
        >
          {saveError}
          {state === 'ready' && wordReady && !readOnly && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' }}>
              {iframeReady && !needsReopen && (
                <WordDownload reportId={reportId} label="Baixar último Word salvo" />
              )}
              <WordDownload reportId={reportId} draft />
              <span>Alterações ainda sem confirmação podem ficar fora do arquivo.</span>
            </div>
          )}
          {!iframeReady && !needsReopen && (
            <button className="ed-btn" style={{ marginLeft: 12 }} onClick={onIframeLoad}>
              Tentar conexão
            </button>
          )}
          {needsReopen && (
            <>
              {' '}Antes de reabrir, copie qualquer texto que queira preservar. Alterações sem confirmação podem não ter sido gravadas.
              <button
                className="ed-btn"
                style={{ marginLeft: 12 }}
                disabled={reopening}
                onClick={async () => {
                  // A ação é explícita: fechar o iframe pode descartar texto
                  // ainda não salvo. Desmonta primeiro para impedir que a
                  // sessão antiga renove o lock enquanto o servidor o libera.
                  setReopening(true);
                  setSaveReceipt(undefined);
                  setIframeReady(false);
                  setUrl(null);
                  setState('loading');
                  const result = await reopenDocumentEditor(reportId).catch(() => ({
                    error: 'Falha de conexão ao liberar a sessão anterior do editor.',
                  }));
                  if ('error' in result) {
                    setSaveError(result.error);
                    setState('error');
                    setReopening(false);
                    return;
                  }
                  setNeedsReopen(false);
                  setIframeKey((key) => key + 1);
                  setSaveError(null);
                  setReopening(false);
                  load();
                }}
              >
                {reopening ? 'Reabrindo…' : 'Reabrir editor'}
              </button>
            </>
          )}
        </div>
      )}

      {state === 'ready' && url ? (
        <div className="ed-collabora-area" inert={saving} aria-busy={saving}>
          <iframe
            key={iframeKey}
            ref={iframeRef}
            className="ed-collabora"
            title="Editor do relatório (Collabora)"
            src={url}
            onLoad={onIframeLoad}
            allow="clipboard-read; clipboard-write"
          />
        </div>
      ) : (
        <div className="ed-canvas-scroll">
          {state === 'error' ? (
            <section className="ed-recovery" aria-labelledby="word-recovery">
              <h2 id="word-recovery">Não foi possível abrir o editor</h2>
              <p role="alert">{error}</p>
              <p>{wordReady
                ? 'O Word salvo continua disponível na barra acima.'
                : 'Seus dados estão salvos. O rascunho inclui os dados da revisão, sem fotos nem alterações do editor.'}</p>
              <div className="ed-recovery__actions">
              {wordReady && !readOnly && (
                <button type="button" className="ed-btn ed-btn--primary"
                  disabled={checkingCopy || returningToPhotos} onClick={() => void showSavedPreview()}>
                  {checkingCopy ? 'Conferindo…' : 'Conferir Word salvo e gerar PDF'}
                </button>
              )}
              {!readOnly && <WordDownload reportId={reportId} draft />}
              <button
                onClick={() => {
                  if (checkingCopy) return;
                  // Falha definitiva do build: re-enfileira antes de voltar ao polling.
                  if (buildFailed) {
                    void retryBuildWorkingDocx(reportId).catch(() => ({ error: 'Falha de conexão. Tente novamente.' })).then((r) => {
                      if ('error' in r) setError(r.error);
                      else load();
                    });
                  } else {
                    load();
                  }
                }}
                className="ed-btn"
              >
                Tentar de novo
              </button>
              {!readOnly && (
                <button
                  disabled={returningToPhotos || checkingCopy}
                  onClick={() => {
                    setReturningToPhotos(true);
                    void returnToPhotos(reportId).catch(() => ({ error: 'Falha de conexão ao voltar à revisão.' })).then((result) => {
                      if ('error' in result) {
                        setError(result.error);
                        setReturningToPhotos(false);
                        return;
                      }
                      router.push(`/reports/${reportId}/review`);
                    });
                  }}
                  className={wordReady ? 'ed-btn' : 'ed-btn ed-btn--primary'}
                >
                  {returningToPhotos ? 'Voltando…' : 'Voltar à revisão dos dados'}
                </button>
              )}
              </div>
            </section>
          ) : (
            <div className="ed-preview__placeholder">
              <span className="ed-spinner" /> Preparando o documento… (montando o .docx do relatório)
            </div>
          )}
        </div>
      )}
    </div>
  );
}
