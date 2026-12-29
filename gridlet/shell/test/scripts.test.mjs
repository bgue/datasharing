// Scripts in the real product: buttons, questions, Stop, mistakes and the editor, on the real core in a real browser.
// GRIDLET_CORE=path uses a core that is built already, else it is built first. SCRIPT_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore, Core, book, formula, sheet } from './engine/core.mjs';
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
  const ctx = await browser.newContext(DEVICES[device]), p = await ctx.newPage(), errors = []; p.traces = [];
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (/^Gridlet script error/.test(m.text())) p.traces.push(m.text()); else if ((m.type() === 'error' || m.type() === 'warning') && !ignore.test(m.text())) errors.push(m.text()); });
  await p.goto(site.url + path);
  if (path === '/test.html') await p.waitForFunction(() => !!globalThis.T);
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  return p;
}
const shot = async (p, name) => { if (process.env.SCRIPT_SHOTS) await p.screenshot({ path: `${process.env.SCRIPT_SHOTS}/${name}.png` }); };
const until = async (f, want, what = '') => {
  let got; const stop = Date.now() + 6000;
  for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
};
const click = (label, lines) => `on click of [${label}]\n${lines}\nend\n`;
/** A sheet with prices, a rule and a sum, and one button and script for each of `scripts`. */
async function stall(p, scripts, options = {}) {
  const cells = [], n = v => ({ t: 'number', v }), t = v => ({ t: 'text', v });
  [['Tea', 2, 3], ['Milk', 1, 4], ['Jam', 5, 2]].forEach((r, i) => cells.push({ row: i, col: 0, content: t(r[0]) }, { row: i, col: 1, content: n(r[1]) }, { row: i, col: 2, content: n(r[2]) }));
  cells.push({ row: 0, col: 4, content: formula('SUM(total)') }, { row: 1, col: 4, content: formula('E1 * 2') });
  const columns = [{ id: 0, name: 'item' }, { id: 1, name: 'price' }, { id: 2, name: 'many' }, { id: 3, name: 'total', rule: { text: 'price * many', dialect: 'patter' } }];
  const names = Object.keys(scripts), b = book(sheet({ columns, cells, buttons: names.map((label, i) => ({ id: `b${i}`, label })) }));
  b.scripts = names.map((label, i) => ({ id: `s${i}`, source: click(label, scripts[label]) }));
  await p.evaluate(([book, options]) => T.make({ book, ...options }), [b, options]);
  const root = p.locator('#a'), button = name => root.getByRole('button', { name, exact: true });
  const all = () => p.evaluate(() => T.g.read('a1:e3'));
  return { root, button, all, dialog: root.getByRole('dialog'), note: root.locator('.note'), stop: root.locator('.key.stop'), prices: want => until(async () => (await all()).map(r => r[1]), want, 'prices:'), cell: (r, c) => root.locator(`.body [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`) };
}
/** Do…, then Scripts…. */
const scripts = async button => { await button('Do…').click(); await button('Scripts…').click(); };
const START = [['Tea', 2, 3, 6, 20], ['Milk', 1, 4, 4, 40], ['Jam', 5, 2, 10, null]];

test('a button runs its script, as one step to undo, and it is all there after a reload', async t => {
  const p = await open(t), double = { Double: 'repeat for each row in Shop\nset row.price to row.price * 2\nend\ntell "Doubled" quietly' };
  let s = await stall(p, double, { keep: 'one' });
  await p.evaluate(() => { globalThis.heard = []; T.g.on('change', e => heard.push([e.by, e.label, e.cells.length])); });
  await s.button('Double').click(); await s.prices([4, 2, 10]);
  assert.deepEqual(await s.all(), [['Tea', 4, 3, 12, 40], ['Milk', 2, 4, 8, 80], ['Jam', 10, 2, 20, null]]);
  await until(() => s.note.textContent(), 'Doubled');
  await until(() => p.evaluate(() => heard), [['script', 'Double', 8]]);
  assert.equal(await s.stop.count(), 0, 'no Stop for something quick');
  await p.reload(); await p.waitForFunction(() => !!globalThis.T);
  s = await stall(p, double, { keep: 'one' }); await s.prices([4, 2, 10]);
  await s.cell(0, 0).click(); await p.keyboard.press('Control+z'); await s.prices([2, 1, 5]); assert.deepEqual(await s.all(), START);
});

test('asking: each kind of question, by keyboard, with the focus going in and back', async t => {
  const p = await open(t);
  const s = await stall(p, { Ask: [
    'ask "How much?" as number start 1.5 into a', 'ask "Name?" into b', 'ask "Sure?" as yes no into c', 'ask "When?" as date into d',
    'ask "Which?" from Shop.item into f', 'ask "Which ones?" from Shop.item as several into g', 'ask "Many?" from list(1, 2, 3, 4, 5, 6, 7) into h', 'ask "Closed?" as long text into i',
    'tell "Got " & a & b', 'set a1 to a', 'set a2 to b', 'set a3 to c', 'set b1 to d', 'set b2 to f', 'set b3 to counta(g)', 'set c1 to h', 'set c2 to isblank(i)'].join('\n') });
  const { dialog } = s, focus = () => p.evaluate(() => { const e = T.el.querySelector('grid-let').shadowRoot.activeElement; return `${e?.localName} ${e?.value ?? ''}${e?.textContent ?? ''}`; });
  const asks = want => until(() => dialog.locator('h2').textContent().catch(() => ''), want);
  await s.button('Ask').focus(); await p.keyboard.press('Enter');
  await asks('How much?'); assert.equal(await focus(), 'input 1.5'); assert.equal(await dialog.getAttribute('aria-labelledby'), 'question');
  await p.keyboard.type('lots'); await p.keyboard.press('Enter');
  await dialog.getByRole('alert').waitFor(); assert.ok((await dialog.getByRole('alert').textContent()).length > 5); await asks('How much?'); await shot(p, 'wrong-answer');
  await p.keyboard.type('2.5'); await p.keyboard.press('Enter');
  await asks('Name?'); await p.keyboard.type('Ana'); await p.keyboard.press('Enter');
  await asks('Sure?'); assert.equal(await focus(), 'button Yes'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter');
  await asks('When?'); await dialog.locator('input').fill('2026-12-29'); await p.keyboard.press('Enter');
  await asks('Which?'); await dialog.getByRole('button', { name: 'Milk' }).click();
  await asks('Which ones?'); await dialog.getByLabel('Tea').check(); await dialog.getByLabel('Jam').check(); await dialog.getByRole('button', { name: 'OK' }).click();
  await asks('Many?'); assert.equal(await dialog.locator('.many button').count(), 7); await dialog.getByRole('button', { name: '6' }).click();
  await asks('Closed?'); await p.keyboard.press('Escape');
  await asks('Got 2.5Ana'); assert.equal(await focus(), 'button OK'); await p.keyboard.press('Enter');
  await until(() => dialog.count(), 0); await until(focus, 'button Ask', 'back to the button:');
  const a = await p.evaluate(() => T.g.read('a1:c3'));
  assert.deepEqual([a[0][0], a[1][0], a[2][0], a[1][1], a[2][1], a[0][2], a[1][2]], [2.5, 'Ana', false, 'Milk', 2, 6, true]);
  assert.match(JSON.stringify(a[0][1]), /2026-12-29/);
});

test('Stop: during a loop without end, during a wait, and behind a question', async t => {
  const p = await open(t);
  const s = await stall(p, { Loop: 'set e1 to 5\nrepeat while true\nset b1 to b1 + 1\nend', Wait: 'set b2 to 99\nwait 60 seconds', Again: 'repeat while true\nset b3 to 0\ntell "Again"\nend' });
  await s.button('Loop').click(); await s.stop.waitFor(); await until(async () => +(await s.cell(0, 1).textContent()) > 100, true, 'progress shows:'); await shot(p, 'running');
  // Scrolling and reading still work.
  assert.ok(await p.evaluate(() => T.stage.ask({ ask: 'read', at: { sheet: 's1', row: 0, col: 1, rows: 1, cols: 1 } }).then(r => r.values[0][0].v)) > 100);
  await s.stop.click(); await until(() => s.note.textContent(), 'Stopped. Everything is as it was before.'); assert.deepEqual(await s.all(), START);
  assert.equal(await p.evaluate(() => T.live()), 1, 'the same worker goes on');
  await s.button('Wait').click(); await s.stop.waitFor(); await s.stop.click(); await s.button('Wait').waitFor(); assert.deepEqual(await s.all(), START);
  await s.button('Again').click(); const way = s.dialog.getByRole('button', { name: 'Stop the script' });
  await way.waitFor(); await s.dialog.getByRole('button', { name: 'OK' }).click(); await way.click();
  await until(() => s.dialog.count(), 0); await s.button('Again').waitFor(); assert.deepEqual(await s.all(), START);
  // Formulas live on.
  await p.evaluate(() => T.g.set('b1', 10)); assert.equal(await p.evaluate(() => T.g.get('e1')), 44);
});

test('a script that fails says where, and everything is as it was', async t => {
  const p = await open(t), s = await stall(p, { Break: 'set e1 to 1\nset d2 to 7\nset a1 to ""\nset b1 to 1 / 0\nset c1 to b1 + "x"' });
  const r = s.button('Break'); await r.click();
  await until(async () => /^"Break" stopped at line \d\. .+ Nothing was changed\.Hide$/.test(await s.note.textContent()), true, await s.note.textContent());
  assert.deepEqual(await s.all(), START); await shot(p, 'failed');
  await p.evaluate(() => T.g.set('b3', 6)); assert.deepEqual((await s.all()).map(r => r[4]), [22, 44, null]);
});

test('typing while a script waits is refused in words, and a host waits its turn', async t => {
  const p = await open(t), s = await stall(p, { Slow: 'wait 2 seconds\nset b1 to b1 + 1\nask "Now?" into x' });
  await s.button('Slow').click(); await s.cell(2, 0).click(); await p.keyboard.type('mine'); await p.keyboard.press('Enter');
  await until(async () => (await s.note.textContent()).startsWith("A script is using this sheet. Wait until it's done, or press Stop."), true); await shot(p, 'in-use');
  await until(() => s.cell(2, 0).textContent(), 'Jam');
  await p.evaluate(() => { globalThis.set = T.g.set('b1', 50); });
  await s.dialog.waitFor(); await p.keyboard.type('yes'); await p.keyboard.press('Enter');
  await p.evaluate(() => globalThis.set); await s.prices([50, 1, 5]);
});

test('the worker dies while a question is open: the question goes, the changes too, and nothing runs twice', async t => {
  const p = await open(t), s = await stall(p, { Go: 'set b1 to 77\nask "Well?" into x\nset b2 to 78' }, { keep: 'dies' });
  await p.evaluate(() => T.g.set('c3', 9));
  await s.button('Go').click(); await s.dialog.waitFor(); assert.ok(await p.evaluate(() => T.kill()));
  await until(() => s.dialog.count(), 0); await s.prices([2, 1, 5]); assert.equal(await p.evaluate(() => T.g.get('c3')), 9);
  await s.button('Go').click(); await s.dialog.waitFor(); await p.keyboard.press('Escape'); await s.prices([77, 78, 5]);
  // Taking the sheet away while it asks doesn't keep the page waiting.
  await s.button('Go').click(); await s.dialog.waitFor(); const begun = Date.now(); await p.evaluate(() => T.g.destroy()); assert.ok(Date.now() - begun < 2000);
});

test('a failing script leaves a trace in the console that a tool can read', async t => {
  const p = await open(t), s = await stall(p, {});
  await p.evaluate(() => T.g.apply({ label: 'x', ops: [{ op: 'button', sheet: 's1', id: 'q', label: 'Bad' }, { op: 'script', id: 'half', source: 'to share(n)\n  give 10 / n\nend\n\non click of [Bad]\n  set b1 to 99\n  set b2 to share(0)\nend' }] }));
  await s.button('Bad').click(); await until(() => p.traces.length, 1); const text = p.traces[0], data = JSON.parse(text.split('\n').at(-1));
  if (process.env.SCRIPT_SHOTS) console.log(text);
  assert.match(text, /^> +2 \|   give 10 \/ n$/m); assert.deepEqual([data.gridlet, data.script, data.handler, data.errors.length, data.errors[0].line, data.errors[0].function, data.errors[0].source], ['script_error', 'half', 'click of [Bad]', 1, 2, 'share', 'give 10 / n']);
  await s.prices([2, 1, 5]);
});

test('the editor: write, see mistakes at their line, run, add a button, undo, delete', async t => {
  const p = await open(t, '/test.html'), s = await stall(p, { One: 'set b1 to 3' }, { scripts: true });
  await scripts(s.button); const { dialog } = s, area = dialog.getByRole('textbox', { name: 'The script' });
  await until(() => area.inputValue(), 'on click of [One]\nset b1 to 3\nend\n');
  await dialog.getByRole('button', { name: '+ New script' }).click(); assert.match(await area.inputValue(), /My button/);
  await area.press('Control+a'); await p.keyboard.type('on click of [Two]'); await p.keyboard.press('Enter'); await p.keyboard.type('sett b2 to 4'); await p.keyboard.press('Enter'); await p.keyboard.type('set b3 to\nend');
  await dialog.getByRole('button', { name: 'Run' }).click();
  await until(() => dialog.locator('.say').textContent(), '2 things to fix'); await until(async () => (await dialog.locator('.oops').textContent()).startsWith('Line 2: I don\'t know the word "sett".'), true);
  assert.deepEqual(await dialog.locator('.side .bad').allTextContents(), ['2', '3']); await shot(p, 'mistakes');
  await dialog.getByRole('button', { name: 'Next' }).click(); await until(async () => (await dialog.locator('.oops').textContent()).slice(0, 7), 'Line 3:');
  await area.fill('on click of [Two]\n  set b2 to 4\nend'); await dialog.getByRole('button', { name: /Put a "Two" button/ }).click();
  await until(() => dialog.locator('.say').textContent(), 'The "Two" button is above the sheet now.');
  await dialog.getByRole('button', { name: 'Run', exact: true }).click(); await until(() => dialog.count(), 0); await s.prices([2, 4, 5]);
  await s.cell(0, 0).click(); await p.keyboard.press('Control+z'); await s.prices([2, 1, 5]);
  await s.button('Two').click(); await s.prices([2, 4, 5]);
  // A failure leads back to its line.
  await scripts(s.button); await dialog.locator('nav').getByRole('button', { name: 'Two' }).click(); await area.fill('on click of [Two]\nset b2 to 1 / 0\nset b3 to b2 + 1\nend'); await p.keyboard.press('Escape'); await until(() => dialog.count(), 0);
  await s.button('Two').click(); await s.button('Show me').click(); await dialog.locator('.oops').waitFor(); await until(() => dialog.locator('.side .bad').count(), 1);
  await dialog.getByRole('button', { name: 'Delete' }).click(); await until(() => dialog.count(), 0);
  assert.equal(await p.evaluate(() => T.g.save().then(b => b.scripts.length)), 1);
  await s.button('Undo').last().click(); await until(() => p.evaluate(() => T.g.save().then(b => b.scripts.length)), 2);
  // Even when nothing can be saved, there is a way out.
  await p.evaluate(() => T.g.apply({ label: 'x', ops: [{ op: 'script', id: 's0', source: 'on click of [One]\nwait 60 seconds\nend' }] })); await s.button('One').click(); await s.stop.waitFor();
  await scripts(s.button); await area.fill('on open\nend'); await p.keyboard.press('Escape'); await until(async () => /or press Stop\. Close again/.test(await dialog.locator('.say').textContent()), true);
  await p.keyboard.press('Escape'); await until(() => dialog.count(), 0); await s.stop.click(); await s.button('One').waitFor();
  // Without the option there is no way in.
  await p.evaluate(() => T.make({}, 'b')); const b = p.locator('#b'); await b.getByRole('button', { name: 'Do…' }).click(); await b.getByRole('button', { name: 'Add up column A' }).waitFor(); assert.equal(await b.getByRole('button', { name: 'Scripts…' }).count(), 0);
});

for (const device of Object.keys(DEVICES)) test(`the lemonade stand on a ${device}`, async t => {
  const p = await open(t, '/', device), root = p.locator('grid-let'), button = name => root.getByRole('button', { name, exact: true }), dialog = root.getByRole('dialog');
  const cell = (r, c) => root.locator(`.body [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`);
  await button('Change prices').waitFor(); await until(() => cell(0, 3).textContent(), '18.00'); await shot(p, `${device}-stand`);
  const inside = async l => { const b = await l.boundingBox(), v = p.viewportSize(); assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + 1 && b.y + b.height <= v.height + 1, JSON.stringify(b)); if (device !== 'desktop') assert.ok(b.height >= 43.5, `${b.height} is small for a finger`); };
  for (const name of ['Change prices', 'Big order', 'Do…']) await inside(button(name));
  await button('Change prices').click(); await dialog.waitFor(); await inside(dialog.getByRole('button', { name: 'OK' })); await shot(p, `${device}-ask`);
  await dialog.getByRole('button', { name: 'OK' }).click(); await until(() => cell(0, 1).textContent(), '1.75'); await until(() => cell(0, 3).textContent(), '21.00');
  await until(() => root.locator('.note').textContent(), 'Everything now costs 0.25 more.');
  await button('Big order').click(); await dialog.getByRole('button', { name: 'Cookies' }).waitFor(); await shot(p, `${device}-choose`);
  await dialog.getByRole('button', { name: 'Cookies' }).click(); await dialog.getByText('How many?').waitFor(); await dialog.getByRole('button', { name: 'OK' }).click();
  await until(() => dialog.locator('h2').textContent(), '12 Cookies cost 10.80.'); await shot(p, `${device}-tell`); await dialog.getByRole('button', { name: 'OK' }).click(); await until(() => dialog.count(), 0);
  await scripts(button); await dialog.locator('nav button').first().waitFor(); await inside(dialog.getByRole('button', { name: 'Run', exact: true })); await shot(p, `${device}-editor`);
});

test('speed', async () => {
  const rows = 10_000, cells = [{ row: 0, col: 4, content: formula('SUM(total)') }], n = v => ({ t: 'number', v });
  for (let r = 1; r <= rows; r++) cells.push({ row: r, col: 0, content: n(r) }, { row: r, col: 1, content: n(2) });
  const c = await Core.open(book(sheet({ headings: 1, columns: [{ id: 0, name: 'price' }, { id: 1, name: 'many' }, { id: 2, name: 'total', rule: { text: 'price * many', dialect: 'patter' } }], cells })));
  const run = (what, lines) => {
    c.apply({ op: 'script', id: 'x', source: `on open\n${lines}\nend` });
    let best = Infinity;
    for (let i = 0; i < 5; i++) { const t = performance.now(); c.ask({ ask: 'run', script: 'x', handler: 'open' }); best = Math.min(best, performance.now() - t); }
    console.log(`${what}: ${best.toFixed(1)} ms`);
    return best;
  };
  assert.ok(run('1,000,000 turns that count', 'set n to 0\nrepeat 1000000 times\nset n to n + 1\nend\nset g1 to n') < 500);
  assert.ok(run('10,000 cell writes that a rule and its sum depend on', 'repeat for each row in Shop\nset row.price to row.price + 1\nend') < 1000);
  assert.ok(run('the same, reading the rule back each time', 'repeat for each row in Shop\nset row.price to row.price + 1\nset x to row.total\nend') < 2000);
  assert.equal(c.show('E1'), 2 * (rows * (rows + 1) / 2 + 10 * rows));
});
