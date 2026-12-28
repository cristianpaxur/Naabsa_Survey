import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { callLLM, parseJsonFromText, getAiProvider, getAiModel } from './llm';

type AuditCall = { reportId: string | null; payload: Record<string, unknown> };
const fakeFetch = (ok: boolean, body: unknown): typeof fetch =>
  (async () =>
    ({ ok, status: ok ? 200 : 500, json: async () => body }) as unknown as Response) as unknown as typeof fetch;

function clearEnv() {
  delete process.env['AI_ENABLED'];
  delete process.env['AI_PROVIDER'];
  delete process.env['AI_MODEL'];
  delete process.env['ANTHROPIC_MODEL'];
  delete process.env['ANTHROPIC_API_KEY'];
  delete process.env['OPENAI_API_KEY'];
}

describe('callLLM — multi-provedor (010/T-006, CA-006)', () => {
  const content = [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'Zm90bw==' } }] as const;
  beforeEach(() => { clearEnv(); process.env.AI_ENABLED = 'true'; });
  afterEach(clearEnv);

  it.each(['ai_review', 'document_layout_review', 'other'])('bloqueia %s antes da rede mesmo com imagem e chave', async (purpose) => {
    process.env.ANTHROPIC_API_KEY = 'synthetic';
    const fetchFn = vi.fn();
    await callLLM({ purpose: purpose as 'photo_classify', reportId: 'r1', content: [...content] }, { fetchFn, audit: vi.fn() });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('não envia texto isolado, nem fotos com a opção desligada', async () => {
    process.env.OPENAI_API_KEY = 'synthetic';
    process.env.AI_PROVIDER = 'openai';
    const deps = { fetchFn: vi.fn(), audit: vi.fn() };
    await callLLM({ purpose: 'photo_classify', reportId: 'r1', content: [{ type: 'text', text: 'dados' }] }, deps);
    process.env.AI_ENABLED = 'false';
    await callLLM({ purpose: 'photo_classify', reportId: 'r1', content: [...content] }, deps);
    expect(deps.fetchFn).not.toHaveBeenCalled();
  });

  it('anthropic (default): parseia content[] e audita ai_call com provider=anthropic', async () => {
    process.env['ANTHROPIC_API_KEY'] = 'k';
    const audits: AuditCall[] = [];
    const text = await callLLM(
      { purpose: 'photo_classify', reportId: 'r1', content: [...content] },
      {
        fetchFn: fakeFetch(true, { content: [{ type: 'text', text: 'resp-anthropic' }] }),
        audit: async (reportId, payload) => { audits.push({ reportId, payload }); },
        now: () => 0,
      },
    );
    expect(text).toBe('resp-anthropic');
    expect(audits[0]!.payload['provider']).toBe('anthropic');
    expect(audits[0]!.payload['ok']).toBe(true);
  });

  it('openai: parseia choices[] e audita ai_call com provider=openai', async () => {
    process.env['AI_PROVIDER'] = 'openai';
    process.env['OPENAI_API_KEY'] = 'k';
    const audits: AuditCall[] = [];
    const text = await callLLM(
      { purpose: 'photo_classify', reportId: 'r2', content: [...content] },
      {
        fetchFn: fakeFetch(true, { choices: [{ message: { content: 'resp-openai' } }] }),
        audit: async (reportId, payload) => { audits.push({ reportId, payload }); },
      },
    );
    expect(text).toBe('resp-openai');
    expect(audits[0]!.payload['provider']).toBe('openai');
  });

  it('falha HTTP: null mas AINDA audita ai_call (ok:false)', async () => {
    process.env['ANTHROPIC_API_KEY'] = 'k';
    const audits: AuditCall[] = [];
    const text = await callLLM(
      { purpose: 'photo_classify', reportId: null, content: [...content] },
      { fetchFn: fakeFetch(false, {}), audit: async (reportId, payload) => { audits.push({ reportId, payload }); } },
    );
    expect(text).toBeNull();
    expect(audits[0]!.payload['ok']).toBe(false);
    expect(audits[0]!.payload['error']).toBeTruthy();
  });

  it('sem chave não tenta nem registra chamada ao provedor', async () => {
    process.env['AI_PROVIDER'] = 'openai'; // sem OPENAI_API_KEY
    const audits: AuditCall[] = [];
    const text = await callLLM(
      { purpose: 'photo_classify', reportId: null, content: [...content] },
      { audit: async (reportId, payload) => { audits.push({ reportId, payload }); } },
    );
    expect(text).toBeNull();
    expect(audits).toEqual([]);
  });

  it('GPT-5.5 envia max_completion_tokens e esforço compatível, sem max_tokens', async () => {
    process.env.AI_PROVIDER = 'openai'; process.env.OPENAI_API_KEY = 'synthetic'; process.env.AI_MODEL = 'gpt-5.5';
    let body: Record<string, unknown> = {};
    await callLLM({ purpose: 'photo_classify', reportId: null, content: [...content], maxTokens: 2048 }, {
      fetchFn: (async (_url, init) => { body = JSON.parse(String(init?.body)); return { ok: true, json: async () => ({ choices: [{ message: { content: '[]' } }] }) } as Response; }),
      audit: async () => {},
    });
    expect(body).toMatchObject({ model: 'gpt-5.5', max_completion_tokens: 2048, reasoning_effort: 'none' });
    expect(body).not.toHaveProperty('max_tokens');
  });

  it('resposta vazia é falha, e erros de rede não vazam conteúdo na auditoria', async () => {
    process.env.ANTHROPIC_API_KEY = 'synthetic';
    const payloads: Record<string, unknown>[] = [];
    const audit = async (_id: string | null, payload: Record<string, unknown>) => { payloads.push(payload); };
    expect(await callLLM({ purpose: 'photo_classify', reportId: null, content: [...content] }, { fetchFn: fakeFetch(true, { content: [] }), audit })).toBeNull();
    expect(payloads[0]).toMatchObject({ ok: false, error: 'empty_response' });
    await callLLM({ purpose: 'photo_classify', reportId: null, content: [...content] }, { fetchFn: async () => { throw new Error('secret-url-and-key'); }, audit });
    expect(payloads[1]).toMatchObject({ ok: false, error: 'request_failed' });
    expect(JSON.stringify(payloads)).not.toContain('secret-url-and-key');
  });
});

describe('getAiProvider / getAiModel', () => {
  beforeEach(clearEnv);
  afterEach(clearEnv);

  it('default anthropic + modelo default', () => {
    expect(getAiProvider()).toBe('anthropic');
    expect(getAiModel()).toBe('claude-sonnet-4-6');
  });
  it('openai → modelo default gpt-4o; AI_MODEL sobrepõe', () => {
    process.env['AI_PROVIDER'] = 'openai';
    expect(getAiProvider()).toBe('openai');
    expect(getAiModel()).toBe('gpt-4o');
    process.env['AI_MODEL'] = 'gpt-4.1';
    expect(getAiModel()).toBe('gpt-4.1');
  });
});

describe('parseJsonFromText', () => {
  it('cerca ```json / cru com texto ao redor / array / malformado', () => {
    expect(parseJsonFromText('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonFromText('blá {"b":2} fim')).toEqual({ b: 2 });
    expect(parseJsonFromText('[1,2]')).toEqual([1, 2]);
    expect(parseJsonFromText('nada')).toBeNull();
    expect(parseJsonFromText(null)).toBeNull();
  });
});
