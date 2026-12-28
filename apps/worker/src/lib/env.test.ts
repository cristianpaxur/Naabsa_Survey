import { afterEach, describe, it, expect, vi } from 'vitest';
import { isAiEnabled } from './llm';
import { environmentProblems, validateEnv } from './env';

const valid = { SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'synthetic', DATABASE_URL: 'postgresql://user:pass@localhost/db' };
describe('configuração do worker', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('sem chave de fotos o worker continua montando documentos em modo manual', () => {
    for (const [key, value] of Object.entries(valid)) vi.stubEnv(key, value);
    vi.stubEnv('AI_ENABLED', 'true');
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', '');
    expect(() => validateEnv()).not.toThrow();
    expect(isAiEnabled()).toBe(false);
  });
  it('IA desligada não exige chave; habilitada exige chave do provedor correto', () => {
    expect(environmentProblems(valid)).toEqual([]);
    expect(environmentProblems({ ...valid, AI_ENABLED: 'true', AI_PROVIDER: 'openai', ANTHROPIC_API_KEY: 'other' })).toContain('Chave do provedor de IA ausente');
    expect(environmentProblems({ ...valid, AI_ENABLED: 'true', AI_PROVIDER: 'openai', OPENAI_API_KEY: 'synthetic' })).toEqual([]);
  });
  it('rejeita flags e URLs inválidas sem revelar valores', () => {
    const issues = environmentProblems({ ...valid, AI_ENABLED: 'typo', DATABASE_URL: 'sensitive-value' });
    expect(issues).toContain('AI_ENABLED inválida');
    expect(issues).toContain('DATABASE_URL inválida');
    expect(JSON.stringify(issues)).not.toContain('sensitive-value');
  });
});
