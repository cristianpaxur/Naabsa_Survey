import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

// A imagem do web é montada sem `tests/` (.dockerignore). Um arquivo checado
// pelo `next build` que importe de lá derruba o deploy, embora testes, lint e
// typecheck passem aqui (aconteceu com lib/__fixtures__/client-model.ts).
const web = fileURLToPath(new URL('..', import.meta.url));

function buildFiles(): string[] {
  const file = path.join(web, nextConfig.typescript?.tsconfigPath ?? 'tsconfig.json');
  const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(file)).fileNames;
}

describe('build do web sem a pasta tests/', () => {
  it('o next build usa o tsconfig sem testes e fixtures', () => {
    expect(nextConfig.typescript?.tsconfigPath).toBe('tsconfig.build.json');
    const files = buildFiles().map((file) => path.relative(web, file).replaceAll('\\', '/'));
    expect(files).toContain('app/layout.tsx');
    expect(files.filter((file) => /\.test\.tsx?$|__fixtures__\//.test(file))).toEqual([]);
  });

  it('nenhum arquivo checado pelo build importa de tests/', () => {
    const offenders = buildFiles().filter((file) =>
      /(?:\.\.\/)+tests\//.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
