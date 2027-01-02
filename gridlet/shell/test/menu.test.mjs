// The menus in the real product, on the real core in a real browser.
// GRIDLET_CORE=path uses a core that is built already, else it is built first. MENU_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore, book, formula, sheet } from './engine/core.mjs';
import { finger, launch, notWebkit, patient, webkit } from './browser.mjs';

let browser, site;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body><input id=before>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({
    core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts, textSize: options.textSize })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:420px}' },
  }))]);
});
after(async () => { await browser?.close(); site?.close(); });

const DEVICES = { desktop: { viewport: { width: 1100, height: 760 } }, tablet: { viewport: { width: 820, height: 1100 }, hasTouch: true, isMobile: true }, phone: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } };
async function open(t, path = '/test.html', device = 'desktop', ignore = /^$/) {
  const ctx = await browser.newContext(DEVICES[device]), p = await ctx.newPage(), errors = [];
  p.setDefaultTimeout(patient(8000));
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !ignore.test(m.text())) errors.push(m.text()); });
  await p.goto(site.url + path);
  if (path === '/test.html') await p.waitForFunction(() => !!globalThis.T);
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  return p;
}
const shot = async (p, name) => { if (process.env.MENU_SHOTS) await p.screenshot({ path: `${process.env.MENU_SHOTS}/${name}.png` }); };
const until = async (f, want, what = '') => {
  let got; const stop = Date.now() + patient(6000);
  for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
};
const n = v => ({ t: 'number', v }), x = v => ({ t: 'text', v });
/** Headings typed in row 1, three things below, and a formula in D2. */
async function stall(p, options = {}) {
  const cells = [];
  [[x('Item'), x('Price'), x('Many'), x('Total')], [x('Tea'), n(2.5), n(3), formula('b2 * c2')], [x('Jam'), n(5), n(2), formula('b3 * c3')], [x('Ice'), n(1), n(4), formula('b4 * c4')]]
    .forEach((r, row) => r.forEach((content, col) => cells.push({ row, col, content })));
  await p.evaluate(([book, options]) => T.make({ book, ...options }), [book(sheet({ cells })), options]);
  const root = p.locator('#a'), cell = (r, c) => root.locator(`:is(.pins,.body) [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`);
  const head = c => root.locator(`.heads [aria-colindex="${c + 2}"]`), number = r => root.locator(`:is(.pins,.body) [aria-rowindex="${r + 2}"] > [role=rowheader]`);
  const menu = root.getByRole('menu'), item = name => menu.getByRole('menuitem', { name, exact: true }), dialog = root.getByRole('dialog');
  const right = async (l, name) => { await l.click({ button: 'right' }); await item(name).click(); await until(() => dialog.count(), 0); };
  const all = (at = 'a1:d4') => p.evaluate(at => T.g.read(at), at), have = (want, what, at) => until(() => all(at), want, what);
  const act = async name => { await root.getByRole('button', { name: 'Do…' }).click(); await dialog.getByRole('button', { name, exact: true }).click(); };
  return { root, cell, head, number, menu, item, dialog, right, all, have, act, note: root.locator('.note'), key: k => p.keyboard.press(k) };
}
const TOP = ['Item', 'Price', 'Many', 'Total'], TEA = ['Tea', 2.5, 3, 7.5], JAM = ['Jam', 5, 2, 10], ICE = ['Ice', 1, 4, 4], NONE = [null, null, null, null], START = [TOP, TEA, JAM, ICE];

test('text in three sizes: the sheet grows with it, the book doesn\'t, and the device remembers', async t => {
  const p = await open(t), s = await stall(p), size = () => s.cell(1, 1).evaluate(c => { const b = c.getBoundingClientRect(); return [parseFloat(getComputedStyle(c).fontSize), b.width, b.height].map(Math.round); });
  const book = () => p.evaluate(() => T.g.save().then(b => JSON.stringify(b.sheets))), was = await book();
  assert.deepEqual(await size(), [15, 120, 36]); await s.act('Larger text'); assert.deepEqual(await size(), [19, 150, 45]); await s.act('Larger text'); assert.deepEqual(await size(), [23, 180, 54]); await shot(p, 'largest');
  assert.equal(await book(), was); await s.root.getByRole('button', { name: 'Do…' }).click(); await s.dialog.getByRole('button', { name: 'Smaller text' }).waitFor(); assert.equal(await s.dialog.getByRole('button', { name: 'Larger text' }).count(), 0); await s.key('Escape'); await until(() => s.dialog.count(), 0);
  // A width pulled at this size is kept as it would be at the normal one, and the editor covers its cell.
  const grip = await s.head(0).locator('.grip').boundingBox(); await p.mouse.move(grip.x + 5, grip.y + 9); await p.mouse.down(); await p.mouse.move(grip.x + 50, grip.y + 9, { steps: 4 }); await p.mouse.up();
  await until(() => p.evaluate(() => T.g.save().then(b => b.sheets[0].columns[0]?.px)), 150); await until(async () => Math.round((await s.cell(1, 0).boundingBox()).width), 225);
  await s.cell(2, 1).dblclick(); const [ed, cell] = await Promise.all([s.root.locator('.ed').boundingBox(), s.cell(2, 1).boundingBox()]); assert.ok(Math.abs(ed.x - cell.x) < 2 && Math.abs(ed.y - cell.y) < 2 && ed.height >= cell.height - 1, JSON.stringify([ed, cell])); await s.key('Escape');
  await p.evaluate(() => T.g.destroy()); const again = await stall(p); assert.equal(await again.cell(1, 1).evaluate(c => parseFloat(getComputedStyle(c).fontSize)), 22.5);
  await again.act('Smaller text'); await again.act('Smaller text'); assert.equal(await again.cell(1, 1).evaluate(c => c.getBoundingClientRect().height), 36);
  // The page may start with another size, and may keep the choice to itself.
  await p.evaluate(() => { localStorage.clear(); return T.g.destroy(); }); const big = await stall(p, { textSize: 'large' }); assert.equal(await big.cell(1, 1).evaluate(c => parseFloat(getComputedStyle(c).fontSize)), 18.75);
  await p.evaluate(() => { localStorage.setItem('gridlet-text-size', 'largest'); return T.g.destroy(); }); const fixed = await stall(p, { textSize: false }); assert.equal(await fixed.cell(1, 1).evaluate(c => parseFloat(getComputedStyle(c).fontSize)), 15);
  await fixed.root.getByRole('button', { name: 'Do…' }).click(); await fixed.dialog.getByRole('button', { name: 'Redo' }).waitFor(); assert.equal(await fixed.dialog.getByRole('button', { name: /^(Larger|Smaller) text/ }).count(), 0);
});

test('undo is a button in words, messages wait for the person, and a long press has nothing that Do… hasn\'t', async t => {
  const p = await open(t), s = await stall(p), undo = s.root.locator('.line').getByRole('button', { name: 'Undo' });
  await s.cell(1, 1).click(); await p.keyboard.type('9'); await undo.click(); await s.have(START);
  for (const place of [s.cell(1, 1), s.head(1), s.number(2)]) {
    await place.click({ button: 'right' }); await s.menu.waitFor(); const few = (await s.menu.getByRole('menuitem').allTextContents()).filter(x => x !== 'More…'); await s.key('Escape'); await until(() => s.dialog.count(), 0);
    await s.root.getByRole('button', { name: 'Do…' }).click(); await s.dialog.getByRole('button', { name: 'Redo' }).waitFor(); const many = await s.dialog.getByRole('button').evaluateAll(l => l.map(b => b.firstChild?.textContent)); assert.deepEqual(few.filter(f => !many.some(m => m === f)), []); await s.key('Escape'); await until(() => s.dialog.count(), 0);
  }
  await p.evaluate(() => T.g.destroy()); const r = await stall(p, { readOnly: true }); await r.cell(0, 0).waitFor(); assert.equal(await r.root.locator('.undo').isVisible(), false);
  // A clock that only runs when told.
  const q = await open(t), w = await stall(q); await q.clock.install(); await w.right(w.cell(1, 0), 'Copy'); await until(() => w.note.textContent(), 'Copied 1 cell.'); await q.clock.runFor(120000); assert.ok(await w.note.isVisible()); await w.cell(2, 0).click(); await until(() => w.note.isVisible(), false);
});

test('right-click on a cell: the menu fits the place, and its actions work', async t => {
  const p = await open(t), s = await stall(p);
  await s.cell(2, 1).click({ button: 'right' }); await s.menu.waitFor(); await shot(p, 'cell');
  assert.deepEqual(await s.menu.getByRole('menuitem').allTextContents(), ['Cut', 'Copy', 'Paste', 'Style…', 'Sort by column B, smallest first', 'Add up column B', 'Add a row above', 'Delete this row', 'More…']);
  await s.key('ArrowUp'); assert.equal(await p.evaluate(() => T.el.querySelector('grid-let').shadowRoot.activeElement.textContent), 'More…');
  await s.key('Escape'); await until(() => s.dialog.count(), 0);
  // The keyboard is back in the sheet: a letter goes into the cell.
  await p.keyboard.type('6'); await s.key('Enter'); await until(async () => (await s.all())[2][1], 6); await s.key('Control+z'); await s.have(START, 'undone');
  await s.right(s.cell(2, 0), 'Add a row above'); await s.have([TOP, TEA, NONE, JAM], 'added'); await s.key('Control+z'); await s.have(START);
  await s.right(s.cell(2, 0), 'Delete this row'); await s.have([TOP, TEA, ICE, NONE], 'deleted'); await s.key('Control+z'); await s.have(START);
  // A press beside the menu closes it and does nothing else.
  await s.cell(2, 0).click({ button: 'right' }); await s.menu.waitFor(); await p.mouse.click(600, 330); await until(() => s.dialog.count(), 0); await s.have(START);
  // The menu key, which Safari doesn't know, and a corner of the window, where it must still be in view.
  if (!webkit) await s.key('ContextMenu'); else await s.cell(2, 0).click({ button: 'right' }); await s.menu.waitFor(); await s.key('Escape');
  await s.cell(8, 6).click({ button: 'right' }); const b = await s.menu.boundingBox(), v = p.viewportSize(); assert.ok(b.x + b.width <= v.width && b.y + b.height <= v.height, JSON.stringify(b));
});

test('sorting keeps headings on top, totals sit at the bottom, and undo takes both back', async t => {
  const p = await open(t), s = await stall(p);
  await s.right(s.head(1), 'Sort by column B, smallest first'); await s.have([TOP, ICE, TEA, JAM], 'sorted'); assert.match(await s.note.textContent(), /Row 1 looks like headings/);
  await s.note.getByRole('button', { name: 'Undo' }).click(); await s.have(START); assert.equal(await p.evaluate(() => T.g.save().then(b => b.sheets[0].headings)), 0);
  await s.right(s.head(0), 'Sort by column A, Z to A'); await s.have([TOP, TEA, JAM, ICE], 'by text');
  await s.right(s.head(3), 'Add up column D'); const total = s.root.locator('.tots [aria-colindex="5"]'); await until(() => total.textContent(), '21.5'); await shot(p, 'total');
  await s.right(s.head(1), 'Add up column B'); await until(() => s.root.locator('.tots [aria-colindex="3"]').textContent(), '8.5');
  await p.evaluate(() => T.g.set('b2', 10)); await until(() => total.textContent(), '44');
  await s.right(s.head(1), 'Sort by column B, biggest first'); await until(() => total.textContent(), '44');
  await s.right(s.head(3), 'Remove the total of column D'); await until(() => total.textContent(), '');
});

test('columns: name one, use the name, add and delete, also after others have come and gone', async t => {
  const p = await open(t), s = await stall(p);
  await s.right(s.head(1), 'Add a column before'); await s.have([['Item', null, 'Price', 'Many'], ['Tea', null, 2.5, 3], ['Jam', null, 5, 2], ['Ice', null, 1, 4]], 'added');
  await s.head(2).click({ button: 'right' }); await s.item('Name column C…').click(); const field = s.dialog.getByRole('textbox');
  await field.fill('sum]'); await s.key('Enter'); await s.dialog.locator('.wrong:not([hidden])').waitFor(); await shot(p, 'name');
  await field.fill('price'); await s.key('Enter'); await until(() => s.dialog.count(), 0); await until(() => s.head(2).locator('b').textContent(), 'price');
  await s.cell(6, 0).click(); await p.keyboard.type('=sum(price)'); await s.key('Enter'); await until(async () => (await s.all('a7'))[0][0], 8.5);
  await s.right(s.head(2), 'Sort by "price", smallest first'); await until(async () => (await s.all('c1:c4')).flat(), ['Price', 1, 2.5, 5]);
  await s.right(s.head(1), 'Delete column B'); await s.have([TOP, ICE, TEA, JAM], 'deleted'); await s.right(s.head(1), 'Add up "price"'); await until(() => s.root.locator('.tots [aria-colindex="3"]').textContent(), '8.5');
  await s.number(1).click({ button: 'right' }); await s.item('Add a row below').waitFor(); await s.item('Delete this row').click(); await s.have([TOP, TEA, JAM, NONE], 'row');
});

test('Do… finds actions, cells and text; a formula goes down; the line can hide', async t => {
  const p = await open(t), s = await stall(p), at = () => s.root.locator('.at').textContent();
  await s.cell(1, 4).click(); await p.keyboard.type('=b2+1'); await s.key('Enter'); await until(() => s.cell(1, 4).textContent(), '3.5'); await s.cell(1, 4).click(); await s.act('Copy this formula down'); await until(async () => (await s.all('e1:e5')).flat(), [null, 3.5, 6, 2, null]);
  await s.key('Control+k'); const field = s.dialog.getByRole('searchbox'); await field.waitFor(); await shot(p, 'do'); await field.fill('b3'); await s.key('Enter'); await until(at, 'B3');
  await s.key('Control+k'); await field.fill('ice'); await s.dialog.getByRole('button', { name: 'Find "ice"' }).click(); await until(at, 'A4');
  await s.key('Control+k'); await field.fill('ice'); await s.dialog.getByRole('button', { name: 'Find "ice"' }).click(); await until(at, 'B1'); // Price
  await s.key('Control+k'); await field.fill('ice'); await s.dialog.getByRole('button', { name: 'Find "ice"' }).click(); await until(at, 'A4');
  await s.key('Control+k'); await field.fill('zebra'); await s.key('Enter'); await until(() => s.note.textContent(), '"zebra" isn\'t on this sheet.');
  await s.key('Control+k'); await field.fill('del row'); await s.key('Escape'); await until(() => s.dialog.count(), 0);
  await s.act('Hide the top line'); await until(() => s.root.locator('.line').isVisible(), false);
  await s.cell(2, 1).click({ button: 'right' }); await s.item('More…').click(); await s.dialog.getByRole('button', { name: 'Show the top line' }).click(); await until(() => s.root.locator('.line').isVisible(), true);
});

test('style: every press shows at once, on all that is selected', async t => {
  const p = await open(t), s = await stall(p);
  await s.cell(1, 1).click(); await s.cell(3, 1).click({ modifiers: ['Shift'] }); await s.cell(2, 1).click({ button: 'right' }); await s.item('Style…').click();
  const press = name => s.dialog.getByRole('button', { name, exact: true }).first().click();
  await press('Bold'); await press('$1.00'); await press('Green'); await until(() => s.cell(3, 1).textContent(), '$1.00'); await shot(p, 'style');
  await until(() => s.cell(3, 1).evaluate(e => { const c = getComputedStyle(e); return [c.fontWeight, c.backgroundColor, c.color]; }), ['600', 'rgb(205, 236, 203)', 'rgb(22, 22, 21)']);
  await press('Remove all styling'); await until(() => s.cell(3, 1).textContent(), '1'); await press('OK'); await until(() => s.dialog.count(), 0); await s.have(START);
});

for (const allowed of [true, false]) test(`cut, copy and paste from the menu, ${allowed ? 'with' : 'without'} the clipboard`, notWebkit(allowed && 'Safari asks each time, with a button of its own'), async t => {
  const p = await open(t, '/test.html', 'desktop', /clipboard|Clipboard/);
  if (allowed) await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  else await p.evaluate(() => { for (const f of ['read', 'write', 'readText', 'writeText']) navigator.clipboard[f] = () => Promise.reject(new DOMException('no', 'NotAllowedError')); });
  const s = await stall(p);
  if (!allowed) { await s.right(s.cell(5, 0), 'Paste'); await until(async () => /didn't let us paste/.test(await s.note.textContent()), true); }
  await s.right(s.cell(1, 3), 'Copy'); await until(() => s.note.textContent(), 'Copied 1 cell.');
  await s.right(s.cell(1, 4), 'Paste'); await until(async () => (await s.all('e2'))[0][0], 22.5); // c2 * d2: references move along
  await s.right(s.cell(1, 0), 'Cut'); await until(async () => /Now choose/.test(await s.note.textContent()), true); await s.right(s.cell(5, 0), 'Paste'); await until(async () => (await s.all('a2:a6')).flat(), [null, 'Jam', 'Ice', null, 'Tea']);
  if (allowed) { await p.evaluate(() => navigator.clipboard.writeText('1\t2\n3\t4')); await s.right(s.cell(7, 0), 'Paste'); await until(() => s.all('a8:b9'), [[1, 2], [3, 4]]); }
});

test('typing works at once after every window, however it was closed', async t => {
  const p = await open(t), s = await stall(p), lands = async what => { await s.cell(5, 1).click(); await p.keyboard.type('9'); await s.key('Enter'); await until(async () => (await s.all('b6'))[0][0], 9, what); await s.key('Control+z'); await until(async () => (await s.all('b6'))[0][0], null, what); };
  const press = name => s.dialog.getByRole('button', { name, exact: true }).click();
  for (const [what, item, button] of [['style', 'Style…', 'OK'], ['name', 'Name column B…', 'OK'], ['name, cross', 'Name column B…', 'Close'], ['filter', 'Show only some column B…', 'OK'], ['filter, cross', 'Show only some column B…', 'Close']]) {
    await s.head(1).click({ button: 'right' }); await s.item(item).click(); await press(button); await until(() => s.dialog.count(), 0, what); await lands(what);
  }
  await s.root.getByRole('button', { name: 'Do…' }).click(); await press('Close'); await lands('list');
});

test('read-only: only what changes nothing', async t => {
  const p = await open(t), s = await stall(p, { readOnly: true });
  await s.cell(1, 1).click({ button: 'right' }); await s.menu.waitFor(); assert.deepEqual(await s.menu.getByRole('menuitem').allTextContents(), ['Copy', 'More…']);
});

test('sheets: add, turn, rename, move, delete, and each keeps its place', async t => {
  const p = await open(t), s = await stall(p), tab = name => s.root.getByRole('tab', { name, exact: true }), at = () => s.root.locator('.at').textContent(), tabs = want => until(() => s.root.getByRole('tab').allTextContents(), want, 'tabs:');
  assert.equal(await s.root.locator('.tabs').isVisible(), false); await p.evaluate(() => T.g.apply({ label: 'x', ops: [{ op: 'name', target: { target: 'sheet', sheet: 's1' }, to: 'Shop' }] }));
  await s.cell(2, 1).click(); await s.act('Add a sheet'); await tabs(['Shop', 'Sheet 2']); await until(at, 'A1'); await until(() => tab('Sheet 2').getAttribute('aria-selected'), 'true');
  await p.keyboard.type('=Shop!b3*2'); await s.key('Enter'); await until(() => s.cell(0, 0).textContent(), '10'); await shot(p, 'tabs');
  await tab('Shop').click(); await until(at, 'B3'); await until(() => s.cell(0, 0).textContent(), 'Item'); await p.keyboard.type('7'); await s.key('Enter'); await tab('Sheet 2').click(); await until(at, 'A2'); await until(() => s.cell(0, 0).textContent(), '14');
  await tab('Sheet 2').click(); await s.item('Rename "Sheet 2"…').click(); await s.dialog.getByRole('textbox').fill('shop'); await s.key('Enter'); await s.dialog.locator('.wrong:not([hidden])').waitFor(); await s.dialog.getByRole('textbox').fill('Sums'); await s.key('Enter'); await tabs(['Shop', 'Sums']);
  await tab('Sums').click({ button: 'right' }); await s.item('Move this sheet left').click(); await tabs(['Sums', 'Shop']);
  await tab('Shop').click(); await s.root.getByRole('button', { name: 'Add a sheet' }).click(); await tabs(['Sums', 'Shop', 'Sheet 3']);
  await tab('Sheet 3').focus(); await s.key('ArrowLeft'); await until(() => tab('Shop').getAttribute('aria-selected'), 'true'); await tab('Shop').click(); await s.item('Delete "Shop"').click(); await tabs(['Sums', 'Sheet 3']);
  await s.note.getByRole('button', { name: 'Undo' }).click(); await tabs(['Sums', 'Shop', 'Sheet 3']);
  // Going to another sheet finishes what was being typed.
  await tab('Sheet 3').click(); await until(at, 'A1'); await p.keyboard.type('hello'); await tab('Shop').click(); await tab('Sheet 3').click(); await until(() => s.cell(0, 0).textContent(), 'hello');
});

test('filters: by ticking, by number, by text; the strip shows all again', async t => {
  const p = await open(t), s = await stall(p), strip = s.root.locator('.strip'), rows = want => until(() => p.evaluate(() => [...T.el.querySelector('grid-let').shadowRoot.querySelectorAll(':is(.pins,.body) .row')].slice(0, 4).map(r => r.children[1].textContent)), want, 'rows:'), ok = () => s.dialog.getByRole('button', { name: 'OK' }).click();
  await s.right(s.cell(0, 0), 'More…').catch(() => {}); await s.dialog.getByRole('button', { name: 'Keep row 1 on top as headings' }).click();
  await s.right(s.head(3), 'Add up column D'); const total = s.root.locator('.tots [aria-colindex="5"]'); await until(() => total.textContent(), '21.5');
  // The little arrow in a selected heading opens the same menu.
  await s.head(0).locator('.more').click(); await s.item('Show only some column A…').click(); await s.dialog.getByLabel('Jam').uncheck(); await shot(p, 'filter'); await ok();
  await rows(['Item', 'Tea', 'Ice', '']); await until(async () => /^Showing 2 of 3 rows\./.test(await strip.textContent()), true); await until(() => total.textContent(), '21.5'); await shot(p, 'filtered');
  await s.head(1).click({ button: 'right' }); await s.item('Show only some column B…').click(); await s.dialog.getByRole('combobox').selectOption('more'); await ok(); await until(() => s.dialog.locator('.wrong').textContent(), 'Fill this in first.');
  await s.dialog.getByRole('textbox').fill('2'); await ok(); await rows(['Item', 'Tea', '', '']); await s.cell(1, 1).click(); await p.keyboard.type('1'); await s.key('Enter'); await strip.getByRole('button', { name: 'Check again' }).click(); await until(async () => /^Showing 0 of 3/.test(await strip.textContent()), true);
  await strip.getByRole('button', { name: 'Show all' }).click(); await rows(['Item', 'Tea', 'Jam', 'Ice']); await until(() => strip.isVisible(), false); await s.key('Control+z'); await until(async () => /^Showing 0 of 3/.test(await strip.textContent()), true); await strip.getByRole('button', { name: 'Show all' }).click();
  await s.head(0).click({ button: 'right' }); await s.item('Show only some column A…').click(); await s.dialog.getByRole('combobox').selectOption('contains'); await s.dialog.getByRole('textbox').fill('E'); await ok(); await rows(['Item', 'Tea', 'Ice', '']);
  await s.head(0).click({ button: 'right' }); await s.item('Show only some column A…').click(); assert.equal(await s.dialog.getByRole('textbox').inputValue(), 'E'); await s.dialog.getByRole('button', { name: 'Show all of them' }).click(); await until(() => strip.isVisible(), false);
});

for (const device of ['tablet', 'phone']) test(`press and hold on a ${device}`, async t => {
  const p = await open(t, '/test.html', device), s = await stall(p), f = await finger(p);
  const hold = async l => {
    const b = await l.boundingBox();
    await f.down(b.x + b.width / 2, b.y + b.height / 2); await s.menu.waitFor(); await new Promise(r => setTimeout(r, 250)); await f.up();
    await new Promise(r => setTimeout(r, 150)); assert.equal(await s.menu.count(), 1, 'lifting the finger keeps it open');
  };
  await hold(s.cell(2, 1)); await shot(p, `${device}-cell`);
  for (const b of await s.menu.getByRole('menuitem').all()) { const r = await b.boundingBox(), v = p.viewportSize(); assert.ok(r.height >= 43.5 && r.x >= 0 && r.x + r.width <= v.width && r.y + r.height <= v.height, JSON.stringify(r)); }
  await s.key('Escape');
  // The corner stretches the selection, up and down again, and changes nothing until asked to.
  await s.cell(4, 0).tap(); await p.keyboard.type('1'); await s.key('Enter'); await p.keyboard.type('2'); await s.key('Enter'); await until(() => s.all('a5:a6'), [[1], [2]]); await new Promise(r => setTimeout(r, 700)); await s.cell(4, 0).tap(); await s.root.locator('.handle').waitFor();
  const drag = async (r, c) => {
    const a = await s.root.locator('.handle').boundingBox(), b = await s.cell(r, c).boundingBox(); let x = a.x + a.width / 2, y = a.y + a.height / 2; const to = { x: b.x + 20, y: b.y + b.height / 2 };
    await f.down(x, y);
    for (let i = 1; i <= 6; i++) await f.move(x + (to.x - x) * i / 6, y + (to.y - y) * i / 6);
    await f.up();
  }, at = () => s.root.locator('.at').textContent();
  await drag(6, 0); await until(at, 'A5:A7'); await shot(p, `${device}-select`); await drag(5, 0); await until(at, 'A5:A6'); await drag(6, 0); await until(at, 'A5:A7'); assert.deepEqual(await s.all('a5:a7'), [[1], [2], [null]]);
  await hold(s.cell(5, 0)); await s.item('Fill the rest from the start').tap(); await until(() => s.all('a5:a7'), [[1], [2], [3]]);
  for (let i = 0; i < 3; i++) await s.key('Control+z'); await until(() => s.all('a5:a7'), [[null], [null], [null]]);
  await hold(s.cell(2, 1)); await s.item('Delete this row').tap(); await s.have([TOP, TEA, ICE, NONE]);
  await hold(s.head(1)); await s.item('Sort by column B, biggest first').tap(); await s.have([TOP, TEA, ICE, NONE]);
  await hold(s.cell(1, 1)); await s.item('Style…').tap(); await s.dialog.getByRole('button', { name: 'Yellow' }).tap(); await shot(p, `${device}-style`); await s.dialog.getByRole('button', { name: 'OK' }).tap();
  await s.act('Add a sheet'); await s.root.getByRole('tab', { name: 'Sheet 2' }).waitFor(); await s.root.getByRole('tab').first().tap(); await until(() => s.cell(0, 0).textContent(), 'Item'); await s.head(1).tap(); await s.head(1).locator('.more').tap(); await s.item('Show only some column B…').tap(); await shot(p, `${device}-filter`); await s.dialog.getByLabel('2.5').tap(); await s.dialog.getByRole('button', { name: 'OK' }).tap(); await s.root.locator('.strip').waitFor(); await shot(p, `${device}-tabs`);
  await s.root.getByRole('button', { name: 'Do…' }).tap(); await s.dialog.getByRole('searchbox').waitFor(); await shot(p, `${device}-do`);
});
