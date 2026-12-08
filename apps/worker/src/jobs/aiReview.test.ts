import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { buildReviewPrompt, selectAiClaims } from './aiReview';
import type { FieldDef, ReportSpec } from '@naabsa/core';

const defs = new Map<string, FieldDef>([
  ['density', { type: 'number', cell: 'C56', label: 'Densidade', section: 'Amostra', unit: 'kg/L' }],
  ['barge_delivered', { type: 'number', cell: 'L80', label: 'Entregue', section: 'Barcaça' }],
  ['vessel_imo', { type: 'string', cell: 'C23', label: 'IMO', section: 'Navio' }],
  ['report_date', { type: 'date', cell: 'C15', label: 'Data de término', section: 'Capa', format: 'DD/MM/YYYY' }],
  ['arrival_end', { type: 'time', cell: 'F20', label: 'Surveyor onboard — end', section: 'Cronologia' }],
]);

describe('selectAiClaims — a IA só afirma, o código verifica', () => {
  const data = {
    density: 9.91,
    barge_delivered: 405.25,
    vessel_imo: '9544073',
    report_date: '2026-11-14',
    arrival_end: null,
  };

  it('publica faixa confirmada com mensagem escrita pelo código', () => {
    expect(
      selectAiClaims([{ field: 'density', min: 0.8, max: 1.1 }], defs, data, { density: 3 }),
    ).toEqual([
      {
        field: 'density',
        cell: 'C56',
        level: 'warning',
        origin: 'ai',
        message:
          'Densidade: 9,910 kg/L está muito fora da faixa plausível (0,8 a 1,1 kg/L). Confira vírgula, casas decimais e unidade.',
        claim: { tipo: 'faixa', min: 0.8, max: 1.1 },
      },
    ]);
  });

  it('descarta faixa que o valor real não viola por ordem de grandeza', () => {
    // 405,25 está "fora" de 500–1000, mas não 3× fora: não é erro de digitação.
    expect(selectAiClaims([{ field: 'barge_delivered', min: 500, max: 1000 }], defs, data)).toEqual([]);
  });

  it('descarta os avisos de texto livre dos prints de 13/11/2026', () => {
    const reply = [
      { field: 'arrival_end', message: 'Horário final de embarque do surveyor ausente, embora haja início informado.' },
      { field: 'report_date', message: 'Data de término na capa está em 2026, possivelmente ano incorreto/futuro.' },
      { field: 'barge_delivered', message: 'Quantidade entregue incompatível com o fluxômetro.' },
      { field: 'vessel_imo', message: 'IMO improvável', min: 1, max: 2 },
    ];
    expect(selectAiClaims(reply, defs, data)).toEqual([]);
  });

  it('descarta campo inexistente, não numérico, faixa malformada e duplicata', () => {
    expect(
      selectAiClaims(
        [
          { field: 'inexistente', min: 1, max: 2 },
          { field: 'report_date', min: 1, max: 2 },
          { field: 'density', min: 0, max: 1.1 },
          { field: 'density', min: '0.8', max: 1.1 },
          null,
          42,
        ],
        defs,
        data,
      ),
    ).toEqual([]);
    expect(
      selectAiClaims(
        [
          { field: 'density', min: 0.8, max: 1.1 },
          { field: 'density', min: 0.5, max: 2 },
        ],
        defs,
        data,
      ),
    ).toHaveLength(1);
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

  it('inclui campos, valores e pede só afirmações de faixa', () => {
    const { system, userText } = buildReviewPrompt(
      spec,
      'loading',
      { imo: '9544073', loa: 999, summer_dwt: 81000, net_tonnage: 12 },
      { summer_dwt: 2, net_tonnage: 1 },
    );
    expect(system).toContain('Draft Survey');
    expect(system).toMatch(/ÚNICA tarefa/);
    expect(system).toMatch(/Não avalie datas, horários, textos, campos vazios/);
    expect(userText).toContain('"field":"imo"');
    expect(userText).toContain('"value":"9544073"');
    expect(userText).toContain('"min":50');
    expect(userText).toContain('"display_value":"999"');
    expect(userText).toContain('"display_value":"81000.00"');
    expect(userText).toContain('"decimals":2');
    // Tonelagem < 1000 está na convenção de milhares: a IA não julga.
    expect(userText).not.toContain('"field":"net_tonnage"');
    expect(userText).not.toContain('fin_fig_diff_mt');
    expect(userText).not.toContain('fin_fig_diff_pct');
    expect(userText).toContain('{"field":"<nome exato de um campo number>","min":<número>,"max":<número>}');
  });

  it('omite campos não informados', () => {
    const { userText } = buildReviewPrompt(
      spec,
      'loading',
      { imo: '9544073', loa: null, summer_dwt: '-' as unknown as number },
      {},
    );
    expect(userText).toContain('"field":"imo"');
    expect(userText).not.toContain('"field":"loa"');
    expect(userText).not.toContain('"field":"summer_dwt"');
  });

  it('não usa o contexto de Draft Survey em outros tipos', () => {
    const { system } = buildReviewPrompt(
      { ...spec, report_type: 'msc' } as ReportSpec,
      'loading',
      { imo: '9544073' },
      {},
    );
    expect(system).not.toContain('Draft Survey');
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
