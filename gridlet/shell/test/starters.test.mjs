// The ready-made sheets, on the real core in a real browser: each can be added, works, and can be undone.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { launch, patient } from './browser.mjs';
let browser, site;
before(async () => { [browser, site] = await Promise.all([launch(), serve({ core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/t.html': '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><link rel=stylesheet href=/t.css><body><div id=g></div>', '/t.css': 'body{margin:0}grid-let{height:100vh}' } })]); });
after(async () => { await browser?.close(); site?.close(); });
async function open(t, options = {}, size = { width: 1000, height: 640 }) {
  const c = await browser.newContext({ viewport: size, deviceScaleFactor: process.env.SHOTS ? 2 : 1, ...(size.width < 500 ? { hasTouch: true } : {}) }), p = await c.newPage(), wrong = []; p.setDefaultTimeout(patient(8000)); p.on('pageerror', e => wrong.push(e.message)); p.on('console', m => { if (['error', 'warning'].includes(m.type())) wrong.push(m.text()); });
  t.after(async () => { await c.close(); assert.deepEqual(wrong, []); });
  await p.goto(site.url + '/t.html'); await p.evaluate(async o => { globalThis.M = await import('/gridlet/gridlet.js'); globalThis.L = (await import('/gridlet/gridlet-starters.js')).starters; globalThis.grid = await M.createGridlet(document.getElementById('g'), { assetBase: '/gridlet/', extensions: ['starters'], ...o }); }, options);
  const g = p.locator('grid-let'), d = g.getByRole('dialog'), press = name => g.getByRole('button', { name, exact: true }).click(), ok = async text => { await d.getByText(text).waitFor(); await d.getByRole('button', { name: 'OK', exact: true }).click(); await d.waitFor({ state: 'hidden' }); };
  return { p, g, d, press, ok, add: id => p.evaluate(id => grid.addStarter(id), id), read: at => p.evaluate(at => grid.read(at), at), shot: n => process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : undefined };
}
/** What each button does. Anything new needs a line here. */
const TRY = {
  bills: async s => { await s.press('What is due?'); await s.ok('To pay by next week: Electricity 96.40, Newspaper 24.00. Together 120.40.'); await s.press('I paid one'); await s.d.getByText('Newspaper').click(); await s.g.getByText('Newspaper is paid.').waitFor(); assert.deepEqual((await s.read('d1:d5')).flat(), ['no', 'yes', 'no', 'no', 'yes']); },
  appointments: async s => { await s.press('What is next?'); await s.ok(/^Dentist, \d+ \p{L}+ at 10:30\. Where: 12 Mill Street, first floor\. Bring: The insurance card\.$/u); await s.press('Soonest first'); await s.p.waitForFunction(async () => (await grid.get('c2')) === 'Lunch with Rosa'); },
  birthdays: async s => { const rows = await s.read('a1:f3'); assert.ok(rows.every(r => r[5] >= 0 && r[5] <= 366 && r[4] > 7)); const next = rows.toSorted((a, b) => a[5] - b[5])[0]; await s.press('Who is next?'); await s.ok(new RegExp(`^${next[0]} turns ${next[4]} on \\d+ \\p{L}+\\.$`, 'u')); },
  reading: async s => { await s.press('How much have I read?'); await s.ok('Books: 2. Pages: 530.'); },
  'shared-costs': async s => { await s.press('Who owes whom?'); await s.ok('Cy pays Ann 122.00. Ben pays Ann 32.00.'); },
  stock: async s => { await s.press('What to order'); await s.ok('Order 5 × Toner, 8 × Labels.'); await s.press('In or out'); await s.d.getByText('Toner').click(); await s.d.getByRole('textbox').fill('4'); await s.p.keyboard.press('Enter'); await s.p.waitForFunction(async () => (await grid.get('c2')) === 5); },
  timesheet: async s => { await s.press('Hours by project'); await s.ok('Website 10.5, Training 8.0, Reports 7.5.'); },
  tasks: async s => { await s.press('Clear what is done'); await s.g.getByText('Cleared: 1.').waitFor(); assert.deepEqual((await s.read('a1:a4')).flat(), ['Book the room', 'Order lunch', 'Print the badges', null]); await s.press('Soonest first'); },
};
test('each ready-made sheet works: nothing in it is a problem, and its buttons do what they say', async t => {
  const first = await open(t), all = await first.p.evaluate(() => L.map(s => s.id)); assert.deepEqual(all, Object.keys(TRY));
  await Promise.all(all.map(async id => {
    const s = await open(t); const { sheet } = await s.add(id).catch(e => { throw Error(`${id}: ${e.message}`); }); await s.g.getByRole('gridcell').first().waitFor();
    const cells = (await s.read('a1:f12')).flat(); assert.deepEqual(cells.filter(v => v?.problem || v?.waiting), [], id); await s.shot(id);
    const book = await s.p.evaluate(() => grid.save()); assert.equal(book.sheets.length, 1); assert.equal(book.sheets[0].name, sheet);
    await TRY[id](s).catch(e => { throw Error(`${id}: ${e.message}`); });
  }));
});
test('added to a book with something in it, they come as new sheets, a second one works beside the first, and one undo takes one away', async t => {
  const s = await open(t, { book: [{ item: 'Mine', price: 1 }] }); await s.add('stock'); const two = await s.add('stock'); assert.equal(two.sheet, 'Stock 2');
  await s.g.getByRole('tab', { name: 'Stock 2', selected: true }).waitFor(); await s.p.evaluate(() => grid.set("'Stock 2'!c2", 2)); await s.press('What to order 2'); await s.ok('Order 4 × Toner, 8 × Labels.');
  assert.deepEqual(await s.p.evaluate(async () => { await grid.undo(); await grid.undo(); return (await grid.save()).sheets.map(s => s.name); }), ['Sheet1', 'Stock']); assert.equal(await s.p.evaluate(() => grid.get('Sheet1!a1')), 'Mine');
  assert.equal(await s.add('nothing').catch(e => /no ready-made sheet called "nothing"/.test(e.message)), true);
});
test('people choose one under Do…, with a mouse or a finger, and it isn\'t there unless the host wants it', async t => {
  for (const size of [{ width: 1000, height: 640 }, { width: 390, height: 780 }]) {
    const s = await open(t, {}, size); await s.g.getByRole('button', { name: /^Do/ }).first().click(); await s.d.waitFor(); await s.p.keyboard.type('ready'); await s.d.getByText('Add a ready-made sheet…').click(); await s.g.getByRole('heading', { name: 'Ready-made sheets' }).waitFor(); await s.shot(`choose-${size.width}`);
    assert.ok(await s.d.evaluateAll(l => l.filter(d => d.open).every(d => d.scrollWidth <= d.clientWidth))); await s.d.getByRole('button', { name: /^Tasks/ }).click(); await s.g.getByText('Book the room').first().waitFor();
  }
  const s = await open(t, { extensions: [] }); await s.g.getByRole('button', { name: /^Do/ }).first().click(); await s.p.keyboard.type('ready'); await s.p.waitForTimeout(200); assert.equal(await s.d.getByText('Add a ready-made sheet…').count(), 0);
});
