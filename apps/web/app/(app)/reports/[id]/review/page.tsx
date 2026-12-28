/**
 * Tela 04 — Revisão de Dados (implementação 006, RF-11..RF-14).
 *
 * Ao abrir:
 * - Carrega o relatório com spec congelado.
 * - Se status === 'extracted', transiciona para 'in_review' (auditado).
 * - Se status incompatível (não in_review, não extracted), redireciona
 *   para o dashboard.
 *
 * Agrupa campos por seção, resolve valores efetivos e passa para
 * ReviewClient (componente cliente que gerencia issues em tempo real).
 */
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { transition } from '@/lib/state-machine';
import {
  resolveReportData,
  reviewIssues,
  type Issue,
  type ReportSpec,
  type FieldValue,
  type NumberFormatMap,
} from '@naabsa/core';
import { groupBySectionOrdered } from '@/lib/effective-values';
import { loadReportSourceData } from '@/lib/report-source';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ReviewClient } from '@/components/review/ReviewClient';
import { ReuploadPanel } from '@/components/review/ReuploadPanel';
import { WordVersionPanel } from '@/components/reports/WordVersionPanel';
import { previousWordPath } from '@/lib/word-versions';
import { ReportProgress } from '@/components/reports/ReportProgress';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ReviewPage({ params }: PageProps) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Busca o relatório com spec
  const { data: raw } = await supabase
    .from('reports')
    .select(
      'id, status, variant, spreadsheet_path, extracted_data, operator_overrides, extracted_number_formats, operator_number_formats, extraction_issues, data_revision, working_docx_path, working_docx_revision, working_docx_generation, report_specs!reports_spec_id_fkey(spec)',
    )
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (!raw) redirect('/dashboard');

  const row = raw as unknown as {
    id: string;
    status: string;
    working_docx_path: string | null;
    working_docx_revision: number;
    working_docx_generation: string;
    variant: string | null;
    spreadsheet_path: string | null;
    extracted_data: Record<string, FieldValue> | null;
    operator_overrides: Record<string, FieldValue> | null;
    extracted_number_formats: NumberFormatMap | null;
    operator_number_formats: NumberFormatMap | null;
    extraction_issues: Issue[] | null;
    data_revision: number;
    report_specs: { spec: ReportSpec } | { spec: ReportSpec }[] | null;
  };

  // Resolver spec do join
  let spec: ReportSpec | null = null;
  if (row.report_specs) {
    const rs = Array.isArray(row.report_specs)
      ? row.report_specs[0]
      : row.report_specs;
    spec = rs?.spec ?? null;
  }
  if (!spec) redirect('/dashboard');

  const status = row.status;

  // Redirecionar se status incompatível
  if (status !== 'draft' && status !== 'extracted' && status !== 'in_review') {
    redirect('/dashboard');
  }

  // `draft`: relatório sem planilha (extração falhou/abandono, ou reenvio —
  // 014/T-008). Renderiza o upload no MESMO relatório em vez de beco sem saída.
  if (status === 'draft') {
    return (
      <div style={{ padding: '32px 36px', maxWidth: 1100 }}>
        <ReportProgress current="spreadsheet" />
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            marginBottom: 8,
            paddingBottom: 20,
            borderBottom: '1px solid var(--borda)',
          }}
        >
          <div style={{ flex: 1 }}>
            <h1
              style={{
                margin: 0,
                fontSize: 20,
                fontWeight: 800,
                color: 'var(--tinta)',
              }}
            >
              Aguardando planilha
            </h1>
          </div>
          <StatusBadge status="draft" />
        </div>
        <ReuploadPanel reportId={id} />
      </div>
    );
  }

  // Transição extracted → in_review na primeira abertura
  if (status === 'extracted') {
    try {
      await transition(supabase, id, 'extracted', 'in_review', user.id);
    } catch {
      // Se falhar (ex.: mudança de status em paralelo), redirecionar
      redirect('/dashboard');
    }
  }

  // Calcular valores efetivos e issues iniciais
  const variant = row.variant;
  const original = row.extracted_data ?? {};
  const extracted = await loadReportSourceData(id, row.spreadsheet_path, spec, variant, original);
  const overrides = row.operator_overrides ?? {};

  const sections = groupBySectionOrdered(spec, variant, extracted, overrides, row.extracted_number_formats ?? {}, row.operator_number_formats ?? {});

  // Resolver effective data para validação inicial
  const effective = resolveReportData(spec, variant, extracted, overrides);
  const initialIssues = reviewIssues(effective, spec, variant, row.extraction_issues, overrides);

  const hasPrevious = row.working_docx_revision > 0 &&
    Boolean(await previousWordPath(supabase, id, row.working_docx_generation));
  const totalFields = sections.reduce((acc, s) => acc + s.fields.length, 0);

  return (
    <div
      style={{
        padding: '32px 36px',
        maxWidth: 1100,
      }}
    >
      <div style={{ marginBottom: 22 }}><ReportProgress current="review" /></div>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          marginBottom: 28,
          paddingBottom: 20,
          borderBottom: '1px solid var(--borda)',
        }}
      >
        <div style={{ flex: 1 }}>
          <h1
            style={{
              margin: 0,
              fontSize: 20,
              fontWeight: 800,
              color: 'var(--tinta)',
            }}
          >
            Revisão de dados
          </h1>
          <p
            style={{
              margin: '4px 0 0',
              fontSize: 12,
              color: 'var(--rocha)',
              fontFamily: 'var(--font-mono)',
            }}
          >
            {totalFields} campo{totalFields !== 1 ? 's' : ''}
            {spec.report_type === 'bqs' && ` · Mapeamento BQS v${spec.version}`}
            {' · '}
            <span style={{ color: 'var(--navy)', fontWeight: 600 }}>
              Suas correções têm prioridade sobre a planilha
            </span>
          </p>
        </div>
        <StatusBadge status="in_review" />
      </div>

      {/* Conteúdo principal (client) */}
      <WordVersionPanel
        context="review" reportId={id} dataRevision={row.data_revision} hasPrevious={hasPrevious}
        savedRevision={row.working_docx_path ? row.working_docx_revision : null}
      />
      <ReviewClient
        key={`${row.working_docx_generation}-${row.working_docx_revision}`}
        wordRevision={row.working_docx_revision}
        readOnly={Boolean(row.working_docx_path)}
        reportId={id}
        sections={sections}
        initialIssues={initialIssues}
        initialRevision={row.data_revision}
      />
    </div>
  );
}
