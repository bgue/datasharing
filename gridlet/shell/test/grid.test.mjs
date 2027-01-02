// The grid, the cell editor and the line, in a real browser against a pretend core.
// GRID_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { build } from 'esbuild';
import { serve } from './grid-demo/build.mjs';
import { clipboard, finger, launch, mac, mayCopy, notWebkit } from './browser.mjs';

let browser, site;
before(async () => { [browser, site] = await Promise.all([launch(), serve()]); });
after(async () => { await browser?.close(); site?.close(); });

/** A page with a sheet on it, and short ways to drive it. Fails the test on any error in the page. */
async function sheet(t, kind = 'stall', { setup = {}, options = {}, ...context } = {}) {
  const c = await browser.newContext({ viewport: { width: 1000, height: 700 }, ...context }), p = await c.newPage(), errors = [], warnings = [];
  p.on('pageerror', e => errors.push(e.stack)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); if (m.type() === 'warning') warnings.push(m.text()); });
  await p.goto(site.url); await p.evaluate(([k, s, o]) => { start(k, s, o); grid.focus(); }, [kind, setup, options]);
  t.after(async () => { await c.close(); assert.deepEqual(errors, []); });
  const run = (f, x) => p.evaluate(f, x), press = async (...keys) => { for (const k of keys) await p.keyboard.press(k); };
  /** Waits until the pretend core has nothing left to say and the page is drawn. */
  const calm = async () => { await run(() => new Promise(r => setTimeout(() => requestAnimationFrame(() => setTimeout(r, 0)), 30))); };
  const spot = (row, col) => run(([row, col]) => { const b = grid.box.getBoundingClientRect(), a = grid.pixels({ top: row, bottom: row, left: col, right: col }); return [b.x + a.x - grid.box.scrollLeft + a.w / 2, b.y + a.y - grid.box.scrollTop + a.h / 2]; }, [row, col]);
  const clickAt = async (x, y, ...mods) => { for (const m of mods) await p.keyboard.down(m); await p.mouse.click(x, y); for (const m of mods) await p.keyboard.up(m); };
  const click = async (row, col, ...mods) => clickAt(...await spot(row, col), ...mods);
  const drag = async (from, to, steps = 4) => { await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(...to, { steps }); await p.mouse.up(); };
  const cell = (row, col) => run(([row, col]) => { const e = [...grid.root.querySelectorAll(`[aria-rowindex="${row + 2}"] > [aria-colindex="${col + 2}"]`)][0]; return e ? e.textContent : null; }, [row, col]);
  const state = () => run(() => ({
    at: grid.root.querySelector('.at').textContent, line: grid.line.input.value, sum: grid.root.querySelector('.sum:not([hidden])')?.textContent ?? '', note: grid.notes.el.hidden ? '' : grid.notes.el.textContent,
    active: [grid.sel.active.row, grid.sel.active.col], areas: grid.sel.rects.map(r => [r.top, r.left, r.bottom, r.right]), open: !!grid.editor.open, box: grid.editor.box.value, live: grid.live.textContent,
    focused: grid.root.activeElement === grid.editor.box, asked: core.log.filter(q => q.ask !== 'window').map(q => q.ask),
  }));
  const text = (row, col) => run(([r, c]) => core.text(r, c), [row, col]);
  const shot = async name => { if (process.env.GRID_SHOTS) await p.screenshot({ path: `${process.env.GRID_SHOTS}/${name}.png` }); };
  await calm();
  return { p, c, run, press, calm, spot, click, clickAt, drag, cell, state, text, shot, warnings, type: s => p.keyboard.type(s), cdp: () => c.newCDPSession(p) };
}
const wholeCol = (a, b = a) => [0, a, 1048575, b], wholeRow = (a, b = a) => [a, 0, b, 16383];

describe('typing and editing', () => {
  test('typing replaces the cell; Enter goes down, Tab right, and Enter after Tabs returns to the first column', async t => {
    const g = await sheet(t);
    await g.click(4, 0); await g.type('Tea'); assert.equal((await g.state()).line, 'Tea');
    await g.press('Tab'); await g.type('3'); await g.press('Tab'); await g.type('7'); await g.press('Enter');
    assert.deepEqual((await g.state()).active, [5, 0]); await g.calm();
    assert.deepEqual([await g.cell(4, 0), await g.cell(4, 1), await g.cell(4, 2)], ['Tea', '3.00', '7']);
    await g.press('Shift+Enter', 'Shift+Tab'); assert.deepEqual((await g.state()).active, [4, 0]);
  });
  test('typed text shows at once, before a slow core has answered, and stays if it is slow to send the view', async t => {
    const g = await sheet(t); await g.run(() => { core.delay = 250; });
    await g.click(5, 1); await g.type('99'); await g.press('Enter');
    assert.equal(await g.cell(5, 1), '99');
    await g.type('5'); await g.press('Enter'); assert.equal(await g.cell(6, 1), '5');
    await g.p.waitForTimeout(700); assert.deepEqual([await g.cell(5, 1), await g.cell(6, 1)], ['99.00', '5.00']);
  });
  test('F2 edits what is there, even before the core has said what that is; unchanged text sends nothing', async t => {
    const g = await sheet(t);
    await g.click(1, 1); await g.calm(); await g.press('F2'); assert.equal((await g.state()).box, '.75');
    await g.press('Enter'); await g.calm(); assert.deepEqual((await g.state()).asked, []);
    await g.click(5, 5); await g.calm(); await g.p.mouse.dblclick(...await g.spot(1, 1)); await g.calm(); assert.equal((await g.state()).box, '.75', 'a double click edits too'); await g.press('Escape', 'ArrowDown'); await g.calm();
    await g.run(() => { core.delay = 120; });
    await g.press('F2'); await g.type('5'); await g.p.waitForTimeout(400); assert.equal((await g.state()).box, '25'); await g.press('Escape');
    await g.press('ArrowDown', 'ArrowUp', 'ArrowUp'); await g.press('F2'); await g.type('9'); await g.press('Enter'); await g.p.waitForTimeout(600);
    assert.equal(await g.text(1, 1), '.759'); assert.equal(await g.text(2, 1), '2');
  });
  test('Escape puts everything back; arrows finish typing but move the caret after F2; Alt+Enter adds a line', async t => {
    const g = await sheet(t);
    await g.click(0, 0); await g.type('zzz'); await g.press('Escape'); await g.calm();
    assert.deepEqual([await g.cell(0, 0), (await g.state()).open, (await g.state()).line], ['Lemonade', false, 'Lemonade']);
    await g.type('Tea'); await g.press('ArrowRight'); assert.deepEqual((await g.state()).active, [0, 1]);
    await g.press('ArrowLeft'); await g.calm(); await g.press('F2', 'ArrowLeft'); await g.type('!'); await g.press('Enter'); await g.calm();
    assert.equal(await g.text(0, 0), 'Te!a');
    await g.type('one'); await g.press('Alt+Enter'); await g.type('two'); const h = await g.run(() => grid.editor.box.offsetHeight); await g.shot('two-lines'); await g.press('Enter'); await g.calm();
    assert.ok(h > 40, `box is ${h} px`); assert.equal(await g.text(1, 0), 'one\ntwo');
  });
  test('formulas: cells, ranges, headings and arrow keys put references in; F4 turns the dollars', async t => {
    const g = await sheet(t);
    await g.click(0, 3); await g.type('='); await g.click(0, 1); assert.equal((await g.state()).box, '=B1');
    await g.click(1, 1); assert.equal((await g.state()).box, '=B2', 'another tap replaces the reference');
    await g.type('*'); await g.click(1, 2); await g.shot('formula'); await g.press('Enter'); await g.calm();
    assert.deepEqual([await g.text(0, 3), await g.cell(0, 3)], ['=B2*C2', '15.00']);
    await g.type('=sum('); await g.drag(await g.spot(0, 1), await g.spot(3, 1)); await g.type(')'); assert.equal((await g.state()).box, '=sum(B1:B4)'); await g.press('Enter'); await g.calm();
    assert.equal(await g.cell(1, 3), '5.50');
    await g.type('='); await g.press('ArrowLeft', 'ArrowUp', 'F4'); assert.equal((await g.state()).box, '=$C$2');
    await g.press('F4'); assert.equal((await g.state()).box, '=C$2'); await g.press('F4', 'F4'); assert.equal((await g.state()).box, '=C2'); await g.press('Escape');
    await g.type('=sum('); const [x] = await g.spot(0, 2), top = await g.run(() => grid.rows.heads.getBoundingClientRect().y); await g.p.mouse.click(x, top + 15); assert.equal((await g.state()).box, '=sum(quantity'); await g.press('Escape');
    await g.type('="a'); await g.click(3, 0); await g.calm(); assert.equal(await g.text(2, 3), '="a', 'inside quotes a click finishes the edit');
  });
  test('the line edits the same cell, and both boxes show the same text', async t => {
    const g = await sheet(t);
    await g.click(2, 0); await g.calm(); await g.p.mouse.click(300, 45); await g.type('s'); const s = await g.state();
    assert.deepEqual([s.line, s.box, s.open], ['Muffinss', 'Muffinss', true]);
    await g.press('Enter'); await g.calm(); assert.equal(await g.text(2, 0), 'Muffinss'); assert.ok((await g.state()).focused);
  });
  test('a refused change is explained, and what was typed comes back', async t => {
    const g = await sheet(t); await g.run(() => { core.locked = true; });
    await g.click(0, 0); await g.type('precious'); await g.press('Enter'); await g.calm();
    assert.equal(await g.cell(0, 0), 'Lemonade'); assert.match((await g.state()).note, /may change now/);
    await g.p.getByRole('button', { name: 'Edit it again' }).click(); const s = await g.state(); assert.deepEqual([s.box, s.active, s.open], ['precious', [0, 0], true]);
  });
  test('keys pressed during a slow Ctrl+arrow act where it lands', async t => {
    const g = await sheet(t, 'million'); await g.click(0, 0); await g.run(() => { core.delay = 150; });
    await g.press('Control+ArrowDown', 'ArrowDown'); await g.type('end'); await g.press('Enter'); await g.p.waitForTimeout(900);
    assert.equal(await g.text(1000000, 0), 'end'); assert.equal(await g.text(0, 0), 'Item 1'); assert.equal(await g.text(1, 0), 'Item 2');
  });
});

describe('several cells', () => {
  test('Enter changes one cell and offers the rest; Ctrl+Enter changes all', async t => {
    const g = await sheet(t);
    await g.drag(await g.spot(0, 1), await g.spot(2, 2)); await g.calm(); let s = await g.state();
    assert.deepEqual([s.at, s.sum], ['B1:C3', 'Sum 36.25Average 7.25Count 6']); await g.shot('selection');
    await g.type('55'); await g.press('Enter'); await g.calm(); s = await g.state();
    assert.equal(s.note, 'Changed B1.Change all 6 selected'); await g.shot('offer');
    await g.p.getByRole('button', { name: 'Change all 6 selected' }).click(); await g.calm();
    assert.deepEqual([await g.cell(2, 2), await g.cell(2, 1), (await g.state()).note], ['55', '55.00', 'Changed 6 cells.Undo']); assert.ok((await g.state()).focused);
    await g.p.locator('.note').getByRole('button', { name: 'Undo' }).click(); await g.calm(); assert.equal(await g.cell(2, 2), 'lots'); assert.equal(await g.cell(0, 1), '55.00');
    await g.click(5, 0); await g.press('Shift+ArrowDown'); await g.type('=A1'); await g.press('Control+Enter'); await g.calm();
    assert.deepEqual([await g.text(5, 0), await g.text(6, 0)], ['=A1', '=A2']); assert.deepEqual((await g.state()).areas, [[5, 0, 6, 0]]);
  });
  test('mouse: Shift+click, Ctrl+click, headings, row numbers, the corner', async t => {
    const g = await sheet(t), heads = await g.run(() => grid.rows.heads.getBoundingClientRect().y + 15), head = async c => [(await g.spot(0, c))[0], heads], num = async r => [40, (await g.spot(r, 0))[1]];
    await g.click(1, 1); await g.click(3, 2, 'Shift'); assert.deepEqual((await g.state()).areas, [[1, 1, 3, 2]]);
    await g.click(5, 4, 'Control'); assert.deepEqual((await g.state()).areas, [[1, 1, 3, 2], [5, 4, 5, 4]]); assert.equal((await g.state()).at, '7 cells');
    await g.click(2, 2, 'Control'); assert.equal((await g.state()).at, '7 cells', 'overlaps count once');
    await g.p.mouse.click(...await head(1)); assert.deepEqual((await g.state()).areas, [wholeCol(1)]); assert.equal((await g.state()).at, 'B:B');
    await g.clickAt(...await head(3), 'Shift'); assert.deepEqual((await g.state()).areas, [wholeCol(1, 3)]);
    await g.p.mouse.click(...await num(2)); assert.deepEqual((await g.state()).areas, [wholeRow(2)]);
    await g.clickAt(...await num(4), 'Control'); assert.deepEqual((await g.state()).areas, [wholeRow(2), wholeRow(4)]); await g.shot('rows');
    await g.drag(await head(0), await head(2)); assert.deepEqual((await g.state()).areas, [wholeCol(0, 2)]);
    await g.p.mouse.click(40, heads); assert.deepEqual((await g.state()).areas, [[0, 0, 1048575, 16383]]);
    await g.click(1, 1); await g.drag([40, heads], [42, heads + 1]); assert.deepEqual((await g.state()).areas, [[0, 0, 1048575, 16383]], 'a hand is never quite still');
  });
  test('keyboard: Shift+arrows, Ctrl+arrows, Ctrl+Shift+arrows, Home, End, pages, whole rows and columns', async t => {
    const g = await sheet(t, 'million'); const go = async (...k) => { await g.press(...k); await g.calm(); return g.state(); };
    await g.click(2, 1);
    assert.deepEqual((await go('Shift+ArrowDown', 'Shift+ArrowRight')).areas, [[2, 1, 3, 2]]);
    assert.deepEqual((await go('ArrowUp')).active, [1, 1]);
    assert.deepEqual((await go('Control+ArrowDown')).active, [999999, 1]); assert.equal(await g.cell(999999, 0), 'Item 1000000');
    assert.deepEqual((await go('Control+ArrowDown')).active, [1048575, 1]);
    assert.deepEqual((await go('Control+Home')).active, [0, 0]);
    assert.deepEqual((await go('Control+Shift+ArrowRight')).areas, [[0, 0, 0, 4]]);
    assert.deepEqual((await go('Control+End')).active, [999999, 4]); assert.deepEqual((await go('Home')).active, [999999, 0]);
    assert.deepEqual((await go('Control+Home', 'ArrowRight', 'Control+ ')).areas, [wholeCol(1)]);
    assert.deepEqual((await go('Shift+ArrowRight')).areas, [wholeCol(1, 2)]);
    assert.deepEqual((await go('Escape', 'Shift+ ')).areas, [wholeRow(0)]);
    assert.deepEqual((await go('Control+a')).areas, [[0, 0, 1048575, 16383]]);
    const page = (await go('Escape', 'PageDown')).active[0]; assert.ok(page >= 10 && page <= 20, `a page is ${page} rows`); assert.deepEqual((await go('PageUp')).active, [0, 1]);
  });
  test('Shift+F8 adds areas by keyboard', async t => {
    const g = await sheet(t); await g.click(0, 0);
    await g.press('Shift+ArrowDown', 'Shift+F8', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Shift+ArrowRight', 'Shift+F8', 'ArrowRight', 'ArrowRight');
    assert.deepEqual((await g.state()).areas, [[0, 0, 1, 0], [3, 0, 3, 1], [3, 2, 3, 2]]);
    await g.press('Escape'); assert.equal((await g.state()).areas.length, 3, 'Escape first stops adding'); await g.press('Delete'); await g.calm();
    assert.deepEqual([await g.cell(0, 0), await g.cell(3, 1), await g.cell(2, 0)], ['', '', 'Muffins']);
    assert.equal((await g.state()).asked.length, 1, 'one step'); await g.press('Control+z'); await g.calm(); assert.equal(await g.cell(0, 0), 'Lemonade');
  });
  test('the corner fills in one direction; Ctrl+D and Ctrl+R copy; styles and dates have keys', async t => {
    const g = await sheet(t), corner = () => g.run(() => { const b = grid.handle.getBoundingClientRect(); return [b.x + 7, b.y + 7]; });
    await g.click(6, 0); await g.type('Mon'); await g.press('Tab'); await g.type('1'); await g.press('Enter'); await g.press('ArrowRight'); await g.type('2'); await g.press('Enter'); await g.calm();
    await g.click(6, 0); await g.drag(await corner(), await g.spot(9, 0)); await g.calm(); assert.deepEqual([await g.cell(9, 0), (await g.state()).areas], ['Thu', [[6, 0, 9, 0]]]);
    await g.click(6, 1); await g.press('Shift+ArrowDown'); await g.p.mouse.move(...await corner()); await g.p.mouse.down(); await g.p.mouse.move(...await g.spot(9, 1), { steps: 3 }); await g.shot('filling'); await g.p.mouse.up(); await g.calm(); assert.equal(await g.cell(9, 1), '4.00');
    await g.click(6, 1); await g.press('Shift+ArrowDown', 'Shift+ArrowDown', 'Control+d'); await g.calm(); assert.deepEqual([await g.cell(8, 1), await g.cell(9, 1)], ['1.00', '4.00']);
    await g.click(9, 1); await g.press('Shift+ArrowRight', 'Control+r'); await g.calm(); assert.equal(await g.cell(9, 2), '4');
    await g.press('Control+b', 'Control+i'); await g.calm(); const s = await g.run(() => { const c = getComputedStyle(grid.root.querySelector('.cell.on')); return [c.fontWeight, c.fontStyle]; }); assert.deepEqual(s, ['600', 'italic']);
    await g.click(11, 0); await g.press('Control+;'); await g.calm(); assert.match(await g.cell(11, 0), /^\d\d\/\d\d\/\d{4}$/);
  });
  test('copy, cut and paste: inside, shifting formulas, and from elsewhere', async t => {
    const g = await sheet(t, 'stall', mayCopy);
    await g.click(0, 3); await g.type('=B1*C1'); await g.press('Control+Enter'); await g.calm(); await g.press('ControlOrMeta+c'); await g.press('ArrowDown', 'ControlOrMeta+v'); await g.calm();
    assert.deepEqual([await g.text(1, 3), await g.cell(1, 3)], ['=B2*C2', '15.00']);
    await g.drag(await g.spot(0, 0), await g.spot(1, 1)); await g.press('ControlOrMeta+x'); assert.equal(await clipboard(g.p).read(), 'Lemonade\t1.50\nCookies\t0.75');
    await g.click(6, 0); await g.press('ControlOrMeta+v'); await g.calm(); assert.deepEqual([await g.cell(0, 0), await g.cell(7, 0), (await g.state()).areas], ['', 'Cookies', [[6, 0, 7, 1]]]);
    await clipboard(g.p).write('a\t"x ""y"""\r\n=1+1\t5\r\n'); await g.click(9, 0); await g.press('ControlOrMeta+v'); await g.calm();
    assert.deepEqual([await g.cell(9, 0), await g.cell(9, 1), await g.cell(10, 0), await g.cell(10, 1), (await g.state()).areas], ['a', 'x "y"', '2', '5.00', [[9, 0, 10, 1]]]);
  });
  test('copying more than the screen holds asks the core', async t => {
    const g = await sheet(t, 'million', { ...mayCopy, setup: { rows: 3000 } });
    await g.click(0, 0); await g.press('Control+Shift+ArrowDown'); await g.calm(); await g.press('ControlOrMeta+c'); await g.p.waitForTimeout(150);
    const text = await clipboard(g.p).read(); assert.equal(text.split('\n').length, 3000); assert.ok(text.endsWith('Item 3000'));
  });
  test('hidden rows are skipped by arrows, counts and clearing', async t => {
    const g = await sheet(t, 'stall', { setup: { hidden: [{ from: 1, count: 2 }] } });
    await g.click(0, 0); await g.press('ArrowDown'); assert.deepEqual((await g.state()).active, [3, 0]);
    await g.press('Shift+ArrowUp'); assert.match((await g.state()).live, /^2 cells/); await g.press('Delete'); await g.calm();
    assert.deepEqual([await g.text(0, 0), await g.text(1, 0), await g.text(3, 0)], ['', 'Cookies', '']);
    assert.deepEqual(await g.run(() => [...grid.root.querySelectorAll('.body .number')].slice(0, 3).map(e => e.textContent)), ['1', '4', '5']);
  });
});

describe('scrolling and sizes', () => {
  test('to the last row and back with focus kept, the active cell named, and few elements', async t => {
    const g = await sheet(t, 'million'); await g.click(3, 1); await g.calm();
    const named = () => g.run(() => { const id = grid.editor.box.getAttribute('aria-activedescendant'), e = grid.root.getElementById(id); return [id, e?.textContent, e?.parentNode.getAttribute('aria-rowindex'), grid.root.activeElement === grid.editor.box]; });
    const was = await named(); await g.run(() => { window.kept = grid.root.querySelector('.cell.on'); });
    await g.run(() => { grid.box.scrollTop = grid.box.scrollHeight; }); await g.calm();
    const last = await g.run(() => { const n = [...grid.root.querySelectorAll('.body .number')].at(-1), b = n.getBoundingClientRect(), v = grid.box.getBoundingClientRect(); return [n.textContent, Math.round(b.bottom - v.top) <= grid.box.clientHeight]; });
    assert.deepEqual(last, ['1048576', true]); assert.deepEqual(await named(), was); assert.ok(await g.run(() => kept === grid.root.querySelector('.cell.on'))); await g.shot('last-row');
    assert.ok(await g.run(() => grid.rows.drawn.rows) < 40);
    const order = await g.run(() => [...grid.root.querySelectorAll('.body .row')].map(r => +r.getAttribute('aria-rowindex'))); assert.deepEqual(order, [...order].sort((a, b) => a - b));
    await g.run(() => { grid.box.scrollTop = 0; }); await g.calm(); assert.deepEqual([await g.cell(3, 0), await named()], ['Item 4', was]);
    await g.run(() => { grid.box.scrollTop = 2e6; }); await g.calm(); await g.type('8'); assert.ok(await g.run(() => grid.box.scrollTop) < 1000, 'typing brings the cell back into view'); await g.press('Enter'); await g.calm(); assert.equal(await g.cell(3, 1), '8.00');
  });
  test('in the scaled middle a wheel step moves by its own size, and arrow keys move one row', async t => {
    const g = await sheet(t, 'million'); await g.run(() => { grid.box.scrollTop = 2e6; }); await g.calm();
    const first = () => g.run(() => grid.seen().top), a = await first(); await g.p.mouse.move(500, 400); await g.p.mouse.wheel(0, 360);
    for (let i = 0; i < 100 && await first() - a < 10; i++) await g.p.waitForTimeout(20); // some browsers glide there
    await g.p.waitForTimeout(100); assert.equal(await first() - a, 10);
    const row = a + 14; await g.click(row, 0); for (let i = 0; i < 30; i++) await g.press('ArrowDown'); await g.calm();
    assert.deepEqual((await g.state()).active, [row + 30, 0]); assert.equal(await g.cell(row + 30, 0), `Item ${row + 31}`);
    const y = (await g.spot(row + 30, 0))[1]; assert.ok(y > 100 && y < 690, `active row is at ${y}`);
  });
  test('fast scrolling shows row numbers and placeholders at once, and the text when it comes', async t => {
    const g = await sheet(t, 'million'), see = `(() => { const r = [...grid.root.querySelectorAll('.body .row')].at(-5); return [r.firstChild.textContent, r.children[1].textContent, r.children[1].classList.contains('wait')]; })()`;
    // Looked at from within the page, a few frames later: a slow computer may need longer than the core to look from outside.
    const [n, text, wait] = await g.p.evaluate(`(async () => { core.delay = 1000; grid.box.scrollTop = 1.5e6; for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); return ${see}; })()`); await g.shot('placeholders'); assert.ok(+n > 100000); assert.deepEqual([text, wait], ['', true]);
    for (let i = 0; i < 60 && (await g.p.evaluate(see))[2]; i++) await g.p.waitForTimeout(50); assert.deepEqual(await g.p.evaluate(see), [n, 'Item ' + n, false]);
  });
  test('sideways: only visible columns exist, up to XFD', async t => {
    const g = await sheet(t, 'million'); await g.click(0, 0); await g.press('Control+ArrowDown'); await g.calm(); await g.press('Control+ArrowRight'); await g.calm(); await g.press('Control+ArrowRight'); await g.calm();
    assert.equal((await g.state()).at, 'XFD1000000'); assert.ok(await g.run(() => grid.rows.drawn.cols) < 20); await g.type('far'); await g.press('Enter'); await g.calm(); assert.equal(await g.cell(999999, 16383), 'far');
    const cols = await g.run(() => [...grid.root.querySelector('.body .row').children].map(c => +c.getAttribute('aria-colindex'))); assert.deepEqual(cols, [...cols].sort((a, b) => a - b));
  });
  test('column edges resize while dragged, as one request; double-click fits', async t => {
    const g = await sheet(t), grip = c => g.run(c => { const b = grid.root.querySelectorAll('.grip')[c].getBoundingClientRect(); return [b.x + 5, b.y + 15]; }, c), [x, y] = await grip(0);
    await g.drag([x, y], [x + 60, y]); await g.calm(); assert.equal(await g.run(() => grid.scene.cols.size(0)), 200); assert.deepEqual((await g.state()).asked, ['apply']);
    await g.p.mouse.dblclick(...await grip(0)); await g.calm(); const w = await g.run(() => grid.scene.cols.size(0)); assert.ok(w > 60 && w < 120, `fits at ${w}`);
  });
  test('dragging a selection past the edge keeps scrolling', async t => {
    const g = await sheet(t, 'million'); await g.p.mouse.move(...await g.spot(2, 0)); await g.p.mouse.down(); await g.p.mouse.move(120, 699, { steps: 3 }); for (let i = 0; i < 200 && (await g.state()).areas[0][2] <= 25; i++) await g.p.waitForTimeout(20); await g.p.mouse.up();
    assert.ok((await g.state()).areas[0][2] > 25);
  });
});

describe('input methods', () => {
  test('Japanese starts straight from a cell, keeps its keys, and lands in the right cell', notWebkit('typing Japanese needs Chrome\'s debugging tools'), async t => {
    const g = await sheet(t), cdp = await g.cdp(); await g.click(5, 0);
    const compose = text => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }), imeKey = key => cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: 229 });
    await compose('に'); await compose('にほん'); await g.shot('japanese'); let s = await g.state(); assert.deepEqual([s.box, s.open, s.active], ['にほん', true, [5, 0]]);
    assert.equal(await g.run(() => getComputedStyle(grid.editor.box).opacity), '1');
    await imeKey('ArrowDown'); await imeKey('Enter'); assert.deepEqual((await g.state()).active, [5, 0]);
    await cdp.send('Input.insertText', { text: '日本' }); assert.equal((await g.state()).open, true); await g.press('Enter'); await g.calm(); assert.deepEqual([await g.cell(5, 0), (await g.state()).active], ['日本', [6, 0]]);
    await compose('かな'); await g.click(8, 2); await g.calm(); s = await g.state();
    assert.deepEqual([await g.cell(6, 0), await g.cell(8, 2), s.active, s.open, s.box, s.focused], ['かな', '', [8, 2], false, '', true]);
    await compose('ね'); assert.equal((await g.state()).box, 'ね'); await cdp.send('Input.insertText', { text: '猫' }); await g.press('Enter'); await g.calm(); assert.equal(await g.cell(8, 2), '猫');
  });
});

describe('looks', () => {
  test('a page that gives it no height gets a grid of a fair size, not one that grows for ever', async t => {
    const g = await sheet(t, 'stall'); const tall = () => g.run(() => new Promise(ok => { const host = grid.root.host; host.parentElement.style.height = 'auto'; host.style.height = '100%'; setTimeout(() => requestAnimationFrame(() => ok(host.offsetHeight)), 400); }));
    assert.equal(await tall(), 480); assert.equal(await tall(), 480);
  });
  test("a page's CSS styles the parts; the book's own styles win; marks can't be hidden", async t => {
    const g = await sheet(t, 'stall', { setup: { styles: { 0: { look: 'Unit price', ink: '#1b6e37' }, 1: { format: '0.00' } } } });
    await g.type('=1/0'); await g.press('Enter'); await g.press('Shift+ArrowDown'); await g.calm();
    const got = await g.run(() => {
      const s = new CSSStyleSheet(); s.replaceSync(`grid-let{--ink:#222;--row-height:50px;--accent:#d9480f} grid-let::part(cell){color:blue;letter-spacing:1px;background:white} grid-let::part(heading){text-transform:uppercase} grid-let::part(style-unit-price){font-style:italic;color:red} grid-let::part(problem){color:gray}`); document.adoptedStyleSheets = [s];
      const at = (r, c) => getComputedStyle(grid.root.querySelector(`[aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`)), a = at(1, 0), b = at(1, 1), bad = at(0, 0);
      return { named: a.color, italic: a.fontStyle, host: b.color, spacing: b.letterSpacing, tint: at(2, 0).backgroundImage !== 'none', active: a.backgroundImage === 'none' && getComputedStyle(grid.root.querySelector('.frame')).borderTopWidth, bad: bad.color !== 'rgb(128, 128, 128)', heading: getComputedStyle(grid.root.querySelector('.heading')).textTransform };
    });
    assert.deepEqual(got, { named: 'rgb(27, 110, 55)', italic: 'italic', host: 'rgb(0, 0, 255)', spacing: '1px', tint: true, active: '2px', bad: true, heading: 'uppercase' });
    await g.calm(); assert.equal(await g.run(() => grid.root.querySelector('.body .row').offsetHeight), 50, 'the row height is live'); await g.shot('host-css');
  });
  test('the font comes from the page, and low contrast is warned about', async t => {
    const g = await sheet(t); assert.match(await g.run(() => getComputedStyle(grid.app).fontFamily), /Hanken/);
    await g.run(() => { const s = new CSSStyleSheet(); s.replaceSync('grid-let{--ink:#aaa}'); document.adoptedStyleSheets = [s]; start('stall'); }); assert.match(g.warnings.join(), /2\.3 to 1/);
  });
  test('headings stay on top while scrolling, and totals are pinned at the foot', async t => {
    const g = await sheet(t, 'million', { setup: { columns: [{ col: 0, name: 'item' }, { col: 1, name: 'price', total: { text: '9,990.00', kind: 1 } }] } }); await g.run(() => { grid.box.scrollTop = 3e6; }); await g.calm(); await g.shot('totals');
    const s = await g.run(() => { const b = grid.box.getBoundingClientRect(), hit = y => grid.root.elementFromPoint(b.x + 260, y).closest('[role=row] > *').textContent; return [hit(b.y + 15), hit(b.y + grid.box.clientHeight - 15)]; }); assert.deepEqual(s, ['B price', '9,990.00']);
  });
  test('a style from a file cannot smuggle in CSS', async t => {
    const g = await sheet(t, 'stall', { setup: { styles: { 0: { font: 'x"; background-image:url(//evil)', ink: 'red;position:fixed', size: 20 } } } });
    const s = await g.run(() => { const c = getComputedStyle(grid.root.querySelector('[aria-rowindex="3"] > [aria-colindex="2"]')); return [c.position, c.backgroundImage, c.fontSize]; }); assert.deepEqual(s, ['absolute', 'none', '20px']);
  });
  test('dark, and marks for problems, typed-over cells, failed checks and stale cells', async t => {
    const g = await sheet(t, 'million', { colorScheme: 'dark', setup: { marks: { '4,1': 16, '5,1': 2 } } }); await g.click(2, 3); await g.type('=B3/0'); await g.press('Enter'); await g.type('12'); await g.press('Enter', 'ArrowUp', 'ArrowUp'); await g.p.waitForTimeout(300);
    const s = await g.run(() => { const at = (r, c) => grid.root.querySelector(`[aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`); return [at(2, 3).textContent, at(2, 3).getAttribute('aria-label'), at(3, 3).classList.contains('own'), at(4, 1).getAttribute('aria-invalid'), getComputedStyle(at(5, 1)).opacity, getComputedStyle(grid.app).backgroundColor]; });
    assert.deepEqual(s.slice(2), [true, 'true', '0.45', 'rgb(31, 31, 29)']); assert.equal(s[0], 'Problem'); assert.match(s[1], /^Problem: Can't divide/); assert.match((await g.state()).note, /Can't divide/); await g.shot('dark');
  });
  test('zoom 200%: everything still reachable', async t => {
    const g = await sheet(t, 'stall', { viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 }); await g.click(0, 0); for (let i = 0; i < 9; i++) await g.press('ArrowRight'); await g.press('Control+ArrowDown'); await g.calm(); await g.press('Control+Home', 'Tab', 'Tab', 'Shift+ArrowDown'); await g.calm(); await g.shot('zoom');
    const s = await g.run(() => { const c = grid.root.querySelector('.cell.on').getBoundingClientRect(), b = grid.box.getBoundingClientRect(), f = grid.frame.getBoundingClientRect(); return { inside: c.left >= b.left + 40 && c.right <= b.right && c.bottom <= b.bottom, frame: Math.abs(f.x - c.x) < 1 && Math.abs(f.y - c.y) < 1, page: document.documentElement.scrollWidth <= innerWidth }; });
    assert.deepEqual(s, { inside: true, frame: true, page: true });
  });
  test('high contrast: selection and frame use system colours', async t => {
    const g = await sheet(t, 'stall', { forcedColors: 'active', colorScheme: 'dark' }); await g.drag(await g.spot(0, 0), await g.spot(1, 1)); await g.calm(); await g.shot('contrast');
    const s = await g.run(() => { const i = document.createElement('i'); i.style.cssText = 'color:HighlightText;background:Highlight;forced-color-adjust:none'; document.body.append(i); const h = getComputedStyle(i), c = getComputedStyle(grid.root.querySelector('.cell.in')), o = getComputedStyle(grid.root.querySelector('[aria-rowindex="6"] .cell')), f = getComputedStyle(grid.frame); return { selected: c.backgroundColor === h.backgroundColor && c.color === h.color, differs: c.backgroundColor !== o.backgroundColor, frame: f.borderTopColor === h.backgroundColor }; });
    assert.deepEqual(s, { selected: true, differs: true, frame: true });
  });
});

describe('touch', () => {
  const phone = { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  test('rows are 44 px; tap selects, a second tap edits, tapping puts cells in a formula; long press opens the menu', async t => {
    const g = await sheet(t, 'stall', { ...phone, setup: {} }), tap = async (r, c) => g.p.touchscreen.tap(...await g.spot(r, c));
    assert.deepEqual(await g.run(() => ['.body .row', '.heads', '.do'].map(s => grid.root.querySelector(s).offsetHeight)), [44, 44, 44]);
    await tap(1, 1); await g.calm(); assert.deepEqual([(await g.state()).active, (await g.state()).open, await g.run(() => grid.editor.box.inputMode)], [[1, 1], false, 'none']); await g.shot('phone');
    await tap(1, 1); assert.deepEqual([(await g.state()).box, await g.run(() => grid.editor.box.inputMode)], ['.75', 'text']); await g.shot('phone-edit'); await g.press('Enter');
    await tap(5, 1); await g.type('='); await tap(0, 1); await g.type('+'); await tap(1, 1); assert.equal((await g.state()).box, '=B1+B2'); await g.press('Enter'); await g.calm(); assert.equal(await g.cell(5, 1), '2.25');
    await g.run(() => grid.selectSeveral()); await tap(0, 0); await tap(2, 0); await tap(3, 1); await g.calm(); assert.equal((await g.state()).areas.length, 4); await g.shot('phone-several');
    await g.p.getByRole('button', { name: 'Done' }).tap(); await tap(0, 0); assert.equal((await g.state()).areas.length, 1);
    const f = await finger(g.p); await f.down(...await g.spot(3, 0)); await g.p.waitForTimeout(650); await f.up();
    assert.deepEqual([(await g.state()).active, await g.run(() => done)], [[3, 0], ['menu']]);
  });
  test('a finger scrolls and does not select', notWebkit('real swipes need Chrome\'s debugging tools'), async t => {
    const g = await sheet(t, 'million', phone), cdp = await g.cdp(); const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] });
    await touch('touchStart', 600); for (let y = 580; y >= 180; y -= 20) await touch('touchMove', y); await touch('touchEnd'); await g.p.waitForTimeout(100);
    assert.ok(await g.run(() => grid.seen().top) >= 8); assert.deepEqual((await g.state()).active, [0, 0]);
  });
});

describe('screen readers and keyboard', () => {
  test('the accessibility tree has the grid, true positions, and the active cell as what has focus', notWebkit('reading the tree needs Chrome\'s debugging tools'), async t => {
    const g = await sheet(t, 'million'), cdp = await g.cdp(); await g.click(1, 1); await g.press('ArrowDown'); await g.calm();
    const { nodes } = await cdp.send('Accessibility.getFullAXTree'), prop = (n, k) => n.properties?.find(x => x.name === k)?.value, live = nodes.filter(n => !n.ignored);
    const focused = live.find(n => prop(n, 'focused')?.value && n.role.value !== 'RootWebArea'), target = prop(focused, 'activedescendant')?.relatedNodes?.[0]?.backendDOMNodeId, cell = live.find(n => n.backendDOMNodeId === target);
    assert.deepEqual([focused.role.value, cell.role.value, cell.name.value, prop(cell, 'selected')?.value], ['textbox', 'gridcell', await g.cell(2, 1), true]);
    const table = live.find(n => n.role.value === 'grid'); assert.equal(table.name.value, 'Stall'); assert.ok(live.filter(n => n.role.value === 'columnheader').some(n => n.name.value === 'B price')); assert.ok(live.some(n => n.role.value === 'rowheader' && n.name.value === '3'));
    assert.deepEqual(await g.run(() => ['aria-rowcount', 'aria-colcount'].map(a => grid.table.getAttribute(a))), ['1048577', '16385']);
    const id = () => g.run(() => grid.editor.box.getAttribute('aria-activedescendant')), was = await id(); await g.press('ArrowDown'); assert.notEqual(await id(), was);
    await g.press('Shift+ArrowDown'); assert.match((await g.state()).live, /2 cells selected, B4:B5/); await g.type('5'); assert.equal(await id(), null, 'while typing the box speaks for itself');
  });
  test('Escape then Tab leaves the sheet, by way of any offer; losing focus finishes the edit', async t => {
    const g = await sheet(t); await g.click(0, 0); await g.press('Shift+ArrowDown'); await g.type('x'); await g.press('Enter'); await g.press('Escape', mac ? 'Alt+Tab' : 'Tab'); // on a Mac, Tab alone passes buttons by
    assert.equal(await g.run(() => grid.root.activeElement.textContent), 'Change all 2 selected'); await g.press('Enter'); await g.calm(); assert.deepEqual([await g.cell(1, 0), (await g.state()).focused], ['x', true]);
    await g.click(5, 0); await g.type('kept'); await g.run(() => { const b = document.createElement('button'); document.body.append(b); b.focus(); }); await g.calm(); assert.equal(await g.cell(5, 0), 'kept');
  });
  test('Do… and its key; the line can be hidden; destroying leaves nothing behind', async t => {
    const g = await sheet(t); await g.press('Control+k'); await g.p.getByRole('button', { name: 'Do…' }).click(); assert.deepEqual(await g.run(() => done), ['do', 'do']);
    await g.run(() => { start('stall', {}, { line: false }); }); assert.equal(await g.run(() => getComputedStyle(grid.line.el).display), 'none');
    await g.run(() => grid.destroy()); assert.equal(await g.run(() => grid.root.childNodes.length), 0);
  });
});

test('pure parts: sizes, scaled scrolling, letters, reading copied text', async () => {
  const js = await build({ stdin: { contents: "export * from './src/grid/axis'; export * from './src/grid/address'; export * from './src/edit/clipboard'; export * from './src/edit/formula';", resolveDir: new URL('..', import.meta.url).pathname, loader: 'ts' }, bundle: true, write: false, format: 'esm' });
  const m = await import('data:text/javascript;base64,' + Buffer.from(js.outputFiles[0].contents).toString('base64'));
  const a = new m.Axis(100, 10, [{ at: 3, px: 50 }, { at: 7, px: 5 }]); assert.deepEqual([a.start(3), a.start(4), a.start(8), a.size(7), a.total, a.find(89), a.find(90)], [30, 80, 115, 5, 1035, 4, 5]);
  const s = new m.Scroll(1048576 * 36, 600); for (const y of [0, 5, 999999, 1e6, 5e6, 2e7, 1048576 * 36 - 600]) assert.ok(Math.abs(s.toSheet(s.toBox(y)) - y) < 1e-3); assert.equal(s.toSheet(s.height - 600), 1048576 * 36 - 600);
  assert.deepEqual([0, 25, 26, 701, 702, 16383].map(m.letters), ['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD']);
  assert.deepEqual(m.readTabs('a\t"b\nc"\n\t\n'), [['a', 'b\nc'], ['', '']]); assert.deepEqual(m.readTabs('"half\tx'), [['"half', 'x']]);
  assert.deepEqual([m.columnWord('unit price', 1), m.columnWord('tax2026', 1), m.columnWord('is', 1), m.columnWord('prix', 1), m.columnWord(undefined, 1)], ['[unit price]', '[tax2026]', '[is]', 'prix', 'B:B']);
  const h = new m.Shown([{ from: 2, count: 3 }, { from: 8, count: 1 }]); assert.deepEqual([h.row(2), h.row(5), h.place(9), h.blocks({ top: 1, bottom: 9, left: 0, right: 0 }).map(b => [b.top, b.bottom])], [5, 9, 5, [[1, 1], [5, 7], [9, 9]]]);
});

describe('speed', () => {
  for (const slow of [1, 4]) test(`work per key press and per scroll step${slow > 1 ? `, processor slowed ${slow} times` : ''}`, notWebkit('measuring needs Chrome\'s debugging tools'), async t => {
    const g = await sheet(t, 'million', { viewport: { width: 1280, height: 800 } }), cdp = await g.cdp(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow }); await cdp.send('Performance.enable');
    // From the key arriving to all style and layout done: what the browser must wait for before it can paint.
    await g.run(() => { window.took = []; let from = 0; const stop = () => { if (from) { grid.app.offsetHeight; grid.root.querySelector('.cell').getBoundingClientRect(); took.push(performance.now() - from); from = 0; } }; addEventListener('keydown', () => { from = performance.now(); }, true); addEventListener('input', stop); addEventListener('keydown', e => { if (e.key.length > 1) stop(); }); });
    const take = async () => { const v = (await g.run(() => took.splice(0))).sort((a, b) => a - b); return { median: +v[v.length >> 1].toFixed(1), p95: +v[Math.floor(v.length * .95)].toFixed(1) }; };
    const task = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value * 1000, out = {};
    await g.click(3, 0); await take().catch(() => {}); await g.type('The quick brown fox jumps over'); out.letter = await take(); await g.press('Enter'); out.enter = await take();
    for (let i = 0; i < 25; i++) await g.press('ArrowDown'); out.arrow = await take();
    // Three rows a step, as a mouse wheel does; then whole pages, as when flinging.
    for (const [name, px] of [['scroll3rows', 108], ['scrollpage', 620], ['jump', 50000]]) {
      const from = await task();
      const v = await g.run(async px => { const v = []; for (let i = 0; i < 25; i++) { await new Promise(requestAnimationFrame); const t = performance.now(); grid.box.scrollTop += px; grid.box.dispatchEvent(new Event('scroll')); grid.app.offsetHeight; grid.root.querySelector('.cell').getBoundingClientRect(); v.push(performance.now() - t); } return v.sort((a, b) => a - b); }, px);
      out[name] = { median: +v[12].toFixed(1), p95: +v[23].toFixed(1), allWorkPerStep: +((await task() - from) / 25).toFixed(1) };
    }
    t.diagnostic(JSON.stringify(out));
    // Generous limits: this machine is shared. The budgets in SPEC section 11 are checked on real devices.
    assert.ok(out.letter.p95 < 8 * slow && out.arrow.median < 12 * slow && out.scroll3rows.median < 12 * slow, JSON.stringify(out));
  });
});
