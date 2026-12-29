/**
 * Validações de campo e cruzadas (PRD RF-07, RF-08) → Issue[] em pt-BR.
 *
 * Por campo (nível `error`): required (vazio), min/max (numérico), pattern
 * (regex). A pertinência de `enum` já é checada na coerção. Regras cruzadas
 * (`spec.validations`): `compare` e `range`, cada uma com o seu nível/mensagem.
 * Draft Survey, MSC e BQS v5: campo que o modelo do cliente imprime e está
 * vazio é erro (`client-model-fields.ts`).
 * Datas posteriores a hoje, ordem da cronologia e dígito do IMO ficam em
 * `deterministic-checks.ts` (substituem o julgamento da IA nesses pontos).
 */
import { gradeSelectionIssues } from './msc-quantities';
import { isPriorBargeCell } from './bqs-v3-layout';
import type {
  ReportSpec,
  Issue,
  IssueLevel,
  FieldValue,
  FieldDef,
  ValidationRule,
  CompareOp,
} from '../types';
import { collectFields } from './extract';
import { parseDateString } from './coerce';
import {
  hasDraftSurveyIntermediate,
  isDraftSurveyIntermediateField,
} from '../draft-survey-intermediate';
import { isCalculatedDifferenceField, pendingExtractionIssues } from '../review-policy';
import { validateDeterministicChecks } from './deterministic-checks';
import { validateClientModelFields } from './client-model-fields';

/**
 * Recalcula as regras com as correções atuais. Da execução original só
 * importam dificuldades de leitura, nunca avisos de IA nem validações antigas.
 * Em Draft/MSC, erros de campos impressos são reavaliados acima dos valores
 * efetivos (incluindo recuperação de relatórios antigos).
 */
export function reviewIssues(
  data: Record<string, FieldValue>,
  spec: ReportSpec,
  variant: string | null,
  persisted: Issue[] | null | undefined,
  overrides: Record<string, FieldValue>,
): Issue[] {
  const validation = validate(data, spec, variant);
  const extraction: Issue[] = [];
  const active = new Map(collectFields(spec, variant, data));
  for (const issue of pendingExtractionIssues(persisted, overrides)) {
    if (spec.report_type === 'bqs' && spec.version === 3 && isPriorBargeCell(data, issue.field, issue.cell)) continue;
    if (spec.report_type === 'bqs' || issue.level === 'warning' ||
        ['__variant__', '__sheet__', '__fingerprint__'].includes(issue.field)) {
      extraction.push(issue);
      continue;
    }
    // A revisão já cobre os campos obrigatórios. Erros de leitura de campos
    // opcionais devem permanecer visíveis até correção ou recuperação da fonte.
    const field = active.get(issue.field);
    if (!field || validation.some(v => v.field === issue.field) || isCalculatedDifferenceField(issue.field)) continue;
    const value = data[issue.field];
    if (value == null || (field.type === 'enum' && !field.options.includes(String(value))))
      extraction.push({ ...issue, level: field.required ? 'error' : 'warning' });
  }
  const unique = new Map<string, Issue>();
  for (const issue of [...extraction, ...validation]) {
    unique.set(JSON.stringify([issue.field, issue.cell, issue.level, issue.message]), issue);
  }
  return [...unique.values()];
}

export function validate(
  data: Record<string, FieldValue>,
  spec: ReportSpec,
  variant: string | null,
  today?: string,
): Issue[] {
  const issues = validateDraftSurveyIntermediate(data, spec, variant);
  if (spec.report_type === 'msc') issues.push(...gradeSelectionIssues(data));
  const fields = collectFields(spec, variant, data);
  const cellOf = new Map<string, string>(fields.map(([n, f]) => [n, f.cell]));
  const skipIntermediate =
    spec.report_type === 'draft_survey' && !hasDraftSurveyIntermediate(data);

  for (const [name, field] of fields) {
    if (isCalculatedDifferenceField(name)) continue;
    const value = data[name] ?? null;
    issues.push(...validateField(name, field, value));
  }
  issues.push(...validateClientModelFields(data, spec, variant));
  for (const rule of spec.validations ?? []) {
    const target = rule.rule === 'range' ? rule.field : rule.left;
    if (isCalculatedDifferenceField(target)) continue;
    if (
      skipIntermediate &&
      (isDraftSurveyIntermediateField(target) ||
        (rule.rule === 'compare' && isDraftSurveyIntermediateField(rule.right)))
    ) continue;
    const issue = validateRule(rule, data, cellOf);
    if (issue) issues.push(issue);
  }
  issues.push(...validateDeterministicChecks(data, spec, fields, today));
  return issues;
}

export function validateDraftSurveyIntermediate(
  data: Record<string, FieldValue>,
  spec: ReportSpec,
  variant: string | null,
): Issue[] {
  if (spec.report_type !== 'draft_survey' || !hasDraftSurveyIntermediate(data)) {
    return [];
  }

  const issues: Issue[] = [];
  const cells = new Map(
    collectFields(spec, variant).map(([name, field]) => [name, field.cell]),
  );
  const dateCell = cells.get('intermediate_date');
  if (dateCell) {
    const intermediate = reviewDate(data['intermediate_date']);
    const initial = reviewDate(data['initial_date']);
    const final = reviewDate(data['final_date']);
    if (!intermediate) {
      issues.push(mk(
        'intermediate_date', dateCell, 'error', 'Informe uma data intermediária válida.',
      ));
    } else if ((initial && intermediate < initial) || (final && intermediate > final)) {
      issues.push(mk(
        'intermediate_date', dateCell, 'error',
        'A data intermediária deve estar entre as datas inicial e final.',
      ));
    }
  }

  const drafts = ['int_fwd_mean', 'int_mid_mean', 'int_aft_mean'];
  const firstDraft = drafts.find((name) => cells.has(name));
  const hasDraftReadings = drafts.some((name) => {
    const value = data[name];
    return cells.has(name) && typeof value === 'number' && Number.isFinite(value) && value > 0;
  });
  if (firstDraft && !hasDraftReadings) {
    issues.push(mk(
      firstDraft,
      cells.get(firstDraft) ?? null,
      'error',
      'Os calados intermediários estão zerados ou vazios. Confira as leituras da vistoria intermediária.',
    ));
  }
  return issues;
}

function reviewDate(value: FieldValue | undefined): string | null {
  return typeof value === 'string' ? parseDateString(value.trim()) : null;
}

function mk(
  field: string,
  cell: string | null,
  level: IssueLevel,
  message: string,
): Issue {
  return { field, cell, level, message, origin: 'validation' };
}

function validateField(name: string, field: FieldDef, v: FieldValue): Issue[] {
  const out: Issue[] = [];
  const empty = v === null || (typeof v === 'string' && !v.trim());

  if (field.required && empty) {
    out.push(
      mk(
        name,
        field.cell,
        'error',
        `Campo '${field.label}' vazio na célula ${field.cell}.`,
      ),
    );
    return out;
  }
  if (empty) return out;

  if (typeof v === 'number') {
    if (field.min !== undefined && v < field.min) {
      out.push(
        mk(
          name,
          field.cell,
          'error',
          `Campo '${field.label}' abaixo do mínimo (${field.min}) na célula ${field.cell}.`,
        ),
      );
    }
    if (field.max !== undefined && v > field.max) {
      out.push(
        mk(
          name,
          field.cell,
          'error',
          `Campo '${field.label}' acima do máximo (${field.max}) na célula ${field.cell}.`,
        ),
      );
    }
  }

  if (typeof v === 'string' && field.pattern !== undefined) {
    const re = safeRegExp(field.pattern);
    if (re && !re.test(v)) {
      out.push(
        mk(
          name,
          field.cell,
          'error',
          `Campo '${field.label}' não corresponde ao formato esperado na célula ${field.cell}.`,
        ),
      );
    }
  }

  return out;
}

function validateRule(
  rule: ValidationRule,
  data: Record<string, FieldValue>,
  cellOf: Map<string, string>,
): Issue | null {
  if (rule.rule === 'compare') {
    const a = data[rule.left] ?? null;
    const b = data[rule.right] ?? null;
    if (a === null || b === null) return null; // não comparável → silencioso
    if (!compareOk(a, b, rule.op)) {
      return mk(
        rule.left,
        cellOf.get(rule.left) ?? null,
        rule.level,
        rule.message,
      );
    }
    return null;
  }
  // range
  const v = data[rule.field] ?? null;
  if (typeof v !== 'number') return null;
  if (
    (rule.min !== undefined && v < rule.min) ||
    (rule.max !== undefined && v > rule.max)
  ) {
    return mk(
      rule.field,
      cellOf.get(rule.field) ?? null,
      rule.level,
      rule.message,
    );
  }
  return null;
}

function compareOk(a: FieldValue, b: FieldValue, op: CompareOp): boolean {
  let cmp: number;
  if (typeof a === 'number' && typeof b === 'number') {
    cmp = a < b ? -1 : a > b ? 1 : 0;
  } else {
    // Strings ISO (YYYY-MM-DD) ordenam corretamente por comparação textual.
    const as = String(a);
    const bs = String(b);
    cmp = as < bs ? -1 : as > bs ? 1 : 0;
  }
  switch (op) {
    case '>=':
      return cmp >= 0;
    case '<=':
      return cmp <= 0;
    case '>':
      return cmp > 0;
    case '<':
      return cmp < 0;
    case '==':
      return cmp === 0;
    case '!=':
      return cmp !== 0;
  }
}

function safeRegExp(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}
