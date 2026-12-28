'use client';

import { useId, useState } from 'react';

type SaveFirst = (next: (receipt?: string) => Promise<void>) => Promise<void>;

interface WordDownloadProps {
  reportId: string;
  draft?: boolean;
  previous?: boolean;
  revision?: number;
  disabled?: boolean;
  label?: string;
  description?: string;
  contrast?: boolean;
  saveFirst?: SaveFirst;
  receipt?: string;
}

/** A falha de download permanece na tela atual, inclusive com o editor aberto. */
export function WordDownload({
  reportId, draft = false, previous = false, revision, disabled, label, description, contrast, saveFirst, receipt,
}: WordDownloadProps) {
  const descriptionId = useId();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function download(proof?: string) {
    const query = new URLSearchParams();
    if (draft) query.set('mode', 'draft');
    else if (previous) query.set('mode', 'previous');
    if (revision != null) query.set('revision', String(revision));
    const response = await fetch(`/api/reports/${reportId}/word?${query}`, {
      cache: 'no-store', headers: proof ? { 'X-Save-Receipt': proof } : {},
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('wordprocessingml.document')) {
      const detail = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(detail?.error ?? 'Não foi possível baixar o Word. Confira sua sessão e tente novamente.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = /filename="([\w.-]+\.docx)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'relatorio.docx';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (response.headers.get('X-Word-Kind') === 'fields')
      setNotice('Modelo indisponível. A ficha Word contém os dados salvos para revisão.');
  }

  async function run() {
    setBusy(true);
    setNotice(null);
    try {
      if (saveFirst) await saveFirst(download);
      else await download(receipt);
    } catch (error) {
      setNotice(error instanceof Error && !(error instanceof TypeError)
        ? error.message : 'Falha de conexão ao baixar o Word. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <button type="button" disabled={busy || disabled} onClick={() => void run()}
        aria-describedby={description ? descriptionId : undefined}
        style={{
          minHeight: 38, padding: '7px 14px', borderRadius: 9, fontSize: 13, fontWeight: 700,
          color: contrast ? '#fff' : 'var(--navy)', background: contrast ? 'transparent' : '#fff',
          border: '1.5px solid currentColor', opacity: busy || disabled ? 0.6 : 1,
          cursor: busy ? 'progress' : disabled ? 'not-allowed' : 'pointer',
        }}>
        {busy ? 'Preparando Word…' : label ?? (draft ? 'Baixar rascunho Word' : 'Baixar Word')}
      </button>
      {description && (
        <small id={descriptionId} style={{ fontSize: 12, lineHeight: 1.4, color: '#625a51' }}>
          {description}
        </small>
      )}
      {notice && (
        <span role="status" style={{ fontSize: 12, lineHeight: 1.4, maxWidth: 260, color: contrast ? '#fff' : '#8c3c21' }}>
          {notice}
        </span>
      )}
    </div>
  );
}
