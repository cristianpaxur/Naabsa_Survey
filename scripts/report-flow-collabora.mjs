// Integração opcional com CODE local. Usa o host WOPI da aplicação e fotos
// sintéticas identificáveis, nunca os arquivos de outro relatório.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import sharp from 'sharp';

const PizZip = createRequire(resolve('apps/web/package.json'))('pizzip');
const marker = 'HOMOLOGACAO WORD 025';
const first = 'aa1100';
const second = 'bb2200';

// Mesmo endereço para site e editor no teste local em HTTP. O pacote de
// produção conserva a CSP. O navegador e o container chegam ao mesmo host.
export async function localGateway(appPort) {
  const code = 'http://127.0.0.1:19980';
  const web = 'http://127.0.0.1:' + appPort;
  const origin = 'http://host.docker.internal:13125';
  const Proxy = createRequire(resolve('apps/web/package.json'))(
    'next/dist/compiled/http-proxy',
  );
  const proxy = Proxy.createProxyServer({ ws: true });
  proxy.on('error', (err, _req, res) => {
    console.error('Gateway local', err.code);
    res.destroy();
  });
  const gateway = createServer((req, res) => {
    const office = /^\/(?:hosting|browser|cool)\//.test(req.url);
    if (req.url.startsWith('/api/wopi/') && req.method === 'POST') {
      const exit = req.headers['x-cool-wopi-isexitsave'] === 'true';
      console.log(
        'WOPI',
        req.headers['x-wopi-override'],
        exit ? 'fechamento' : '',
      );
    }
    if (office) req.headers.host = new URL(origin).host;
    proxy.web(req, res, { target: office ? code : web });
  });
  gateway.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/cool/')) return socket.destroy();
    proxy.ws(req, socket, head, { target: code });
  });
  const active = new Set();
  gateway.on('connection', (socket) => {
    active.add(socket);
    socket.once('close', () => active.delete(socket));
  });
  gateway.listen(13125, '127.0.0.1');
  await once(gateway, 'listening');
  return {
    origin,
    close() {
      for (const socket of active) socket.destroy();
      gateway.close();
      proxy.close();
    },
  };
}

const initialSlot = {
  bqs: 'vessel_tanks',
  msc: 'vessel',
  draft_survey: 'photos_initial',
};

export async function seedPhotos(row, store, slug) {
  const photos = [];
  for (const [name, slot, background] of [
    [first, initialSlot[slug], '#aa1100'],
    [second, slug === 'draft_survey' ? 'photos_final' : null, '#0033cc'],
    ['cc3300', 'cover', '#318967'],
  ]) {
    const id = name + '00-0000-4000-8000-000000000001';
    const path = row.id + '/photos/processed/' + id + '.jpg';
    store.set(
      path,
      await sharp({
        create: { width: 640, height: 480, channels: 3, background },
      })
        .jpeg()
        .toBuffer(),
    );
    photos.push({
      id,
      report_id: row.id,
      slot_id: slot,
      position: 0,
      status: 'done',
      processed_path: path,
      thumb_path: null,
      crop: null,
      removed_at: null,
      original_path: row.id + '/photos/original/' + id + '.jpg',
      ai_suggested: false,
      ai_status: 'done',
      quality_flags: [],
    });
  }
  return photos;
}

export function servePhotos({ req, res, photos, q, row, data, json }) {
  const selected = photos.filter((photo) =>
    [...q].every(([key, test]) => {
      if (test.startsWith('eq.')) return String(photo[key]) === test.slice(3);
      if (test.startsWith('neq.')) return String(photo[key]) !== test.slice(4);
      if (test === 'is.null') return photo[key] == null;
      if (test === 'not.is.null') return photo[key] != null;
      return true;
    }),
  );
  if (req.method === 'PATCH') {
    for (const photo of selected) Object.assign(photo, JSON.parse(data));
    if (selected.length) row.photo_assignment_revision++;
  }
  res.setHeader('Content-Range', '*/' + selected.length);
  return json(
    req.headers.accept?.includes('vnd.pgrst.object') ? selected[0] : selected,
  );
}

function text(bytes) {
  return new PizZip(bytes)
    .file('word/document.xml')
    .asText()
    .replace(/<[^>]*>/g, '');
}

// Conferir as imagens referenciadas pelo corpo, não mídias órfãs no ZIP.
async function verifyPhotos(bytes, expected) {
  const packageZip = new PizZip(bytes);
  const body = packageZip.file('word/document.xml').asText();
  const rels = packageZip.file('word/_rels/document.xml.rels').asText();
  const actual = [];
  for (const [, id] of body.matchAll(/r:embed="([^"]+)"/g)) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]+>/g)].find(([node]) =>
      node.includes('Id="' + id + '"'),
    )?.[0];
    const target = rel?.match(/Target="([^"]+)"/)?.[1];
    if (!target) continue;
    const file = packageZip.file('word/' + target);
    const [r, g, b] = await sharp(file.asNodeBuffer())
      .resize(1, 1)
      .removeAlpha()
      .raw()
      .toBuffer();
    if (r > 130 && g < 55 && b < 55) actual.push('red');
    if (b > 145 && r < 50 && g < 90) actual.push('blue');
    if (g > 90 && r < 85 && b < 130) actual.push('green');
  }
  assert.deepEqual(actual, expected);
}

async function ready(page, dest, name) {
  const saved = page.locator('.ed-savechip--saved');
  await saved
    .or(page.locator('.ed-recovery, .ed-save-error').first())
    .waitFor({ timeout: 160000 });
  assert.ok(await saved.isVisible(), 'O editor entrou em recuperação.');
  const frame = page.frames().find((f) => f.url().includes('cool.html'));
  assert.ok(frame, 'Iframe do Collabora não encontrado.');
  await frame.locator('#document-container').waitFor({ timeout: 25000 });
  const welcome = frame.locator('iframe.iframe-welcome-modal');
  await welcome.waitFor({ timeout: 2800 }).catch(() => {});
  const box = (await welcome.isVisible()) ? await welcome.boundingBox() : null;
  if (box) {
    await page.mouse.click(box.x + box.width - 28, box.y + 28);
    await welcome.waitFor({ state: 'hidden', timeout: 8000 });
  }
  const skip = frame
    .locator('#modal-dialog-onboarding-tour')
    .getByText('Pular', { exact: true });
  await skip.waitFor({ timeout: 2800 }).catch(() => {});
  if (await skip.isVisible()) await skip.click();
  await page.screenshot({ path: dest + '/' + name + '.png' });
  return frame;
}

export async function verifyEditor({
  slug,
  row,
  store,
  page,
  dest,
  btn,
  events,
}) {
  const frame = await ready(page, dest, 'collabora-open');
  const before = row.working_docx_revision;
  assert.ok(row.wopi_lock, 'A edição precisa manter o lock WOPI.');
  const original = store.get(row.working_docx_path);
  assert.ok(!text(original).includes(marker));
  const draft = slug === 'draft_survey';
  await verifyPhotos(
    original,
    draft ? ['green', 'red', 'blue'] : ['green', 'red'],
  );
  await frame
    .locator('#document-container')
    .click({ position: { x: 600, y: 240 } });
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type(marker, { delay: 65 });
  await page.screenshot({ path: dest + '/collabora-typed.png' });
  // Draft conserva as fotos da edição. MSC e BQS suportam atualização
  // das fotos na revisão salva sem reconstruir o texto do operador.
  if (draft) {
    await btn('Preview').click();
    return;
  }
  await btn('← Voltar para fotos').click();
  await page.waitForURL('**/photos', { timeout: 58000 });
  const edited = store.get(row.working_docx_path);
  assert.ok(
    row.working_docx_revision > before,
    'O PutFile não publicou a edição.',
  );
  assert.ok(
    text(edited).includes(marker),
    'O texto digitado não chegou ao Word.',
  );
  console.log('WOPI save OK', row.working_docx_revision);

  const slot = page.locator('[data-slot-id="' + initialSlot[slug] + '"]');
  await slot.getByTitle('Desalocar foto').click();
  await page.getByLabel('Selecionar IMG_' + first).waitFor();
  await page.getByLabel('Selecionar IMG_' + second).click();
  await slot.locator('.photo-slot-allocate').click();
  await slot.getByLabel('Recortar IMG_' + second).waitFor();
  const editedRevision = row.working_docx_revision;
  await btn('Avançar para edição →').click();
  await page.waitForURL('**/edit', { timeout: 120000 });
  await ready(page, dest, 'collabora-reopen');
  assert.ok(
    row.working_docx_revision > editedRevision,
    'Fotos não sincronizadas.',
  );
  const replaced = store.get(row.working_docx_path);
  assert.ok(
    text(replaced).includes(marker),
    'A troca de foto perdeu o texto digitado.',
  );
  assert.ok(events.some((e) => e.action === 'allocate_photo'));
  assert.ok(events.some((e) => e.action === 'photos_docx_synced'));
  await verifyPhotos(replaced, ['green', 'blue']);
  console.log('WOPI reopen and photo sync OK', row.working_docx_revision);
  await btn('Preview').click();
}

export async function verifyEditedPdf(path, approved, slug) {
  assert.ok(
    text(approved).includes(marker),
    'Word aprovado sem o texto editado.',
  );
  const expected =
    slug === 'draft_survey' ? ['green', 'red', 'blue'] : ['green', 'blue'];
  await verifyPhotos(approved, expected);
  const body = execFileSync(
    process.env.PDFTOTEXT_PATH || 'pdftotext',
    [path, '-'],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    },
  );
  assert.ok(body.includes(marker), 'PDF sem o texto digitado no Collabora.');

  // Um relacionamento válido no Word não garante que o PDF pintou a foto.
  // As cores sólidas cobrem milhares de pixels a 36 dpi. Ignore o logotipo.
  const dir = await mkdtemp(resolve(tmpdir(), 'naabsa-wopi-'));
  const frames = [];
  try {
    execFileSync(
      process.env.PDFTOPPM_PATH || 'pdftoppm',
      ['-r', '36', '-png', path, resolve(dir, 'page')],
      { windowsHide: true, timeout: 60000 },
    );
    const pages = (await readdir(dir)).filter((f) => f.endsWith('.png')).sort();
    for (const file of pages) {
      const pixels = await sharp(resolve(dir, file))
        .removeAlpha()
        .raw()
        .toBuffer();
      let green = 0,
        blue = 0,
        red = 0;
      for (let i = 0; i < pixels.length; i += 3) {
        const r = pixels[i],
          g = pixels[i + 1],
          b = pixels[i + 2];
        if (g > 90 && r < 85 && b < 130) green++;
        if (b > 145 && r < 50 && g < 90) blue++;
        if (r > 130 && g < 55 && b < 55) red++;
      }
      if (green > 2000) frames.push('green');
      if (red > 2000) frames.push('red');
      if (blue > 2000) frames.push('blue');
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.deepEqual(frames, expected, 'PDF sem a capa ou com a foto errada.');
}
