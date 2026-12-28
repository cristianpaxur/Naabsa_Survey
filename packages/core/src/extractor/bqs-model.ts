import type { ReportSpec } from '../types';

/**
 * BQS: o texto do Word anotado do cliente só existe a partir da v5
 * (`templates/bqs.v5.*`). A v3/v4 têm texto próprio e ficam fora da trava.
 */
export const BQS_CLIENT_MODEL_VERSION = 5;

export function hasBqsClientModel(
  spec: Pick<ReportSpec, 'report_type' | 'version'>,
): boolean {
  return spec.report_type === 'bqs' && spec.version >= BQS_CLIENT_MODEL_VERSION;
}

// A fórmula do fluxômetro devolve N/A e o inspetor pode declarar N/I.
// Essas siglas são dados somente nas calibrações, nunca em datas de eventos.
export function bqsCalibrationCode(name: string, raw: unknown): string | null {
  if (
    name !== 'barge_thermometer_calibration' &&
    name !== 'barge_flowmeter_calibration'
  )
    return null;
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return code === 'N/A' || code === 'N/I' ? code : null;
}
