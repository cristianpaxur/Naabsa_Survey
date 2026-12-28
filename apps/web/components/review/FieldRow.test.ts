import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FieldRow } from './FieldRow';

vi.mock('@/lib/actions/review', () => ({ setOverride: vi.fn() }));
vi.stubGlobal('React', { createElement, Fragment });

describe('horários na revisão de dados', () => {
  it.each(['00:00', null])('renderiza um controle de hora editável para %s', (value) => {
    const html = renderToStaticMarkup(createElement(FieldRow, {
      reportId: 'r1',
      name: 'initial_start',
      def: { type: 'time', label: 'Início — Inicial', cell: 'G7', section: 'Datas' },
      value,
      isOverride: false,
      fieldIssues: [],
      onIssuesUpdated: vi.fn(),
      onSavingChanged: vi.fn(),
    }));
    const input = html.match(/<input\b[^>]*>/)?.[0] ?? '';
    expect(input).toContain('type="time"');
    expect(input).toContain('aria-label="Início — Inicial"');
    expect(input).toContain(`value="${value ?? ''}"`);
    expect(input).not.toContain('disabled');
  });
});

it('associa cada entrada à pendência pelo nome e identifica o valor que pode ser restaurado', () => {
  const html = renderToStaticMarkup(createElement(FieldRow, {
    reportId: 'r1', name: 'vessel_name', value: 'Corrigido', isOverride: true,
    def: { type: 'string', label: 'Navio', cell: 'B12', section: 'Dados' },
    fieldIssues: [], onIssuesUpdated: vi.fn(), onSavingChanged: vi.fn(),
  }));
  expect(html).toContain('id="field-vessel_name"');
  expect(html).toContain('aria-label="Navio"');
  expect(html).toContain('Restaurar da planilha');
});

it.each(['N/A', 'N/I'])('exibe a calibração %s preservando a entrada de data', (value) => {
  const html = renderToStaticMarkup(createElement(FieldRow, {
    reportId: 'r1', name: 'barge_flowmeter_calibration', value, isOverride: false,
    def: { type: 'date', format: 'DD/MM/YYYY', label: 'Calibração', cell: 'D59', section: 'Barcaça' },
    fieldIssues: [], onIssuesUpdated: vi.fn(), onSavingChanged: vi.fn(),
  }));
  expect(html).toContain('Planilha · ' + value);
  const input = html.match(/<input\b[^>]*>/)?.[0] ?? '';
  expect(input).toContain('type="date"');
  expect(input).toContain('value=""');
  expect(input).not.toContain('disabled');
});
