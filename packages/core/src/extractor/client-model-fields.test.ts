/**
 * Revisão do BQS contra o Word anotado do cliente: só a partir da v5. A
 * concordância campo a campo com a trava do Word montado está em
 * `apps/worker/src/lib/clientModelGate.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validate } from './validate';
import { validateSpec } from '../spec-schema';
import type { FieldValue, ReportSpec } from '../types';
import {
  bqsClientModelConditions,
  clientModelRequiredFields,
  hasBqsClientModel,
  validateClientModelFields,
} from './client-model-fields';

const spec = (version: number): ReportSpec => {
  const parsed = validateSpec(
    JSON.parse(
      readFileSync(
        new URL(`../../../../tests/fixtures/specs/bqs.v${version}.json`, import.meta.url),
        'utf8',
      ),
    ),
  );
  if (!parsed.valid) throw new Error(parsed.errors.join('\n'));
  return parsed.spec;
};
const issuesOf = (data: Record<string, FieldValue>, version: number) =>
  validateClientModelFields(data, spec(version), null).map((issue) => [
    issue.field,
    issue.level,
  ]);

describe('BQS — campos do modelo do cliente', () => {
  it('v3 (ativa) e v4 não têm o texto do cliente: a revisão não muda', () => {
    for (const version of [3, 4]) {
      expect(hasBqsClientModel(spec(version))).toBe(false);
      expect(clientModelRequiredFields({}, spec(version))).toEqual([]);
      expect(issuesOf({}, version)).toEqual([]);
    }
  });

  it('v5: campo impresso vazio é erro, com a célula de origem', () => {
    expect(hasBqsClientModel(spec(5))).toBe(true);
    const issues = validateClientModelFields(
      { cargo_operation: 'load' },
      spec(5),
      null,
    );
    expect(issues.find((issue) => issue.field === 'client')).toMatchObject({
      level: 'error',
      message: expect.stringContaining('Capa!C59'),
    });
    for (const name of ['operator', 'temperature_overflow', 'barge_thermometer_calibration', 'vessel_open_fore'])
      expect(issues.map((issue) => issue.field)).toContain(name);
    // Campos `required` da spec já têm o erro de campo vazio.
    expect(issues.map((issue) => issue.field)).not.toContain('cover_port');
    // Fluxômetro sem leitura sai "Out of order", não "—".
    expect(issues.map((issue) => issue.field)).not.toContain('barge_open_flowmeter');
  });

  it('v5 separa informações auxiliares não declaradas de zeros e de campos obrigatórios', () => {
    const issues = issuesOf({ barge_close_aft: 0, barge_flowmeter_calibration: 'N/A' }, 5);
    for (const name of ['barge_thermometer_seal', 'barge_thermometer_calibration', 'temperature_overflow', 'barge_close_fore']) {
      expect(issues).toContainEqual([name, 'warning']);
      expect(issues).not.toContainEqual([name, 'error']);
    }
    expect(issues.some(([name]) => name === 'barge_close_aft' || name === 'barge_flowmeter_calibration')).toBe(false);
    // O total é obrigatório na própria especificação, validada antes do modelo.
    expect(validate({}, spec(5), null)).toContainEqual(expect.objectContaining({ field: 'barge_close_air', level: 'error' }));
    for (const name of ['client', 'operator', 'vessel_open_fore'])
      expect(issues).toContainEqual([name, 'error']);
  });

  it('v5: a diferença da barcaça só é exigida com a declaração do inspetor', () => {
    const fields = (data: Record<string, FieldValue>) =>
      clientModelRequiredFields(data, spec(5)).filter((name) => /_difference_air$/.test(name));
    expect(fields({})).toEqual([]);
    expect(fields({ barge_open_declared_air: 0 })).toEqual(['barge_open_difference_air']);
    expect(
      fields({ barge_open_declared_air: 1096.279, barge_close_declared_air: 695.727 }),
    ).toEqual(['barge_open_difference_air', 'barge_close_difference_air']);
  });

  it('v5: operação desconhecida só avisa (a rota chega ao editor com "—")', () => {
    expect(issuesOf({ cargo_operation: null }, 5)).toContainEqual(['cargo_operation', 'warning']);
    expect(issuesOf({ cargo_operation: 'discharge' }, 5)).not.toContainEqual([
      'cargo_operation',
      'warning',
    ]);
    expect(bqsClientModelConditions({ cargo_operation: 'load', barge_close_declared_air: 1 })).toEqual([
      'barge_close_declared',
      'cargo_operation',
    ]);
    expect(bqsClientModelConditions({ barge_open_declared_air: '1' })).toEqual([]);
  });
});
