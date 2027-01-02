// Tiny grids: a few cells in someone's own page, with one engine for all of them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { launch, patient } from './browser.mjs';
import { buildCore } from './engine/core.mjs';
const src = text => ({ text, dialect: 'patter' }), T = v => ({ t: 'text', v }), N = v => ({ t: 'number', v }), F = t => ({ t: 'formula', src: src(t) }), at = (row, col, content, style) => ({ row, col, content, ...(style ? { style } : {}) });
const sheet = (id, name, cells, more = {}) => ({ id, name, rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 0, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [], columns: [], cells, ...more });
const named = (name, row, col, sheet = 's1') => ({ name, at: { sheet, row, col, rows: 1, cols: 1 } });
const QUOTE = { gridlet: '0.1', name: 'Quote', region: 'en-US', looks: [], scripts: [], names: [named('hours', 0, 1), named('rate', 1, 1), named('start', 2, 1), named('rush', 3, 1), named('note', 4, 1), named('price', 5, 1)], sheets: [sheet('s1', 'Quote', [
  at(0, 0, T('Hours')), at(0, 1, N(3)), at(1, 0, T('Rate')), at(1, 1, N(40), { format: '$0.00' }), at(2, 0, T('Start')), at(2, 1, { t: 'date', v: 46054 }), at(3, 0, T('Rush')), at(3, 1, { t: 'bool', v: false }), at(4, 0, T('Note')), at(5, 0, T('Price')), at(5, 1, F('if(rush, hours * rate * 1.5, hours * rate)'), { format: '$0.00', bold: true })])] };
let browser, site;
before(async () => { [browser, site] = await Promise.all([launch(), serve({ images: 'data:', core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/t.html': '<!doctype html><meta charset=utf-8><link rel=icon href=data:,><title>t</title><script type=module src=/gridlet/gridlet-tiny.js></script><body>', '/quote.json': JSON.stringify(QUOTE) } })]); });
after(async () => { await browser?.close(); site?.close(); });
async function page(t, more = {}) {
  const ctx = await browser.newContext({ viewport: { width: 700, height: 700 }, locale: 'en-US', ...more }), p = await ctx.newPage(), errors = [], asked = []; t.after(() => ctx.close()); p.setDefaultTimeout(patient(8000)); p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); ctx.on('request', r => asked.push(r.url().split('/').at(-1)));
  await p.goto(site.url + '/t.html'); await p.evaluate(async () => { globalThis.M = await import('/gridlet/gridlet-tiny.js'); });
  return { p, errors, asked, make: o => p.evaluate(async o => { globalThis.t = await M.createTiny(document.body, o); t.changes = []; t.addEventListener('change', e => t.changes.push(e.detail)); return t.values; }, o), values: () => p.evaluate(() => t.values), sees: (want) => p.waitForFunction(w => [...document.querySelector('tiny-grid').shadowRoot.querySelectorAll('output')].at(-1).textContent === w, want) };
}
const FIRST = { hours: 3, rate: 40, start: '2026-02-01', rush: false, note: null, price: 120 };

test('named cells can be filled in, and answers follow as one types', async t => {
  const { p, errors, make, values, sees } = await page(t); assert.deepEqual(await make({ book: QUOTE }), FIRST); assert.equal(await p.getByRole('textbox').count(), 4); assert.equal(await p.getByRole('checkbox', { name: 'rush' }).count(), 1); await sees('$120.00'); assert.equal(await p.getByLabel('rate').inputValue(), '$40.00');
  const hours = p.getByLabel('hours'); await hours.fill('4.5'); await sees('$180.00'); assert.equal(await hours.evaluate(e => e.getRootNode().activeElement === e), true, 'still where it was'); assert.equal(await hours.inputValue(), '4.5');
  await p.getByLabel('rate').focus(); assert.equal(await p.getByLabel('rate').inputValue(), '40', 'plain while it is changed'); await p.getByLabel('rush').check(); await sees('$270.00'); assert.equal(await p.getByLabel('rate').inputValue(), '$40.00');
  await p.getByLabel('note').fill('two visits'); await p.getByLabel('note').press('Enter'); await p.waitForFunction(() => t.values.note === 'two visits'); await p.getByLabel('start').fill('3/4/2026'); await p.getByLabel('start').press('Enter'); await p.waitForFunction(() => t.values.start === '2026-03-04');
  assert.deepEqual(await values(), { hours: 4.5, rate: 40, start: '2026-03-04', rush: true, note: 'two visits', price: 270 }); const changes = await p.evaluate(() => t.changes); assert.deepEqual(changes.map(c => c.values.price), [180, 270, 270, 270]);
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/tiny-plain.png' }); assert.deepEqual(errors, []);
});
test('what can\'t be right is said, and changes nothing', async t => {
  const { p, errors, make, values, sees } = await page(t); await make({ book: QUOTE }); const hours = p.getByLabel('hours'), why = p.getByRole('alert');
  await hours.fill('many'); await why.getByText('"hours" needs a number.').waitFor(); assert.equal(await hours.getAttribute('aria-invalid'), 'true'); await hours.blur(); assert.equal(await hours.inputValue(), 'many'); assert.deepEqual(await values(), FIRST);
  await p.getByLabel('rate').fill('50'); await sees('$150.00'); assert.equal(await why.textContent(), '"hours" needs a number.'); await hours.fill('=1+1'); await why.getByText('not a formula').waitFor(); await hours.fill('2'); await sees('$100.00'); await why.waitFor({ state: 'hidden' }); assert.equal(await hours.getAttribute('aria-invalid'), null);
  await hours.fill(''); await sees('$0.00'); assert.equal((await values()).hours, null); await hours.fill('x'); await why.getByText('needs a number').waitFor(); await hours.fill('3'); await p.waitForFunction(() => t.values.hours === 3); assert.deepEqual(errors, []);
  const book = structuredClone(QUOTE); book.sheets[0].cells.at(-1).content = F('rate / hours'); await p.evaluate(async b => { t.remove(); globalThis.t = await M.createTiny(document.body, { book: b }); await t.set({ hours: 0 }); }, book); await sees('–'); assert.match(await why.textContent(), /^"price" can't be worked out: ./); assert.equal((await values()).price, null); assert.ok((await p.evaluate(() => t.problems)).price);
});
test('kept with a record: shown again at once without the engine, until someone changes something', async t => {
  const { p, make } = await page(t); await make({ book: QUOTE }); await p.getByLabel('hours').fill('5'); const kept = await p.evaluate(() => t.save()); assert.deepEqual([kept.tiny, kept.drawn.values.price, kept.drawn.values.hours], ['0.1', 200, 5], 'also what was typed just now');
  const again = await page(t); assert.deepEqual(await again.make({ book: JSON.parse(JSON.stringify(kept)) }), { ...FIRST, hours: 5, price: 200 }); await again.sees('$200.00'); assert.deepEqual(again.asked.filter(u => /gridlet/.test(u)), ['gridlet-tiny.js']); assert.ok(JSON.stringify(kept).length < 4000, String(JSON.stringify(kept).length));
  await again.p.getByLabel('hours').fill('6'); await again.sees('$240.00'); assert.ok(again.asked.includes('gridlet_core.wasm')); assert.deepEqual(again.errors, []);
  // It opens as an ordinary sheet too, with what was filled in.
  assert.equal(await p.evaluate(async b => { const { createGridlet } = await import('/gridlet/gridlet.js'); const g = await createGridlet(document.createElement('div'), { view: null, book: b }); return g.get('price'); }, kept.book), 200);
  // Made up by someone: nothing of it is taken for anything but text.
  const bad = structuredClone(kept); bad.drawn.rows[0][0].t = '<img src=x onerror=alert(1)>'; bad.drawn.styles.push({ fill: 'url(//x)', ink: 'red;position:fixed' }); bad.drawn.rows[0][0].s = bad.drawn.styles.length - 1; await again.p.evaluate(async b => { t.remove(); globalThis.t = await M.createTiny(document.body, { book: b }); }, bad); assert.equal(await again.p.evaluate(() => t.shadowRoot.querySelectorAll('img').length + t.shadowRoot.querySelector('td').style.length), 0);
  const junk = structuredClone(kept); junk.drawn.rows = [[{ t: 5 }]]; assert.equal((await again.make({ book: junk })).price, 200);
});
test('a locked cell can\'t be filled in, though it has a name, and keeps what the page gave it', async t => {
  const { p, make, sees } = await page(t), book = structuredClone(QUOTE); book.sheets[0].cells[3].style.locked = true; await make({ book, values: { rate: 50 } }); await sees('$150.00'); assert.equal(await p.getByRole('textbox').count(), 3); assert.equal(await p.getByRole('textbox', { name: 'rate' }).count(), 0); await p.getByLabel('hours').fill('4'); await sees('$200.00');
  book.sheets[0].locked = true; book.sheets[0].cells[1].style = { locked: false }; await p.evaluate(async b => { t.remove(); globalThis.t = await M.createTiny(document.body, { book: b }); }, book); assert.equal(await p.getByRole('textbox').count(), 1, 'on a locked sheet only those that are open'); await p.getByLabel('hours').fill('2'); await sees('$80.00');
});
test('in plain HTML: an address, values, and a field of a form', async t => {
  const { p, errors } = await page(t); await p.evaluate(async () => { document.body.innerHTML = '<form><tiny-grid src="/quote.json" name="quote" fixed="rate, start" values=\'{"hours":"7","rush":"true","start":"2026-05-06"}\'></tiny-grid></form>'; globalThis.t = document.querySelector('tiny-grid'); await t.ready; });
  const field = () => p.evaluate(() => JSON.parse(new FormData(document.querySelector('form')).get('quote'))); assert.deepEqual(await field(), { hours: 7, rate: 40, start: '2026-05-06', rush: true, note: null, price: 420 }); assert.equal(await p.getByRole('textbox').count(), 2, 'rate and start are fixed');
  await p.getByLabel('hours').fill('x'); await p.getByRole('alert').getByText('needs a number').waitFor(); assert.equal(await p.evaluate(() => document.querySelector('form').checkValidity()), false); await p.getByLabel('hours').fill('1'); await p.waitForFunction(() => t.values.hours === 1); assert.equal(await p.evaluate(() => document.querySelector('form').checkValidity()), true); assert.equal((await field()).price, 60); assert.deepEqual(errors, []);
  const fails = (html) => p.evaluate(async html => { document.body.innerHTML = html; const e = document.querySelector('tiny-grid'); return e.ready.then(() => 'fine', x => `${x.message} ${e.shadowRoot.querySelector('.why').textContent === x.message}`); }, html);
  assert.equal(await fails('<tiny-grid src="/quote.json" values="{"></tiny-grid>'), 'The values must be a JSON object, such as {"hours": 3}. true'); assert.match(await fails('<tiny-grid src="/quote.json" values=\'{"hour":1}\'></tiny-grid>'), /No cell to fill in is called "hour"\. true/); assert.match(await fails('<tiny-grid src="/quote.json" values=\'{"price":1}\'></tiny-grid>'), /No cell to fill in is called "price"/); assert.match(await fails('<tiny-grid src="/quote.json" values=\'{"hours":"many"}\'></tiny-grid>'), /doesn't fit "hours"/); assert.match(await fails('<tiny-grid src="/quote.json" sheet="x"></tiny-grid>'), /no sheet called "x"/); assert.match(await fails('<tiny-grid src="/gone.json"></tiny-grid>'), /can't be fetched/);
});
test('without a screen: one record or thousands, each on its own', async t => {
  const { p } = await page(t), calc = (values, book = QUOTE) => p.evaluate(([b, v]) => M.calc(b, v), [book, values]); assert.deepEqual(await calc({ hours: 2 }), { values: { ...FIRST, hours: 2, price: 80 }, problems: {} }); assert.deepEqual((await calc({})).values, FIRST, 'nothing stays from the one before');
  const many = await calc(Array.from({ length: 2000 }, (_, i) => i % 2 ? { hours: i } : { rate: i })); assert.equal(many.length, 2000); assert.deepEqual([many[1].values.price, many[2].values.price, many[1999].values.price], [40, 6, 79960]);
  const ms = await p.evaluate(async b => { const t0 = performance.now(); await M.calc(b, Array.from({ length: 1000 }, (_, i) => ({ hours: i }))); return performance.now() - t0; }, QUOTE); t.diagnostic(`1,000 records take ${Math.round(ms)} ms`);
  await assert.rejects(calc({ price: 1 }), /No cell to fill in/); assert.equal((await calc({ hours: 1 })).values.price, 40, 'it goes on after a mistake');
});
test('thirty on a page share one engine and keep apart', async t => {
  const { p, errors, asked } = await page(t), got = await p.evaluate(async b => { const t0 = performance.now(); const all = await Promise.all(Array.from({ length: 30 }, (_, i) => M.createTiny(document.body, { book: b, values: { hours: i } }))); const ms = performance.now() - t0; await Promise.all([all[3].set({ rate: 10 }), all[4].set({ rush: true })]); return { ms, prices: all.map(a => a.values.price) }; }, QUOTE);
  assert.deepEqual(got.prices, Array.from({ length: 30 }, (_, i) => i === 3 ? 30 : i === 4 ? 240 : i * 40)); assert.equal(asked.filter(u => u === 'gridlet-worker.js').length, 1); assert.equal(p.workers().length, 1); t.diagnostic(`30 are ready after ${Math.round(got.ms)} ms`); assert.deepEqual(errors, []);
});
test('a cell gets its name in the sheet, and moves with its row', async t => {
  const { p } = await page(t); await p.evaluate(async () => { const { createGridlet } = await import('/gridlet/gridlet.js'); const d = document.createElement('div'); d.style.height = '500px'; document.body.append(d); d.style.display = 'grid'; globalThis.g = await createGridlet(d, { book: [['Hours', 3], ['Price', null]] }); await g.select('b1'); });
  const root = p.locator('grid-let'), choose = async n => { await root.getByRole('button', { name: 'Do…' }).click(); await root.getByRole('dialog').getByRole('button', { name: n }).click(); }; await choose('Name this cell…'); await root.getByRole('textbox', { name: 'What should this cell be called?' }).fill('hours'); await p.keyboard.press('Enter'); await root.getByRole('dialog').waitFor({ state: 'hidden' });
  await p.evaluate(() => g.type('b2', '=hours * 40')); assert.equal(await p.evaluate(() => g.get('b2')), 120); await choose('Rename the cell "hours"…'); await root.getByRole('textbox', { name: 'What should this cell be called?' }).fill('time'); await p.keyboard.press('Enter'); await p.waitForFunction(() => g.get('time').then(v => v === 3, () => false)); assert.equal(await p.evaluate(() => g.get('b2')), 120);
  await choose('Remove the name "time"'); await p.waitForFunction(() => g.get('time').then(() => false, () => true)); await p.evaluate(() => g.undo()); assert.equal(await p.evaluate(() => g.get('time')), 3);
});
