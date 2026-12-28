import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import type { NextRequest } from 'next/server';
import type { ReportSpec } from '@naabsa/core';

const state = vi.hoisted(() => ({
  update: null as Record<string, unknown> | null,
  lost: false,
  row: {} as Record<string, unknown>,
  storageFailure: false,
  filters: [] as [string, unknown][],
  removed: [] as string[],
  uploads: [] as Array<{
    bucket: string;
    path: string;
    body: Buffer;
    options: { upsert: boolean; contentType: string };
  }>,
  audits: [] as Array<{
    reportId: string | null;
    actor: string | null;
    action: string;
    payload?: unknown;
  }>,
  spec: null as ReportSpec | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'user-1',
            aud: 'authenticated',
            role: 'authenticated',
            email: 'surveyor@naabsa.test',
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-09-17T12:00:00.000Z',
          },
        },
        error: null,
      }),
    },
    from: (table: string) => {
      let operation: 'select' | 'update' = 'select';
      let update: Record<string, unknown> | null = null;
      const filters: Array<[string, unknown]> = [];
      const query = {
        select: () => query,
        update: (payload: Record<string, unknown>) => {
          operation = 'update';
          update = payload;
          return query;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        is: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        maybeSingle: async () => ({
          data:
            table === 'reports' &&
            filters.some(
              ([column, value]) => column === 'id' && value === 'report-1',
            )
              ? {
                  id: 'report-1',
                  status: 'draft', data_revision: 3,
                  variant: null,
                  spec_id: 'spec-1',
                  deleted_at: null,
                  working_docx_path: null, working_docx_revision: 8, wopi_lock: null,
                  ...state.row,
                }
              : null,
          error: null,
          count: null,
          status: 200,
          statusText: 'OK',
        }),
        single: async () => ({
          data:
            table === 'report_specs'
              ? {
                  id: 'spec-1',
                  spec: state.spec,
                  created_at: '2026-09-17T12:00:00.000Z',
                }
              : null,
          error: null,
          count: null,
          status: 200,
          statusText: 'OK',
        }),
        then: <TResult1 = unknown, TResult2 = never>(
          onfulfilled?:
            | ((value: unknown) => TResult1 | PromiseLike<TResult1>)
            | null,
          onrejected?:
            | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
            | null,
        ) => {
          if (operation === 'update' && table === 'reports') {
            state.filters = filters;
            if (!state.lost) state.update = update;
          }
          return Promise.resolve({
            data: null,
            error: null,
            count: state.lost ? 0 : 1,
            status: 204,
            statusText: 'No Content',
          }).then(onfulfilled, onrejected);
        },
      };
      return query;
    },
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    storage: {
      createBucket: async (name: string, options: { public: boolean }) => ({
        data: { name, public: options.public },
        error: null,
      }),
      from: (bucket: string) => ({
        remove: async (paths: string[]) => { state.removed.push(...paths); return { error: null }; },
        upload: async (
          path: string,
          body: Buffer,
          options: { upsert: boolean; contentType: string },
        ) => {
          state.uploads.push({ bucket, path, body, options });
          if (state.storageFailure) return { data: null, error: { message: 'storage offline' } };
          return {
            data: { id: 'object-1', path, fullPath: `${bucket}/${path}` },
            error: null,
          };
        },
      }),
    },
  }),
}));

vi.mock('@/lib/audit', () => ({
  audit: async (
    _client: unknown,
    entry: {
      reportId: string | null;
      actor: string | null;
      action: string;
      payload?: unknown;
    },
  ) => {
    state.audits.push(entry);
  },
}));
vi.mock('@/lib/queue', () => ({
  enqueueRenderSheets: vi.fn(async () => 'render-job-1'),
}));
const requestAiReview = vi.hoisted(() => vi.fn());
vi.mock('@/lib/request-ai-review', () => ({ requestAiReview }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: () => ({ ok: true, retryAfterSec: 0 }),
}));

import { POST } from './route';

beforeEach(() => {
  requestAiReview.mockClear();
  state.row = {};
  state.storageFailure = false;
  state.update = null;
  state.lost = false;
  state.removed = [];
  state.filters = [];
  state.uploads = [];
  state.audits = [];
  state.spec = Object.freeze({
    report_type: 'precision',
    version: 1,
    variants: [],
    source: {
      sheet: 'DADOS',
      fingerprint: { cell: 'A1', expect: 'PRECISION' },
      common: {
        fields: {
          summer_dwt: {
            cell: 'B2',
            type: 'number',
            label: 'Summer DWT',
            section: 'Particulars',
          },
        },
      },
    },
  } satisfies ReportSpec);
});

describe('POST /api/reports/[id]/spreadsheet', () => {
  async function upload(body: BlobPart, filename = 'arquivo.xlsx', replace?: [number, number]) {
    const form = new FormData();
    form.set('file', new File([body], filename));
    if (replace) {
      form.set('replaceDataRevision', String(replace[0]));
      form.set('replaceWordRevision', String(replace[1]));
    }
    const request = new Request('http://localhost/api/reports/report-1/spreadsheet', {
      method: 'POST', body: form,
    });
    return POST(request as NextRequest, { params: Promise.resolve({ id: 'report-1' }) });
  }

  async function replacement(revs: [number, number] = [3, 8]) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('DADOS');
    sheet.getCell('A1').value = 'PRECISION';
    sheet.getCell('B2').value = 79;
    return upload(await workbook.xlsx.writeBuffer() as BlobPart, 'nova.xlsx', revs);
  }

  it('reenvio substitui a planilha e limpa ajustes juntos, só depois de validar e armazenar', async () => {
    state.row = { status: 'in_review', spreadsheet_path: 'report-1/spreadsheet.xlsx' };
    expect((await replacement()).status).toBe(200);
    expect(state.update).toMatchObject({
      status: 'in_review', working_docx_revision: 9, extracted_data: { summer_dwt: 79 },
      spreadsheet_path: state.uploads[0]!.path,
      operator_overrides: null, operator_number_formats: {}, ai_review: null,
    });
    expect(state.update).not.toHaveProperty('working_docx_generation');
    expect(state.filters).toEqual(expect.arrayContaining([
      ['status', 'in_review'], ['data_revision', 3], ['working_docx_revision', 8],
      ['working_docx_path', null], ['wopi_lock', null], ['deleted_at', null], ['spec_id', 'spec-1'],
    ]));
    expect(state.removed).toEqual([]);
    expect(state.audits.some(e => e.action === 'spreadsheet_replaced')).toBe(true);
  });

  it('reenvio inválido ou falha no Storage não apaga revisão nem arquivos', async () => {
    state.row = { status: 'in_review' };
    expect((await upload('inválido', 'nova.xlsm', [3, 8])).status).toBe(422);
    expect(state.uploads).toEqual([]);
    state.storageFailure = true;
    expect((await replacement()).status).toBe(503);
    expect(state.update).toBeNull();
    expect(state.removed).toEqual([]);
    expect(state.audits).toEqual([]);
  });

  it('reenvio exige confirmação, a revisão atual, Word arquivado e ausência de sessão ativa', async () => {
    state.row = { status: 'in_review' };
    expect((await upload('antigo')).status).toBe(409);
    expect((await replacement([2, 8])).status).toBe(409);
    expect((await replacement([3, 7])).status).toBe(409);
    state.row.working_docx_path = 'report-1/working.docx';
    expect((await replacement()).status).toBe(409);
    state.row = { status: 'in_review', wopi_lock: 'active' };
    expect((await replacement()).status).toBe(409);
    for (const status of ['draft', 'editing', 'approved', 'generated', 'purged']) {
      state.row = { status };
      expect((await replacement()).status).toBe(409);
    }
    expect(state.update).toBeNull();
    expect(state.uploads).toEqual([]);
  });

  it('reenvio em conflito remove só a tentativa perdida', async () => {
    state.row = { status: 'in_review', spreadsheet_path: 'report-1/spreadsheet.xlsx' };
    state.lost = true;
    expect((await replacement()).status).toBe(409);
    expect(state.update).toBeNull();
    expect(state.uploads).toHaveLength(1);
    expect(state.removed).toEqual([state.uploads[0]!.path]);
    expect(state.audits).toEqual([]);
  });

  it('aceita .XLSM, guarda XLSX legível e mantém o cache de fórmula zero', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('DADOS');
    sheet.getCell('A1').value = 'PRECISION';
    sheet.getCell('B2').value = { formula: '1-1', result: 0 };
    sheet.getCell('B2').numFmt = '0.000';
    const response = await upload(await workbook.xlsx.writeBuffer() as BlobPart, 'MSC - Teste.XLSM');
    expect(response.status).toBe(200);
    expect(state.update).toMatchObject({ extracted_data: { summer_dwt: 0 }, extracted_number_formats: { summer_dwt: 3 } });
    const stored = state.uploads[0]!;
    expect(stored.path).toMatch(/^report-1\/spreadsheets\/[0-9a-f-]{36}\.xlsx$/);
    expect(stored.options.upsert).toBe(false);
    expect(state.update).toMatchObject({ status: 'extracted', spreadsheet_path: stored.path });
    expect(state.filters).toEqual(expect.arrayContaining([
      ['status', 'draft'], ['data_revision', 3], ['deleted_at', null], ['spec_id', 'spec-1'],
    ]));
    const decoded = new ExcelJS.Workbook();
    await decoded.xlsx.load(stored.body as unknown as ArrayBuffer);
    expect(decoded.getWorksheet('DADOS')!.getCell('B2').result).toBe(0);
    expect(requestAiReview).not.toHaveBeenCalled();
  });

  it.each(['arquivo.xlsx', 'arquivo.xlsm'])('arquivo inválido %s dá orientação para reenvio e não persiste', async (name) => {
    const response = await upload('arquivo inválido', name);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toMatch(/planilha/i);
    expect(state.uploads).toEqual([]);
    expect(state.update).toBeNull();
  });

  it('não escolhe loading silenciosamente se a variante da planilha não existir', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('DADOS');
    sheet.getCell('A1').value = 'PRECISION';
    sheet.getCell('L4').value = 'desconhecido';
    state.spec!.source.variant_source = { sheet: 'DADOS', cell: 'L4', map: { Loading: 'loading' } };
    const response = await upload(await workbook.xlsx.writeBuffer() as BlobPart);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain('L4');
    expect(state.uploads).toEqual([]);
  });

  it('envio concorrente não sobrescreve a planilha vencedora nem suas imagens', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('DADOS');
    sheet.getCell('A1').value = 'PRECISION';
    sheet.getCell('B2').value = 81;
    const first = await upload(await workbook.xlsx.writeBuffer() as BlobPart);
    expect(first.status).toBe(200);
    const source = state.uploads[0]!.path;
    const count = state.audits.length;
    state.lost = true;
    sheet.getCell('B2').value = 100;
    const second = await upload(await workbook.xlsx.writeBuffer() as BlobPart);
    expect(second.status).toBe(409);
    expect(state.uploads[1]!.path).not.toBe(source);
    expect(state.removed).toEqual([state.uploads[1]!.path]);
    expect(state.update).toMatchObject({ spreadsheet_path: source, extracted_data: { summer_dwt: 81 } });
    expect(state.audits).toHaveLength(count);
  });

  it('persiste a precisão exibida no Excel junto com os dados extraídos', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('DADOS');
    sheet.getCell('A1').value = 'PRECISION';
    sheet.getCell('B2').value = 81;
    sheet.getCell('B2').numFmt = '0.00';

    const xlsx = await workbook.xlsx.writeBuffer();
    const form = new FormData();
    form.set(
      'file',
      new File([xlsx as BlobPart], 'precision.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );
    const request = new Request(
      'http://localhost/api/reports/report-1/spreadsheet',
      {
        method: 'POST',
        body: form,
      },
    );

    const response = await POST(request as NextRequest, {
      params: Promise.resolve({ id: 'report-1' }),
    });

    expect(response.status).toBe(200);
    expect(requestAiReview).not.toHaveBeenCalled();
    expect(state.update).toMatchObject({
      extracted_data: expect.objectContaining({ summer_dwt: 81 }),
      extracted_number_formats: expect.objectContaining({ summer_dwt: 2 }),
    });
    expect(
      state.audits.find(({ action }) => action === 'extraction'),
    ).toMatchObject({
      payload: expect.objectContaining({ formattedFields: 1 }),
    });
  });
});
