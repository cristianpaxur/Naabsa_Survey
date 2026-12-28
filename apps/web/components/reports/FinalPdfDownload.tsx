'use client';

import { useState } from 'react';
import { getDownloadUrl } from '@/lib/actions/editor';

export function FinalPdfDownload({ reportId, disabled, contrast }: {
  reportId: string;
  disabled?: boolean;
  contrast?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function download() {
    setBusy(true);
    setError(null);
    try {
      const result = await getDownloadUrl(reportId, true);
      if ('error' in result) setError(result.error);
      else window.location.assign(result.url);
    } catch {
      setError('Falha de conexão ao consultar o PDF. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <button type="button" disabled={busy || disabled} onClick={() => void download()}
        style={{
          minHeight: 38, padding: '7px 14px', borderRadius: 9, fontSize: 13, fontWeight: 700,
          color: contrast ? 'var(--navy)' : '#fff', background: contrast ? '#fff' : 'var(--navy)',
          border: 0, opacity: busy || disabled ? 0.6 : 1,
          cursor: busy ? 'progress' : disabled ? 'not-allowed' : 'pointer',
        }}>
        {busy ? 'Preparando PDF…' : 'Baixar PDF'}
      </button>
      {error && <span role="alert" style={{ maxWidth: 230, color: contrast ? '#fff' : '#9b2a2c' }}>{error}</span>}
    </div>
  );
}
