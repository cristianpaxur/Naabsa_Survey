import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { aiWarningsToIssues, buildReviewPrompt } from './aiReview';
import type { ReportSpec } from '@naabsa/core';

const cellOf = (f: string) => (f === 'imo' ? 'C17' : null);
const valid = new Set(['imo', 'flag']);

describe('aiWarningsToIssues (010/T-007)', () => {
  it('converte warning de campo válido em Issue origem ai (com célula)', () => {
    const out = aiWarningsToIssues(
      [{ field: 'imo', message: 'IMO improvável' }],
      valid,
      cellOf,
    );
    expect(out).toEqual([
      {
        field: 'imo',
        cell: 'C17',
        level: 'warning',
        message: 'IMO improvável',
        origin: 'ai',
      },
    ]);
  });

  it('descarta campo inexistente (alucinação)', () => {
    const out = aiWarningsToIssues(
      [{ field: 'inexistente', message: 'x' }],
      valid,
      cellOf,
    );
    expect(out).toHaveLength(0);
  });

  it('ignora entradas malformadas e não-array', () => {
    expect(
      aiWarningsToIssues(
        [{ field: 'imo' }, { message: 'só msg' }, null, 42],
        valid,
        cellOf,
      ),
    ).toHaveLength(0);
    expect(aiWarningsToIssues(null, valid, cellOf)).toHaveLength(0);
    expect(aiWarningsToIssues('nope', valid, cellOf)).toHaveLength(0);
  });

  it('trunca mensagens longas em 300 chars', () => {
    const long = 'a'.repeat(500);
    const out = aiWarningsToIssues(
      [{ field: 'flag', message: long }],
      valid,
      cellOf,
    );
    expect(out[0]!.message.length).toBe(300);
  });
});

describe('buildReviewPrompt (010/T-007)', () => {
  const spec = {
    report_type: 'draft_survey',
    version: 1,
    variants: ['loading'],
    source: {
      fingerprint: { cell: 'B2', expect: 'X' },
      common: {
        fields: {
          imo: {
            type: 'string',
            cell: 'C17',
            label: 'IMO',
            section: 'Particulars',
          },
          loa: {
            type: 'number',
            cell: 'C20',
            label: 'LOA',
            section: 'Particulars',
            unit: 'm',
            min: 50,
            max: 400,
          },
          summer_dwt: {
            type: 'number',
            cell: 'C26',
            label: 'Summer DWT',
            section: 'Particulars',
            unit: 'mt',
            decimals: 1,
          },
          net_tonnage: {
            type: 'number',
            cell: 'C27',
            label: 'Net Tonnage',
            section: 'Particulars',
            unit: 'mt',
            decimals: 3,
          },
          fin_fig_diff_mt: {
            type: 'number',
            cell: 'C39',
            label: 'Diferença (MT)',
            section: 'Figures',
            unit: 'MT',
            decimals: 3,
            ai_review: false,
          },
          fin_fig_diff_pct: {
            type: 'number',
            cell: 'C40',
            label: 'Diferença (%)',
            section: 'Figures',
            unit: '%',
            decimals: 3,
          },
        },
      },
      by_variant: {},
    },
    validations: [],
    photo_slots: [],
  } as unknown as ReportSpec;

  it('inclui campos, valores e instrução de array JSON', () => {
    const { system, userText } = buildReviewPrompt(
      spec,
      'loading',
      { imo: '9544073', loa: 999, summer_dwt: 81, net_tonnage: 12 },
      { summer_dwt: 2, net_tonnage: 1 },
    );
    expect(system).toContain('Draft Survey');
    expect(system).toContain('milhares de toneladas');
    expect(userText).toContain('"field":"imo"');
    expect(userText).toContain('"value":"9544073"');
    expect(userText).toContain('"min":50');
    expect(userText).toContain('"display_value":"999"');
    expect(userText).toContain('"display_value":"81.00"');
    expect(userText).toContain('"decimals":2');
    expect(userText).toContain('"display_value":"12.0"');
    expect(userText).not.toContain('fin_fig_diff_mt');
    expect(userText).not.toContain('fin_fig_diff_pct');
    expect(userText).toMatch(/array JSON/i);
  });

  it.each([
    { opening: null, closing: 0, type: 'N/A', expected: false },
    { opening: null, closing: 92, type: 'Electronic', expected: false },
    { opening: 0, closing: 92, type: 'N/A', expected: false },
    { opening: 0, closing: 92, type: 'Electronic', expected: true },
  ])(
    'só compara a quantidade com leituras disponíveis no BQS (%j)',
    ({ opening, closing, type, expected }) => {
      const bqsSpec = JSON.parse(
        readFileSync(
          new URL(
            '../../../../tests/fixtures/specs/bqs.v4.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ) as ReportSpec;
      const { userText } = buildReviewPrompt(
        bqsSpec,
        null,
        {
          barge_open_flowmeter: opening,
          barge_close_flowmeter: closing,
          barge_flowmeter_type: type,
          barge_flowmeter_quantity: '92',
          barge_delivered: 405.25,
        },
        {},
      );

      expect(userText.includes('"field":"barge_flowmeter_quantity"')).toBe(
        expected,
      );
      expect(userText).toContain('"field":"barge_delivered"');
    },
  );
});
