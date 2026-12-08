import { describe, expect, it } from 'vitest';
import {
  displayDecimalsForField,
  isAiReviewField,
  isCalculatedDifferenceField,
  isVerifiedAiIssue,
  parseAiRangeClaim,
  todayIso,
  violatesAiRange,
} from './review-policy';
import type { Issue } from './types';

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

describe('escopo da revisão por IA', () => {
  it.each([null, undefined, '', '  ', '-', 'N/A', 'n/a', ' N/I '])(
    'ignora campo não informado (%j) em qualquer tipo de relatório',
    (value) => {
      expect(
        isAiReviewField('arrival_end', {
          arrival_end: value as string | null,
        }),
      ).toBe(false);
      expect(
        isAiReviewField('bunkering_end', {
          bunkering_end: value as string | null,
          bunkering_completed_date: null,
          bunkering_completed_start: null,
        }),
      ).toBe(false);
    },
  );

  it.each(['23:20', '2026-11-14', 0, 405.25, 'Electronic'])(
    'revisa campo informado (%j)',
    (value) => {
      expect(isAiReviewField('meeting_end', { meeting_end: value })).toBe(true);
    },
  );
});

describe('data de referência', () => {
  it('usa a data de São Paulo, não a UTC', () => {
    expect(todayIso(new Date('2026-12-09T02:30:00Z'))).toBe('2026-12-08');
    expect(todayIso(new Date('2026-12-09T03:30:00Z'))).toBe('2026-12-09');
  });
});

describe('afirmação de faixa da IA verificada pelo código', () => {
  const claim = { tipo: 'faixa', min: 0.8, max: 1.1 } as const;

  it.each([
    [{ min: 0.8, max: 1.1 }, claim],
    [{ min: 0, max: 1.1 }, null], // faixa precisa ser positiva
    [{ min: -5, max: 5 }, null], // diferenças podem ser negativas: fora do escopo
    [{ min: 2, max: 1 }, null],
    [{ min: '0.8', max: 1.1 }, null],
    [{ min: Number.NaN, max: 1.1 }, null],
    [null, null],
  ])('aceita só faixa bem formada %j', (raw, expected) => {
    expect(parseAiRangeClaim(raw)).toEqual(expected);
  });

  it.each([
    [9.91, true], // vírgula deslocada (0,991)
    [0.0991, true],
    [0.991, false],
    [1.2, false], // fora da faixa, mas não por ordem de grandeza
    [3.3, false], // limite exato de 3× não dispara
    [0, false], // zero costuma ser "não se aplica"
    ['9.91', false],
    [null, false],
  ])('valor %j viola a faixa? %s', (value, expected) => {
    expect(violatesAiRange(value as number | null, claim)).toBe(expected);
  });

  const issue: Issue = {
    field: 'density',
    cell: 'C56',
    level: 'warning',
    origin: 'ai',
    message: 'Densidade: 9,91 está muito fora da faixa plausível (0,8 a 1,1).',
    claim,
  };

  it('exibe somente aviso com afirmação que ainda se confirma', () => {
    expect(isVerifiedAiIssue(issue, { density: 9.91 })).toBe(true);
    expect(isVerifiedAiIssue(issue, { density: 0.991 })).toBe(false);
    expect(isVerifiedAiIssue(issue, { density: null })).toBe(false);
  });

  it('nunca exibe texto livre do modelo, como os avisos dos prints de 13/11/2026', () => {
    const legacy = (field: string, message: string): Issue => ({
      field,
      cell: null,
      level: 'warning',
      origin: 'ai',
      message,
    });
    const data = { report_date: '2026-11-14', arrival_end: null, density: 9.91 };
    expect(
      isVerifiedAiIssue(
        legacy('report_date', 'Data de término na capa está em 2026, possivelmente ano incorreto/futuro.'),
        data,
      ),
    ).toBe(false);
    expect(
      isVerifiedAiIssue(
        legacy('arrival_end', 'Horário final de embarque do surveyor ausente.'),
        data,
      ),
    ).toBe(false);
    expect(isVerifiedAiIssue(legacy('density', 'Densidade suspeita'), data)).toBe(false);
  });

  it('não julga tonelagem na convenção de milhares da planilha', () => {
    expect(isAiReviewField('net_tonnage', { net_tonnage: 81 })).toBe(false);
    expect(isAiReviewField('net_tonnage', { net_tonnage: 81000 })).toBe(true);
  });
});
