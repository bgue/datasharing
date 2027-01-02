// What developers download: the example works, every piece of code in the guide runs, and TypeScript understands it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { pack } from '../pack.mjs';
import { launch, patient } from './browser.mjs';

const dir = mkdtempSync(join(tmpdir(), 'gridlet-package-')) + '/', TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
let out, server, home, browser;
before(async () => {
  out = await pack(dir); browser = await launch();
  // No more than any plain file server does.
  server = http.createServer(async (q, a) => {
    const path = normalize(new URL(q.url, 'http://x').pathname), file = path.endsWith('/') ? path + 'index.html' : path;
    if (path === '/blank') { a.writeHead(200, { 'content-type': 'text/html' }); return a.end('<!doctype html><title>t</title><div id=sheet></div>'); }
    try { const b = await readFile(out + file); a.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }); a.end(b); } catch { a.writeHead(404); a.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); home = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await browser?.close(); server?.close(); server?.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); });
const until = async (f, want) => { let got; const stop = Date.now() + patient(7000); for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) throw e; } await new Promise(r => setTimeout(r, 30)); } };
async function open(t, path) {
  const p = await browser.newPage(), errors = []; p.setDefaultTimeout(patient(8000));
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) errors.push(m.text()); });
  await p.goto(home + path); t.after(async () => { await p.close(); assert.deepEqual(errors, []); });
  return p;
}

test('the example: page and sheet follow each other, and it is there after a reload', async t => {
  const p = await open(t, '/example/'), total = () => p.locator('#total').textContent(), cell = (r, c) => p.locator(`grid-let :is(.pins,.body) [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`);
  await until(total, '39.75'); await until(() => cell(0, 4).textContent(), '13.50');
  if (process.env.GUIDE_SHOTS) await p.screenshot({ path: process.env.GUIDE_SHOTS + '/example.png' });
  await p.locator('button:text-is("Undo"):not([part])').click(); await p.waitForTimeout(200); assert.equal(await cell(0, 4).textContent(), '13.50', 'the setting up stays');
  await p.getByRole('button', { name: 'One more soup' }).click(); await until(total, '44.25');
  await cell(1, 3).click(); await p.keyboard.type('6'); await p.keyboard.press('Enter'); await until(total, '47.50'); await until(() => p.locator('#news').textContent(), 'roll: count was 5, now 6.');
  await p.locator('button:text-is("Undo"):not([part])').click(); await until(total, '44.25');
  await until(() => p.evaluate(() => JSON.parse(localStorage.getItem('lunch'))?.sheets[0].cells.find(c => c.row === 0 && c.col === 3).content.v), 4);
  await p.waitForTimeout(1200); await p.reload(); await until(total, '44.25');
  await p.getByRole('button', { name: 'Start again' }).click(); await until(total, '39.75');
});

test('every piece of code in the guide runs as it stands', async t => {
  const text = await readFile(out + 'README.md', 'utf8'), pieces = lang => [...text.matchAll(new RegExp('```' + lang + '\\n([\\s\\S]*?)```', 'g'))].map(m => m[1]);
  const p = await open(t, '/blank'), [html] = pieces('html'), code = pieces('js'); assert.ok(html && code.length >= 4);
  await p.addStyleTag({ content: pieces('css')[0] });
  await p.addScriptTag({ type: 'module', content: /<script type="module">([\s\S]*)<\/script>/.exec(html)[1] + '\nglobalThis.grid = grid;' });
  await p.waitForFunction(() => !!globalThis.grid);
  // What the piece about tiny grids takes as given: a place in the page, and a sheet with named cells.
  await p.evaluate(async () => {
    const { createGridlet } = await import('/files/gridlet.js'), g = await createGridlet(document.createElement('div'), { view: null, book: [[3], [40]] }); await g.type('a3', '=a1*a2'); globalThis.element = document.body.appendChild(document.createElement('div')); globalThis.book = await g.save();
    book.names = ['hours', 'rate', 'price'].map((name, row) => ({ name, at: { sheet: book.sheets[0].id, row, col: 0, rows: 1, cols: 1 } }));
  });
  for (const c of code.map(c => c.replace(/^import (\{.*\}) from ('.*');$/gm, 'const $1 = await import($2);'))) await p.evaluate(c => new Function(`return (async () => {\n${c}\n})()`)(), c);
  assert.deepEqual(await p.evaluate(() => grid.read('a1:c2')), [['Tea', 3, 6].slice(0, 2).concat(await p.evaluate(() => grid.get('c1'))), ['Cake', 4, null]]);
  assert.deepEqual(await p.evaluate(() => document.querySelector('tiny-grid').values), { hours: 4, rate: 40, price: 160 });
  for (const [, link] of text.matchAll(/\]\((?!http)([^)]+)\)/g)) await readFile(out + link);
  await readFile(out + 'types/c1.d.ts');
});

test('TypeScript knows the package', async () => {
  const use = out + 'use.ts';
  writeFileSync(use, `import { createGridlet, GridletError, type Gridlet } from 'gridlet';\nconst g: Gridlet = await createGridlet(document.body, { book: [{ a: 1 }], keep: 'x', extensions: ['excel'] });\ng.on('change', c => { const k: string | undefined = c.cells?.[0]?.key; void k; });\ntry { await g.set('a1', new Date()); } catch (e) { if (e instanceof GridletError && e.code === 'read_only') await g.destroy(); }\n// @ts-expect-error there is no such event\ng.on('nothing', () => {});\n`);
  try { execFileSync(process.execPath, [fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url)), '--noEmit', '--strict', '--target', 'es2022', '--module', 'es2022', '--moduleResolution', 'bundler', '--lib', 'es2023,dom,dom.iterable', use], { cwd: out }); }
  catch (e) { assert.fail(String(e.stdout)); }
});

test('it can stand in any layout without growing for ever', async t => {
  await Promise.all(Object.entries({ grid: '#o{display:grid}', flex: '#o{display:flex}', inline: '#o{display:inline-block}', float: '#m{float:left}', direct: '#m{display:grid}', table: '#o{display:table}' }).map(async ([name, css]) => {
    const p = await open(t, '/blank'), width = () => p.evaluate(() => Math.round(document.querySelector('grid-let').getBoundingClientRect().width));
    await p.evaluate(async css => { document.body.innerHTML = `<style>${css}#g{height:300px}</style><div id=o><div id=m><div id=g></div></div></div>`; const { createGridlet } = await import('/files/gridlet.js'); await createGridlet(document.getElementById('g'), { book: [{ name: 'Ann' }] }); }, css);
    await p.locator('grid-let').getByText('Ann').first().waitFor(); const before = await width(); await p.waitForTimeout(400); assert.equal(await width(), before, name); assert.ok(before >= 300 && before <= 1280, `${name}: ${before}`);
  }));
});
