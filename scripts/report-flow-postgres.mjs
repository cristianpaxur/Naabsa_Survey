// Banco descartável exclusivo do teste. Nunca usa a DATABASE_URL da aplicação.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve, dirname } from 'node:path';
import { once } from 'node:events';

export async function startTestQueue(bin, base) {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((done) => probe.close(done));

  const root = await mkdtemp(resolve(base, 'queue-'));
  const data = resolve(root, 'data');
  const passwordFile = resolve(root, 'pw');
  const password = randomBytes(20).toString('hex');
  const run = async (name, ...args) => {
    const tool = spawn(
      resolve(bin, name + (process.platform === 'win32' ? '.exe' : '')),
      args,
      {
        windowsHide: true,
        timeout: 90000,
        cwd: root,
        stdio: 'ignore',
      },
    );
    const [code] = await once(tool, 'exit');
    if (code !== 0)
      throw new Error(`${name} falhou (${code}). Confira ${root}.`);
  };
  const ctl = (...args) => run('pg_ctl', '-D', data, '-w', ...args);
  await writeFile(passwordFile, password + '\n', { mode: 0o600 });
  try {
    await run(
      'initdb',
      '-D',
      data,
      '--encoding=UTF8',
      '--locale=C',
      '--username=flow',
      '--pwfile=' + passwordFile,
      '--auth=scram-sha-256',
    );
  } finally {
    await unlink(passwordFile);
  }
  await ctl(
    '-l',
    resolve(root, 'postgres.log'),
    '-o',
    '-F -h 127.0.0.1 -p ' + port,
    'start',
  );
  return {
    url: `postgresql://flow:${password}@127.0.0.1:${port}/postgres`,
    async stop() {
      await ctl('stop', '-m', 'fast');
      if (dirname(root) === resolve(base))
        await rm(root, {
          recursive: true,
          force: true,
          maxRetries: 6,
          retryDelay: 300,
        });
    },
  };
}
