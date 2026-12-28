'use client';

/**
 * FieldRow — linha de campo na tela de revisão (implementação 006).
 *
 * Exibe: label, chip mono da célula, badge "override" (azul), input
 * adequado ao tipo (text/number/date/time/enum/boolean) com borda colorida
 * pelo nível da issue, e issue inline (ERRO vermelho / AVISO âmbar).
 *
 * A edição chama setOverride via Server Action e recebe issues atualizadas
 * no retorno para reflectir o estado sem recarregar a página.
 */
import { useEffect, useRef, useState } from 'react';
import type { FieldDef, FieldValue, Issue } from '@naabsa/core';
import { setOverride, type SetOverrideResult } from '@/lib/actions/review';
import { formatNumberDraft, resolveNumberDraftCommit, numberStateAfterSave } from '@/lib/localized-number';

interface FieldRowProps {
  reportId: string;
  name: string;
  def: FieldDef;
  value: FieldValue;
  isOverride: boolean;
  displayDecimals?: number;
  /** Issues que afetam este campo. */
  fieldIssues: Issue[];
  /** Callback para sincronizar issues globais após override. */
  onIssuesUpdated: (result: Exclude<SetOverrideResult, { error: string }>) => void;
  onSavingChanged: (saving: boolean) => void;
  saveField?: (name: string, value: FieldValue, decimals?: number) => Promise<SetOverrideResult>;
  onLocalError?: (name: string, message: string | null) => void;
}

export function FieldRow({
  reportId,
  name,
  def,
  value,
  isOverride,
  displayDecimals,
  fieldIssues,
  onIssuesUpdated,
  onSavingChanged,
  saveField,
  onLocalError,
}: FieldRowProps) {
  const [isPending, setIsPending] = useState(false);
  const [localValue, setLocalValue] = useState<FieldValue>(value);
  const [localIsOverride, setLocalIsOverride] = useState(isOverride);
  const [localDecimals, setLocalDecimals] = useState(displayDecimals);
  const [saveError, showSaveError] = useState<string | null>(null);
  const [inputVersion, setInputVersion] = useState(0);
  function setSaveError(message: string | null) {
    showSaveError(message);
    onLocalError?.(name, message);
  }

  // Nível da issue mais grave para este campo
  const topIssue = fieldIssues.find((i) => i.level === 'error')
    ?? fieldIssues.find((i) => i.level === 'warning')
    ?? null;

  function borderColor() {
    if (!topIssue) return 'var(--borda)';
    return topIssue.level === 'error' ? '#bf2c30' : '#bb8420';
  }

  async function handleChange(newVal: FieldValue, decimals?: number): Promise<{ draft?: string } | null> {
    setSaveError(null);
    setIsPending(true);
    onSavingChanged(true);
    try {
      const result = await (saveField
        ? saveField(name, newVal, decimals)
        : setOverride(reportId, name, newVal, decimals));
      if ('error' in result) {
        setSaveError(result.error);
        return null;
      }
      const saved = def.type === 'number' ? numberStateAfterSave(result.savedField) : result.savedField;
      if (!saved) {
        setSaveError('Não foi possível confirmar o valor salvo. Recarregue e tente novamente.');
        return null;
      }
      setLocalValue(saved.value);
      setLocalDecimals(saved.displayDecimals);
      setLocalIsOverride(saved.isOverride);
      onIssuesUpdated(result);
      return 'draft' in saved && typeof saved.draft === 'string' ? { draft: saved.draft } : {};
    } catch {
      setSaveError('Falha de conexão ao salvar. Tente novamente.');
      return null;
    } finally {
      setIsPending(false);
      onSavingChanged(false);
    }
  }

  return (
    <div id={`field-${name}`} className="review-field"
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '6px 16px',
        padding: '12px 0',
        borderBottom: '1px solid var(--borda)',
        alignItems: 'start',
      }}
    >
      {/* Coluna esquerda: label + chips */}
      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--tinta)' }}>
            {def.label}
          </span>
          {/* Chip da célula (IBM Plex Mono) */}
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              background: '#efece7',
              color: 'var(--rocha)',
              borderRadius: 4,
              padding: '1px 6px',
            }}
          >
            {def.cell}
          </span>
          {/* Badge "override" azul */}
          {localIsOverride && (
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 10,
                background: '#e9eef7',
                color: '#27406e',
                borderRadius: 4,
                padding: '1px 6px',
                fontWeight: 700,
                letterSpacing: '.04em',
              }}
            >
              corrigido
            </span>
          )}
        </div>

        {localIsOverride && (
          <button type="button" className="review-text-action" disabled={isPending}
            onClick={() => void handleChange(null).then(saved => {
              if (saved) setInputVersion(version => version + 1);
            })}>
            Restaurar da planilha
          </button>
        )}
        {/* Issue inline */}
        {fieldIssues.map((issue, index) => (
          <div
            key={`${issue.origin ?? 'validation'}-${index}`}
            style={{
              marginTop: 4,
              fontSize: 11,
              color: issue.level === 'error' ? '#bf2c30' : '#8a6516',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <span
              style={{
                fontSize: 10,
                fontWeight: 800,
                fontFamily: 'var(--font-mono)',
                background: issue.level === 'error' ? '#bf2c30' : '#bb8420',
                color: '#fff',
                borderRadius: 3,
                padding: '0 5px',
                lineHeight: '16px',
              }}
            >
              {issue.level === 'error' ? 'ERRO' : 'AVISO'}
            </span>
            <span>
              {issue.origin === 'extraction' && issue.cell && (
                <strong>{def.sheet ? `${def.sheet}!` : ''}{issue.cell}{' · '}</strong>
              )}
              {issue.message}
            </span>
          </div>
        ))}

        {saveError && (
          <div role="alert" style={{ marginTop: 4, fontSize: 11, color: '#bf2c30' }}>
            {saveError}{' '}
            <button type="button" className="review-text-action" onClick={() => {
              setSaveError(null);
              setInputVersion(version => version + 1);
            }}>Descartar edição local</button>
          </div>
        )}
      </div>

      {/* Coluna direita: input */}
      <div>
        <FieldInput
          key={inputVersion}
          def={def}
          value={localValue}
          displayDecimals={localDecimals}
          onChange={(next, decimals) => handleChange(next ?? '', decimals)}
          onInvalid={setSaveError}
          disabled={isPending}
          borderColor={borderColor()}
        />
        {isPending && (
          <span
            style={{
              fontSize: 10,
              color: 'var(--rocha)',
              fontFamily: 'var(--font-mono)',
              marginTop: 3,
              display: 'block',
            }}
          >
            Salvando…
          </span>
        )}
      </div>
    </div>
  );
}

// ── Input por tipo ──────────────────────────────────────────────────────────

interface FieldInputProps {
  def: FieldDef;
  value: FieldValue;
  displayDecimals?: number;
  onChange: (v: FieldValue, decimals?: number) => Promise<{ draft?: string } | null>;
  disabled: boolean;
  borderColor: string;
  onInvalid: (message: string | null) => void;
}

function FieldInput({
  def,
  value,
  displayDecimals,
  onChange,
  disabled,
  borderColor,
  onInvalid,
}: FieldInputProps) {
  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '7px 10px',
    border: `1.5px solid ${borderColor}`,
    borderRadius: 7,
    fontSize: 13,
    background: '#fff',
    color: 'var(--tinta)',
    outline: 'none',
    opacity: disabled ? 0.7 : 1,
    fontFamily: 'var(--font-sans)',
    boxSizing: 'border-box',
  };

  switch (def.type) {
    case 'string':
    case 'date':
    case 'time': {
      // Campos de data do navegador não exibem os códigos da calibração.
      // Mostre a origem separadamente e só altere se o usuário digitar uma data.
      const code = def.type === 'date' && (value === 'N/A' || value === 'N/I') ? value : null;
      const currentValue = !code && typeof value === 'string' ? value : '';
      return (
        <>
          {code && <small>Planilha · {code}</small>}
          <input
            key={currentValue}
            type={def.type === 'string' ? 'text' : def.type}
            aria-label={def.label}
            style={inputStyle}
            defaultValue={currentValue}
            disabled={disabled}
            onBlur={event => {
              const input = event.currentTarget;
              if (input.validity.badInput) {
                onInvalid(def.type === 'date' ? 'Confira a data.' : 'Confira o horário.');
                return;
              }
              const next = input.value.trim();
              input.value = next;
              if (next !== currentValue) void onChange(next);
              else onInvalid(null);
            }}
            onKeyDown={event => {
              if (event.key === 'Escape') event.currentTarget.value = currentValue;
              if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
            }}
          />
        </>
      );
    }

    case 'number':
      return (
        <LocalizedNumberInput
          value={value}
          decimals={displayDecimals}
          onChange={onChange}
          disabled={disabled}
          onInvalid={onInvalid}
          inputStyle={inputStyle}
        />
      );

    case 'enum':
      return (
        <select
          aria-label={def.label}
          style={inputStyle}
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">— Selecione —</option>
          {def.options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );

    case 'boolean':
      return (
        <select
          aria-label={def.label}
          style={inputStyle}
          value={typeof value !== 'boolean' ? '' : value ? 'true' : 'false'}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value;
            onChange(v === '' ? null : v === 'true');
          }}
        >
          <option value="">— Selecione —</option>
          <option value="true">Sim</option>
          <option value="false">Não</option>
        </select>
      );
  }
}

interface LocalizedNumberInputProps {
  value: FieldValue;
  decimals?: number;
  onChange: (value: FieldValue, decimals?: number) => Promise<{ draft?: string } | null>;
  disabled: boolean;
  inputStyle: React.CSSProperties;
  onInvalid: (message: string | null) => void;
}

/**
 * Mantém o texto em edição localmente. Assim uma alteração só é persistida
 * ao sair do campo (ou pressionar Enter), sem desmontar o input a cada tecla.
 */
function LocalizedNumberInput({ value, decimals, onChange, disabled, inputStyle, onInvalid }: LocalizedNumberInputProps) {
  const currentValue = typeof value === 'number' ? value : null;
  const [draft, setDraft] = useState(() => formatNumberDraft(currentValue, decimals));
  const originalDraft = useRef(draft);
  const [isEditing, setIsEditing] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const cancelCommit = useRef(false);
  const committing = useRef(false);

  useEffect(() => {
    if (!isEditing) {
      originalDraft.current = formatNumberDraft(currentValue, decimals);
      setDraft(originalDraft.current);
    }
  }, [currentValue, decimals, isEditing]);

  function resetDraft() {
    originalDraft.current = formatNumberDraft(currentValue, decimals);
    setDraft(originalDraft.current);
  }

  async function commit() {
    if (cancelCommit.current) {
      cancelCommit.current = false;
      onInvalid(null);
      setIsEditing(false);
      resetDraft();
      return;
    }
    if (committing.current) return;
    if (draft === originalDraft.current) {
      onInvalid(null);
      setIsEditing(false);
      return;
    }
    const parsed = resolveNumberDraftCommit(draft, originalDraft.current, currentValue);
    if (parsed === null) {
      setInputError('Informe um número válido com até 100 casas decimais.');
      onInvalid('Número inválido. Confira a posição dos separadores.');
      return;
    }
    setInputError(null);
    committing.current = true;
    try {
      const saved = await onChange(parsed.value, parsed.decimals);
      if (saved) {
        if (saved.draft !== undefined) setDraft(saved.draft);
        setIsEditing(false);
      }
    } finally {
      committing.current = false;
    }
  }

  return (
    <>
      <input
        type="text"
        inputMode="decimal"
        style={{ ...inputStyle, fontFamily: 'var(--font-mono)' }}
        value={draft}
        disabled={disabled}
        aria-label="Número: aceita vírgula ou ponto decimal"
        aria-invalid={inputError ? true : undefined}
        onFocus={() => setIsEditing(true)}
        onChange={(event) => { setDraft(event.target.value); setInputError(null); }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            cancelCommit.current = true;
            setInputError(null);
            resetDraft();
            event.currentTarget.blur();
          }
        }}
      />
    </>
  );
}
