/**
 * Checagens determinísticas que substituem o julgamento da IA em datas,
 * cronologia e IMO. Cada regra é exata: só gera aviso quando o fato é
 * verificável com os valores informados, e a mensagem cita esses valores.
 * Valores ausentes ou ilegíveis nunca geram aviso aqui (a obrigatoriedade é
 * da validação do spec).
 */
import type { FieldDef, FieldValue, Issue, ReportSpec } from '../types';
import { isTimeValue } from './coerce';
import { todayIso } from '../review-policy';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isoDate(value: FieldValue | undefined): string | null {
  return typeof value === 'string' && ISO_DATE.test(value) ? value : null;
}

function brDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Evento da cronologia: `<evento>_date` com `<evento>_start` ou `<evento>_time`. */
interface EventAt {
  date: string;
  time: string | null;
}

function eventAt(
  data: Record<string, FieldValue>,
  prefix: string,
): EventAt | null {
  const date = isoDate(data[`${prefix}_date`]);
  if (!date) return null;
  const time = data[`${prefix}_start`] ?? data[`${prefix}_time`] ?? null;
  return { date, time: isTimeValue(time) ? time : null };
}

/** `a` acontece depois de `b`? Com os dois horários compara data e hora; senão só a data. */
function isAfter(a: EventAt, b: EventAt): boolean {
  if (a.time && b.time) return `${a.date}T${a.time}` > `${b.date}T${b.time}`;
  return a.date > b.date;
}

function describe(event: EventAt): string {
  return event.time ? `${brDate(event.date)} ${event.time}` : brDate(event.date);
}

/**
 * Ordens que valem em qualquer vistoria do tipo — não dependem de costume
 * operacional. (A data intermediária do Draft Survey já tem regra própria.)
 */
const EVENT_ORDER: Record<
  string,
  readonly { before: string; after: string; message: (a: string, b: string) => string }[]
> = {
  bqs: [
    {
      before: 'arrival',
      after: 'departure',
      message: (after, before) =>
        `O desembarque do surveyor (${after}) está registrado antes do embarque (${before}). Confira datas e horários da cronologia.`,
    },
    {
      before: 'bunkering',
      after: 'bunkering_completed',
      message: (after, before) =>
        `O término do abastecimento (${after}) está registrado antes do início (${before}). Confira datas e horários da cronologia.`,
    },
  ],
  draft_survey: [
    {
      before: 'initial',
      after: 'final',
      message: (after, before) =>
        `A vistoria final (${after}) está registrada antes da inicial (${before}). Confira datas e horários.`,
    },
  ],
};

/** Datas de evento: data do relatório/vistoria ou `<evento>_date` com horário próprio. */
function isEventDate(name: string, fields: Set<string>): boolean {
  if (name === 'survey_date' || name === 'report_date') return true;
  if (!name.endsWith('_date')) return false;
  const prefix = name.slice(0, -'_date'.length);
  return fields.has(`${prefix}_start`) || fields.has(`${prefix}_time`);
}

const IMO_VALUE = /^(?:imo[\s.:-]*)?(\d{7})$/i;

/** Dígito verificador do IMO: Σ dᵢ·(7−i), i = 0..5, módulo 10 = 7º dígito. */
export function isValidImo(digits: string): boolean {
  if (!/^\d{7}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 6; i++) sum += Number(digits[i]) * (7 - i);
  return sum % 10 === Number(digits[6]);
}

export function validateDeterministicChecks(
  data: Record<string, FieldValue>,
  spec: ReportSpec,
  fields: readonly (readonly [string, FieldDef])[],
  today: string = todayIso(),
): Issue[] {
  const issues: Issue[] = [];
  const names = new Set(fields.map(([name]) => name));
  const cellOf = new Map(fields.map(([name, def]) => [name, def.cell]));
  const warn = (field: string, message: string) =>
    issues.push({
      field,
      cell: cellOf.get(field) ?? null,
      level: 'warning',
      origin: 'validation',
      message,
    });

  // Data de evento posterior a amanhã (folga de um dia para fuso do navio).
  const limit = addDays(today, 1);
  for (const [name, def] of fields) {
    if (def.type !== 'date' || !isEventDate(name, names)) continue;
    const value = isoDate(data[name]);
    if (value && value > limit)
      warn(
        name,
        `${def.label}: ${brDate(value)} é posterior a hoje (${brDate(today)}). Confira o ano.`,
      );
  }

  for (const rule of EVENT_ORDER[spec.report_type] ?? []) {
    if (!names.has(`${rule.before}_date`) || !names.has(`${rule.after}_date`))
      continue;
    const before = eventAt(data, rule.before);
    const after = eventAt(data, rule.after);
    if (before && after && isAfter(before, after))
      warn(`${rule.after}_date`, rule.message(describe(after), describe(before)));
  }

  for (const [name, def] of fields) {
    if (def.type !== 'string' || (name !== 'imo' && !name.endsWith('_imo')))
      continue;
    const value = data[name];
    const match = typeof value === 'string' ? IMO_VALUE.exec(value.trim()) : null;
    if (match && !isValidImo(match[1]!))
      warn(
        name,
        `IMO ${match[1]} com dígito verificador inválido. Confira o número.`,
      );
  }
  return issues;
}
