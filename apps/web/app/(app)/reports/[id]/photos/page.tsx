import { notFound, redirect } from 'next/navigation';
import type { ReportSpec } from '@naabsa/core';
import { createClient } from '@/lib/supabase/server';
import { loadUIPhotos } from '@/lib/photos';
import { PhotosClient } from '@/components/photos/PhotosClient';
import { WordDownload } from '@/components/reports/WordDownload';
import { WordVersionPanel } from '@/components/reports/WordVersionPanel';
import { previousWordPath } from '@/lib/word-versions';
import { ReportProgress } from '@/components/reports/ReportProgress';

/**
 * Tela 05 — Fotos (RF-15..RF-19). Carrega o relatório, os slots do spec
 * congelado e as fotos (com URLs assinadas) e delega a interação ao
 * PhotosClient (upload, dnd, crop, gate de avanço).
 */
export default async function PhotosPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: reportRow } = await supabase
    .from('reports')
    .select('id,status,spec_id,vessel_name,variant,data_revision,working_docx_path,working_docx_revision,working_docx_generation')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  const report = reportRow as {
    id: string;
    status: string;
    working_docx_path: string | null;
    data_revision: number;
    working_docx_revision: number;
    working_docx_generation: string;
    spec_id: string;
    vessel_name: string | null;
    variant: string | null;
  } | null;
  if (!report) notFound();

  // Fotos pertencem à etapa de revisão. Fora dela, leva ao lugar certo.
  if (report.status === 'draft' || report.status === 'extracted') {
    redirect(`/reports/${id}/review`);
  }
  if (report.status !== 'in_review') {
    redirect(`/reports/${id}/edit`);
  }

  const { data: specRow } = await supabase
    .from('report_specs')
    .select('spec')
    .eq('id', report.spec_id)
    .maybeSingle();
  const spec = (specRow as { spec: ReportSpec } | null)?.spec;
  const slots = spec?.photo_slots ?? [];

  const photos = await loadUIPhotos(supabase, id);
  const hasPrevious = spec?.report_type === 'draft_survey' && report.working_docx_revision > 0 &&
    Boolean(await previousWordPath(supabase, id, report.working_docx_generation));

  const metaLabel = report.variant ? report.variant : 'sem variante';

  return (
    <PhotosClient
      reportId={id}
      vesselName={report.vessel_name}
      metaLabel={metaLabel}
      slots={slots}
      initialPhotos={photos}
      progress={<>
        <ReportProgress current="photos" links={{ review: `/reports/${id}/review` }} />
        {spec?.report_type !== 'draft_survey' && report.working_docx_path && (
          <div style={{ marginTop: 16, display: 'flex' }}>
            <WordDownload reportId={id} label="Baixar último Word salvo" />
          </div>
        )}
        {spec?.report_type === 'draft_survey' && (
          <WordVersionPanel
            context="photos" reportId={id} dataRevision={report.data_revision} hasPrevious={hasPrevious}
            savedRevision={report.working_docx_path ? report.working_docx_revision : null}
          />
        )}
      </>}
    />
  );
}
