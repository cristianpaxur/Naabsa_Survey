import { describe, expect, it } from 'vitest';
import {
  displayDecimalsForField,
  isAiReviewField,
  isCalculatedDifferenceField,
} from './review-policy';

describe('política de revisão do Draft Survey', () => {
  it.each([
    'int_fig_diff_mt',
    'int_fig_diff_pct',
    'fin_fig_diff_mt',
    'fin_fig_diff_pct',
  ])('ignora o campo calculado %s', (field) => {
    expect(isCalculatedDifferenceField(field)).toBe(true);
  });

  it('mantém campos de origem revisáveis', () => {
    expect(isCalculatedDifferenceField('fin_fig_naabsa')).toBe(false);
  });

  it.each(['net_tonnage', 'gross_tonnage', 'summer_dwt'])(
    'exibe %s com três casas decimais mesmo em specs antigas',
    (field) => {
      expect(displayDecimalsForField(field, 0)).toBe(3);
    },
  );
});

describe('cronologia BQS na revisão por IA', () => {
  it.each([
    { end: null, completion: null, expected: true },
    { end: null, completion: '00:00', expected: false },
    { end: '22:45', completion: '00:00', expected: true },
  ])(
    'mantém a revisão do fim conforme o registro da operação (%j)',
    ({ end, completion, expected }) => {
      expect(
        isAiReviewField(
          'bunkering_end',
          {
            bunkering_end: end,
            bunkering_completed_date: completion === null ? null : '2026-11-02',
            bunkering_completed_start: completion,
          },
          'bqs',
        ),
      ).toBe(expected);
    },
  );
});
