// Teste de aceitação da aplicação compilada com serviços isolados em loopback.
// Execute após pnpm build. Use a planilha do repositório ou uma cópia local como argumento.
// O editor e, por padrão, a fila ficam indisponíveis para verificar a recuperação.
// REPORT_TEST_PG_BIN inicia PostgreSQL descartável, fila, worker e geração real.
// REPORT_TEST_COLLABORA=yes habilita a edição real (implementation/025-homologacao-word).
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, cp, mkdir } from 'node:fs/promises';
import { cases, sample } from './report-flow-samples.mjs';
import sharp from 'sharp';
import { resolve } from 'node:path';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { startTestQueue } from './report-flow-postgres.mjs';
import {
  verifyEditor,
  localGateway,
  seedPhotos,
  servePhotos,
  verifyEditedPdf,
} from './report-flow-collabora.mjs';
const requireWeb = createRequire(resolve('apps/web/package.json'));
const PizZip = requireWeb('pizzip');
const scenario = process.env.REPORT_FLOW_CASE || 'msc';
assert.ok(Object.hasOwn(cases, scenario), 'Cenário de teste desconhecido');
const pgBin = process.env.REPORT_TEST_PG_BIN;
const code = process.env.REPORT_TEST_COLLABORA === 'yes';
if (code) {
  assert.ok(
    pgBin && scenario !== 'bqs-v3',
    'CODE requer uma fila descartável e um dos três modelos atuais.',
  );
}
if (scenario !== 'msc') {
  assert.ok(
    pgBin && !process.argv[2],
    'Cenário exige fila PostgreSQL e amostra do repositório.',
  );
}
const { slug, spec: version } = cases[scenario];
const dest = resolve('tmp/report-flow', code ? scenario + '-wopi' : scenario);
await mkdir(dest, { recursive: true });
const input = process.argv[2] || (await sample(scenario));
const id = '00000000-0000-4000-8000-000000000001';
const spec = JSON.parse(
  await readFile(`tests/fixtures/specs/${slug}.${version}.json`, 'utf8'),
);
const user = {
  id: '00000000-0000-4000-8000-000000000002',
  role: 'authenticated',
  email: 'test@example.test',
  app_metadata: {},
  user_metadata: {},
};
const profile = {
  user_id: user.id,
  display_name: 'Operador de teste',
  status: 'active',
  role: 'operator',
};
const row = {
  id,
  status: 'draft',
  spec_id: 'fixture',
  vessel_name: null,
  report_specs: { spec },
  report_types: { slug },
  created_by: user.id,
  report_type_id: 'type',
  variant: null,
  wopi_lock: null,
  working_docx_path: null,
  working_docx_revision: 0,
  working_docx_generation: 'gen',
  photo_assignment_revision: 0,
  approved_docx_path: null,
  approved_docx_revision: null,
  deleted_at: null,
  data_revision: 1,
  extraction_issues: [],
  operator_overrides: {},
  extracted_data: {},
  operator_number_formats: {},
  pdf_paths: [],
};
const store = new Map(),
  events = [];
const photos = code ? await seedPhotos(row, store, slug) : [];
const mock = createServer(async (req, res) => {
  const { pathname, searchParams: q } = new URL(req.url, 'http://127.0.0.1');
  const json = (body, code = 200) => {
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = code;
    res.end(JSON.stringify(body));
  };
  const list = (data) =>
    json(req.headers.accept?.includes('vnd.pgrst.object') ? data : [data]);
  const bytes = [];
  for await (const v of req) bytes.push(v);
  const data = Buffer.concat(bytes);
  if (pathname === '/auth/v1/user') return json(user);
  if (pathname === '/rest/v1/profiles') return list(profile);
  if (pathname === '/rest/v1/rpc/current_has_role') return json(true);
  if (pathname === '/rest/v1/reports') {
    if (req.method === 'PATCH') {
      const body = JSON.parse(data);
      for (const [k, val] of q)
        if (
          (val.startsWith('eq.') && String(row[k]) !== val.slice(3)) ||
          (val === 'is.null' && row[k] != null)
        ) {
          res.setHeader('Content-Range', '*/0');
          return json([]);
        }
      Object.assign(row, body);
      if ('extracted_data' in body || 'operator_overrides' in body)
        row.data_revision++;
      res.setHeader('Content-Range', '0-0/1');
    }
    return list(row);
  }
  if (pathname === '/rest/v1/report_types')
    return list({ slug, id: 'type', name: slug });
  if (pathname === '/rest/v1/report_specs') return list({ spec });
  if (pathname === '/rest/v1/report_photos')
    return code
      ? servePhotos({ req, res, photos, q, row, data, json })
      : json([]);
  if (pathname === '/rest/v1/worker_heartbeats') return json({});
  if (pathname === '/rest/v1/audit_log') {
    if (req.method === 'POST') {
      events.unshift({
        created_at: new Date().toISOString(),
        ...JSON.parse(data),
      });
      return json({});
    }
    return json(
      events.filter(
        (e) =>
          (!q.get('action') || q.get('action').includes(e.action)) &&
          (!q.get('payload->>nextGeneration') ||
            q.get('payload->>nextGeneration') ===
              'eq.' + e.payload?.nextGeneration),
      ),
    );
  }
  if (pathname === '/storage/v1/bucket') return json({ name: 'reports' });
  if (pathname === '/storage/v1/object/list/reports') {
    const { prefix, search = '' } = JSON.parse(data);
    return json(
      Array.from(store.keys())
        .filter((key) => key.startsWith(prefix + '/') && key.includes(search))
        .map((key) => ({
          name: key.slice(prefix.length + 1),
          metadata: { size: store.get(key).length },
        })),
    );
  }
  if (pathname.startsWith('/storage/v1/object/sign/reports/')) {
    const key = pathname.slice('/storage/v1/object/sign/reports/'.length);
    if (!store.has(key)) return json({ error: 'missing' }, 404);
    if (req.method === 'POST') {
      return json({
        signedURL: '/object/sign/reports/' + key + '?token=local',
      });
    }
    res.setHeader('Content-Type', 'application/pdf');
    if (q.has('download')) {
      res.setHeader('Content-Disposition', 'attachment; filename="final.pdf"');
    }
    res.end(store.get(key));
    return;
  }
  if (pathname.startsWith('/storage/v1/object/')) {
    const key = pathname.replace(
      /^\/storage\/v1\/object\/(?:authenticated\/)?reports\//,
      '',
    );
    if (req.method === 'POST') {
      store.set(key, data);
      return json({ Key: key });
    }
    if (!store.has(key)) return json({ error: 'missing' }, 404);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.end(store.get(key));
    return;
  }
  console.log('unexpected', req.method, pathname);
  json({ error: 'missing route' }, 404);
});
mock.listen(0, '127.0.0.1');
await once(mock, 'listening');
const local = 'http://127.0.0.1:' + mock.address().port;
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const appPort = String(probe.address().port);
await new Promise((resolve) => probe.close(resolve));
const gateway = code ? await localGateway(appPort) : null;
const app = gateway?.origin ?? 'http://127.0.0.1:' + appPort;
const standalone = process.env.USE_STANDALONE === 'yes';
const appRoot = resolve('apps/web');
const cwd = standalone
  ? resolve(
      process.env.REPORT_STANDALONE_ROOT || 'apps/web/.next/standalone',
      'apps/web',
    )
  : appRoot;
if (standalone) {
  await cp(resolve(appRoot, '.next/static'), resolve(cwd, '.next/static'), {
    recursive: true,
  });
  await cp(resolve(appRoot, 'public'), resolve(cwd, 'public'), {
    recursive: true,
  });
}
const queue = pgBin ? await startTestQueue(pgBin, dest) : null;
const env = {
  ...process.env,
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  PORT: appPort,
  HOSTNAME: '127.0.0.1',
  SUPABASE_URL: local,
  SUPABASE_ANON_KEY: 'local-only',
  SUPABASE_SERVICE_ROLE_KEY: 'local-only',
  DATABASE_URL: queue?.url ?? 'postgres://localhost:1/offline',
  AI_ENABLED: 'false',
  WORKER_SMOKE: '0',
  APP_BASE_URL: app,
  LO_PROFILE_DIR: resolve(dest, 'lo'),
  COLLABORA_URL: code ? 'http://127.0.0.1:13125' : 'http://127.0.0.1:1',
  COLLABORA_CONVERSION_URL: code ? 'http://127.0.0.1:19980' : '',
  WOPI_PUBLIC_URL: app,
  WOPI_TOKEN_SECRET: 'only-for-local-test-never-a-real-server',
};
const proc = spawn(
  process.execPath,
  standalone
    ? ['server.js']
    : [
        requireWeb.resolve('next/dist/bin/next'),
        'start',
        '-H',
        '127.0.0.1',
        '-p',
        appPort,
      ],
  { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
);
let logs = '';
for (const stream of [proc.stdout, proc.stderr])
  stream.on('data', (c) => {
    logs += String(c);
  });
let browser, page, worker;
let workerLogs = '';
try {
  if (queue) {
    worker = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      env,
      cwd: resolve('apps/worker'),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [worker.stdout, worker.stderr])
      stream.on('data', (c) => {
        workerLogs += String(c);
      });
    for (let i = 0; i < 120 && !workerLogs.includes('worker pronto'); i++) {
      if (worker.exitCode != null)
        throw Error('O worker terminou antes de iniciar.');
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(workerLogs.includes('worker pronto'));
    console.log('local PostgreSQL queue and real worker ready');
  }
  for (let i = 0; i < 80 && !logs.includes('Ready in'); i++) {
    if (proc.exitCode != null) throw Error(logs);
    await new Promise((r) => setTimeout(r, 250));
  }
  // O headless shell não inclui o visualizador de PDF do Chromium.
  browser = await chromium.launch({
    headless: true,
    channel: 'chromium',
    args: code
      ? ['--host-resolver-rules=MAP host.docker.internal 127.0.0.1']
      : [],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1490, height: 950 },
    acceptDownloads: true,
  });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const session = {
    user,
    access_token: 'local-only',
    refresh_token: 'local-only',
    expires_at: exp,
    expires_in: 3600,
    token_type: 'bearer',
  };
  await ctx.addCookies([
    {
      name: 'sb-127-auth-token',
      value:
        'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url'),
      url: app,
    },
  ]);
  page = await ctx.newPage();
  page.setDefaultTimeout(14000);
  const clientErrors = [];
  page.on('pageerror', (e) => {
    clientErrors.push(e.message.slice(0, 240));
    console.error('Page error', e.message.slice(0, 240));
  });
  page.on('response', (r) => {
    if (r.status() >= 500)
      clientErrors.push('HTTP ' + r.status() + ' ' + new URL(r.url()).pathname);
    if (r.status() >= 400 && r.status() !== 422)
      console.error('HTTP', r.status(), new URL(r.url()).pathname);
  });
  const go = async (target) => {
    await page.goto(app + '/reports/' + id + '/' + target, {
      waitUntil: 'networkidle',
      timeout: 35000,
    });
    console.log('page', new URL(page.url()).pathname, 'status', row.status);
  };
  await go('review');
  const btn = (name) => page.getByRole('button', { name, exact: true });
  await page.locator('input[type=file]').setInputFiles(input);
  const up = page.waitForResponse((r) => r.url().endsWith('/spreadsheet'));
  await btn('Extrair dados').click();
  const result = await up;
  console.log('upload', result.status());
  assert.equal(result.status(), 200);
  assert.ok(
    !new PizZip(store.get(row.spreadsheet_path)).file('xl/vbaProject.bin'),
  );
  const confirm = btn('Confirmar dados →');
  await confirm.waitFor();
  assert.equal(row.status, 'in_review');
  const draft = btn('Baixar rascunho Word');
  await page.screenshot({ path: dest + '/review.png' });
  const field = (k) => page.locator('#field-' + k + ' input');
  const a = field('captain'),
    b = field('chief_engineer');
  const replace = btn('Substituir planilha');
  const description = await draft.getAttribute('aria-describedby');
  assert.ok(
    description,
    'O botão do rascunho precisa identificar o conteúdo da cópia.',
  );
  const hint = page.locator('[id="' + description + '"]');
  assert.match(await hint.innerText(), /sem fotos/i);
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1490, height: 950 },
  ]) {
    await page.setViewportSize(viewport);
    const [button, details, change] = await Promise.all(
      [draft, hint, replace].map((item) => item.boundingBox()),
    );
    assert.ok(button && details && change);
    assert.ok(
      button.y + button.height <= details.y &&
        details.y + details.height <= change.y,
    );
    assert.ok(button.x >= 0 && button.x + button.width <= viewport.width);
  }
  const dialogFile = page.locator('dialog input[type=file]');
  const submitReplacement = async (file) => {
    await replace.click();
    await dialogFile.setInputFiles(file);
    const response = page.waitForResponse((r) =>
      r.url().endsWith('/spreadsheet'),
    );
    await btn('Substituir e revisar').click();
    return (await response).status();
  };
  // Com fila e planilha fornecida, valide o relatório sem alterar seus campos.
  const preserveSource = Boolean(
    queue && (process.argv[2] || scenario !== 'msc'),
  );
  if (scenario === 'bqs') {
    for (const [name, value] of [
      ['barge_flowmeter_calibration', 'N/A'],
      ['barge_thermometer_calibration', 'N/I'],
    ]) {
      assert.equal(row.extracted_data[name], value);
      const control = field(name);
      await control.evaluate((input) => {
        input.focus();
        input.blur();
      });
      assert.ok(
        (await page.locator('#field-' + name).textContent()).includes(
          'Planilha · ' + value,
        ),
      );
    }
  }
  const priorSource = row.spreadsheet_path;
  if (!preserveSource) {
    await page.locator('.review-pending__links button').first().click();
    assert.ok(
      await page
        .locator('.review-field input:focus,.review-field select:focus')
        .count(),
    );
    await a.fill('Test Captain');
    await b.fill('Test Engineer');
    await b.press('Tab');
    await page.getByText('corrigido', { exact: true }).nth(1).waitFor();
    assert.equal(row.operator_overrides.captain, 'Test Captain');
    assert.equal(row.operator_overrides.chief_engineer, 'Test Engineer');
    const n = field('purifier_temp');
    await n.fill('1.2.3');
    await n.press('Tab');
    await page.getByText('Há edições sem salvar.', { exact: false }).waitFor();
    assert.ok(await confirm.isDisabled());
    await n.fill('0');
    await n.press('Enter');
    await page.getByText('corrigido', { exact: true }).nth(2).waitFor();
    assert.equal(row.operator_overrides.purifier_temp, 0);
    console.log('manual corrections ok', row.data_revision);
    const priorRevision = row.data_revision;
    const invalid = {
      name: 'invalida.xlsx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('inválida'),
    };
    assert.equal(await submitReplacement(invalid), 422);
    await page.locator('dialog [role=alert]').waitFor();
    await btn('Cancelar').click();
    assert.equal(row.spreadsheet_path, priorSource);
    assert.equal(row.data_revision, priorRevision);
    assert.equal(row.operator_overrides.captain, 'Test Captain');
    console.log('invalid replacement kept the edited report');
  }
  function verifyData(text) {
    if (preserveSource) {
      assert.ok(
        row.vessel_name &&
          text.toUpperCase().includes(row.vessel_name.toUpperCase()),
      );
      if (scenario === 'anchorage') {
        assert.match(text, /Inner Anchorage/i);
        assert.doesNotMatch(text, /(from shore|from boat)/i);
      } else if (scenario === 'bqs') {
        assert.match(text, /Calibration date.*: N\/A/);
        assert.match(text, /Number – Not reported \/ Calibration – N\/I/);
        assert.match(text, /Flowmeter readings.*: 0\.00/);
      } else if (scenario === 'bqs-v3') {
        assert.match(text, /Barge inspector opening figures \(mt\):\s*0\.000/i);
        assert.match(text, /Barge inspector closing figures \(mt\):\s*0\.000/i);
        assert.match(text, /Opening difference \(mt\):\s*2,917\.968/i);
        assert.match(text, /Closing difference \(mt\):\s*2,419\.093/i);
      } else if (scenario === 'parties') {
        const warnings = row.extraction_issues.filter(
          (i) => i.field === 'fin_figures_acting_as',
        );
        assert.deepEqual(
          warnings.map((i) => i.cell),
          ['J49', 'J50'],
        );
        assert.doesNotMatch(
          text,
          /(?:Buyer|Terminal).s figures\W+(?:—|0\.000)/i,
        );
      }
      assert.equal(row.operator_overrides, null);
      assert.doesNotMatch(text, /test captain|test engineer/i);
    } else {
      assert.match(text, /test captain/i);
      assert.match(text, /test engineer/i);
    }
  }
  async function download(button, name, kind) {
    const [file, response] = await Promise.all([
      page.waitForEvent('download', { timeout: 35000 }),
      page.waitForResponse((r) => r.url().includes('/word?'), {
        timeout: 35000,
      }),
      button.click(),
    ]);
    console.log(
      'Word',
      kind,
      response.status(),
      response.headers()['x-word-kind'],
    );
    await file.saveAs(dest + '/' + name + '.docx');
    assert.equal(response.headers()['x-word-kind'], kind);
    return readFile(dest + '/' + name + '.docx');
  }
  const doc = await download(draft, 'browser-draft', 'draft');
  const xml = new PizZip(doc)
    .file('word/document.xml')
    .asText()
    .replace(/<[^>]*>/g, '');
  verifyData(xml);
  assert.match(xml, /RASCUNHO/);
  if (await confirm.isDisabled()) {
    console.log(
      'blocking fields',
      row.extraction_issues
        .filter((i) => i.level === 'error')
        .map((i) => i.field),
    );
    throw new Error('Revise os campos obrigatórios da amostra.');
  }
  await confirm.click();
  await page.waitForURL('**/photos');
  await btn('Baixar rascunho Word sem fotos').waitFor();
  console.log('photos accessible');
  await btn('Avançar para edição →').click();
  await page.waitForURL('**/edit');
  assert.equal(row.status, 'editing');
  if (code) {
    await verifyEditor({ slug, row, store, page, dest, btn, events });
  } else {
    await page
      .locator('.ed-recovery')
      .waitFor({ timeout: queue ? 160000 : 14000 });
    await page.screenshot({ path: dest + '/blocked.png' });
  }
  if (queue) {
    assert.ok(row.working_docx_path, 'A montagem do Word falhou.');
    const working = store.get(row.working_docx_path);
    if (!code) {
      const savedDoc = await download(
        btn('Baixar último Word salvo'),
        'worker-saved',
        'saved',
      );
      assert.ok(working.equals(savedDoc));
      const savedText = new PizZip(savedDoc)
        .file('word/document.xml')
        .asText()
        .replace(/<[^>]*>/g, '');
      verifyData(savedText);
      assert.doesNotMatch(savedText, /RASCUNHO/);
      await btn('Conferir Word salvo e gerar PDF').click();
    }
    await page
      .getByText(/PDF disponível para conferência/)
      .waitFor({ timeout: 73000 });
    assert.equal(row.status, 'editing');
    // O CODE ainda pode publicar um PutFile ao fechar o iframe. Simule o
    // tempo de conferência do operador, até que a sessão solte o lock.
    if (code) {
      for (let i = 0; row.wopi_lock && i < 120; i++)
        await new Promise((done) => setTimeout(done, 250));
      assert.ok(!row.wopi_lock, 'A sessão do Collabora não foi encerrada.');
    }
    const previewPath = [...store.keys()].find((k) =>
      k.startsWith(id + '/previews/r' + row.working_docx_revision + '-'),
    );
    assert.ok(
      previewPath,
      'Prévia não corresponde ao Word atual, revisão ' +
        row.working_docx_revision,
    );
    const previewPdf = store.get(previewPath);
    assert.equal(previewPdf.subarray(0, 5).toString(), '%PDF-');
    const [operatorPreview] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Baixar prévia' }).click(),
    ]);
    await operatorPreview.saveAs(dest + '/worker-preview.pdf');
    assert.ok(previewPdf.equals(await readFile(dest + '/worker-preview.pdf')));
    const viewer = page.locator('iframe[title="Preview do relatório"]');
    await viewer.waitFor();
    // Aguarde a página desenhada, não um período sem tráfego do visualizador.
    let visible = false;
    for (let i = 0; i < 20 && !visible; i++) {
      const pixels = await sharp(await viewer.screenshot())
        .resize(320)
        .greyscale()
        .raw()
        .toBuffer();
      const dark = pixels.filter((v) => v < 140).length;
      const white = pixels.filter((v) => v > 235).length;
      visible = dark > pixels.length * 0.01 && white > pixels.length * 0.12;
      if (!visible) await new Promise((done) => setTimeout(done, 350));
    }
    await page.screenshot({ path: dest + '/worker-preview.png' });
    assert.ok(visible, 'O visualizador de PDF permaneceu em branco.');
    if (code)
      assert.ok(
        previewPath.startsWith(
          id + '/previews/r' + row.working_docx_revision + '-',
        ),
        'O encerramento do Collabora invalidou a prévia da revisão confirmada.',
      );
    const toApprove = code ? store.get(row.working_docx_path) : working;
    await btn('Aprovar e gerar PDF').click();
    await btn('Baixar PDF').waitFor({ timeout: 60000 });
    assert.equal(row.status, 'generated');
    assert.equal(row.approved_docx_path, row.working_docx_path);
    const approved = await download(
      btn('Baixar Word'),
      'worker-approved',
      'approved',
    );
    assert.ok(toApprove.equals(approved));
    const [final] = await Promise.all([
      page.waitForEvent('download'),
      btn('Baixar PDF').click(),
    ]);
    await final.saveAs(dest + '/worker-final.pdf');
    assert.ok(previewPdf.equals(await readFile(dest + '/worker-final.pdf')));
    if (code) await verifyEditedPdf(dest + '/worker-final.pdf', approved, slug);
    assert.ok(previewPdf.equals(store.get(row.pdf_paths.at(-1))));
    assert.ok(events.some((e) => e.action === 'working_docx_built'));
    assert.ok(events.some((e) => e.action === 'document_snapshot'));
    assert.ok(events.some((e) => e.action === 'pdf_generated'));
    assert.ok(!events.some((e) => e.action === 'ai_call'));
    console.log(
      'approved Word and final PDF identical to saved Word and real preview',
    );
  } else {
    const fallback = await download(draft, 'browser-failed-editor', 'draft');
    assert.ok(fallback.length > 100000);
    const saved = new PizZip(doc)
      .file('word/manual.txt', 'saved version')
      .generate({ type: 'nodebuffer' });
    const key = id + '/working/test.docx';
    store.set(key, saved);
    row.working_docx_path = key;
    row.working_docx_revision = 3;
    row.wopi_lock = 'test';
    row.wopi_lock_expires_at = new Date(Date.now() + 600000).toISOString();
    await go('edit');
    await page.locator('.ed-recovery').waitFor();
    assert.ok(
      saved.equals(
        await download(
          btn('Baixar último Word salvo'),
          'browser-saved',
          'saved',
        ),
      ),
    );
    const preview = btn('Conferir Word salvo e gerar PDF');
    const back = btn('Voltar à revisão dos dados');
    await back.click();
    await page.getByText(/Há uma sessão de edição ativa/).waitFor();
    assert.equal(row.status, 'editing');
    await preview.click();
    await page.getByText(/Feche o editor antes de conferir/).waitFor();
    assert.equal(row.status, 'editing');
    row.wopi_lock = null;
    await preview.click();
    await page.locator('.ed-preview [role=alert]').waitFor();
    assert.ok(await btn('Aprovar e gerar PDF').isDisabled());
    assert.equal(row.status, 'editing');
    assert.ok(
      saved.equals(
        await download(btn('Baixar Word'), 'saved-offline-preview', 'saved'),
      ),
    );
    console.log('locked and unavailable previews cannot approve');
    // A troca de versão precisa preservar exatamente os bytes anteriores.
    await btn('Voltar ao Word salvo').click();
    await back.click();
    await page.waitForURL('**/review');
    assert.equal(row.status, 'in_review');
    assert.ok(await a.isDisabled());
    assert.equal(await replace.count(), 0);
    await page.screenshot({ path: dest + '/revision.png' });
    assert.ok(
      saved.equals(
        await download(btn('Baixar Word salvo'), 'saved-before', 'saved'),
      ),
    );
    page.once('dialog', (dialog) => dialog.accept());
    await btn('Criar nova versão do Word').click();
    await btn('Baixar Word anterior').waitFor();
    assert.ok(await a.isEnabled());
    assert.equal(row.working_docx_path, null);
    assert.ok(
      saved.equals(
        await download(btn('Baixar Word anterior'), 'previous', 'previous'),
      ),
    );
    assert.equal(await submitReplacement(input), 200);
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.notEqual(row.spreadsheet_path, priorSource);
    assert.equal(row.operator_overrides, null);
    assert.notEqual(await a.inputValue(), 'Test Captain');
    assert.ok(
      saved.equals(
        await download(
          btn('Baixar Word anterior'),
          'previous-after-replacement',
          'previous',
        ),
      ),
    );
    console.log('successfully replaced source and kept archived Word');
    row.status = 'generated';
    row.working_docx_path = id + '/working/latest.docx';
    store.set(row.working_docx_path, doc);
    row.approved_docx_path = key;
    row.approved_docx_revision = 3;
    const print = await ctx.newPage();
    await print.setContent('<p>Verificação local do download de PDF.</p>');
    const pdf = await print.pdf();
    await print.close();
    row.pdf_paths = [id + '/final-v1.pdf', id + '/final-v2-r3.pdf'];
    store.set(row.pdf_paths.at(-1), pdf);
    async function downloadFinalPdf(name) {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        btn('Baixar PDF').click(),
      ]);
      const path = dest + '/' + name + '.pdf';
      await file.saveAs(path);
      assert.ok(pdf.equals(await readFile(path)));
    }
    await go('edit');
    assert.ok(
      saved.equals(
        await download(btn('Baixar Word'), 'browser-approved', 'approved'),
      ),
    );
    await downloadFinalPdf('browser-final');
    row.status = 'purged';
    row.working_docx_path = null;
    row.spreadsheet_path = null;
    await go('history');
    assert.ok(
      saved.equals(
        await download(btn('Baixar Word aprovado'), 'history', 'approved'),
      ),
    );
    await downloadFinalPdf('browser-history');
  }
  assert.deepEqual(clientErrors, []);
  console.log('all browser checks passed');
} catch (err) {
  if (page) {
    await page
      .screenshot({ path: dest + '/browser-error.png' })
      .catch(() => {});
    if (!process.argv[2])
      console.log(
        'page content',
        (
          await page
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(0, 310),
      );
  }
  console.error(String(err).slice(0, 900));
  console.log(logs.slice(-800));
  if (queue) console.error(workerLogs.slice(-1400));
  process.exitCode = 1;
} finally {
  await writeFile(dest + '/browser-server.log', logs);
  if (worker) await writeFile(dest + '/worker.log', workerLogs);
  await browser?.close();
  proc.kill();
  worker?.kill();
  gateway?.close();
  mock.closeAllConnections();
  mock.close();
  await queue?.stop();
}
