import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FieldValue, ReportSpec } from '../types';
import { collectFields } from './extract';
import { isValidImo, validateDeterministicChecks } from './deterministic-checks';

const load = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../tests/fixtures/specs/${name}.json`, import.meta.url),
      'utf8',
    ),
  ) as ReportSpec;
const bqs = load('bqs.v4');
const draft = load('draft_survey.v1');
const TODAY = '2026-12-08';

const run = (spec: ReportSpec, data: Record<string, FieldValue>, variant: string | null = null) =>
  validateDeterministicChecks(data, spec, collectFields(spec, variant, data), TODAY);

/** Cronologia da revisão de 13/11/2026 (prints): nada aqui é erro. */
const screenshot: Record<string, FieldValue> = {
  survey_date: '2026-11-13',
  report_date: '2026-11-14',
  arrival_date: '2026-11-13',
  arrival_start: '23:15',
  arrival_end: null,
  meeting_date: '2026-11-13',
  meeting_end: '23:20',
  bunkering_date: '2026-11-13',
  bunkering_start: '23:50',
  bunkering_end: null,
  bunkering_completed_date: '2026-11-14',
  bunkering_completed_start: '01:00',
  departure_date: '2026-11-14',
  departure_start: '03:00',
  vessel_imo: '9544073',
};

describe('checagens determinísticas da revisão', () => {
  it('não gera aviso para a cronologia correta que cruza a meia-noite', () => {
    expect(run(bqs, screenshot)).toEqual([]);
  });

  it('aponta data de evento posterior a amanhã, citando a data de hoje', () => {
    const issues = run(bqs, { ...screenshot, report_date: '2027-11-14', departure_date: '2027-11-14' });
    expect(issues.map((i) => i.field)).toEqual(['departure_date', 'report_date']);
    expect(issues[1]).toMatchObject({
      level: 'warning',
      origin: 'validation',
      message: expect.stringContaining('14/11/2027 é posterior a hoje (08/12/2026)'),
    });
  });

  it('tolera um dia de fuso e ignora datas que não são de evento (calibração)', () => {
    expect(run(bqs, { ...screenshot, survey_date: '2026-12-09' })).toEqual([]);
    expect(run(bqs, { ...screenshot, barge_flowmeter_calibration: '2027-06-01' })).toEqual([]);
  });

  it('aponta término do abastecimento antes do início com data e hora', () => {
    const issues = run(bqs, { ...screenshot, bunkering_completed_date: '2026-11-13' });
    expect(issues).toEqual([
      expect.objectContaining({
        field: 'bunkering_completed_date',
        message:
          'O término do abastecimento (13/11/2026 01:00) está registrado antes do início (13/11/2026 23:50). Confira datas e horários da cronologia.',
      }),
    ]);
  });

  it('aponta desembarque antes do embarque e ignora eventos sem data', () => {
    expect(run(bqs, { ...screenshot, departure_date: '2026-11-12' }).map((i) => i.field)).toEqual([
      'departure_date',
    ]);
    expect(run(bqs, { ...screenshot, departure_date: null })).toEqual([]);
  });

  it('compara só a data quando falta horário', () => {
    expect(run(bqs, { ...screenshot, departure_start: null })).toEqual([]);
    expect(
      run(bqs, { ...screenshot, departure_start: null, departure_date: '2026-11-12' }),
    ).toHaveLength(1);
  });

  it('Draft Survey: final antes da inicial', () => {
    const data = {
      initial_date: '2026-11-03', initial_start: '08:00',
      final_date: '2026-11-01', final_start: '16:00',
    };
    expect(run(draft, data, 'loading')).toEqual([
      expect.objectContaining({ field: 'final_date', level: 'warning' }),
    ]);
    expect(run(draft, { ...data, final_date: '2026-11-03', final_start: '09:00' }, 'loading')).toEqual([]);
  });

  it('IMO: dígito verificador', () => {
    expect(isValidImo('9544073')).toBe(true);
    expect(isValidImo('9544074')).toBe(false);
    expect(run(bqs, { ...screenshot, vessel_imo: 'IMO 9544074' })).toEqual([
      expect.objectContaining({
        field: 'vessel_imo',
        message: 'IMO 9544074 com dígito verificador inválido. Confira o número.',
      }),
    ]);
    // Formato diferente (barcaça sem IMO, N/A) não é julgado.
    expect(run(bqs, { ...screenshot, vessel_imo: 'N/A' })).toEqual([]);
    expect(run(bqs, { ...screenshot, vessel_imo: '954407' })).toEqual([]);
  });
});
