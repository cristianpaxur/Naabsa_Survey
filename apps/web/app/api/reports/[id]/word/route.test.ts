import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signSaveProof } from '@/lib/document-save-proof';
import { GET } from './route';

const state = vi.hoisted(() => ({
  user: true, row: {} as Record<string, unknown> | null,
  filters: [] as unknown[], error: false,
  download: vi.fn(), draft: vi.fn(), archive: null as null | Record<string, unknown>,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: state.user ? { id: 'u1' } : null } }) },
  from: (table: string) => {
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => { state.filters.push(args); return query; },
      is: (...args: unknown[]) => { state.filters.push(args); return query; },
      order: () => query, limit: () => query,
      maybeSingle: async () => ({ data: table === 'audit_log' ? state.archive : state.row, error: state.error ? {} : null }),
    };
    return query;
  },
}) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({
  storage: { from: () => ({ download: state.download }) },
}) }));
vi.mock('@/lib/word-draft', () => ({ buildWordDraft: state.draft }));

const get = (suffix = '', receipt?: string) => GET(
  new Request('https://example.org/api/reports/r1/word' + suffix,
    { headers: receipt ? { 'X-Save-Receipt': receipt } : {} }),
  { params: Promise.resolve({ id: 'r1' }) },
);

beforeEach(() => {
  vi.stubEnv('WOPI_TOKEN_SECRET', 'test-only-word-download');
  state.user = true;
  state.filters = [];
  state.error = false;
  state.archive = null;
  state.row = {
    id: 'r1', status: 'editing', working_docx_generation: 'g2', vessel_name: 'M/V João"\r\nsurvey',
    working_docx_path: 'r1/working/document.docx', working_docx_revision: 2,
    approved_docx_path: 'r1/working/approved.docx', approved_docx_revision: 1,
    report_specs: { spec: { report_type: 'msc' } }, extracted_data: { captain: 'Saved' },
    data_revision: 5,
  };
  state.download.mockReset().mockImplementation(async path => ({ data: new Blob([path]), error: null }));
  state.draft.mockReset().mockResolvedValue({ docx: Buffer.from('DRAFT'), kind: 'draft' });
});

describe('Word privado', () => {
  it('exige sessão e um relatório acessível, não excluído, antes do Storage', async () => {
    state.user = false;
    expect((await get()).status).toBe(401);
    state.user = true;
    state.row = null;
    expect((await get()).status).toBe(404);
    expect((await get('?mode=draft')).status).toBe(404);
    expect(state.filters).toContainEqual(['deleted_at', null]);
    expect(state.filters).toContainEqual(['id', 'r1']);
    expect(state.download).not.toHaveBeenCalled();
    expect(state.draft).not.toHaveBeenCalled();
  });

  it.each(['r2/working/other.docx', 'r1/working/../else.docx', 'r1/spreadsheet.xlsx', null])(
    'não desvia o acesso para %s ou substitui um documento ausente', async path => {
      state.row!.working_docx_path = path;
      expect((await get()).status).toBe(409);
      expect(state.download).not.toHaveBeenCalled();
      expect(state.draft).not.toHaveBeenCalled();
    },
  );

  it.each(['approved', 'generated', 'purged'])('entrega o snapshot aprovado em %s, sem remontar', async status => {
    state.row!.status = status;
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('r1/working/approved.docx');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(response.headers.get('Content-Disposition')).toMatch(/^attachment; filename="[\w.-]+\.docx"$/);
    expect(response.headers.get('Content-Type')).toContain('wordprocessingml.document');
    expect(state.draft).not.toHaveBeenCalled();
    state.row!.approved_docx_path = null;
    expect((await get()).status).toBe(409);
  });

  it('entrega o último trabalho salvo e aceita o caminho legado', async () => {
    expect(await (await get()).text()).toBe('r1/working/document.docx');
    state.row!.working_docx_path = 'r1/working.docx';
    expect(await (await get()).text()).toBe('r1/working.docx');
  });

  it('não baixa outra revisão após salvar o editor', async () => {
    const proof = signSaveProof({
      kind: 'saved', reportId: 'r1', userId: 'u1', revision: 2, path: 'r1/working/document.docx',
    });
    expect((await get('', proof)).status).toBe(200);
    state.row!.working_docx_revision = 3;
    expect((await get('', proof)).status).toBe(409);
    expect((await get('', 'fake')).status).toBe(409);
    expect(state.download).toHaveBeenCalledTimes(1);
  });

  it('uma falha de Storage não retorna uma cópia antiga ou um rascunho disfarçado', async () => {
    state.download.mockResolvedValue({ error: {}, data: null });
    expect((await get()).status).toBe(503);
    expect(state.draft).not.toHaveBeenCalled();
  });

  it('o rascunho independe do worker e da aprovação e recebe os dados persistidos', async () => {
    state.row!.status = 'in_review';
    const response = await get('?mode=draft&revision=5');
    expect(response.headers.get('Content-Disposition')).toContain('rascunho');
    expect(response.headers.get('X-Word-Kind')).toBe('draft');
    expect(await response.text()).toBe('DRAFT');
    expect(state.draft).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1', extracted_data: { captain: 'Saved' } }));
    expect(state.download).not.toHaveBeenCalled();
    expect((await get('?mode=draft&revision=4')).status).toBe(409);
  });

  it.each(['draft', 'purged'])('não remonta rascunhos em %s', async status => {
    state.row!.status = status;
    if (status === 'draft') expect((await get()).status).toBe(409);
    expect((await get('?mode=previous')).status).toBe(409);
    expect((await get('?mode=draft')).status).toBe(409);
    expect(state.download).not.toHaveBeenCalled();
    expect(state.draft).not.toHaveBeenCalled();
  });
});


it('baixa somente o Word anterior deste relatório e desta geração', async () => {
  state.archive = { payload: { path: 'r1/working/previous.docx', nextGeneration: 'g2' } };
  const response = await get('?mode=previous');
  expect(response.headers.get('X-Word-Kind')).toBe('previous');
  expect(await response.text()).toBe('r1/working/previous.docx');
  expect(state.filters).toContainEqual(['report_id', 'r1']);
  expect(state.filters).toContainEqual(['action', 'word_version_archived']);
  state.archive = { payload: { path: 'r2/working/other.docx', nextGeneration: 'g2' } };
  expect((await get('?mode=previous')).status).toBe(409);
  state.archive = { payload: { path: 'r1/working/another.docx', nextGeneration: 'g3' } };
  expect((await get('?mode=previous')).status).toBe(409);
  expect(state.download).toHaveBeenCalledTimes(1);
});
