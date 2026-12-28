'use client';

/**
 * PendingPanel — painel lateral da revisão de dados (implementação 006).
 *
 * Exibe contadores de erros/avisos/campos OK e o botão "Confirmar dados →".
 * - Botão desabilitado com erros > 0 (CA-004/CA-006).
 * - Banner âmbar quando há avisos mas sem erros (CA-006).
 * - Chama confirmData (Server Action) e navega para /photos.
 */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Issue } from '@naabsa/core';
import { WordDownload } from '@/components/reports/WordDownload';
import { ReuploadPanel } from './ReuploadPanel';
import { confirmData } from '@/lib/actions/review';

interface PendingPanelProps {
  reportId: string;
  issues: Issue[];
  totalFields: number;
  labels: Record<string, string>;
  localErrors: Record<string, string>;
  revision: number;
  replaceWordRevision?: number;
  saving?: boolean;
}

export function PendingPanel({
  reportId,
  issues,
  totalFields,
  labels,
  localErrors,
  revision,
  replaceWordRevision,
  saving = false,
}: PendingPanelProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);

  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  const fieldNames = [...new Set([
    ...Object.keys(localErrors), ...errors.map(i => i.field), ...warnings.map(i => i.field),
  ])].filter(name => Object.hasOwn(labels, name));
  const okCount = totalFields - fieldNames.length;
  const unconfirmed = Object.keys(localErrors).length;

  const hasErrors = errors.length > 0 || unconfirmed > 0;
  const hasWarnings = warnings.length > 0;

  function handleConfirm() {
    setServerError(null);
    startTransition(async () => {
      const result = await confirmData(reportId, revision)
        .catch(() => ({ error: 'Falha de conexão. Confira os dados e tente novamente.' }));
      if ('error' in result) {
        setServerError(result.error);
      } else {
        router.push(`/reports/${reportId}/photos`);
      }
    });
  }

  return (
    <aside className="review-pending" aria-label="Pendências da revisão"
      style={{
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {/* Título do painel */}
      <div
        style={{
          fontWeight: 700,
          fontSize: 13,
          color: 'var(--tinta)',
          paddingBottom: 8,
          borderBottom: '1px solid var(--borda)',
        }}
      >
        Pendências
      </div>

      {/* Card de erros */}
      <PendingCard
        count={errors.length}
        label={errors.length === 1 ? 'erro bloqueante' : 'erros bloqueantes'}
        bg={errors.length ? '#fef2f2' : '#f6f7f9'}
        fg={errors.length ? '#bf2c30' : '#475466'}
        border={errors.length ? '#fecaca' : '#dce1e6'}
      />

      {/* Card de avisos */}
      <PendingCard
        count={warnings.length}
        label={warnings.length === 1 ? 'aviso' : 'avisos'}
        bg={warnings.length ? '#fffbeb' : '#f6f7f9'}
        fg={warnings.length ? '#8a6516' : '#475466'}
        border={warnings.length ? '#fde68a' : '#dce1e6'}
      />

      {/* Card OK */}
      <PendingCard
        count={Math.max(0, okCount)}
        label={okCount === 1 ? 'campo ok' : 'campos ok'}
        bg="#f0fdf4"
        fg="#2f6b48"
        border="#bbf7d0"
      />

      {/* Banner de aviso (apenas warnings, sem erros) */}
      {!hasErrors && hasWarnings && (
        <div
          style={{
            background: '#fffbeb',
            border: '1px solid #fde68a',
            borderRadius: 8,
            padding: '10px 12px',
            fontSize: 12,
            color: '#8a6516',
            lineHeight: 1.5,
          }}
        >
          Confira os avisos antes de seguir. Eles não impedem a geração do relatório.
        </div>
      )}

      {unconfirmed > 0 && (
        <div role="alert" style={{ color: '#9b2a2c', fontSize: 13 }}>
          Há edições sem salvar. Confira os campos destacados antes de continuar.
        </div>
      )}

      {/* Erro do servidor */}
      {serverError && (
        <div
          style={{
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: 8,
            padding: '10px 12px',
            fontSize: 12,
            color: '#bf2c30',
            lineHeight: 1.5,
          }}
        >
          {serverError}
        </div>
      )}

      {/* Botão Confirmar */}
      <button
        onClick={handleConfirm}
        disabled={hasErrors || isPending || saving}
        style={{
          marginTop: 8,
          padding: '11px 16px',
          borderRadius: 9,
          border: 'none',
          background: hasErrors ? '#d1c9be' : 'var(--navy)',
          color: hasErrors ? '#9e9285' : '#fff',
          fontWeight: 700,
          fontSize: 14,
          cursor: hasErrors || isPending ? 'not-allowed' : 'pointer',
          opacity: isPending ? 0.75 : 1,
          transition: 'background 0.15s',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
        }}
      >
        {saving ? 'Salvando dados…' : isPending ? 'Confirmando…' : 'Confirmar dados →'}
      </button>

      {hasErrors && (
        <p
          style={{
            margin: 0,
            fontSize: 11,
            color: 'var(--rocha)',
            textAlign: 'center',
          }}
        >
          Selecione uma pendência para ir direto ao campo.
        </p>
      )}
      <WordDownload reportId={reportId} draft revision={revision}
        disabled={saving || isPending || unconfirmed > 0} />
      {replaceWordRevision !== undefined && (
        <ReuploadPanel reportId={reportId}
          replace={{ dataRevision: revision, wordRevision: replaceWordRevision }}
          disabled={saving || isPending || unconfirmed > 0} />
      )}
      <small style={{ fontSize: 12, lineHeight: 1.4, color: 'var(--rocha)' }}>
        Cópia dos dados salvos, sem fotos. Inclui as pendências para revisão.
      </small>
      {fieldNames.length > 0 && (
        <nav aria-label="Ir para pendência" className="review-pending__links">
          {fieldNames.map(name => {
            const issue = issues.find(i => i.field === name && i.level === 'error')
              ?? issues.find(i => i.field === name);
            const blocking = localErrors[name] || issue?.level === 'error';
            return (
              <button key={name} type="button" data-level={blocking ? 'error' : 'warning'}
                onClick={() => {
                  const row = document.getElementById(`field-${name}`);
                  row?.scrollIntoView({ block: 'center' });
                  row?.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
                }}>
                <span>{labels[name]}</span>
                <small>{localErrors[name] ? 'Não salvo' : issue?.cell ?? (blocking ? 'Erro' : 'Aviso')}</small>
              </button>
            );
          })}
        </nav>
      )}
    </aside>
  );
}

// ── Card de pendência ───────────────────────────────────────────────────────

function PendingCard({
  count,
  label,
  bg,
  fg,
  border,
}: {
  count: number;
  label: string;
  bg: string;
  fg: string;
  border: string;
}) {
  return (
    <div
      style={{
        background: bg,
        border: `1px solid ${border}`,
        borderRadius: 9,
        padding: '10px 14px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <span
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: 22,
          fontWeight: 700,
          color: fg,
          minWidth: 28,
          lineHeight: 1,
        }}
      >
        {count}
      </span>
      <span style={{ fontSize: 12, color: fg, fontWeight: 500 }}>{label}</span>
    </div>
  );
}
