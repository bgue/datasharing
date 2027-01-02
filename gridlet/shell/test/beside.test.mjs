// Columns as text beside the sheet, on the real core in a real browser.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { launch } from './browser.mjs';
let browser, site;
before(async () => { [browser, site] = await Promise.all([launch(), serve({ core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/t.html': '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><link rel=stylesheet href=/t.css><body><div id=g></div>', '/t.css': 'body{margin:0}grid-let{height:100vh}' } })]); });
after(async () => { await browser?.close(); site?.close(); });
const WIDE = { width: 1000, height: 640 }, PHONE = { width: 390, height: 780 };
const BOOK = [{ bill: 'Power', due: 5, notes: 'Pay online.', call: 'City 555-0177', seen: 'a' }, { bill: 'Phone', due: 7, notes: 'Nothing.', call: null, seen: 'b' }, { bill: null, due: 9, notes: null, call: null, seen: 'c' }];
async function open(t, options = {}, { size = WIDE, context = {}, beside = true } = {}) {
  const c = await browser.newContext({ viewport: size, ...(size.width < 500 ? { hasTouch: true } : {}), ...context }), p = await c.newPage(), wrong = [], got = []; p.setDefaultTimeout(8000);
  p.on('pageerror', e => wrong.push(e.message)); p.on('request', r => { if (r.url().includes('beside')) got.push(r.url()); });
  t.after(async () => { await c.close(); assert.deepEqual(wrong, []); });
  await p.goto(site.url + '/t.html');
  await p.evaluate(async o => { const M = await import('/gridlet/gridlet.js'); globalThis.grid = await M.createGridlet(document.getElementById('g'), { assetBase: '/gridlet/', ...o }); globalThis.sheet = (await grid.save()).sheets[0].id; }, { book: BOOK, ...options });
  const g = p.locator('grid-let'), side = g.locator('.beside'), run = ops => p.evaluate(ops => grid.apply({ ops: ops.map(o => ({ sheet, ...o })) }), ops);
  if (beside) { await run([{ op: 'beside', at: 2, count: 2, how: 'folded' }]); await side.waitFor(); }
  const press = name => side.getByRole('button', { name, exact: true }).click(), texts = () => side.locator('.about').evaluate(e => [...e.querySelectorAll('h3,p')].map(x => x.textContent));
  const choose = async what => { await g.getByRole('button', { name: /^Do/ }).first().click(); await g.getByRole('dialog').getByText(what, { exact: true }).click(); };
  return { choose, p, g, side, run, press, got, texts, until: async want => { let now; for (let i = 0; i < 80; i++) { now = await texts(); if (JSON.stringify(now) === JSON.stringify(want)) return; await p.waitForTimeout(50); } assert.deepEqual(now, want); }, at: () => g.locator('.at').first().textContent(), marks: () => p.evaluate(async () => (await grid.save()).sheets[0].columns.filter(c => c.beside).map(c => [c.name, c.beside])) };
}
test('a sheet without such columns fetches nothing for them and looks as before', async t => {
  const s = await open(t, {}, { beside: false }); await s.g.getByText('Pay online.').first().waitFor(); assert.deepEqual(s.got, []); assert.equal(await s.side.count(), 0);
});
test('it follows the selected row, leaves empty ones out, and says so when there is nothing', async t => {
  const s = await open(t); await s.until(['Power', 'Pay online.', 'City 555-0177']);
  await s.p.evaluate(() => grid.select('b2')); await s.until(['Phone', 'Nothing.']);
  await s.p.evaluate(() => grid.select('b3')); await s.until(['row 3', 'There is nothing beside this row.']);
  await s.press('Previous'); await s.until(['Phone', 'Nothing.']); assert.match(await s.side.locator('footer').textContent(), /2 of 3/);
  await s.press('Previous'); await s.until(['Power', 'Pay online.', 'City 555-0177']);
  await s.side.getByRole('button', { name: 'Previous' }).dispatchEvent('click'); await s.until(['Power', 'Pay online.', 'City 555-0177']); // the first stays the first
  await s.p.evaluate(() => grid.set('c1', 'By post.')); await s.until(['Power', 'By post.', 'City 555-0177']);
  await s.p.evaluate(() => grid.select('a1')); await s.choose('Sort by "bill", A to Z'); await s.until(['Phone', 'Nothing.']); await s.p.evaluate(() => grid.undo()); await s.until(['Power', 'By post.', 'City 555-0177']);
  await s.run([{ op: 'insert', axis: 'column', at: 0, count: 1, ids: [{ from: 16384, count: 1 }] }]); assert.deepEqual(await s.marks(), [['notes', 'folded'], ['call', 'folded']]); await s.p.evaluate(() => grid.select('b2')); await s.until(['row 2', 'Nothing.']);
});
test('the grid folds them to one thin mark that opens them, and keys step over it', async t => {
  const s = await open(t); const heads = s.g.locator('.heading.folded:not(.none)'); assert.equal(await heads.count(), 1); assert.ok((await heads.boundingBox()).width <= 15);
  assert.equal(await s.g.getByRole('gridcell').getByText('Pay online.').count(), 0);
  await s.p.evaluate(() => grid.select('b1')); await s.g.getByText('Power').first().click(); await s.p.keyboard.press('ArrowRight'); await s.p.keyboard.press('ArrowRight'); assert.equal(await s.at(), 'E1');
  await s.p.keyboard.press('ArrowLeft'); assert.equal(await s.at(), 'B1'); await s.p.keyboard.press('Tab'); assert.equal(await s.at(), 'E1');
  await heads.click(); await s.g.getByRole('gridcell').getByText('Pay online.').waitFor(); assert.deepEqual(await s.marks(), [['notes', 'open'], ['call', 'open']]); assert.ok(await s.side.isVisible());
  await s.p.evaluate(() => grid.select('c2')); assert.equal(await s.at(), 'C2'); await s.p.evaluate(() => grid.undo()); await s.p.waitForFunction(() => document.querySelector('grid-let').shadowRoot.querySelector('.at').textContent !== 'C2');
  assert.deepEqual(await s.marks(), [['notes', 'folded'], ['call', 'folded']]);
  await s.p.evaluate(() => grid.undo()); await s.side.waitFor({ state: 'hidden' });
});
test('Change writes into the cell, a refusal is said there, leaving the row saves, and undo takes it back', async t => {
  const s = await open(t); await s.press('Change "notes"'); const box = s.side.getByRole('textbox'); await box.fill('Line one\nLine two'); await s.press('Save'); await s.until(['Power', 'Line one\nLine two', 'City 555-0177']);
  assert.equal(await s.p.evaluate(() => grid.get('c1')), 'Line one\nLine two'); assert.equal(await s.side.evaluate(e => e.getRootNode().activeElement?.getAttribute('aria-label')), 'Change "notes"');
  await s.p.evaluate(() => grid.undo()); await s.until(['Power', 'Pay online.', 'City 555-0177']);
  await s.press('Change "notes"'); await box.fill('never'); await s.p.keyboard.press('Escape'); await s.until(['Power', 'Pay online.', 'City 555-0177']);
  await s.press('Change "call"'); await box.fill('Ann'); await s.press('Next'); await s.until(['Phone', 'Nothing.']); assert.equal(await s.p.evaluate(() => grid.get('d1')), 'Ann');
  await s.press('Add "call"'); await box.fill('Bo'); await s.press('Save'); await s.until(['Phone', 'Nothing.', 'Bo']);
  await s.press('Change "call"'); await box.fill('Dan'); await s.run([{ op: 'lock', on: true }]); await s.press('Save'); await s.side.getByRole('alert').getByText(/\w/).waitFor(); assert.equal(await box.inputValue(), 'Dan'); assert.equal(await s.p.evaluate(() => grid.get('d2')), 'Bo');
});
test('what may not be changed has no Change: a formula, a locked sheet, a grid that is only for reading', async t => {
  const s = await open(t); await s.p.evaluate(() => grid.type('c1', '=due * 2')); await s.until(['Power', '10', 'City 555-0177']); assert.equal(await s.side.getByRole('button', { name: 'Change "notes"' }).count(), 0); assert.equal(await s.side.getByRole('button', { name: 'Change "call"' }).count(), 1);
  await s.run([{ op: 'rule', column: 3, src: { dialect: 'patter', text: '"Rule " & due' } }]).catch(async () => { throw Error('the rule was refused'); }); await s.p.evaluate(() => grid.select('b2')); await s.until(['Phone', 'Nothing.', 'Rule 7']); assert.equal(await s.side.getByRole('button', { name: 'Change "call"' }).count(), 0); assert.equal(await s.side.getByRole('button', { name: 'Change "notes"' }).count(), 1);
  await s.run([{ op: 'lock', on: true }]); await s.side.getByRole('button', { name: 'Change "notes"' }).waitFor({ state: 'detached' });
  const r = await open(t, { readOnly: true, beside: ['Notes'] }, { beside: false }); await r.until(['Power', 'Pay online.']); assert.equal(await r.side.getByRole('button', { name: /Change|Add/ }).count(), 0);
});
test('only web, mail and phone can be tapped, and everything else stays letters', async t => {
  const s = await open(t), links = () => s.side.locator('a').evaluateAll(l => l.map(a => [a.getAttribute('href'), a.rel]));
  const put = async v => { await s.p.evaluate(v => grid.set('c1:d1', [[v, null]]), v); await s.until(['Power', v]); return links(); };
  assert.deepEqual(await put('See https://example.com/a?b=1, or ann@example.com.'), [['https://example.com/a?b=1', 'noopener noreferrer'], ['mailto:ann@example.com', '']]);
  assert.deepEqual(await put('Call +1 (212) 555-0177 on 2027-01-05'), [['tel:+12125550177', '']]);
  assert.deepEqual(await put('javascript:alert(1) data:text/html,x <img src=x onerror=alert(1)> 1,234,567.00 12/24/2026 No. 123456789'), []);
  assert.equal(await s.side.locator('img').count(), 0);
});
test('people turn it on and off under Do…, and one step takes it back', async t => {
  const s = await open(t, {}, { beside: false }); await s.p.evaluate(() => grid.select('c1')); await s.choose('Show "notes" beside the sheet'); await s.until(['Power', 'Pay online.']); assert.equal(await s.at(), 'D1');
  await s.choose('Open the columns beside the sheet'); await s.g.getByRole('gridcell').getByText('Pay online.').waitFor(); await s.p.evaluate(() => grid.select('c1')); await s.choose('Don\'t show "notes" beside the sheet'); await s.side.waitFor({ state: 'hidden' }); assert.deepEqual(await s.marks(), []);
  await s.p.evaluate(() => grid.undo()); await s.side.waitFor(); await s.p.evaluate(() => grid.select('c1:d1')); await s.choose('Show these 2 columns beside the sheet'); assert.deepEqual(await s.marks(), [['notes', 'folded'], ['call', 'folded']]);
  const no = await open(t, { beside: false }, { beside: false }); await no.g.getByRole('button', { name: /^Do/ }).first().click(); await no.g.getByRole('dialog').waitFor(); assert.equal(await no.g.getByRole('dialog').getByText(/beside the sheet/).count(), 0);
});
test('with the keyboard: F6 goes there and back, and Escape too', async t => {
  const s = await open(t); await s.g.getByText('Power').first().click(); const inside = () => s.side.evaluate(e => e.contains(e.getRootNode().activeElement));
  await s.p.keyboard.press('F6'); assert.equal(await inside(), true); await s.p.keyboard.press('F6'); assert.equal(await inside(), false); await s.p.keyboard.press('F6'); await s.p.keyboard.press('Escape'); assert.equal(await inside(), false); await s.p.keyboard.press('ArrowDown'); assert.equal(await s.at(), 'A2');
  await s.g.getByRole('region', { name: 'About Phone' }).waitFor();
});
test('on a phone it is a bar below that opens, and everything fits, also in the largest text and in the dark', async t => {
  for (const textSize of ['normal', 'largest']) {
    const s = await open(t, { textSize }, { size: PHONE, context: { colorScheme: 'dark' } }); assert.equal(await s.side.locator('.about').isVisible(), false); await s.side.getByRole('button', { name: 'About Power' }).tap(); await s.side.getByText('Pay online.').waitFor();
    const r = await s.side.evaluate(e => ({ over: e.scrollWidth - e.clientWidth, part: e.getBoundingClientRect().height / innerHeight, small: [...e.querySelectorAll('button')].filter(b => b.offsetHeight && b.offsetHeight < 40).map(b => b.textContent) })); assert.ok(r.over <= 0 && r.part <= .72, JSON.stringify(r)); assert.deepEqual(r.small, []);
  }
});
test('pasting over folded columns says where it went, and the cells are there', async t => {
  const s = await open(t, {}, { context: { permissions: ['clipboard-read', 'clipboard-write'] } }); await s.p.evaluate(() => navigator.clipboard.writeText('1\t2\t3')); await s.p.evaluate(() => grid.select('b2')); await s.g.getByText('Phone').first().click(); await s.p.keyboard.press('ArrowRight'); await s.p.keyboard.press('Control+v');
  await s.g.getByText('Some of it went into the columns beside the sheet.').waitFor(); assert.deepEqual(await s.p.evaluate(() => grid.read('b2:d2')), [[1, 2, 3]]);
});
