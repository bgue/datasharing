// Rows and columns that stay in view, the sheet without its titles or addresses, and searching with several conditions. On the real core in a real browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { serve } from '../demo/serve.mjs';
import { buildCore, book, formula, sheet } from './engine/core.mjs';
import { launch, patient } from './browser.mjs';

let browser, site, where;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body>';
  const { outputFiles: [{ text }] } = await build({ entryPoints: [new URL('../src/menu/where.ts', import.meta.url).pathname], bundle: true, write: false, format: 'esm' }); where = await import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({ core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/test.html': page, '/own.css': 'grid-let{--accent:#d9480f;--size:14px;--row-height:40px}', '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:420px}', '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts, titles: options.titles, addresses: options.addresses, line: options.line, style: options.style })') } }))]);
});
after(async () => { await browser?.close(); site?.close(); });
const until = async (f, want, what = '') => { let got; const stop = Date.now() + patient(6000); for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); } };
const DEVICES = { desktop: { viewport: { width: 1000, height: 700 } }, phone: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } }, n = v => ({ t: 'number', v }), x = v => ({ t: 'text', v }), d = v => ({ t: 'date', v });
const NAMES = ['item', 'unit price', 'day', 'sold'];
/** 300 rows: a name, a price, a day and yes or no under a row of headings, and column N far to the right. */
async function open(t, options = {}, more = {}, device = 'desktop') {
  const ctx = await browser.newContext({ locale: 'en-GB', ...DEVICES[device] }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(patient(8000)); p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (/error|warning/.test(m.type())) errors.push(m.text()); });
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T); t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  const cells = NAMES.map((v, col) => ({ row: 0, col, content: x(v) })); cells.push({ row: 0, col: 13, content: x('far') }); for (let r = 1; r <= 300; r++) cells.push({ row: r, col: 0, content: x(['green tea', 'milk', 'tea "best"'][r % 3] + ' ' + r) }, ...(r % 10 ? [{ row: r, col: 1, content: n(r % 7) }] : []), { row: r, col: 2, content: d(46000 + r) }, { row: r, col: 3, content: { t: 'bool', v: r % 2 === 0 } }, { row: r, col: 13, content: n(r) });
  await p.evaluate(([book, options]) => T.make({ book, ...options }).then(() => { T.picked = []; T.g.on('select', r => T.picked.push(r)); }), [book(sheet({ cells, headings: 1, columns: NAMES.map((name, id) => ({ id, name })), ...more })), options]);
  const root = p.locator('#a'), dialog = root.getByRole('dialog'), act = async name => { await root.getByRole('button', { name: 'Do…' }).click(); await dialog.getByRole('button', { name, exact: true }).click(); };
  const box = (y, x = 0) => p.evaluate(([y, x]) => { const b = T.el.querySelector('grid-let').shadowRoot.querySelector('.box'); b.scrollTop = y; b.scrollLeft = x; }, [y, x]);
  /** The cell that is seen at a place: what is on top there. */
  const at = (x, y) => p.evaluate(([x, y]) => { const root = T.el.querySelector('grid-let').shadowRoot, b = root.querySelector('.box').getBoundingClientRect(), e = root.elementFromPoint(b.left + x, b.top + y); return e?.closest('.cell,.number,.heading,.tot')?.textContent.trim() ?? null; }, [x, y]);
  const shown = () => p.evaluate(async () => { const o = await T.g.read('a2:a301'), { hidden } = await T.stage.rows((await T.stage.outline()).sheets[0].id); const gone = new Set(hidden.flatMap(h => Array.from({ length: h.count }, (_, i) => h.from + i))); return o.map((_, i) => i + 1).filter(r => !gone.has(r)); });
  return { p, root, dialog, act, box, at, shown, shot: async name => { if (process.env.SEARCH_SHOTS) await p.screenshot({ path: `${process.env.SEARCH_SHOTS}/${name}.png` }); } };
}

test('headings and pinned columns stay in view, and what is under them can\'t be pressed', async t => {
  const s = await open(t, {}, { frozenCols: 1 }); await until(() => s.at(60, 54), 'item'); assert.equal(await s.at(60, 18), 'A item');
  await s.box(4000, 300); await until(() => s.at(60, 54), 'item'); await until(async () => /^(green tea|milk|tea)/.test(await s.at(60, 120)), true); assert.match(await s.at(20, 120), /^1\d\d$/); await s.shot('pinned');
  // A press on a row that stays selects that one, and one further down the one that is seen there.
  const b = await s.root.locator('.box').boundingBox(), line = () => s.root.locator('.at').textContent(); await s.p.mouse.click(b.x + 60, b.y + 54); await until(line, 'A1'); await s.shot('pinned-active');
  const frame = async () => { const f = await s.root.locator('.frame').boundingBox(); return [Math.round(f.x - b.x), Math.round(f.y - b.y)]; }; assert.deepEqual(await frame(), [40, 36]); await s.box(5000, 0); await until(frame, [40, 36]);
  const row = await s.at(20, 120); await s.p.mouse.click(b.x + 200, b.y + 120); await until(line, 'B' + row); const [, y] = await frame(); await s.box(5030, 0); await until(async () => (await frame())[1], y - 30);
  // With the arrow keys nothing goes behind what stays.
  for (let i = 0; i < 12; i++) await s.p.keyboard.press('ArrowUp'); const top = await frame(); assert.ok(top[1] >= 72, String(top)); await until(() => s.at(200, top[1] + 10), await s.p.evaluate(async at => String((await T.g.get(at)) ?? ''), await line()));
  // What is typed there shows at once, however far down we are.
  await s.box(9000, 900); await s.p.evaluate(() => T.g.set('a1', 'thing')); await until(() => s.at(60, 54), 'thing'); await until(() => s.p.evaluate(() => { const r = T.el.querySelector('grid-let').shadowRoot.querySelector('.pins .row'); return [...r.children].map(c => c.textContent).includes('far'); }), true);
});
test('rows and columns are pinned and let go from the menu', async t => {
  const s = await open(t); await s.p.evaluate(() => T.g.apply({ ops: [{ op: 'headings', sheet: 's1', rows: 0 }] })); await s.root.locator('[aria-rowindex="4"]>[aria-colindex="3"]').click(); await s.act('Keep rows 1 to 3 in view'); await until(() => s.root.locator('.pins .row').count(), 3);
  await s.act('Keep columns A to B in view'); await s.box(3000, 500); await until(() => s.at(60, 54 + 36), 'milk 1'); await until(() => s.at(200, 54 + 72), '2'); await s.act('Let everything scroll'); await until(() => s.root.locator('.pins .row').count(), 0); await until(async () => (await s.at(60, 54)) !== 'item', true);
  // Too many for the screen: as many as leave room for the others.
  await s.p.evaluate(() => T.g.apply({ ops: [{ op: 'freeze', sheet: 's1', rows: 500, cols: 50 }] })); await until(async () => { const n = await s.root.locator('.pins .row').count(); return n > 3 && n < 8; }, true); await s.box(8000, 1500); await until(async () => Number(await s.at(20, 320)) > 200, true);
});
test('a sheet inside another page can do without titles, addresses or both', async t => {
  for (const [options, top, left] of [[{ titles: false }, 'A', '1'], [{ addresses: false }, 'item', 'item'], [{ titles: false, addresses: false }, 'item', 'item']]) {
    const s = await open(t, options), name = Object.keys(options).join('-'); await until(() => s.at(60, 18), top, name); assert.equal(await s.at(20, 54), options.titles === false && left === 'item' ? 'green tea 1'.replace('green tea', 'milk') : left, name); await s.shot('without-' + name);
    const b = await s.root.locator('.box').boundingBox(); await s.box(2000, 0); await until(async () => /\d\d$/.test(await s.at(70, 200)), true); const want = await s.at(70, 200); await s.p.mouse.click(b.x + 70, b.y + 200); await until(() => s.p.evaluate(async () => { const [a] = T.picked.slice(-1); return String(await T.g.get(`a${a.row + 1}`)); }), want, name);
  }
  const s = await open(t); await s.act('Hide row numbers and column letters'); await until(() => s.at(20, 54), 'item'); await s.act('Hide column names'); await until(() => s.at(20, 18), 'item'); await s.act('Show row numbers and column letters'); await until(() => s.at(20, 54), '1'); await s.act('Show column names'); await until(() => s.at(60, 18), 'A item');
});

test('a search is the same as lines and as a formula', () => {
  const { read, write } = where;
  for (const t of ['item is "tea"', 'item contains "a ""b"" (c)" and [unit price] >= 5', '(a > 1 or isblank(b)) and not isblank(c)', 'a is not 5 or (b is yes and c > -1.5 and not isblank(c))', 'not a contains "x" or not [b c] contains "y"', 'day >= date(2026, 3, 4)', 'a < 5 and not isblank(a)', 'a is 0 and not isblank(a)', '(a <= 5 and not isblank(a) and b is "x") or c > 1', '(a is 1 or (b is 2 and (c is 3 or d is 4))) and e is 5', 'C2 is 4']) { const g = read(t); assert.ok(g, t); assert.equal(write(g), t); }
  assert.equal(read('a < 5 and not isblank(a)').list.length, 1); assert.equal(write(read('=A = 1 AND b <> "x"')), 'A is 1 and b is not "x"'); assert.equal(write(read('((a is 1))')), 'a is 1');
  for (const t of ['a is blank', 'a + 1 > 2', 'sum(a) > 1', 'a > b', 'a is', '"x" is a', '(a is 1', 'a is 1 b', 'not (a is 1)', 'a is date(1, 2)', 'a is 1 and', '('.repeat(5000) + 'a']) assert.equal(read(t), null, t);
});
test('searching with lines and groups', async t => {
  const s = await open(t), rows = f => Array.from({ length: 300 }, (_, i) => i + 1).filter(f), { dialog } = s, line = i => dialog.locator('.rule').nth(i), set = async (i, col, how, value) => { await line(i).getByLabel('Column').selectOption(col); await line(i).getByLabel('How').selectOption(how); if (value !== undefined) { const v = line(i).getByLabel('Value'); if (await v.evaluate(e => e.tagName) === 'SELECT') await v.selectOption(value); else await v.fill(value); } }, go = () => dialog.getByRole('button', { name: 'Search', exact: true }).click(), text = () => dialog.locator('.formula textarea').inputValue();
  await s.act('Search this sheet…'); await set(0, 'item', 'has', 'tea'); await dialog.getByRole('button', { name: '+ Add a group' }).click(); await set(1, 'unit price', 'less', '3'); await dialog.locator('.inner').getByRole('button', { name: '+ Add a line' }).click(); await set(2, 'sold', 'is', 'yes'); await s.shot('search');
  assert.equal(await text(), 'item contains "tea" and ([unit price] < 3 and not isblank([unit price]) or sold is yes)'); await go(); await until(() => dialog.count(), 0); const want = rows(r => r % 3 !== 1 && (r % 10 && r % 7 < 3 || r % 2 === 0)); await until(s.shown, want); await s.root.getByText(`Showing ${want.length} of 300 rows.`).waitFor(); await s.shot('searched');
  // It comes back as it was, and can be changed there or as a formula.
  await s.root.getByRole('button', { name: 'Change…' }).click(); await until(() => dialog.locator('.rule').count(), 3); assert.equal(await line(1).getByLabel('Value').inputValue(), '3'); await dialog.locator('.inner').getByRole('button', { name: 'Remove this group' }).click(); await set(0, 'day', 'least', '2026-08-01'); await go(); await until(s.shown, rows(r => 46000 + r >= 46235));
  await s.root.getByRole('button', { name: 'Change…' }).click(); await dialog.getByText('As a formula').click(); await dialog.locator('.formula textarea').fill('item contains "milk" or sold is no'); await until(() => dialog.locator('.rule').count(), 2); await dialog.locator('.formula textarea').fill('[unit price] * 2 > 11'); await dialog.getByText('This formula is your own.').waitFor(); await go(); await until(s.shown, rows(r => r % 10 && r % 7 === 6));
  await s.root.getByRole('button', { name: 'Change…' }).click(); await dialog.locator('.formula textarea').fill('price > 5'); await go(); await dialog.getByRole('alert').getByText(/price/).waitFor(); await dialog.getByRole('button', { name: 'Show all rows' }).click(); await until(s.shown, rows(() => true));
  await s.act('Search this sheet…'); await set(0, 'unit price', 'more', ''); await go(); await dialog.getByText('Fill this in first.').waitFor(); await line(0).getByLabel('Value').fill('lots'); await go(); await dialog.getByText('That needs a number').waitFor(); await line(0).getByLabel('Value').fill('5.5'); await s.p.keyboard.press('Enter'); await until(s.shown, rows(r => r % 10 && r % 7 === 6));
  await s.root.getByRole('button', { name: 'Show all' }).click(); await until(s.shown, rows(() => true));
});
test('on a phone, in a sheet that can\'t be changed, and for the page around it', async t => {
  const s = await open(t, { readOnly: true }, {}, 'phone'); await s.act('Search this sheet…'); await s.dialog.getByRole('button', { name: '+ Add a group' }).click(); await s.shot('search-phone'); const wide = await s.dialog.evaluate(d => d.scrollWidth - d.clientWidth); assert.equal(wide, 0); await s.dialog.locator('.inner').getByRole('button', { name: 'Remove this group' }).click();
  await s.dialog.locator('.rule').getByLabel('Value').fill('milk 1'); await s.dialog.getByRole('button', { name: 'Search', exact: true }).click(); await until(async () => (await s.shown()).slice(0, 3), [1, 10, 13]); await s.root.getByRole('button', { name: 'Show all' }).click(); await until(async () => (await s.shown()).length, 300);
  await s.p.evaluate(() => T.g.search('[unit price] is 6 and sold is yes')); await until(async () => (await s.shown()).slice(0, 2), [6, 34]); assert.match(await s.p.evaluate(() => T.g.search('nothing is 6').then(() => '', e => e.code + e.message)), /^bad_value.*nothing/); await s.p.evaluate(() => T.g.search(null)); await until(async () => (await s.shown()).length, 300);
  const off = await open(t, { search: false }); await off.root.getByRole('button', { name: 'Do…' }).click(); assert.equal(await off.dialog.getByRole('button', { name: 'Search this sheet…' }).count(), 0);
});
void formula;

test('the professional look: other values for the same names, and a page\'s own still win', async t => {
  const s = await open(t, { style: 'professional', scripts: true }), look = () => s.p.evaluate(() => { const r = T.el.querySelector('grid-let').shadowRoot, css = (q, k) => getComputedStyle(r.querySelector(q))[k]; return [css('.body .row', 'height'), css('.app', 'fontSize'), css('.frame', 'borderTopColor'), r.querySelector('.do').textContent]; });
  await s.root.locator('[aria-rowindex="4"]>[aria-colindex="3"]').click(); await until(look, ['28px', '13px', 'rgb(31, 95, 209)', 'Actions']); await s.shot('professional'); await s.p.addStyleTag({ url: '/own.css' }); await until(look, ['40px', '14px', 'rgb(217, 72, 15)', 'Actions']);
  await s.root.getByRole('button', { name: 'Actions' }).click(); await until(async () => (await s.dialog.locator('.acts h3').allTextContents()).slice(0, 5), ['Column "unit price"', 'Row 3', 'Cells', 'Sheet', 'Show and hide']);
});
