'use client';

/**
 * ReviewClient — componente cliente da tela de revisão (implementação 006).
 *
 * Gerencia o estado local das issues (actualizadas por setOverride) e
 * orquestra FieldRow + PendingPanel.
 */
import { useRef, useState } from 'react';
import type { FieldValue, Issue } from '@naabsa/core';
import type { EffectiveSection } from '@/lib/effective-values';
import { FieldRow } from './FieldRow';
import { PendingPanel } from './PendingPanel';
import { setOverride, type SetOverrideResult } from '@/lib/actions/review';

interface ReviewClientProps {
  reportId: string;
  sections: EffectiveSection[];
  initialIssues: Issue[];
  initialRevision: number;
  wordRevision: number;
  readOnly?: boolean;
}

export function ReviewClient({
  reportId,
  sections,
  initialIssues,
  initialRevision,
  wordRevision,
  readOnly,
}: ReviewClientProps) {
  const [issues, setIssues] = useState<Issue[]>(initialIssues);
  const [saving, setSaving] = useState(0);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const revision = useRef(initialRevision);
  const queue = useRef(Promise.resolve());
  // Edições rápidas em campos diferentes não podem disputar a mesma revisão.
  function saveField(field: string, value: FieldValue, decimals?: number) {
    const pending = queue.current.then(() =>
      setOverride(reportId, field, value, decimals, revision.current));
    queue.current = pending.then(result => {
      if (!('error' in result)) revision.current = result.revision;
    }, () => {});
    return pending;
  }

  function localError(name: string, message: string | null) {
    setLocalErrors(old => {
      const next = { ...old };
      if (message) next[name] = message;
      else delete next[name];
      return next;
    });
  }
  function applyStatus(result: Exclude<SetOverrideResult, { error: string }>) {
    if (result.revision < revision.current) return;
    revision.current = result.revision;
    setIssues(result.issues);
  }

  function onSavingChanged(active: boolean) {
    setSaving(count => Math.max(0, count + (active ? 1 : -1)));
  }

  const labels = Object.fromEntries(sections.flatMap(section =>
    section.fields.map(({ name, def }) => [name, def.label])));
  const fields = new Set(Object.keys(labels));
  const generalIssues = issues.filter((issue) => issue.origin === 'extraction' && !fields.has(issue.field));

  function issuesForField(name: string): Issue[] {
    return issues.filter((i) => i.field === name);
  }

  return (
    <div className="review-columns">
      {/* Área principal de campos por seção */}
      <fieldset disabled={readOnly} style={{ flex: 1, minWidth: 0, border: 0, padding: 0, margin: 0 }}>
        {generalIssues.length > 0 && (
          <ul aria-label="Conferência da planilha" style={{ fontSize: 13 }}>
            {generalIssues.map((issue) => (
              <li key={`${issue.field}-${issue.message}`} style={{ color: issue.level === 'error' ? '#bf2c30' : '#8a6516' }}>{issue.message}</li>
            ))}
          </ul>
        )}
        {sections.map((section) => (
          <section key={section.section} style={{ marginBottom: 32 }}>
            <h2
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: 'var(--rocha)',
                textTransform: 'uppercase',
                letterSpacing: '.1em',
                margin: '0 0 4px',
                fontFamily: 'var(--font-mono)',
              }}
            >
              {section.section}
            </h2>
            <div
              style={{
                background: '#fff',
                border: '1px solid var(--borda)',
                borderRadius: 10,
                padding: '0 20px',
              }}
            >
              {section.fields.map((ef) => (
                <FieldRow
                  key={ef.name}
                  reportId={reportId}
                  name={ef.name}
                  def={ef.def}
                  value={ef.value}
                  isOverride={ef.isOverride}
                  displayDecimals={ef.displayDecimals}
                  fieldIssues={issuesForField(ef.name)}
                  saveField={saveField}
                  onLocalError={localError}
                  onIssuesUpdated={applyStatus}
                  onSavingChanged={onSavingChanged}
                />
              ))}
            </div>
          </section>
        ))}
      </fieldset>

      {/* Painel lateral de pendências */}
      <PendingPanel
        reportId={reportId}
        issues={issues}
        labels={labels}
        revision={revision.current}
        replaceWordRevision={readOnly ? undefined : wordRevision}
        localErrors={localErrors}
        totalFields={fields.size}
        saving={saving > 0}
      />
    </div>
  );
}
