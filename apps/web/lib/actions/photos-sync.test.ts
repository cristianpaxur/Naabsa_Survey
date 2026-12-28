import { beforeEach, describe, expect, it, vi } from 'vitest';
import draftSurveySpec from '../../../../tests/fixtures/specs/draft_survey.v1.json';
import mscSpec from '../../../../tests/fixtures/specs/msc.v1.json';
import bqsV5Spec from '../../../../tests/fixtures/specs/bqs.v5.json';
import { completeDraftSurveyData, completeMscData } from '../__fixtures__/client-model';

// Base completa: o modelo do cliente exige os dados que imprime.
const draftComplete = await completeDraftSurveyData();
const mscComplete = await completeMscData();
const state = vi.hoisted(() => ({
  type: 'msc',
  report: {
    id: 'r1',
    status: 'in_review',
    spec_id: 's1',
    working_docx_path: 'original.docx',
    working_docx_revision: 4,
    working_docx_generation: 'g1',
    photo_assignment_revision: 7,
    data_revision: 3,
    variant: 'loading',
    extracted_data: {} as Record<string, unknown>,
    operator_overrides: {} as Record<string, string>,
  },
  events: [] as Array<{
    action: string;
    payload: Record<string, unknown>;
    created_at: string;
  }>,
}));
const enqueue = vi.hoisted(() =>
  vi.fn<(payload: unknown, options?: unknown) => Promise<string>>(
    async () => 'job-1',
  ),
);
const transition = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/queue', () => ({
  enqueueBuildWorkingDocx: enqueue,
  enqueueProcessPhoto: vi.fn(),
}));
vi.mock('@/lib/state-machine', () => ({ transition }));
vi.mock('@/lib/audit', () => ({
  audit: async (
    _s: unknown,
    event: { action: string; payload: Record<string, unknown> },
  ) => {
    state.events.unshift({ ...event, created_at: new Date().toISOString() });
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        not: () => query,
        in: () => query,
        order: () => query,
        maybeSingle: async () => ({
          data:
            table === 'reports'
              ? state.report
              : {
                  spec: state.type === 'draft_survey' ? { ...draftSurveySpec, photo_slots: [] }
                    : state.type === 'msc' ? { ...mscSpec, photo_slots: [{ id: 'vessel', label: 'Vessel' }] }
                    : state.type === 'bqs_v5' ? { ...bqsV5Spec, photo_slots: [{ id: 'vessel', label: 'Vessel' }] }
                    : {
                      report_type: state.type,
                      source: { common: { fields: {} } },
                      photo_slots: [{ id: 'vessel', label: 'Vessel' }],
                    },
                },
        }),
        limit: async () => ({ data: state.events.slice(0, 10), error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(
            resolve({
              data: [
                {
                  id: 'p1',
                  slot_id: 'vessel',
                  position: 0,
                  crop: null,
                  status: 'done',
                  processed_path: 'p1.jpg',
                  ai_suggested: false,
                },
              ],
              error: null,
            }),
          ),
      };
      return query;
    },
  }),
}));
import { advance } from './photos';
beforeEach(() => {
  vi.clearAllMocks();
  state.type = 'msc';
  state.events = [];
  state.report.status = 'in_review';
  state.report.working_docx_path = 'original.docx';
  state.report.working_docx_revision = 4;
  state.report.operator_overrides = {};
  state.report.extracted_data = { ...mscComplete };
});
it('revalida os dados do Draft Survey ao tentar avançar direto pelas fotos', async () => {
  state.type = 'draft_survey';
  state.report.extracted_data = {
    ...draftComplete,
    intermediate_cargo_quantity: 60000,
    initial_date: '2026-07-28', intermediate_date: '2026-07-27', final_date: '2026-07-30',
    int_fwd_mean: 10, int_mid_mean: 11, int_aft_mean: 12,
  };
  expect(await advance('r1')).toMatchObject({ error: expect.stringContaining('data intermediária') });
  expect(transition).not.toHaveBeenCalled();

  state.report.operator_overrides = { intermediate_date: '2026-07-29' };
  expect(await advance('r1')).toEqual({ ok: true });
  expect(transition).toHaveBeenCalledWith(expect.anything(), 'r1', 'in_review', 'editing', 'u1', {
    expectedPhotoRevision: 7, expectedDataRevision: 3, expectedWordRevision: 4,
  });
});
it('rejeita um campo obrigatório da spec ao avançar direto pelas fotos', async () => {
  state.type = 'draft_survey';
  state.report.extracted_data = { ...draftComplete, vessel_name: null };
  expect(await advance('r1')).toMatchObject({ error: expect.stringContaining('revisão dos dados') });
  expect(transition).not.toHaveBeenCalled();
});
it('BQS v5: dado que o modelo do cliente imprime, vazio, volta à revisão', async () => {
  state.type = 'bqs_v5';
  state.report.extracted_data = { cargo_operation: 'load' };
  expect(await advance('r1')).toMatchObject({
    error: expect.stringContaining('Volte à revisão dos dados. Campo'),
  });
  expect(transition).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});
describe('returning from photo allocation to an existing MSC Word', () => {
  it('também sincroniza o BQS antes de reabrir o Word existente', async () => {
    state.type = 'bqs';
    expect(await advance('r1', true)).toEqual({ pending: true });
    expect(enqueue).toHaveBeenCalledOnce();
    expect(transition).not.toHaveBeenCalled();
  });
  it('waits for photo synchronization and deduplicates polling', async () => {
    expect(await advance('r1', true)).toEqual({ pending: true });
    expect(await advance('r1')).toEqual({ pending: true });
    expect(enqueue).toHaveBeenCalledOnce();
    expect(transition).not.toHaveBeenCalled();
    expect(enqueue.mock.calls[0]![0]).toMatchObject({
      refreshPhotos: { path: 'original.docx', revision: 4, photoRevision: 7 },
    });
  });
  it('opens editing only for the version that contains the current photo assignments', async () => {
    await advance('r1', true);
    const payload = state.events[0]!.payload;
    state.report.working_docx_path = 'updated.docx';
    state.report.working_docx_revision = 5;
    state.events.unshift({
      action: 'photos_docx_synced',
      payload: { ...payload, path: 'updated.docx' },
      created_at: new Date().toISOString(),
    });
    // A retry of the old job can fail after another job already published.
    // Its failure must not hide the successful current Word version.
    state.events.unshift({
      action: 'photos_docx_sync_failed',
      payload: { ...payload, message: 'Old job lost its revision' },
      created_at: new Date().toISOString(),
    });
    expect(await advance('r1')).toEqual({ ok: true });
    expect(transition).toHaveBeenCalledOnce();
    expect(transition).toHaveBeenCalledWith(
      expect.anything(),
      'r1',
      'in_review',
      'editing',
      'u1',
      { expectedPhotoRevision: 7, expectedDataRevision: 3, expectedWordRevision: 5 },
    );
  });
  it('reports a failed synchronization and allows an explicit retry without queue deduplication', async () => {
    await advance('r1', true);
    state.events.unshift({
      action: 'photos_docx_sync_failed',
      payload: { ...state.events[0]!.payload, message: 'Conversion failed' },
      created_at: new Date().toISOString(),
    });
    expect(await advance('r1')).toEqual({ error: 'Conversion failed' });
    expect(await advance('r1', true)).toEqual({ pending: true });
    expect(enqueue).toHaveBeenLastCalledWith(expect.anything(), {
      dedupe: false,
    });
  });
});

it('não abre o editor do MSC sem um dado que o modelo do cliente imprime', async () => {
  state.report.extracted_data = { ...mscComplete, surveyed_by: null };
  expect(await advance('r1')).toMatchObject({
    error: expect.stringMatching(/^Volte à revisão dos dados\. Campo '.+' vazio em Summary!B39/),
  });
  expect(transition).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});


it('impede reabrir um Draft Survey que ficou sem as fotos confirmadas na volta', async () => {
  state.type = 'draft_survey';
  state.report.extracted_data = { ...draftComplete };
  state.events.push({ action: 'working_docx_built', payload: {
    generation: 'g1', photoRevision: 6, dataRevision: 3,
  }, created_at: new Date().toISOString() });
  expect(await advance('r1')).toMatchObject({ error: expect.stringMatching(/nova versão/i) });
  expect(transition).not.toHaveBeenCalled();
  state.events[0]!.payload.photoRevision = 7;
  expect(await advance('r1')).toEqual({ ok: true });
});
