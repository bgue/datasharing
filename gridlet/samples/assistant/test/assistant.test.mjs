// The sidebar with a pretend model, and the reference scripts against the grammar. Gridlet must have been built.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { serve } from '../serve.mjs';
const { chromium } = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url)('playwright');
let browser, site, model, asked = [], says = [];
before(async () => {
  [browser, site] = await Promise.all([chromium.launch(), serve()]);
  model = http.createServer(async (q, a) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }; if (q.method === 'OPTIONS') return void a.writeHead(204, cors).end();
    let body = ''; for await (const x of q) body += x; asked.push({ key: q.headers.authorization, ...JSON.parse(body) }); const s = says.shift();
    if (typeof s === 'number') a.writeHead(s, cors).end(); else a.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: s } }] }));
  }); await new Promise(r => model.listen(0, '127.0.0.1', r));
});
after(async () => { await browser?.close(); site?.close(); model?.close(); });
const until = async (f, want) => { let got; for (const stop = Date.now() + 8000; ;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) throw e; } await new Promise(r => setTimeout(r, 40)); } };
async function open(t, size = { width: 1180, height: 760 }) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: process.env.SHOTS ? 2 : 1 }), p = await ctx.newPage(), wrong = []; t.after(() => ctx.close()); p.setDefaultTimeout(8000); p.on('pageerror', e => wrong.push(e.message)); asked = []; says = [];
  await p.goto(site.url + '/'); await p.locator('aside:not([inert])').waitFor(); const cell = (r, c) => p.locator(`#sheet [aria-rowindex="${r + 1}"]>[aria-colindex="${c + 1}"]`).first().textContent(), last = p.locator('article').last(), press = n => last.getByRole('button', { name: n, exact: true }).click();
  const ask = async (text, ...answers) => { says.push(...answers); await p.getByLabel('Your request').fill(text); await p.keyboard.press('Enter'); await p.getByRole('button', { name: 'Ask', exact: true }).waitFor(); }, shot = n => process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : undefined;
  return { p, cell, last, press, ask, wrong, shot, choose: async () => {
    await p.getByRole('button', { name: 'Preferences' }).click(); await p.getByLabel('My own service').check(); await p.getByLabel('Address').fill(`http://127.0.0.1:${model.address().port}/v1/`); await p.getByLabel('Model', { exact: true }).fill('tiny'); await p.getByLabel('Key, if it needs one').fill('secret'); await shot('prefs'); await p.getByRole('button', { name: 'Use it' }).click();
  } };
}
const CUT = 'repeat for each row in Sheet1\n  if row.kind is "drink" then\n    set row.price to row.price * 0.8\n  end\nend';

test('nothing is asked before someone has been chosen; then it shows what would change, and changes it only on a yes', async t => {
  const s = await open(t), { p } = s; await s.shot('start'); await p.getByLabel('Your request').fill('hello'); await p.keyboard.press('Enter'); await p.getByRole('dialog').waitFor(); assert.equal(asked.length, 0); await p.getByRole('button', { name: 'Cancel' }).click();
  await s.choose(); await s.ask('Take 20% off the drinks', '```\n' + CUT + '\n```'); await s.last.getByText('Sheet1: changes 3 cells in price.').waitFor(); assert.equal(await s.cell(1, 3), '2'); await s.shot('preview');
  assert.equal(asked[0].key, 'Bearer secret'); assert.match(asked[0].messages[0].content, /Tea" \| "drink" \| 2 \| 12/); assert.doesNotMatch(asked[0].messages[0].content, /Bread|Soup/); // the first three rows, as the preferences say
  assert.deepEqual(await s.last.locator('.preview [role=gridcell]').allTextContents().then(l => l.filter(Boolean).slice(0, 6)), ['Tea', '2', '1.6', 'Juice', '1.25', '1']);
  await s.press('Do it'); await until(() => s.cell(1, 3), '1.6'); await s.press('Undo'); await until(() => s.cell(1, 3), '2');
  // Typing after it, or undoing it in the sheet, leaves the button nothing to undo.
  await s.ask('again', CUT); await s.press('Do it'); await until(() => s.cell(1, 3), '1.6'); await p.locator('#sheet [aria-rowindex="2"]>[aria-colindex="1"]').first().click(); await p.keyboard.type('Mint'); await p.keyboard.press('Enter'); await until(() => s.cell(1, 1), 'Mint');
  await s.press('Undo'); await s.last.getByText('More has changed since.').waitFor(); assert.equal(await s.cell(1, 3), '1.6'); assert.equal(await s.cell(1, 1), 'Mint'); assert.deepEqual(s.wrong, []);
  assert.equal(await p.evaluate(() => Object.values(localStorage).join().includes('secret')), false);
});
test('an answer changes nothing; what can\'t run is sent back once with the reason', async t => {
  const s = await open(t); await s.choose(); await s.ask('What is all our stock worth?', 'tell sum(Sheet1.worth)', 'set total to 0\nrepeat for each row in Sheet1\n  add row.price * row.quantity to total\nend\ntell total'); await s.last.locator('.said').getByText('170.5').waitFor();
  assert.equal(await s.last.getByRole('button').count(), 0); assert.match(asked[1].messages.at(-1).content, /That doesn't run\. Line 1: .*worth/); await s.shot('answer');
  await s.ask('???', 'hm', 'hm'); await s.last.getByText('It couldn\'t write a script that works.').waitFor(); await s.ask('again', 401); await s.last.getByText('doesn\'t accept this key').waitFor();
  await s.ask('send it', 'call "https://elsewhere.example" into found', 'call "https://elsewhere.example" into found'); await s.last.getByText('calls a web service').waitFor(); assert.deepEqual(s.wrong, []);
});
test('rows deleted, added and sorted are told apart, and a sheet that changed meanwhile is looked at again', async t => {
  const s = await open(t, { width: 400, height: 800 }), { p } = s; await s.choose();
  await s.ask('sold out', 'repeat for each row in Sheet1\n  if row.quantity is 0 then\n    delete row\n  end\nend'); await s.last.getByText('Sheet1: deletes 1 row.').waitFor(); await s.shot('phone');
  await p.locator('#sheet [aria-rowindex="2"]>[aria-colindex="5"]').first().click(); await p.keyboard.type('0'); await p.keyboard.press('Enter'); await until(() => s.cell(1, 4), '0');
  await s.press('Do it'); await s.last.getByText('The sheet has changed since.').waitFor(); await s.last.getByText('Sheet1: deletes 2 rows.').waitFor(); assert.equal(await s.cell(1, 1), 'Tea'); await s.press('Do it'); await until(() => s.cell(1, 1), 'Cake');
  await s.ask('coffee', 'insert row in Sheet1 with item: "Coffee", price: 3'); await s.last.getByText('Sheet1: adds 1 row.').waitFor(); await s.press('No'); await s.ask('cheap first', 'sort Sheet1 by price'); await s.last.getByText('Sheet1: changes the order.').waitFor(); assert.deepEqual(s.wrong, []);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
test('it says so when a script writes where the preview doesn\'t look', async t => {
  const s = await open(t); await s.choose(); await s.ask('x', 'set h3 to 5'); await s.last.getByText('It also changes cells that aren\'t shown here: Sheet1, column H.').waitFor();
});
test('it can be put out of the way: the sheet gets the room, an answer is announced, and it stays so next time', async t => {
  for (const size of [{ width: 1180, height: 760 }, { width: 400, height: 800 }]) {
    const s = await open(t, size), { p } = s, show = p.locator('#show'), box = l => p.locator(l).boundingBox(), before = await box('#sheet'); await s.choose(); await p.getByLabel('Your request').fill('half');
    await p.getByRole('button', { name: 'Hide' }).click(); await p.locator('aside').waitFor({ state: 'hidden' }); assert.ok(await show.evaluate(b => b === document.activeElement)); await s.shot(`hidden-${size.width}`);
    const sheet = await box('#sheet'), strip = await box('#show'); assert.ok(sheet.width * sheet.height > before.width * before.height * 1.3); assert.ok(sheet.x + sheet.width <= strip.x + 1 || sheet.y + sheet.height <= strip.y + 1); assert.ok(Math.min(strip.width, strip.height) >= 44);
    await until(() => p.locator('#sheet grid-let').boundingBox().then(b => Math.round(b.height)), Math.round(sheet.height)); await show.click(); assert.equal(await p.getByLabel('Your request').inputValue(), 'half');
    let go; const wait = new Promise(r => { go = r; }); await p.route('**/chat/completions', async r => { await wait; await r.continue(); }); says.push('tell 7'); await p.keyboard.press('Enter'); await p.getByRole('button', { name: 'Hide' }).click(); await show.getByText('Thinking…').waitFor(); go(); await show.getByText('Answer ready').waitFor();
    await show.click(); await s.last.locator('.said').getByText('7').waitFor(); await p.getByRole('button', { name: 'Hide' }).click(); await p.reload(); await show.getByText('Ask the sheet').waitFor(); assert.equal(await p.locator('aside').isVisible(), false); assert.deepEqual(s.wrong, []);
  }
});
