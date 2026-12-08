import { describe, expect, it } from 'vitest';
import { aiReviewLabel, mergeReviewIssues, type AiReviewState } from './ai-review';
import type { Issue, NumberFormatMap } from '@naabsa/core';

// Avisos de IA só existem como afirmação verificável (claim) confirmada pelo código.
const warning: Issue = {
  field: 'loa', cell: 'C20', level: 'warning', origin: 'ai', message: 'LOA: 2.000 m está muito fora da faixa plausível',
  claim: { tipo: 'faixa', min: 50, max: 400 },
};
const state: AiReviewState = { status: 'done', data: { loa: 2000, vessel: 'Alpha', flag: 'BR' }, dependencies: { loa: ['loa', 'flag'] } };

describe('proveniência da precisão analisada pela IA', () => {
  const numericWarning: Issue = {
    field: 'dwt', cell: 'D10', level: 'warning', origin: 'ai', message: 'DWT fora da faixa',
    claim: { tipo: 'faixa', min: 1000, max: 400000 },
  };
  const data = { dwt: 81.2345, draft: 12, other: 5 };
  const snapshot: AiReviewState = {
    status: 'done', data, numberFormats: { dwt: 2, draft: 3 },
    dependencies: { dwt: ['draft'] },
  };

  it.each<NumberFormatMap>([
    { dwt: 3, draft: 3 },
    { dwt: 2, draft: 1 },
    { draft: 3 },
  ])('invalida aviso por mudança de formato %j', (formats) => {
    expect(mergeReviewIssues([], [numericWarning], data, {}, snapshot, formats)).toEqual([]);
  });

  it('invalida snapshot stale quando somente o formato mudou', () => {
    expect(mergeReviewIssues([], [numericWarning], data, {}, { ...snapshot, status: 'stale' }, { dwt: 3, draft: 3 })).toEqual([]);
  });

  it('preserva aviso com formatos iguais e mudança em formato não relacionado', () => {
    expect(mergeReviewIssues([], [numericWarning], data, {}, snapshot, { dwt: 2, draft: 3, other: 1 })).toEqual([numericWarning]);
  });

  it('formato igual não permite reutilizar dependência com valor diferente', () => {
    expect(mergeReviewIssues([], [numericWarning], { ...data, draft: 13 }, {}, snapshot, { dwt: 2, draft: 3 })).toEqual([]);
  });

  it('snapshot com mapa vazio registra a representação padrão e detecta nova precisão', () => {
    expect(mergeReviewIssues([], [numericWarning], data, {}, { ...snapshot, numberFormats: {} }, { dwt: 2 })).toEqual([]);
    expect(mergeReviewIssues([], [numericWarning], data, {}, { ...snapshot, numberFormats: {} }, {})).toEqual([numericWarning]);
  });

  it('snapshot legado sem numberFormats mantém comparação apenas de valores', () => {
    const legacy: AiReviewState = { status: 'done', data, dependencies: { dwt: ['draft'] } };
    expect(mergeReviewIssues([], [numericWarning], data, {}, legacy, { dwt: 3, draft: 1 })).toEqual([numericWarning]);
    expect(mergeReviewIssues([], [numericWarning], { ...data, draft: 13 }, {}, legacy, { dwt: 3 })).toEqual([]);
  });
});
describe('avisos persistidos e versão dos dados', () => {
  it('oculta o aviso antigo sobre quantidade de um fluxômetro sem leituras', () => {
    const flowmeter: Issue = {
      ...warning,
      field: 'barge_flowmeter_quantity',
      cell: 'M58',
      message: 'Quantidade incompatível',
      claim: { tipo: 'faixa', min: 10, max: 1000 },
    };
    const effective = {
      loa: 2000,
      barge_open_flowmeter: null,
      barge_close_flowmeter: 0,
      barge_flowmeter_type: 'N/A',
      barge_flowmeter_quantity: 92000,
    };
    expect(mergeReviewIssues([], [flowmeter, warning], effective, effective, null)).toEqual([warning]);
  });

  it('oculta texto livre gravado (avisos dos prints de 13/11/2026) e mostra só o verificado', () => {
    const effective = { report_date: '2026-11-14', arrival_end: null, arrival_start: '23:15', loa: 2000 };
    const legacy = (field: string, message: string): Issue => ({ field, cell: null, level: 'warning', origin: 'ai', message });
    expect(mergeReviewIssues([], [
      legacy('report_date', 'Data de término na capa está em 2026, possivelmente ano incorreto/futuro.'),
      legacy('arrival_end', 'Horário final de embarque do surveyor ausente, embora haja início informado.'),
      legacy('loa', 'LOA suspeito'),
      warning,
    ], effective, effective, null)).toEqual([warning]);
  });

  it('oculta afirmação que deixou de se confirmar com o valor atual', () => {
    expect(mergeReviewIssues([], [warning], { loa: 200 }, { loa: 200 }, null)).toEqual([]);
  });

  it('exibe aviso legado e deduplica resultados repetidos', () => {
    expect(mergeReviewIssues([], [warning, warning], { loa: 2000 }, { loa: 2000 }, null)).toEqual([warning]);
  });
  it('preserva aviso quando somente um campo não relacionado muda', () => {
    expect(mergeReviewIssues([], [warning], { loa: 2000, vessel: 'Beta', flag: 'BR' }, {}, state)).toEqual([warning]);
  });
  it('invalida quando o campo ou uma dependência muda', () => {
    expect(mergeReviewIssues([], [warning], { loa: 2100, flag: 'BR' }, {}, state)).toEqual([]);
    expect(mergeReviewIssues([], [warning], { loa: 2000, flag: 'US' }, {}, state)).toEqual([]);
  });
  it.each(['int_fig_diff_mt', 'int_fig_diff_pct', 'fin_fig_diff_mt', 'fin_fig_diff_pct'])(
    'oculta aviso legado do campo calculado %s',
    (field) => {
      const calculated = { ...warning, field };
      expect(
        mergeReviewIssues(
          [],
          [calculated],
          { [field]: -0.231 },
          { [field]: -0.231 },
          null,
        ),
      ).toEqual([]);
    },
  );
  it('separa falha, concluída vazia, desativada e fila atrasada', () => {
    expect(aiReviewLabel({ status: 'done' })).toContain('concluída');
    expect(aiReviewLabel({ status: 'error' })).toContain('não conseguiu');
    expect(aiReviewLabel({ status: 'disabled' })).toContain('desativada');
    expect(aiReviewLabel({ status: 'queued', updatedAt: '2026-01-01T00:00:00Z' })).toContain('2 minutos');
  });
});
