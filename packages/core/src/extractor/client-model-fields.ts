/**
 * Campos que o Word anotado do cliente imprime (Draft Survey, MSC e BQS v5).
 *
 * A revisão e a conferência do Word usam as mesmas condições. Quando uma
 * medição opcional falta, avisamos e identificamos a ausência no Word.
 * Os campos indispensáveis continuam bloqueando a aprovação.
 */
import type { FieldDef, FieldValue, Issue, ReportSpec } from '../types';
import { hasBqsClientModel } from './bqs-model';
import { collectFields } from './extract';
import { hasDraftSurveyIntermediate } from '../draft-survey-intermediate';
import { draftPosition, isInnerAnchorage, vesselFigureNotInformed } from '../draft-survey-operation';

export { BQS_CLIENT_MODEL_VERSION, hasBqsClientModel } from './bqs-model';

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

/** Somente estes dados opcionais do MSC admitem “Not reported”. */
export const MSC_OPTIONAL_MEASUREMENTS = [
  'purifier_temp',
  'purifier_flow',
  'purifier_bowl_freq',
  'temp_storage_infrared',
  'temp_service',
  'temp_do',
  'temp_engine_room',
  'temp_sea_water',
  'last_discharge_date',
  'retained_after_last_discharge',
] as const;

export function mscUnreported(data: Record<string, FieldValue>): string[] {
  return MSC_OPTIONAL_MEASUREMENTS.filter(name =>
    blank(data[name]) && !(name === 'retained_after_last_discharge' && isMscRobOnly(data)));
}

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
  'sludge_generated_chief',
  'consumption_chief',
  'sludge_rate_chief',
  'sludge_generated_surveyor',
  'sludge_rate_surveyor',
  'retained_after_discharge',
  'sludge_disposed',
  'retained_chief',
];

// O modelo traz estas informações auxiliares. A ausência deve ser explícita
// na revisão e na linha correspondente do Word, sem duplicar outra leitura.
const BQS_OPTIONAL = [
  'temperature_overflow',
  'barge_thermometer_calibration',
  'barge_thermometer_seal',
  'barge_open_fore',
  'barge_open_aft',
  'barge_close_fore',
  'barge_close_aft',
];

export function bqsUnreported(data: Record<string, FieldValue>): string[] {
  return BQS_OPTIONAL.filter(name => blank(data[name]));
}

/** Campos que o Word do BQS v5 sempre imprime (texto do cliente, capa e tabelas). */
const BQS_ALWAYS = [
  // Capa e contatos.
  'report_reference',
  'cover_vessel_name',
  'vessel_flag',
  'vessel_imo',
  'cover_port',
  'report_date',
  'client',
  'operator',
  'surveyor',
  'captain',
  'cover_chief_engineer',
  'supplier',
  'barge_inspector',
  // 1. Background e 2. Vessel's details.
  'cargo',
  'cargo_port',
  'vessel_register_port',
  'vessel_call_sign',
  'vessel_type',
  'vessel_delivered',
  'vessel_loa',
  // 3. e 4.1–4.4: navio na abertura.
  'arrival_date',
  'arrival_start',
  'sounding_person',
  'vessel_open_date',
  'vessel_open_start',
  'vessel_open_end',
  'vessel_open_vac',
  'vessel_open_air',
  'vessel_logbook',
  'cover_vessel_open_air',
  'cover_logbook_difference',
  'temperature_storage',
  'temperature_service',
  'temperature_settling',
  'engine_room_temperature',
  'sea_water_temperature',
  'bunker_reference_temperature',
  'specific_gravity',
  // 4.5–4.8: barcaça na abertura.
  'barge_open_date',
  'barge_open_start',
  'barge_open_end',
  'barge_open_vac',
  'barge_open_air',
  'barge_flowmeter_calibration',
  'barge_flowmeter_seal',
  'barge_thermometer',
  'bdn_density_15',
  'bdn_density_20',
  // 5. Fechamento e 6. Final figures.
  'vessel_close_date',
  'vessel_close_start',
  'vessel_close_end',
  'vessel_close_vac',
  'vessel_close_air',
  'vessel_received',
  'barge_close_date',
  'barge_close_start',
  'barge_close_end',
  'barge_close_vac',
  'barge_close_air',
  'bdn_quantity',
  'delivery_difference',
  'delivery_difference_pct',
  // Linha de calado acima de cada tabela de tanques.
  ...['vessel_open', 'vessel_close', 'barge_open', 'barge_close'].flatMap((phase) =>
    (phase.startsWith('barge_') ? ['list', 'trim_corrected'] : ['fore', 'aft', 'list', 'trim_corrected'])
      .map((name) => `${phase}_${name}`),
  ),
];

/**
 * Condições do BQS v5 que decidem onde o "—" é legítimo (worker:
 * `clientModelGate`). Sem o valor declarado pelo inspetor da barcaça (planilha
 * antiga de oito tanques ou célula vazia), a declaração e a diferença saem "—".
 * Sem a operação de carga (`Capa!C27`), a frase de rota sai com "—" no lugar
 * de "load … bound to" / "discharge … loaded in".
 */
export function bqsClientModelConditions(data: Record<string, FieldValue>): string[] {
  const conditions: string[] = [];
  for (const phase of ['open', 'close'])
    if (typeof data[`barge_${phase}_declared_air`] === 'number')
      conditions.push(`barge_${phase}_declared`);
  if (data['cargo_operation'] === 'load' || data['cargo_operation'] === 'discharge')
    conditions.push('cargo_operation');
  return conditions;
}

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
    if (!isInnerAnchorage(data)) names.push('terminal', 'shed', 'berthing_side');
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
  if (hasBqsClientModel(spec)) {
    const names = [...BQS_ALWAYS];
    // Com a declaração do inspetor, a diferença dela é impressa.
    for (const condition of bqsClientModelConditions(data)) {
      const phase = /^barge_(open|close)_declared$/.exec(condition)?.[1];
      if (phase) names.push(`barge_${phase}_difference_air`);
    }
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
  const unreported = spec.report_type === 'msc' ? mscUnreported(data)
    : hasBqsClientModel(spec) ? bqsUnreported(data) : [];
  for (const [name, field] of collectFields(spec, variant, data)) {
    if (spec.report_type === 'draft_survey' && required.has(name) && vesselFigureNotInformed(name, data[name])) {
      issues.push({
        field: name, cell: field.cell, level: 'warning', origin: 'validation',
        message: `${fieldSource(field, spec)} informa “Not informed”. O Word manterá essa indicação até você informar a quantidade do navio.`,
      });
    }
    if (!field.required && unreported.includes(name)) {
      issues.push({
        field: name, cell: field.cell, level: 'warning', origin: 'validation',
        message: `${field.label} sem informação em ${fieldSource(field, spec)}. Confira o dado ou mantenha “Not reported” no Word.`,
      });
    }
    if (name === 'berthing_side' && required.has(name) && !blank(data[name]) && !draftPosition(data[name])) {
      issues.push({
        field: name, cell: field.cell, level: 'error', origin: 'validation',
        message: `Posição não reconhecida em ${fieldSource(field, spec)}. Escolha Port Side, Starboard ou Inner Anchorage.`,
      });
    }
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
  if (hasBqsClientModel(spec) && !bqsClientModelConditions(data).includes('cargo_operation')) {
    const field = collectFields(spec, variant, data).find(([name]) => name === 'cargo_operation')?.[1];
    if (field)
      issues.push({
        field: 'cargo_operation',
        cell: field.cell,
        level: 'warning',
        message: `Operação de carga não informada em ${fieldSource(field, spec)}. A frase 'The MV … called … Port to … a cargo of …' chega ao editor com '—' no lugar de 'load … bound to' / 'discharge … loaded in' e precisa ser completada lá.`,
        origin: 'validation',
      });
  }
  return issues;
}
