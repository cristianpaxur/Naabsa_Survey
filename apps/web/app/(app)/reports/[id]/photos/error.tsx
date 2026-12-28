'use client';

import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { WordDownload } from '@/components/reports/WordDownload';

export default function PhotosError({ reset }: { reset: () => void }) {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  return <div role="alert" style={{ padding: 32 }}>
    <h2>Não foi possível carregar as fotos</h2>
    <p>Verifique a conexão e tente novamente. As fotos enviadas continuam salvas.</p>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, marginTop: 16 }}>
      <button onClick={() => { router.refresh(); reset(); }}>Tentar novamente</button>
      <WordDownload reportId={id} draft label="Baixar rascunho Word sem fotos" />
      <Link href={`/reports/${id}/review`}>Voltar à revisão dos dados</Link>
    </div>
  </div>;
}
