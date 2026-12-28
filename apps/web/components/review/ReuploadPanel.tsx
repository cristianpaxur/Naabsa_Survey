'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

interface UploadProps {
  reportId: string;
  replace?: { dataRevision: number; wordRevision: number };
  disabled?: boolean;
}

/** Substituir a planilha mantém a revisão atual até o arquivo novo ser aceito. */
export function ReuploadPanel({ reportId, replace, disabled }: UploadProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function extract() {
    if (!file) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.append('file', file);
    if (replace) {
      fd.append('replaceDataRevision', String(replace.dataRevision));
      fd.append('replaceWordRevision', String(replace.wordRevision));
    }
    try {
      const res = await fetch(`/api/reports/${reportId}/spreadsheet`, {
        method: 'POST',
        body: fd,
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Falha na extração.');
        setBusy(false);
        return;
      }
      // A nova revisão do Word remonta os campos locais e encerra o diálogo.
      router.refresh();
    } catch {
      setError('Não foi possível confirmar o envio. Recarregue o relatório e confira os dados.');
      setBusy(false);
    }
  }

  const panel = (
    <div
      style={{
        maxWidth: 600,
        margin: replace ? 0 : '24px 0',
        background: '#fff',
        border: '1px solid var(--borda)',
        borderRadius: 14,
        padding: '26px 28px',
      }}
    >
      <div id="spreadsheet-heading" style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>
        {replace ? 'Substituir planilha' : 'Envie a planilha para extração'}
      </div>
      <div style={{ fontSize: 14, lineHeight: 1.5, color: 'var(--rocha)', marginBottom: 18 }}>
        {replace && <p style={{ marginBottom: 10 }}>
          Ao substituir, você descarta os ajustes manuais desta revisão. As fotos serão mantidas.
          Se o novo arquivo for inválido, a revisão atual continuará disponível.
        </p>}
        Selecione um arquivo <b>.xlsx ou .xlsm</b> de até 20 MB. As macros não serão executadas.
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xlsm"
        hidden
        onChange={(e) => {
          setFile(e.target.files?.[0] ?? null);
          setError(null);
        }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          style={{
            height: 42,
            padding: '0 18px',
            background: '#fff',
            maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            border: '1.5px dashed #c3bdb0',
            borderRadius: 10,
            fontSize: 13.5,
            fontWeight: 600,
            color: '#4a443c',
            cursor: 'pointer',
          }}
        >
          {file ? file.name : 'Selecionar planilha…'}
        </button>
        <button
          onClick={() => void extract()}
          disabled={!file || busy}
          style={{
            height: 42,
            padding: '0 22px',
            border: 'none',
            borderRadius: 10,
            fontSize: 13.5,
            fontWeight: 700,
            background: file ? 'var(--navy)' : '#dcd8d0',
            color: file ? '#fff' : '#8a8276',
            cursor: file && !busy ? 'pointer' : 'not-allowed',
          }}
        >
          {busy ? 'Extraindo…' : replace ? 'Substituir e revisar' : 'Extrair dados'}
        </button>
        {replace && (
          <button type="button" disabled={busy} onClick={() => dialog.current?.close()}
            style={{ padding: '8px 10px', color: 'var(--navy)', cursor: 'pointer' }}>
            Cancelar
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          style={{
            marginTop: 14,
            background: '#fbeceb',
            border: '1px solid #f0c4c2',
            borderRadius: 9,
            padding: '11px 13px',
            fontSize: 13,
            color: '#9b2a2c',
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
  if (!replace) return panel;
  return (
    <>
      <button type="button" disabled={disabled || busy}
        onClick={() => {
          setError(null);
          setFile(null);
          if (inputRef.current) inputRef.current.value = '';
          dialog.current?.showModal();
        }}
        style={{ color: 'var(--navy)', textDecoration: 'underline', cursor: disabled ? 'default' : 'pointer', padding: 4, fontSize: 13 }}>
        Substituir planilha
      </button>
      <dialog ref={dialog} aria-labelledby="spreadsheet-heading"
        onCancel={event => { if (busy) event.preventDefault(); }}
        style={{ border: 'none', padding: 0, borderRadius: 14, margin: 'auto', maxWidth: 'min(600px, 95vw)' }}>
        {panel}
      </dialog>
    </>
  );
}
