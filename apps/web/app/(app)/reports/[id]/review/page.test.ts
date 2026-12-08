import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { row } = vi.hoisted(() => ({
  row: { report_specs: {} as unknown, extraction_issues: null as unknown },
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      single: async () => ({
        data: { ...row, status: 'in_review', data_revision: 0 },
      }),
    };
    return {
      auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
      from: () => query,
    };
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/lib/actions/review', () => ({}));
vi.mock('@/lib/actions/reports', () => ({}));
vi.mock('@/lib/report-source', () => ({
  loadReportSourceData: async () => ({}),
}));
vi.stubGlobal('React', { createElement, Fragment });

import ReviewPage from './page';

beforeEach(() => {
  row.extraction_issues = null;
});

describe('cabeçalho da revisão BQS', () => {
  it.each([3, 4])(
    'mostra a versão v%i vinculada ao relatório',
    async (version) => {
      row.report_specs = {
        spec: {
          report_type: 'bqs',
          version,
          source: { common: { fields: {} } },
        },
      };
      const markup = renderToStaticMarkup(
        await ReviewPage({ params: Promise.resolve({ id: 'bqs1' }) }),
      );
      expect(markup).toContain('Mapeamento BQS v' + version);
    },
  );
});

it('mostra no relatório BQS o erro de leitura de uma tabela', async () => {
  row.report_specs = {
    spec: {
      report_type: 'bqs',
      version: 4,
      source: { common: { fields: {} } },
    },
  };
  row.extraction_issues = [
    {
      origin: 'extraction',
      level: 'error',
      field: '__table__',
      cell: null,
      message: 'A aba da tabela de volumes não foi encontrada.',
    },
  ];
  const markup = renderToStaticMarkup(
    await ReviewPage({ params: Promise.resolve({ id: 'bqs1' }) }),
  );
  expect(markup).toContain('A aba da tabela de volumes não foi encontrada.');
});
