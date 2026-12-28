'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { startWordRevision } from '@/lib/actions/review';
import { WordDownload } from './WordDownload';

export interface WordVersionProps {
  reportId: string;
  dataRevision: number;
  savedRevision: number | null;
  hasPrevious: boolean;
  context: 'review' | 'photos';
}

export function WordVersionPanel({
  reportId, dataRevision, savedRevision, hasPrevious, context,
}: WordVersionProps) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (savedRevision === null && !hasPrevious) return null;

  function rebuild() {
    if (savedRevision === null || !window.confirm(
      'Criar uma nova versão com os dados e as fotos desta revisão? As edições feitas diretamente no Word continuarão disponíveis no arquivo anterior.',
    )) return;
    setError(null);
    start(async () => {
      try {
        const result = await startWordRevision(reportId, dataRevision, savedRevision);
        if ('error' in result) setError(result.error);
        else router.refresh();
      } catch {
        setError('Falha de conexão. Atualize a página e confira a versão salva.');
      }
    });
  }
  return (
    <section className="word-version" aria-label="Versões do Word">
      <div>
        <strong>{savedRevision === null ? 'Word anterior preservado' : 'Já existe um Word salvo'}</strong>
        <p>{savedRevision === null
          ? 'Ao avançar para a edição, o sistema montará outro Word com os dados e as fotos desta revisão.'
          : context === 'review'
            ? 'Para corrigir os campos, crie uma nova versão. As edições feitas diretamente no Word ficarão no arquivo anterior.'
            : 'Se você alterou as fotos do Draft Survey, crie uma nova versão para incluí-las. O Word anterior ficará disponível para download.'}</p>
      </div>
      {savedRevision !== null && (
        <>
          <WordDownload reportId={reportId} disabled={busy} label="Baixar Word salvo" />
          <button type="button" disabled={busy} onClick={rebuild}>
            {busy ? 'Preparando…' : 'Criar nova versão do Word'}
          </button>
        </>
      )}
      {hasPrevious && <WordDownload reportId={reportId} previous disabled={busy} label="Baixar Word anterior" />}
      {error && <span role="alert">{error}</span>}
    </section>
  );
}
