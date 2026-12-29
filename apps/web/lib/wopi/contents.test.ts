import PizZip from 'pizzip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../app/api/wopi/files/[id]/contents/route';
import type { NextRequest } from 'next/server';
import { preserveBqsFonts } from '@naabsa/core/docx-fonts';

vi.mock('@naabsa/core/docx-fonts', () => ({
  preserveBqsFonts: vi.fn((body: Buffer) => body),
}));

const state = vi.hoisted(() => ({
  report: {} as Record<string, unknown>,
  objects: new Map<string, Buffer>(),
  afterUpload: undefined as (() => void) | undefined,
  dbError: false,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/wopi/host', () => ({
  BUCKET: 'reports',
  canPutFile: (r: { status: string }) => r.status === 'editing',
  currentLock: () => 'lock',
  authWopi: async () => ({
    ok: true,
    claims: { canWrite: true },
    report: { ...state.report },
    svc: {
      storage: {
        from: () => ({
          download: async (path: string) => ({
            data: state.objects.has(path)
              ? new Blob([new Uint8Array(state.objects.get(path)!)])
              : null,
            error: null,
          }),
          upload: async (
            path: string,
            bytes: Buffer,
            options: { upsert: boolean },
          ) => {
            expect(options.upsert).toBe(false);
            state.objects.set(path, bytes);
            state.afterUpload?.();
            return { error: null };
          },
        }),
      },
      from: () => ({
        update: (patch: Record<string, unknown>) => {
          const filters: [string, unknown][] = [];
          const query = {
            eq: (key: string, value: unknown) => {
              filters.push([key, value]);
              return query;
            },
            then: (resolve: (value: unknown) => unknown) => {
              if (state.dbError)
                return Promise.resolve(
                  resolve({ error: { message: 'offline' }, count: null }),
                );
              const matches = filters.every(
                ([key, value]) => state.report[key] === value,
              );
              if (matches) Object.assign(state.report, patch);
              return Promise.resolve(
                resolve({ error: null, count: matches ? 1 : 0 }),
              );
            },
          };
          return query;
        },
      }),
    },
  }),
}));
function request(body: BodyInit = 'LAST MANUAL EDIT', exit = false): NextRequest {
  return new Request('https://app.test/wopi', {
    method: 'POST',
    headers: { 'x-wopi-lock': 'lock', 'x-cool-wopi-isexitsave': String(exit) },
    body,
  }) as NextRequest;
}
beforeEach(() => {
  vi.mocked(preserveBqsFonts)
    .mockReset()
    .mockImplementation((body) => body);
  state.report = {
    id: 'r1',
    status: 'editing',
    working_docx_path: 'r1/working/original.docx',
    working_docx_revision: 5,
  };
  state.objects.clear();
  state.objects.set('r1/working/original.docx', Buffer.from('ORIGINAL'));
  state.afterUpload = undefined;
  state.dbError = false;
});
describe('WOPI PutFile publica somente após CAS confirmado', () => {
  it('reaplica a folga da capa na gravação nativa sem perder edições ou gerar outra revisão ao fechar', async () => {
    const zip = new PizZip();
    const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
    zip.file('word/document.xml', '<w:document xmlns:w="w" xmlns:wp="wp" xmlns:a="a"><w:body>' +
      p('Survey Report') + '<w:p><w:bookmarkStart w:name="msc_cover"/><w:r><w:drawing>' +
      '<wp:inline><wp:extent cx="5759880" cy="4319905"/><a:blip/></wp:inline></w:drawing></w:r></w:p>' +
      p('PERSON / COMPANIES CONTACTED') + '<w:tbl><w:tr><w:tc>' + p('Texto preservado') +
      '</w:tc></w:tr></w:tbl>' + p('Contents') + '</w:body></w:document>');
    const upload = zip.generate({ type: 'nodebuffer' });
    const params = Promise.resolve({ id: 'r1' });
    expect((await POST(request(new Uint8Array(upload)), { params })).status).toBe(200);
    const saved = state.objects.get(state.report.working_docx_path as string)!;
    const xml = new PizZip(saved).file('word/document.xml')!.asText();
    expect(xml).toContain('Texto preservado');
    expect(xml).toContain('cy="3456000"');
    expect((await POST(request(new Uint8Array(upload), true), { params })).status).toBe(200);
    expect(state.report.working_docx_revision).toBe(6);
  });
  it('preserves prior fonts before publishing the edited revision', async () => {
    vi.mocked(preserveBqsFonts).mockImplementation((body, previous) => {
      expect(body.toString()).toBe('LAST MANUAL EDIT');
      expect(previous.toString()).toBe('ORIGINAL');
      return Buffer.from('EDIT WITH ORIGINAL FONTS');
    });
    expect(
      (await POST(request(), { params: Promise.resolve({ id: 'r1' }) })).status,
    ).toBe(200);
    expect(
      state.objects.get(state.report.working_docx_path as string)?.toString(),
    ).toBe('EDIT WITH ORIGINAL FONTS');
  });
  it('does not publish when the prior font source is unavailable', async () => {
    state.objects.clear();
    expect(
      (await POST(request(), { params: Promise.resolve({ id: 'r1' }) })).status,
    ).toBe(503);
    expect(state.report.working_docx_revision).toBe(5);
    expect(state.objects.size).toBe(0);
  });
  it('keeps the prior revision when font preservation fails', async () => {
    vi.mocked(preserveBqsFonts).mockImplementation(() => {
      throw new Error('Invalid package');
    });
    expect(
      (await POST(request(), { params: Promise.resolve({ id: 'r1' }) })).status,
    ).toBe(500);
    expect(state.report.working_docx_revision).toBe(5);
    expect(state.objects.size).toBe(1);
  });
  it.each([
    ['apenas estatísticas no fechamento', true, '', 5],
    ['save explícito precisa de recibo', false, '', 6],
    ['texto alterado', true, 'word/document.xml', 6],
    ['foto alterada', true, 'word/media/img.png', 6],
    ['rodapé alterado', true, 'word/footer1.xml', 6],
    ['anotação removida', true, 'word/comments.xml', 6],
    ['autor alterado', true, 'docProps/core.xml', 6],
  ] as const)('%s', async (_name, exit, changedPart, revision) => {
    const original = new PizZip()
      .file('word/document.xml', 'texto')
      .file('word/media/img.png', 'foto')
      .file('word/footer1.xml', 'rodapé')
      .file('word/comments.xml', 'anotação')
      .file('docProps/core.xml', '<dcterms:modified>2026-12-28T12:45:00Z</dcterms:modified>')
      .file('docProps/app.xml', '<Pages>3</Pages>');
    const path = state.report.working_docx_path as string;
    state.report.working_docx_saved_at = '2026-12-28T12:45:00Z';
    state.objects.set(path, original.generate({ type: 'nodebuffer' }));
    original.file('docProps/core.xml', '<dcterms:modified>2026-12-28T12:45:07Z</dcterms:modified>');
    original.file('docProps/app.xml', '<Pages>6</Pages>');
    if (changedPart === 'word/comments.xml') original.remove(changedPart);
    else if (changedPart) original.file(changedPart, 'alterado');
    const body = new Uint8Array(original.generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
    const response = await POST(request(body, exit), { params: Promise.resolve({ id: 'r1' }) });
    expect(response.status).toBe(200);
    expect(response.headers.get('X-WOPI-ItemVersion')).toBe(String(revision));
    expect(state.report.working_docx_revision).toBe(revision);
    expect(state.objects.size).toBe(revision === 5 ? 1 : 2);
    if (revision === 5) {
      expect(state.report.working_docx_path).toBe(path);
      expect(await response.json()).toEqual({ LastModifiedTime: '2026-12-28T12:45:00Z' });
    }
  });

  it('novo save publica versão e conserva bytes da anterior', async () => {
    const response = await POST(request(), {
      params: Promise.resolve({ id: 'r1' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('X-WOPI-ItemVersion')).toBe('6');
    const payload = (await response.json()) as { LastModifiedTime?: string };
    expect(payload.LastModifiedTime).toBe(state.report.working_docx_saved_at);
    expect(Number.isNaN(Date.parse(payload.LastModifiedTime ?? ''))).toBe(
      false,
    );
    expect(
      state.objects.get(state.report.working_docx_path as string)?.toString(),
    ).toBe('LAST MANUAL EDIT');
    expect(state.objects.get('r1/working/original.docx')?.toString()).toBe(
      'ORIGINAL',
    );
  });
  it('aprovação durante upload congela a versão anterior e rejeita save tardio', async () => {
    state.afterUpload = () => {
      state.report.status = 'approved';
    };
    const response = await POST(request(), {
      params: Promise.resolve({ id: 'r1' }),
    });
    expect(response.status).toBe(409);
    expect(state.report.working_docx_path).toBe('r1/working/original.docx');
    expect(state.objects.get('r1/working/original.docx')?.toString()).toBe(
      'ORIGINAL',
    );
  });
  it('save simultâneo que publicou outra revisão vence sem sobrescrita', async () => {
    state.afterUpload = () => {
      state.report.working_docx_revision = 6;
      state.report.working_docx_path = 'other.docx';
    };
    expect(
      (await POST(request(), { params: Promise.resolve({ id: 'r1' }) })).status,
    ).toBe(409);
    expect(state.report.working_docx_path).toBe('other.docx');
  });
  it('falha banco não retorna sucesso e conserva objeto para commit de resultado ambíguo', async () => {
    state.dbError = true;
    expect(
      (await POST(request(), { params: Promise.resolve({ id: 'r1' }) })).status,
    ).toBe(500);
    expect(state.objects.size).toBe(2);
    expect(state.report.working_docx_revision).toBe(5);
  });
});
