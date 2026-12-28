import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createServiceClient } from '@/lib/supabase/service';
vi.mock('server-only', () => ({}));
import { approve, beginSavedPreview, getDownloadUrl, generatePreview, readReportPdf, beginDocumentSave, confirmDocumentSave, getEditorUrl, getPdfStatus, reopenDocumentEditor, retryBuildWorkingDocx, retryGeneratePdf } from './editor';

const memory = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(), row: {} as Record<string, unknown>, events: [] as { action: string; payload: unknown }[],
  beforeUpdate: undefined as (() => void) | undefined,
  beforeRead: undefined as (() => void) | undefined,
}));
const enqueuePreview = vi.hoisted(() => vi.fn());
const enqueuePdf = vi.hoisted(() => vi.fn());
const enqueueBuild = vi.hoisted(() => vi.fn());
vi.mock('@/lib/queue', () => ({ enqueueGeneratePdf: enqueuePdf, enqueueBuildWorkingDocx: enqueueBuild, enqueuePreviewPdf: enqueuePreview }));
vi.mock('@naabsa/core/docx-toc', () => ({
  enableDynamicToc: (body: Buffer) => body.toString() === 'LEGACY EDITED DOCX'
    ? Buffer.from('EDITED DOCX WITH PAGE FIELDS') : body,
}));
vi.mock('@naabsa/core/docx-page-numbering', () => ({ numberPagesAfterContents: (body: Buffer) => body }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));
vi.mock('@/lib/wopi/token', () => ({ signToken: () => 'token', WOPI_TOKEN_TTL_SECONDS: 10 * 60 * 60 }));
const discovery = vi.hoisted(() => vi.fn(async () => 'https://office.test/edit?'));
vi.mock('@/lib/wopi/discovery', () => ({ getEditorUrlSrc: discovery }));
vi.mock('@/lib/audit', () => ({ audit: async (_client: unknown, event: { action: string; payload: unknown }) => { memory.events.unshift(event); } }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  from: (table: string) => {
    const filters: [string, unknown][] = [];
    let patch: Record<string, unknown> | undefined;
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      is: (key: string, value: unknown) => { filters.push([key, value]); return query; }, in: () => query, order: () => query, limit: () => query,
      maybeSingle: async () => { memory.beforeRead?.(); return { data: { ...memory.row }, error: null }; },
      update: (value: Record<string, unknown>) => { patch = value; return query; },
      then: (resolve: (value: unknown) => unknown) => {
        if (table === 'audit_log') return Promise.resolve(resolve({ data: memory.events }));
        memory.beforeUpdate?.();
        const matches = filters.every(([key, value]) => memory.row[key] === value);
        if (matches && patch) Object.assign(memory.row, patch);
        return Promise.resolve(resolve({ error: null, count: matches ? 1 : 0 }));
      },
    };
    return query;
  },
}) }));

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('WOPI_TOKEN_SECRET', 'test-editor-secret');
  memory.events = []; memory.beforeUpdate = undefined; memory.beforeRead = undefined;
  memory.objects.clear();
  memory.objects.set('r1/working/one.docx', Buffer.from('CURRENT DOCX'));
  vi.mocked(createServiceClient).mockReturnValue({ storage: { from: () => ({
    list: async (path: string) => ({
      data: [...memory.objects.keys()].filter(p => p.startsWith(path + '/')).map(p => ({name: p.slice(path.length + 1)})),
    }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: 'test://' + path } }),
    download: async (path: string) => ({ data: memory.objects.has(path) ? new Blob([new Uint8Array(memory.objects.get(path)!)]) : null, error: null }),
    upload: async (path: string, body: Buffer) => { memory.objects.set(path, body); return { error: null }; },
  }) } } as unknown as ReturnType<typeof createServiceClient>);
  memory.row = { id: 'r1', status: 'editing', deleted_at: null, working_docx_path: 'r1/working/one.docx',
    wopi_lock: null, wopi_lock_expires_at: null, working_docx_revision: 1, working_docx_generation: 'g1', approved_docx_revision: null, pdf_paths: [] };
  enqueuePreview.mockResolvedValue('job-preview'); enqueuePdf.mockResolvedValue('job-pdf'); enqueueBuild.mockResolvedValue('job-build');
});
async function save(): Promise<string> {
  const request = await beginDocumentSave('r1');
  if (!('token' in request)) throw new Error('begin failed');
  memory.row.working_docx_revision = 2;
  memory.row.working_docx_path = 'r1/working/saved.docx';
  const result = await confirmDocumentSave('r1', request.token);
  if (!('receipt' in result)) throw new Error('confirm failed');
  return result.receipt;
}

describe('aprovação da versão salva e recuperação de filas', () => {
  it('informa ao Collabora a expiração futura do token WOPI', async () => {
    const result = await getEditorUrl('r1');
    if (!('url' in result)) throw new Error('editor URL ausente');
    const ttl = Number(new URL(result.url).searchParams.get('access_token_ttl'));
    expect(ttl).toBeGreaterThan(Date.now() + 9 * 60 * 60 * 1000);
  });
  it('servidor rejeita aprovação sem recibo e sem novo PutFile confirmado', async () => {
    expect(await approve('r1')).toHaveProperty('error');
    const request = await beginDocumentSave('r1');
    vi.useFakeTimers();
    const confirmation = confirmDocumentSave('r1', 'token' in request ? request.token : '');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await confirmation).toHaveProperty('error');
    vi.useRealTimers();
    expect(enqueuePdf).not.toHaveBeenCalled();
    expect(memory.row.status).toBe('editing');
  });
  it('aprova a revisão persistida e aponta snapshot para o mesmo objeto imutável', async () => {
    const receipt = await save();
    expect(await approve('r1', receipt)).toEqual({ ok: true });
    expect(memory.row).toMatchObject({ status: 'approved', approved_docx_path: 'r1/working/saved.docx', approved_docx_revision: 2 });
    expect(enqueuePdf).toHaveBeenCalledWith({ reportId: 'r1', approvedRevision: 2 });
  });
  it('não confirma como salvamento uma montagem nova de outra geração', async () => {
    const request = await beginDocumentSave('r1');
    if (!('token' in request)) throw new Error('begin failed');
    memory.row.working_docx_revision = 3;
    memory.row.working_docx_path = 'r1/working/rebuilt.docx';
    memory.row.working_docx_generation = 'g2';
    expect(await confirmDocumentSave('r1', request.token)).toHaveProperty('error');
  });
  it('documento sem modificações confirma a versão existente; mudança concorrente invalida', async () => {
    const request = await beginDocumentSave('r1');
    if (!('token' in request)) throw new Error('begin failed');
    expect(await confirmDocumentSave('r1', request.token, 'unmodified')).toHaveProperty('receipt');
    memory.row.working_docx_revision = 2;
    expect(await confirmDocumentSave('r1', request.token, 'unmodified')).toHaveProperty('error');
  });
  it('aguarda o PutFile terminar depois do Action_Save_Resp', async () => {
    const request = await beginDocumentSave('r1');
    if (!('token' in request)) throw new Error('begin failed');
    let reads = 0;
    memory.beforeRead = () => {
      reads += 1;
      if (reads === 2) {
        memory.row.working_docx_revision = 2;
        memory.row.working_docx_path = 'r1/working/delayed.docx';
      }
    };
    expect(await confirmDocumentSave('r1', request.token)).toHaveProperty('receipt');
    expect(reads).toBeGreaterThanOrEqual(2);
  });
  it('CAS rejeita edição concorrente à aprovação', async () => {
    const receipt = await save();
    memory.beforeUpdate = () => { memory.row.working_docx_revision = 3; memory.row.working_docx_path = 'r1/new.docx'; };
    expect(await approve('r1', receipt)).toHaveProperty('error');
    expect(memory.row.status).toBe('editing');
    expect(enqueuePdf).not.toHaveBeenCalled();
  });
  it('enqueue falho mantém aprovado, expõe falha e retry gera somente a revisão congelada', async () => {
    const receipt = await save();
    enqueuePdf.mockRejectedValueOnce(new Error('fila offline'));
    expect(await approve('r1', receipt)).toMatchObject({ approved: true });
    expect(await getPdfStatus('r1')).toMatchObject({
      status: 'approved',
      failed: true,
      failReason: 'Não foi possível iniciar o processamento. Tente novamente.',
    });
    expect(await retryGeneratePdf('r1')).toEqual({ ok: true });
    expect(enqueuePdf).toHaveBeenLastCalledWith({ reportId: 'r1', approvedRevision: 2 });
    expect(await getPdfStatus('r1')).toMatchObject({ failed: false });
  });
  it('relatório aprovado sem registro de job oferece recuperação', async () => {
    memory.row.status = 'approved';
    expect(await getPdfStatus('r1')).toMatchObject({ failed: true });
  });
  it('não anuncia geração ou montagem se a fila não devolver um trabalho', async () => {
    const receipt = await save();
    enqueuePdf.mockResolvedValue(null);
    expect(await approve('r1', receipt)).toMatchObject({ approved: true, error: expect.any(String) });
    expect(await getPdfStatus('r1')).toMatchObject({ failed: true });
    expect(await retryGeneratePdf('r1')).toHaveProperty('error');
    memory.row.status = 'editing';
    memory.row.working_docx_path = null;
    enqueueBuild.mockResolvedValue(null);
    expect(await retryBuildWorkingDocx('r1')).toHaveProperty('error');
  });
  it('retry de montagem preserva documento válido e não envia outro build', async () => {
    expect(await retryBuildWorkingDocx('r1')).toEqual({ ok: true });
    expect(enqueueBuild).not.toHaveBeenCalled();
  });
  it('falha antes do job build aparece no editor; retry usa geração atual', async () => {
    memory.row.working_docx_path = null;
    enqueueBuild.mockRejectedValueOnce(new Error('fila offline'));
    expect(await retryBuildWorkingDocx('r1')).toHaveProperty('error');
    expect(await getEditorUrl('r1')).toMatchObject({ canRetry: true });
    expect(await retryBuildWorkingDocx('r1')).toEqual({ ok: true });
    expect(enqueueBuild).toHaveBeenLastCalledWith({ reportId: 'r1', generation: 'g1' }, { dedupe: false });
    expect(await getEditorUrl('r1')).toEqual({ pending: true });
  });
  it('retry do build orienta a corrigir a conexão sem expor credenciais', async () => {
    memory.row.working_docx_path = null;
    enqueueBuild.mockRejectedValueOnce(new Error('(ENOTFOUND) tenant/user postgres.gwxgqsqzaljuankvvubz not found'));
    expect(await retryBuildWorkingDocx('r1')).toEqual({
      error: 'A fila está indisponível. Verifique a conexão DATABASE_URL do web e do worker.',
    });
    const event = memory.events.at(0);
    if (!event) throw new Error('Evento de falha ausente.');
    expect(event).toMatchObject({
      action: 'working_docx_enqueue_failed',
      payload: { code: 'QUEUE_DATABASE_UNAVAILABLE' },
    });
    expect(event.payload).not.toMatchObject({ message: expect.stringContaining('postgres.gwx') });
  });
  it('reabertura explícita libera lock órfão somente durante edição', async () => {
    memory.row.wopi_lock = 'lock-antigo';
    memory.row.wopi_lock_expires_at = '2099-01-01T00:00:00.000Z';
    expect(await reopenDocumentEditor('r1')).toEqual({ ok: true });
    expect(memory.row).toMatchObject({ wopi_lock: null, wopi_lock_expires_at: null });
    expect(memory.events[0]).toMatchObject({ action: 'wopi_lock_released' });

    memory.row.status = 'approved';
    memory.row.wopi_lock = 'lock-ativo';
    expect(await reopenDocumentEditor('r1')).toHaveProperty('error');
    expect(memory.row.wopi_lock).toBe('lock-ativo');
  });
});

describe('sumário de documentos já editados', () => {
  it('publica uma revisão com referências antes de abrir o Word antigo, conservando o original', async () => {
    memory.objects.set('r1/working/one.docx', Buffer.from('LEGACY EDITED DOCX'));
    expect(await getEditorUrl('r1')).toHaveProperty('url');
    expect(memory.row.working_docx_revision).toBe(2);
    expect(memory.objects.get(memory.row.working_docx_path as string)?.toString()).toBe('EDITED DOCX WITH PAGE FIELDS');
    expect(memory.objects.get('r1/working/one.docx')?.toString()).toBe('LEGACY EDITED DOCX');
  });
  it.each(['approved', 'generated'])('não altera um documento %s', async (status) => {
    memory.row.status = status;
    memory.objects.set('r1/working/one.docx', Buffer.from('LEGACY EDITED DOCX'));
    expect(await getEditorUrl('r1')).toHaveProperty('url');
    expect(memory.row.working_docx_revision).toBe(1);
    expect(memory.objects.size).toBe(1);
  });
  it('não substitui o documento de uma sessão ativa', async () => {
    memory.row.wopi_lock = 'active';
    memory.row.wopi_lock_expires_at = new Date(Date.now() + 60_000).toISOString();
    memory.objects.set('r1/working/one.docx', Buffer.from('LEGACY EDITED DOCX'));
    expect(await getEditorUrl('r1')).toHaveProperty('url');
    expect(memory.row.working_docx_revision).toBe(1);
    expect(memory.objects.size).toBe(1);
  });
  it('uma gravação concorrente vence a atualização do sumário', async () => {
    memory.objects.set('r1/working/one.docx', Buffer.from('LEGACY EDITED DOCX'));
    memory.beforeUpdate = () => {
      memory.row.working_docx_revision = 2;
      memory.row.working_docx_path = 'r1/working/concurrent.docx';
    };
    expect(await getEditorUrl('r1')).toHaveProperty('error');
    expect(memory.row.working_docx_path).toBe('r1/working/concurrent.docx');
  });
  it('um lock adquirido durante a atualização impede trocar a revisão', async () => {
    memory.objects.set('r1/working/one.docx', Buffer.from('LEGACY EDITED DOCX'));
    memory.beforeUpdate = () => {
      memory.row.wopi_lock = 'new-session';
      memory.row.wopi_lock_expires_at = new Date(Date.now() + 60_000).toISOString();
    };
    expect(await getEditorUrl('r1')).toHaveProperty('error');
    expect(memory.row.working_docx_revision).toBe(1);
  });
});

it('recusa um documento de outro relatório antes de preparar o índice ou salvar', async () => {
  memory.row.working_docx_path = 'r2/working/outro.docx';
  expect(await getEditorUrl('r1')).toHaveProperty('error');
  expect(await beginDocumentSave('r1')).toHaveProperty('error');
  expect(await beginSavedPreview('r1')).toHaveProperty('error');
});

it('oferece a versão salva quando o serviço do editor não responde', async () => {
  discovery.mockRejectedValueOnce(new Error('connection reset'));
  const result = await getEditorUrl('r1');
  expect(result).toMatchObject({ error: expect.stringMatching(/Word salvo/), hasSavedWord: true });
  expect(memory.row.working_docx_path).toBe('r1/working/one.docx');
});


describe('prévia da revisão persistida', () => {
  const file = `r1/previews/r1-${'a'.repeat(64)}.pdf`;
  const validPdf = Buffer.from('%PDF-1.7\nprévia atual\n%%EOF');
  it('não emite recibo se a prévia estiver truncada, inacessível ou com conteúdo divergente', async () => {
    const result = await beginSavedPreview('r1');
    if ('error' in result) throw new Error(result.error);
    for (const bytes of [Buffer.from('html de erro'), Buffer.from('%PDF-1.7\ninterrompido')]) {
      memory.objects.set(file, bytes);
      expect(await readReportPdf('r1', result.receipt)).toHaveProperty('error');
    }
    expect(await approve('r1', result.receipt)).toHaveProperty('error');
    expect(memory.row.status).toBe('editing');
  });
  it('a leitura sem recibo só exibe a cópia final autenticada', async () => {
    expect(await readReportPdf('r1')).toHaveProperty('error');
    memory.row.status = 'generated';
    memory.row.pdf_paths = ['r1/final-v1-r3.pdf'];
    memory.objects.set('r1/final-v1-r3.pdf', validPdf);
    const result = await readReportPdf('r1');
    if (!('pdf' in result)) throw new Error('PDF não recebido');
    expect(await result.pdf.text()).toBe(validPdf.toString());
    expect(result.receipt).toBeUndefined();
  });
  it('com editor fora do ar exige a prévia certa e uma nova ação explícita para aprovar', async () => {
    const result = await beginSavedPreview('r1');
    if ('error' in result) throw new Error(result.error);
    expect(await approve('r1', result.receipt)).toHaveProperty('error');
    expect(await generatePreview('r1', result.receipt)).toEqual({ ok: true });
    expect(enqueuePreview).toHaveBeenCalledWith({ reportId: 'r1', revision: 1 });
    memory.objects.set('r1/preview.pdf', Buffer.from('antigo'));
    memory.objects.set(file.replace('r1-', 'r11-'), Buffer.from('outra revisão'));
    expect(await readReportPdf('r1', result.receipt)).toEqual({ pending: true });
    memory.objects.set(file, validPdf);
    const ready = await readReportPdf('r1', result.receipt);
    if (!('pdf' in ready)) throw new Error('prévia não recebida');
    expect(await ready.pdf.text()).toBe(validPdf.toString());
    expect(memory.row.status).toBe('editing');
    expect(await approve('r1', ready.receipt)).toEqual({ ok: true });
    expect(memory.row.approved_docx_path).toBe('r1/working/one.docx');
  });
  it('não usa a cópia salva se uma sessão ativa está editando', async () => {
    memory.row.wopi_lock = 'em uso';
    memory.row.wopi_lock_expires_at = '2099-01-01T00:00:00Z';
    expect(await beginSavedPreview('r1')).toHaveProperty('error');
  });
  it('um lock adquirido entre a prévia e a confirmação impede aprovar a cópia salva', async () => {
    const start = await beginSavedPreview('r1');
    if ('error' in start) throw new Error(start.error);
    memory.objects.set(file, validPdf);
    const ready = await readReportPdf('r1', start.receipt);
    if (!('pdf' in ready)) throw new Error('prévia não recebida');
    memory.beforeUpdate = () => { memory.row.wopi_lock = 'nova sessão'; };
    expect(await approve('r1', ready.receipt)).toHaveProperty('error');
    expect(memory.row.status).toBe('editing');
  });
  it('não converte, assina ou aprova a prévia se o documento mudar', async () => {
    const proof = await save();
    memory.row.working_docx_revision = 3;
    expect(await generatePreview('r1', proof)).toHaveProperty('error');
    expect(await readReportPdf('r1', proof)).toHaveProperty('error');
    expect(enqueuePreview).not.toHaveBeenCalled();
    memory.row.working_docx_revision = 2;
    memory.row.deleted_at = '2026-01-01';
    expect(await approve('r1', proof)).toHaveProperty('error');
  });
});


it('depois da retenção mantém o PDF final do relatório e recusa caminhos divergentes', async () => {
  memory.row.status = 'purged';
  memory.row.pdf_paths = ['r1/final-v1-r4.pdf'];
  expect(await getDownloadUrl('r1')).toEqual({ url: 'test://r1/final-v1-r4.pdf' });
  memory.row.pdf_paths = ['r2/final-v1-r4.pdf'];
  expect(await getDownloadUrl('r1')).toHaveProperty('error');
  memory.row.pdf_paths = ['r1/preview.pdf'];
  expect(await getDownloadUrl('r1')).toHaveProperty('error');
});
