// Opening and saving Excel files from the menu, on the real core in a real browser, under a strict page policy.
// GRIDLET_CORE=path uses a core that is built already, else it is built first. EXCEL_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

let browser, site;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body><input id=before>';
  [browser, site] = await Promise.all([pw.chromium.launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({
    core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:420px}' },
  }))]);
});
after(async () => { await browser?.close(); site?.close(); });

const DEVICES = { desktop: { viewport: { width: 1100, height: 760 } }, tablet: { viewport: { width: 820, height: 1100 }, hasTouch: true, isMobile: true }, phone: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } };
async function open(t, path = '/test.html', device = 'desktop', ignore = /^$/) {
  const ctx = await browser.newContext(DEVICES[device]), p = await ctx.newPage(), errors = [];
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !ignore.test(m.text())) errors.push(m.text()); });
  await p.goto(site.url + path);
  if (path === '/test.html') await p.waitForFunction(() => !!globalThis.T);
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  return p;
}
const shot = async (p, name) => { if (process.env.EXCEL_SHOTS) await p.screenshot({ path: `${process.env.EXCEL_SHOTS}/${name}.png` }); };
const until = async (f, want, what = '') => {
  let got; const stop = Date.now() + 6000;
  for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
};
const file = f => new URL('excel/' + f, import.meta.url).pathname;
async function start(t, options, device) {
  const p = await open(t, '/test.html', device), asked = []; p.on('request', r => asked.push(new URL(r.url()).pathname));
  await p.evaluate(o => T.make({ book: [{ item: 'Tea', price: 2 }], scripts: true, ...o }), options);
  const root = p.locator('#a'), dialog = root.getByRole('dialog'), press = name => dialog.getByRole('button', { name, exact: true }).click();
  const act = async name => { await root.getByRole('button', { name: 'Do…' }).click(); await press(name); };
  const pick = async f => { const wait = p.waitForEvent('filechooser'); await act('Open an Excel file…'); await (await wait).setFiles(f); };
  return { p, root, dialog, press, act, pick, asked: () => asked.filter(a => /excel/.test(a)).length, note: root.locator('.note'), read: at => p.evaluate(at => T.g.read(at), at) };
}

test('open an Excel file, change it, and save it as one', async t => {
  const s = await start(t, { extensions: ['excel'] }), { p, dialog } = s;
  assert.equal(s.asked(), 0); // nothing is fetched before it is needed
  await s.pick(file('office.xlsx')); await until(() => dialog.locator('h2').textContent(), 'Open "office.xlsx"?'); await shot(p, 'ask');
  await s.press('Open it'); await until(() => dialog.locator('h2').textContent(), 'It\'s open.'); await shot(p, 'report');
  assert.match(await dialog.textContent(), /3 formulas use something Gridlet doesn't have/); await s.press('OK');
  assert.ok(s.asked() > 0); await until(() => s.read('d2:d3'), [[7.5], [10]]); await shot(p, 'open');
  await p.evaluate(() => T.g.set('b2', 4)); await until(() => s.read('d2:d2'), [[12]]);
  const wait = p.waitForEvent('download'); await s.act('Save as an Excel file'); const got = await wait; assert.equal(got.suggestedFilename(), 'office.xlsx');
  await until(() => dialog.locator('h2').count(), 0); await until(async () => /is ready/.test(await s.note.textContent()), true);
  // The saved file opens again, over the calls that a host has.
  const bytes = [...await readFile(await got.path())];
  const again = await p.evaluate(async b => { const { summary } = await T.g.openFile(new Blob([new Uint8Array(b)]), { name: 'b.xlsx' }); return [summary, await T.g.get('b2'), await T.g.get('d2'), (await T.g.save()).name]; }, bytes);
  assert.deepEqual(again.slice(1), [4, 12, 'b']); assert.match(again[0], /^3 sheets/);
});
test('a file that can\'t be opened changes nothing, and a host can take the file itself', async t => {
  const s = await start(t, { extensions: ['excel'] }, 'phone'), { p, dialog } = s;
  await s.pick({ name: 'fake.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('hello') }); await s.press('Open it');
  await until(() => dialog.locator('h2').textContent(), 'That didn\'t work'); assert.match(await dialog.textContent(), /This is not an Excel file\./); await shot(p, 'wrong'); await s.press('OK');
  assert.deepEqual(await s.read('a1:b1'), [['Tea', 2]]);
  await s.pick(file('office.xlsx')); await shot(p, 'ask-phone'); await s.press('Save this one first'); await until(async () => /What is different/.test(await dialog.textContent().catch(() => '')), true); await shot(p, 'saved-phone');
  assert.deepEqual(await s.read('a1:b1'), [['Tea', 2]]);
  assert.deepEqual(await p.evaluate(async () => { const got = []; const el = document.createElement('div'); document.body.append(el); const g = await T.createGridlet(el, { assetBase: '/gridlet/', view: null, extensions: ['excel'], onFile: f => got.push(f.name) }); const { file } = await g.saveFile(); await g.destroy(); return [file.name, file.size > 1000]; }), ['Sheet.xlsx', true]);
});
test('without the extension there is no trace of it', async t => {
  const s = await start(t, {}); await s.root.getByRole('button', { name: 'Do…' }).click(); assert.ok(!/Excel/.test(await s.dialog.textContent()));
  assert.equal(await s.p.evaluate(() => T.code(T.g.saveFile())), 'not_on'); assert.equal(s.asked(), 0);
});
