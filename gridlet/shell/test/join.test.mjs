// The grid and the bridge joined, as they ship, in a real browser on pages with a strict security policy.
// GRIDLET_CORE=path to gridlet_core.wasm runs everything on the real core instead of the pretend one. JOIN_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

let browser, site;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body><h1>Host</h1><input id=before>';
  [browser, site] = await Promise.all([pw.chromium.launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({ more: { '/test.html': page, '/test.js': js, '/test.css': 'body{margin:8px;font-family:Arial}div{margin-bottom:12px}#a>grid-let,#b>grid-let{height:300px}' } }))]);
});
after(async () => { await browser?.close(); site?.close(); });

/** A page in its own or a given context. Any error, or anything the security policy blocks, fails the test. */
async function open(t, path = '/test.html', { ctx, ...options } = {}) {
  const mine = !ctx;
  ctx ??= await browser.newContext({ viewport: { width: 1000, height: 760 }, ...options });
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await p.goto(site.url + path);
  if (path === '/test.html') await p.waitForFunction(() => !!globalThis.T);
  t.after(async () => { if (mine) await ctx.close(); assert.deepEqual(errors, []); });
  return { p, ctx, errors };
}
/** Ways to use one sheet from outside, as a person does. */
function hands(p, within = '#a') {
  const root = p.locator(within), cell = (r, c) => root.locator(`.body [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`);
  const text = (r, c) => cell(r, c).textContent();
  const until = async (f, want, what = '') => {
    let got; const stop = Date.now() + 6000;
    for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
  };
  const press = async (...keys) => { for (const k of keys) await p.keyboard.press(k); };
  return {
    root, cell, text, until, press, type: s => p.keyboard.type(s), click: (r, c, o) => cell(r, c).click(o),
    shows: (r, c, want) => until(() => text(r, c), want, `cell ${r},${c}:`),
    column: (c, want) => until(() => Promise.all(want.map((_, r) => text(r, c))), want, `column ${c}:`),
    line: want => until(() => root.locator('.fx').inputValue(), want, 'line:'),
    note: root.locator('.note'), banner: root.locator('.banner'),
    fill: async (list, r = 0, c = 0) => { await cell(r, c).click(); for (const x of list) { await p.keyboard.type(String(x)); await p.keyboard.press('Enter'); } },
  };
}
const make = (p, options, id) => p.evaluate(async ([o, id]) => { await T.make(o, id); }, [options, id]);
const shot = async (p, name) => { if (process.env.JOIN_SHOTS) await p.screenshot({ path: `${process.env.JOIN_SHOTS}/${name}.png` }); };

test('type, edit, a formula, undo and redo; the host hears of each change', async t => {
  const { p } = await open(t); await make(p); const h = hands(p);
  await p.evaluate(() => { globalThis.heard = []; T.g.on('change', e => heard.push([e.by, e.cells.map(c => [c.column, c.before, c.after])])); });
  await h.fill([12, 30]); await h.click(0, 1); await h.type('=a1+a2'); await h.press('Enter');
  await h.shows(0, 1, '42');
  await h.click(0, 1); await h.line('=a1+a2');
  await h.click(0, 0); await h.press('F2'); await h.type('5'); await h.press('Enter'); await h.shows(0, 0, '125'); await h.shows(0, 1, '155');
  await h.press('Control+z'); await h.shows(0, 1, '42'); await h.shows(0, 0, '12');
  await h.press('Control+y'); await h.shows(0, 1, '155');
  await h.until(() => p.evaluate(() => heard.map(e => e[0])), ['user', 'user', 'user', 'user', 'undo', 'undo']);
  const heard = await p.evaluate(() => heard);
  assert.deepEqual(heard[3][1].sort(), [['A', 12, 125], ['B', 42, 155]]);
  await h.click(0, 0); await h.press('Shift+ArrowDown'); await h.until(() => h.root.locator('.sum').textContent(), 'Sum 155Average 77.5Count 2');
});

test('fill by dragging the corner, and Ctrl+D', async t => {
  const { p } = await open(t); await make(p); const h = hands(p);
  await h.fill([1, 2]); await h.click(0, 1); await h.type('=a1+10'); await h.press('Enter'); await h.shows(0, 1, '11');
  const drag = async (r, c) => { const a = await h.root.locator('.handle').boundingBox(), b = await h.cell(r, c).boundingBox(); await p.mouse.move(a.x + 6, a.y + 6); await p.mouse.down(); await p.mouse.move(b.x + 40, b.y + 10, { steps: 4 }); await p.mouse.up(); };
  await h.click(0, 0); await h.click(1, 0, { modifiers: ['Shift'] }); await drag(4, 0);
  await h.column(0, ['1', '2', '3', '4', '5', '']);
  await h.click(0, 1); await drag(2, 1); await h.column(1, ['11', '12', '13', '']);
  await h.click(2, 1); await h.click(4, 1, { modifiers: ['Shift'] }); await h.press('Control+d'); await h.column(1, ['11', '12', '13', '14', '15', '']);
  await h.press('Control+z'); await h.column(1, ['11', '12', '13', '', '']);
});

test('copy and paste: inside, out, and in from elsewhere', async t => {
  const { p } = await open(t, '/test.html', { permissions: ['clipboard-read', 'clipboard-write'] }); await make(p); const h = hands(p);
  await h.fill([1, 2]); await h.click(0, 1); await h.type('=a1+1'); await h.press('Enter'); await h.shows(0, 1, '2');
  await h.click(0, 1); await h.press('Control+c'); assert.equal(await p.evaluate(() => navigator.clipboard.readText()), '2');
  await h.click(1, 1); await h.press('Control+v'); await h.shows(1, 1, '3'); await h.click(1, 1); await h.until(async () => (await h.root.locator('.fx').inputValue()).toLowerCase(), '=a2+1');
  await p.evaluate(() => navigator.clipboard.writeText('Ann\t7\n"two\nlines"\t=a1+a2\n'));
  await h.click(3, 0); await h.press('Control+v'); await h.shows(3, 0, 'Ann'); await h.shows(3, 1, '7'); await h.shows(4, 0, 'two\nlines'); await h.shows(4, 1, '3');
  await h.press('Control+z'); await h.shows(3, 0, ''); await h.shows(4, 1, '');
  // A column that nobody has looked at is copied too: the core is asked for what the screen doesn't know.
  await p.evaluate(() => T.g.set('z1', 'far'));
  await h.click(0, 0); await h.press('Shift+Space', 'Control+c');
  await h.until(() => p.evaluate(() => navigator.clipboard.readText()), ['1', '2', ...Array(23).fill(''), 'far'].join('\t'));
  await h.click(0, 0); await h.press('Control+x'); await h.click(5, 0); await h.press('Control+v'); await h.shows(5, 0, '1'); await h.shows(0, 0, '');
});

test('sort a column of numbers, and take it back', async t => {
  const { p } = await open(t); await make(p); const h = hands(p);
  await h.fill([10, 9, 'pear', 100, 2]); await h.column(0, ['10', '9', 'pear', '100', '2']);
  await p.evaluate(() => T.stage.ask({ ask: 'sort_by', sheet: 's1', by: [{ column: 0 }] }));
  await h.column(0, ['2', '9', '10', '100', 'pear', '']);
  await p.evaluate(() => T.stage.ask({ ask: 'sort_by', sheet: 's1', by: [{ column: 0, down: true }] }));
  const down = await Promise.all([0, 1, 2, 3, 4].map(r => h.text(r, 0))); assert.deepEqual(down.filter(x => x !== 'pear'), ['100', '10', '9', '2']);
  await h.click(0, 0); await h.press('Control+z', 'Control+z'); await h.column(0, ['10', '9', 'pear', '100', '2', '']);
});

test('names, widths, row heights, hidden rows and a new book reach the grid', async t => {
  const { p } = await open(t); await make(p, { book: [{ id: 'A-1', price: 3 }, { id: 'A-2', price: 4 }, { id: 'A-3', price: 5 }, { id: 'A-4', price: 6 }], rowKey: 'id' }); const h = hands(p);
  const heading = c => h.root.locator(`.heads [aria-colindex="${c + 2}"]`);
  assert.equal(await heading(1).textContent(), 'B price');
  await p.evaluate(() => T.g.apply({ ops: [{ op: 'name', target: { target: 'column', sheet: 's1', column: 1 }, to: 'cost' }, { op: 'size', sheet: 's1', axis: 'column', at: 1, count: 1, px: 200 }, { op: 'size', sheet: 's1', axis: 'row', at: 0, count: 1, px: 70 }] }));
  await h.until(() => heading(1).textContent(), 'B cost');
  await h.until(async () => [(await h.cell(0, 1).boundingBox()).width, (await h.cell(0, 1).boundingBox()).height], [200, 70]);
  await p.evaluate(() => T.g.apply({ ops: [{ op: 'filter', sheet: 's1', column: 1, keep: { is: 'more', than: { t: 'number', v: 4.5 } }, hidden: [{ from: 0, count: 2 }] }] }));
  await h.until(() => h.root.locator('.body .row').first().textContent(), '3A-35'); assert.equal(await h.cell(1, 0).count(), 0, 'a hidden row is not there');
  // Styling, clearing and typing over several cells leave hidden rows alone, and copying leaves them out.
  await h.click(2, 1); await h.press('Shift+ArrowDown', 'Delete'); await h.column(1, []); await h.shows(2, 1, '');
  assert.deepEqual(await p.evaluate(() => T.g.read('cost')), [3, 4, null, null]);
  // A resize by hand.
  const grip = await heading(0).locator('.grip').boundingBox(); await p.mouse.move(grip.x + 4, grip.y + 9); await p.mouse.down(); await p.mouse.move(grip.x + 54, grip.y + 9, { steps: 3 }); await p.mouse.up();
  await h.until(async () => (await p.evaluate(() => T.stage.outline())).sheets[0].columns.find(c => c.at === 0).px, 170);
  await p.evaluate(() => T.g.load([{ name: 'New', n: 1 }]));
  await h.until(() => heading(0).textContent(), 'A name'); await h.shows(0, 0, 'New'); await h.shows(0, 1, '1');
  await p.evaluate(async () => { const b = await T.g.save(); b.sheets[0].id = 'other'; b.sheets[0].cells = []; b.sheets[0].columns = []; await T.g.load(b); await T.g.set('a1', 'on another sheet'); });
  await h.shows(0, 0, 'on another sheet'); await h.click(0, 1); await h.type('8'); await h.press('Enter'); await h.until(() => p.evaluate(() => T.g.get('b1')), 8);
});

test('after a reload everything is still there, undo included', async t => {
  const { p } = await open(t); await make(p, { keep: 'r' }); const h = hands(p);
  await h.fill(['one', 'two', 'three', '=1+1']); await h.shows(3, 0, '2');
  await h.until(() => p.evaluate(() => T.g.read('a1:a4')), [['one'], ['two'], ['three'], [2]]);
  await p.reload(); await p.waitForFunction(() => !!globalThis.T); await make(p, { keep: 'r' });
  await h.column(0, ['one', 'two', 'three', '2', '']); assert.equal(await h.banner.isVisible(), false);
  await h.click(0, 0); await h.press('Control+z', 'Control+z'); await h.column(0, ['one', 'two', '', '']);
});

test('the worker is killed again and again while someone types: every letter arrives', async t => {
  const { p } = await open(t); await make(p, { keep: 'k' }); const h = hands(p), want = [];
  // Waits until the last death has been got over: a change that is in hand at two deaths in a row is taken for the cause,
  // and left out on purpose. The bridge's own test kills without waiting.
  const kill = () => p.evaluate(async () => { await T.g.read('a1'); return T.kill(); }); let kills = 0;
  await h.click(0, 0);
  for (let i = 0; i < 24; i++) {
    want.push(`word ${i}`); await h.type(`word ${i}`);
    if (i % 6 === 2) kills += await kill(); // in the middle of a word
    await h.press('Enter');
    if (i % 6 === 5) kills += await kill();
  }
  assert.ok(kills === 8, `${kills} workers killed`);
  await h.until(() => p.evaluate(async () => (await T.g.read('a1:a24')).flat()), want);
  await h.until(() => h.note.textContent(), 'Gridlet stopped for a moment and has started again. Your finished changes are still here.'); await shot(p, 'restarted');
  await h.press('Control+Home'); await h.type('still works'); await h.press('Enter'); await h.shows(0, 0, 'still works');
});

test('two tabs: the second says why it can only read, and one press moves editing there', async t => {
  const one = await open(t), a = hands(one.p); await make(one.p, { keep: 'tabs' }); await a.fill(['first']); await a.shows(0, 0, 'first');
  const two = await open(t, '/test.html', { ctx: one.ctx }), b = hands(two.p); await make(two.p, { keep: 'tabs' });
  await b.shows(0, 0, 'first'); assert.equal(await b.banner.locator('span').textContent(), 'This book is open for editing in another tab.'); await shot(two.p, 'other-tab');
  await b.click(1, 0); await b.type('x'); await b.press('Enter', 'Delete'); await b.until(() => b.note.isVisible(), true); assert.equal(await b.text(1, 0), '');
  const grip = await b.root.locator('.heads [aria-colindex="2"] .grip').boundingBox(); await two.p.mouse.move(grip.x + 4, grip.y + 9); await two.p.mouse.down(); await two.p.mouse.move(grip.x + 90, grip.y + 9, { steps: 3 }); await two.p.mouse.up();
  await b.until(async () => (await b.cell(0, 0).boundingBox()).width, 120, 'a width that was refused goes back');
  await b.banner.getByRole('button', { name: 'Edit here instead' }).click(); await b.until(() => b.banner.isVisible(), false);
  await b.fill(['second'], 1); await b.shows(1, 0, 'second');
  await a.until(() => a.banner.isVisible(), true); await a.click(4, 0); await a.type('no'); await a.press('Enter'); await a.shows(4, 0, '');
  await a.banner.getByRole('button').click(); await a.shows(1, 0, 'second'); await a.fill(['third'], 2); await a.shows(2, 0, 'third');
  await b.until(() => b.banner.isVisible(), true);
});

test('storage that is blocked or full is told above the cells, until closed or put right', async t => {
  const { p, ctx } = await open(t);
  await p.evaluate(() => { IDBFactory.prototype.open = new Proxy(IDBFactory.prototype.open, { apply(f, me, a) { if (globalThis.barred) throw new DOMException('no', 'SecurityError'); return Reflect.apply(f, me, a); } }); globalThis.barred = true; });
  await make(p, { keep: 'none' }); const h = hands(p);
  assert.match(await h.banner.textContent(), /won't let Gridlet keep anything/); await p.setViewportSize({ width: 390, height: 600 }); await shot(p, 'blocked'); await p.setViewportSize({ width: 1000, height: 760 });
  await h.fill(['typed anyway']); await h.shows(0, 0, 'typed anyway');
  await h.banner.getByRole('button', { name: 'Hide' }).click(); assert.equal(await h.banner.isVisible(), false);
  await p.evaluate(async () => { await T.g.destroy(); T.el.remove(); globalThis.barred = false; });
  const cdp = await ctx.newCDPSession(p); await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.url, quotaSize: 3e6 });
  await make(p, { keep: 'full' }); assert.equal(await h.banner.isVisible(), false);
  await p.evaluate(async () => { const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(20000)), x => x.toString(36)).join(''); for (let i = 0; i < 80 && (await T.g.set('b1:b3', [[noise()], [noise()], [noise()]])).saved; i++); });
  await h.until(async () => /no room left/.test(await h.banner.textContent()), true); await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.url });
  await p.evaluate(async () => { for (let i = 0; i < 100 && !(await T.g.set('a3', i)).saved; i++) await new Promise(r => setTimeout(r, 50)); });
  await h.until(() => h.banner.isVisible(), false);
});

test('read-only by the host: no typing, no banner, and copying still works', async t => {
  const { p } = await open(t, '/test.html', { permissions: ['clipboard-read', 'clipboard-write'] }); await make(p, { readOnly: true, book: [['look', 1]] }); const h = hands(p);
  await h.click(0, 0); await h.type('no'); await h.press('Enter'); await h.shows(0, 0, 'look'); assert.equal(await h.banner.isVisible(), false);
  await h.click(0, 0); await h.press('Shift+ArrowRight', 'Control+c'); await h.until(() => p.evaluate(() => navigator.clipboard.readText()), 'look\t1');
  assert.equal(await h.root.locator('[role=grid]').getAttribute('aria-readonly'), 'true');
});

test('two sheets on one page keep to themselves; destroying one leaves nothing of it', async t => {
  const { p } = await open(t); const clean = await p.evaluate(() => document.body.outerHTML);
  await make(p, { keep: 'x' }, 'a'); await p.evaluate(() => { globalThis.first = T.g; }); await make(p, { keep: 'y' }, 'b');
  const a = hands(p, '#a'), b = hands(p, '#b');
  await a.fill(['left']); await b.fill(['right', 'more']); await a.shows(0, 0, 'left'); await b.column(0, ['right', 'more', '']); assert.equal(await a.text(1, 0), '');
  await b.click(1, 0); await b.press('Control+z'); await b.shows(1, 0, ''); await a.shows(0, 0, 'left');
  // What is still being typed counts: the host may close the sheet at any moment.
  await a.click(1, 0); await a.type('not entered yet'); let end = p.evaluate(async () => { await first.destroy(); return [document.querySelectorAll('#a *').length, T.live()]; });
  assert.deepEqual(await end, [0, 1]);
  await b.click(2, 0); await b.type('alone'); await b.press('Enter'); await b.shows(2, 0, 'alone');
  await p.evaluate(() => T.g.destroy()); assert.equal(await p.evaluate(() => T.live()), 0);
  await p.evaluate(() => { for (const x of document.querySelectorAll('#a,#b')) x.remove(); }); assert.equal(await p.evaluate(() => document.body.outerHTML), clean);
  await make(p, { keep: 'x' }, 'a'); await a.column(0, ['left', 'not entered yet', '']);
});

test('<grid-let> on its own: starts with the grid, survives being moved, ends when removed', async t => {
  const { p } = await open(t);
  const got = await p.evaluate(async () => {
    const el = document.createElement('grid-let'); el.id = 'a'; el.setAttribute('asset-base', '/gridlet/'); el.options = { book: [['hello']] };
    document.body.append(el); const g = await el.gridlet, listed = []; g.on('select', r => listed.push([r.row, r.col, r.rows, r.cols])); globalThis.listed = listed; globalThis.el = el;
    document.body.prepend(el); return !!el.shadowRoot.querySelector('.grid');
  });
  assert.equal(got, true); const h = hands(p); await h.shows(0, 0, 'hello'); await h.click(1, 1); await h.press('Shift+ArrowDown'); await h.type('ok'); await h.press('Enter'); await h.shows(1, 1, 'ok');
  assert.deepEqual((await p.evaluate(() => listed)).slice(0, 2), [[1, 1, 1, 1], [1, 1, 2, 1]]);
  await p.evaluate(() => { el.remove(); }); await h.until(() => p.evaluate(() => [T.live(), el.shadowRoot.childNodes.length, el.shadowRoot.adoptedStyleSheets.length]), [0, 0, 0]);
});

test('the policy these pages have really is strict', async t => {
  const { p } = await open(t);
  assert.equal(await p.evaluate(() => WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => 'allowed', () => 'blocked')), 'blocked');
});

const SIZES = { desktop: [1280, 800], 'tablet-landscape': [1024, 768], 'tablet-portrait': [768, 1024], phone: [390, 844] };
test('the demo pages at four sizes: nothing sticks out, and the host page and its sheet follow each other', async t => {
  for (const [size, [width, height]] of Object.entries(SIZES)) {
    const touch = size === 'desktop' ? {} : { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
    for (const page of ['index', 'host']) {
      const { p } = await open(t, `/${page}.html`, { viewport: { width, height }, ...touch }), h = hands(p, page === 'host' ? '#order' : 'body');
      await h.shows(0, 1, page === 'host' ? 'Basil' : '1.50');
      if (page === 'host') {
        const total = () => p.locator('#total').textContent(); await h.until(total, '$273.85');
        assert.equal(await h.cell(0, 2).evaluate(e => getComputedStyle(e).color), 'rgb(36, 69, 47)', "the page's ::part rule reaches the cells");
        await p.locator('#more').click(); await h.shows(0, 3, '25'); await h.until(total, '$275.05');
        await h.click(1, 3); await h.press('F2'); await h.press('Backspace', 'Backspace'); await h.type('20'); await h.press('Enter'); await h.until(total, '$277.25');
        await h.until(() => p.locator('#log li').first().textContent(), 'F-102, trays: 18 → 20');
      } else { await h.shows(3, 3, '7.50'); await h.click(1, 1); }
      await p.waitForTimeout(100); await shot(p, `${page}-${size}`);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${page} at ${size} is not wider than the screen`);
    }
  }
});
