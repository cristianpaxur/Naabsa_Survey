/**
 * Campos que o Word anotado do cliente imprime (Draft Survey e MSC).
 *
 * Vazios, eles sairiam no documento como "—" ou em branco — e o documento não
 * chegaria pronto ao editor. Aqui viram erro bloqueante na revisão dos dados;
 * o worker confere o Word montado de novo antes de abri-lo no editor
 * (`apps/worker/src/lib/clientModelGate.ts`).
 *
 * As listas vêm das anotações do Word do cliente e do template de cada tipo:
 * cada campo listado, removido sozinho, faz o documento montado deixar de
 * conferir com o modelo (teste `clientModelGate.test.ts`).
 */
import type { FieldDef, FieldValue, Issue, ReportSpec } from '../types';
import { collectFields } from './extract';
import { hasDraftSurveyIntermediate } from '../draft-survey-intermediate';

const DRAFT_READINGS = [
  'fwd_mean',
  'fwd_corr',
  'mid_mean',
  'mid_corr',
  'aft_mean',
  'aft_corr',
  'trim_obs',
  'trim_corr',
] as const;
const DRAFT_FIGURES = ['fig_shore_scale', 'fig_naabsa', 'fig_diff_mt', 'fig_diff_pct', 'fig_vessel'];

const DRAFT_ALWAYS = [
  'ref',
  'port',
  'terminal',
  'shed',
  'cargo',
  'discharging_port',
  'vessel_name',
  'flag',
  'register_port',
  'call_sign',
  'imo',
  'vessel_type',
  'delivered',
  'loa',
  'lbp',
  'depth_moulded',
  'breadth_moulded',
  'net_tonnage',
  'gross_tonnage',
  'summer_dwt',
  'captain',
  'chief_officer',
  'berthing_side',
  'client',
  'operator',
  'initial_date',
  'initial_start',
  'initial_end',
  'final_date',
  'final_start',
  'final_end',
  ...DRAFT_READINGS.map((name) => `init_${name}`),
  'init_heel',
  'init_deflection',
  ...DRAFT_READINGS.map((name) => `fin_${name}`),
  'fin_list',
  'fin_deflection',
  ...DRAFT_FIGURES.map((name) => `fin_${name}`),
];
const DRAFT_INTERMEDIATE = [
  'intermediate_date',
  'intermediate_start',
  'intermediate_end',
  ...DRAFT_READINGS.map((name) => `int_${name}`),
  'int_list',
  'int_deflection',
  ...DRAFT_FIGURES.map((name) => `int_${name}`),
];
/** Lado e tipo só aparecem quando a inclinação/deflexão não é zero. */
const DRAFT_WHEN_NONZERO: [value: string, detail: string][] = [
  ['init_heel', 'init_heel_side'],
  ['init_deflection', 'init_deflection_type'],
  ['int_list', 'int_list_side'],
  ['int_deflection', 'int_deflection_type'],
  ['fin_list', 'fin_list_side'],
  ['fin_deflection', 'fin_deflection_type'],
];

const MSC_ALWAYS = [
  'appointed_service',
  'vessel_name',
  'voy',
  'terminal',
  'port',
  'berthing_date',
  'imo',
  'flag',
  'port_registry',
  'gross_tonnage',
  'net_tonnage',
  'delivered',
  'manager',
  'call_sign',
  'type',
  'loa',
  'lbp',
  'breadth',
  'depth',
  'light_ship',
  'captain',
  'chief_engineer',
  'surveyed_by',
  'purifier_temp',
  'purifier_flow',
  'purifier_bowl_freq',
  'temp_storage_infrared',
  'temp_service',
  'temp_do',
  'temp_engine_room',
  'temp_sea_water',
  'last_discharge_date',
  'consumption_surveyor',
  'flowmeter_logbook_total',
  'flowmeter_total',
  'flowmeter_difference',
  'flowmeter_accuracy',
];
const MSC_GRADE = ['', '_surveyor', '_vrs', '_difference', '_percentage'];
/** Fora do serviço só de ROB (seção de sludge do modelo). */
const MSC_SLUDGE = [
  'sludge_surveyor',
  'sludge_berthing',
  'retained_after_last_discharge',
  'sludge_generated_chief',
  'consumption_chief',
  'sludge_rate_chief',
  'sludge_generated_surveyor',
  'sludge_rate_surveyor',
  'retained_after_discharge',
  'sludge_disposed',
  'retained_chief',
];

const blank = (value: FieldValue | undefined) =>
  value == null || (typeof value === 'string' && value.trim() === '');

/** "Sim" nas células de seleção do MSC (igual ao builder do MSC). */
export function isMscAffirmative(value: FieldValue | undefined): boolean {
  return (
    value === true ||
    (typeof value === 'string' &&
      /^(yes|y|sim|true|x|updated|attached)$/i.test(value.trim()))
  );
}

/** Serviço só de ROB: o modelo não traz descarte nem taxa de sludge. */
export function isMscRobOnly(data: Record<string, FieldValue>): boolean {
  const service = data['appointed_service'];
  const text = service == null ? '' : String(service);
  return /\brob\b/i.test(text) && !/sludge/i.test(text);
}

/** Campos que o documento deste relatório vai imprimir. */
export function clientModelRequiredFields(
  data: Record<string, FieldValue>,
  spec: ReportSpec,
): string[] {
  if (spec.report_type === 'draft_survey') {
    const names = [...DRAFT_ALWAYS];
    if (hasDraftSurveyIntermediate(data)) names.push(...DRAFT_INTERMEDIATE);
    for (const [value, detail] of DRAFT_WHEN_NONZERO) {
      const amount = data[value];
      if (typeof amount === 'number' && amount !== 0 && names.includes(value))
        names.push(detail);
    }
    return names;
  }
  if (spec.report_type === 'msc') {
    const names = [...MSC_ALWAYS];
    for (let grade = 1; grade <= 4; grade++)
      if (isMscAffirmative(data[`grade_${grade}_present`]))
        names.push(...MSC_GRADE.map((suffix) => `grade_${grade}${suffix}`));
    if (!isMscRobOnly(data)) names.push(...MSC_SLUDGE);
    return names;
  }
  return [];
}

export function fieldSource(field: FieldDef, spec: ReportSpec): string {
  const sheet = field.sheet ?? spec.source.sheet;
  if (field.row_anchor)
    return `${sheet ? `${sheet}!` : ''}${field.row_anchor.range} (rótulo '${field.row_anchor.expect}', coluna ${field.cell.replace(/\d+$/, '')})`;
  return sheet ? `${sheet}!${field.cell}` : field.cell;
}

/**
 * Erro para cada campo que o modelo do cliente imprime e está vazio. Campos
 * `required` da spec já recebem o erro de campo vazio e não são repetidos.
 */
export function validateClientModelFields(
  data: Record<string, FieldValue>,
  spec: ReportSpec,
  variant: string | null,
): Issue[] {
  const required = new Set(clientModelRequiredFields(data, spec));
  if (!required.size) return [];
  const issues: Issue[] = [];
  for (const [name, field] of collectFields(spec, variant, data)) {
    if (!required.has(name) || field.required || !blank(data[name])) continue;
    issues.push({
      field: name,
      cell: field.cell,
      level: 'error',
      message: `Campo '${field.label}' vazio em ${fieldSource(field, spec)}. O modelo do cliente imprime este dado: preencha a célula de origem ou informe o valor na revisão.`,
      origin: 'validation',
    });
  }
  if (spec.report_type === 'msc' && isMscAffirmative(data['last_attendance'])) {
    const field = collectFields(spec, variant, data).find(([name]) => name === 'last_attendance')?.[1];
    issues.push({
      field: 'last_attendance',
      cell: field?.cell ?? null,
      level: 'warning',
      message:
        "A seção 'Last attendances' entra no documento, mas o sistema ainda não lê os atendimentos anteriores: a tabela chega ao editor com '—' e precisa ser preenchida lá.",
      origin: 'validation',
    });
  }
  return issues;
}
