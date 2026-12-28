import type { FieldDef, FieldValue, ReportSpec } from '../types';

// A v3 tem o mesmo texto de Word para ambas as planilhas. A segunda planilha
// deslocou as fontes de oito para dez tanques (contrato da migração 0033).
// O mapa é conferido nos testes contra os dois contratos, sem mudar o spec salvo.
const sources: Record<string, [string, string]> = {
  barge_open_air: ['N28', 'N30'],
  barge_open_vac: ['M28', 'M30'],
  barge_close_air: ['N43', 'N49'],
  barge_close_vac: ['M43', 'M49'],
  barge_close_fore: ['C32', 'C36'],
  barge_close_aft: ['F32', 'F36'],
  barge_close_list: ['I32', 'I36'],
  barge_close_trim_corrected: ['L32', 'L36'],
  barge_declared_delivered: ['M45', 'M53'],
  barge_delivered: ['M46', 'M54'],
  barge_delivery_difference: ['M47', 'M55'],
  bdn_density_15: ['B47', 'B55'],
  bdn_density_20: ['E47', 'E55'],
  barge_close_flowmeter: ['K31', 'K35'],
  barge_flowmeter_quantity: ['M50', 'M58'],
  barge_flowmeter_type: ['D50', 'D58'],
  barge_flowmeter_calibration: ['D51', 'D59'],
  barge_flowmeter_seal: ['D52', 'D60'],
  barge_thermometer: ['D54', 'D62'],
  barge_thermometer_calibration: ['D55', 'D63'],
  barge_thermometer_seal: ['D56', 'D64'],
};
export const TEN_TANKS = '__bqs_ten_tanks';
const quantity = (cell: string, label: string): FieldDef => ({
  sheet: 'Barge',
  cell,
  type: 'number',
  label,
  decimals: 3,
  section: 'Quantidades e densidades',
});
const declarations = {
  barge_open_declared_air: quantity(
    'M32',
    'Abertura declarada pelo inspetor da barcaça (mt)',
  ),
  barge_open_difference_air: quantity(
    'M33',
    'Abertura medida menos declarada da barcaça (mt)',
  ),
  barge_close_declared_air: quantity(
    'M51',
    'Fechamento declarado pelo inspetor da barcaça (mt)',
  ),
  barge_close_difference_air: quantity(
    'M52',
    'Fechamento medido menos declarado da barcaça (mt)',
  ),
};
export const bargeFields = [
  ...Object.keys(sources),
  ...Object.keys(declarations),
];

export function supportsBqsTenTanks(spec: ReportSpec): boolean {
  if (
    spec.report_type !== 'bqs' ||
    spec.version !== 3 ||
    spec.source.legacy_layout
  )
    return false;
  const { common, tables } = spec.source;
  return (
    Object.keys(sources).every((name) => {
      const def = common.fields[name];
      return (
        def?.sheet === 'Barge' &&
        def.cell === sources[name]![0] &&
        !def.row_anchor
      );
    }) &&
    tables?.some(
      (t) =>
        t.id === 'barge_open' && t.sheet === 'Barge' && t.range === 'B20:N27',
    ) === true &&
    tables.some(
      (t) =>
        t.id === 'barge_close' && t.sheet === 'Barge' && t.range === 'B35:N42',
    )
  );
}

export function tenTankLayout(
  label: (cell: string) => unknown,
): 'expanded' | 'original' | 'ambiguous' {
  const has = (cell: string, value: string) =>
    String(label(cell) ?? '')
      .trim()
      .toLowerCase() === value;
  const matches = [
    has('B35', 'after receiving'),
    has('F30', 'total'),
    has('F49', 'total'),
  ];
  // As primeiras planilhas da v3 podiam vir sem os rótulos das linhas de totais.
  if (!matches.some(Boolean)) return 'original';
  if (matches.every(Boolean) && !has('B31', 'after receiving'))
    return 'expanded';
  return 'ambiguous';
}

export function expandedBargeSpec(spec: ReportSpec): ReportSpec {
  if (!supportsBqsTenTanks(spec)) return spec;
  const fields: Record<string, FieldDef> = {
    ...spec.source.common.fields,
    ...declarations,
  };
  for (const [name, [, cell]] of Object.entries(sources))
    fields[name] = { ...fields[name]!, cell };
  const tables = spec.source.tables!.map((table) => {
    if (table.id === 'barge_open') return { ...table, range: 'B20:N29' };
    if (table.id === 'barge_close') return { ...table, range: 'B39:N48' };
    return table;
  });
  return {
    ...spec,
    source: {
      ...spec.source,
      common: { ...spec.source.common, fields },
      tables,
    },
  };
}

export function isPriorBargeCell(
  data: Record<string, FieldValue>,
  field: string,
  cell: string | null,
): boolean {
  return (
    data[TEN_TANKS] === true &&
    cell != null &&
    Object.hasOwn(sources, field) &&
    cell === sources[field]![0]
  );
}
