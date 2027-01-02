// Forms, checks and the outbox, on the real core in a real browser, with a real service, under a strict page policy.
// GRIDLET_CORE=path uses a core that is built already, else it is built first. FORM_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { makeService } from './forms/service.mjs';
import { launch, patient } from './browser.mjs';

let browser, site; const service = makeService();
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({
    core: process.env.GRIDLET_CORE ?? buildCore(), service: (q, a) => service.handle(q, a),
    more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:640px}' },
  }))]);
});
after(async () => { await browser?.close(); site?.close(); });

const DEVICES = { desktop: { viewport: { width: 1000, height: 700 } }, phone: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } };
const until = async (f, want, what = '') => {
  let got; const stop = Date.now() + patient(7000);
  for (;;) { got = await f(); try { want instanceof RegExp ? assert.match(String(got), want) : assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
};
const shot = async (p, name) => { if (process.env.FORM_SHOTS) await p.screenshot({ path: `${process.env.FORM_SHOTS}/${name}.png` }); };
/** An order sheet: item from a list, quantity 1 to 50, a total by rule, and what the service says. */
async function start(t, options = {}, { device = 'desktop', ctx, behave, init } = {}) {
  if (behave !== undefined || !ctx) { service.behave = behave ?? (() => undefined); service.requests.length = 0; service.taken.clear(); }
  const own = !ctx; ctx ??= await browser.newContext(DEVICES[device]); if (init) await ctx.addInitScript(init); const p = await ctx.newPage(), errors = []; p.setDefaultTimeout(patient(7000));
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|^Gridlet script error/.test(m.text())) errors.push(m.text()); });
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T);
  if (own) t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  await p.evaluate(async o => {
    await T.make({ extensions: ['forms'], scripts: true, services: { orders: { url: '/service/orders', headers: () => ({ 'X-Who': 'me' }) } }, forms: { Orders: { service: 'orders', version: 4 } }, ...o,
      book: { gridlet: '0.1', name: 'Shop', region: 'en-GB', names: [], looks: [], scripts: [], sheets: [{ id: 's1', name: 'Orders', rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 1, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [],
        columns: [{ id: 0, name: 'item', checks: [{ check: 'needed' }, { check: 'list', values: ['Tea', 'Juice', 'Lemonade'] }] }, { id: 1, name: 'quantity', checks: [{ check: 'needed' }, { check: 'number', min: 1, max: 50, whole: true }] }, { id: 2, name: 'total', rule: { text: 'quantity * 1.5', dialect: 'patter' }, style: { format: '0.00' } }, { id: 3, name: 'day', checks: [{ check: 'date' }] }, { id: 4, name: 'code', checks: [{ check: 'pattern', regex: '\\d{4}' }] }, { id: 5, name: 'status' }],
        cells: [{ row: 1, col: 0, content: { t: 'text', v: 'Tea' } }, { row: 1, col: 1, content: { t: 'number', v: 2 } }] }] } });
  }, options);
  const form = p.locator('.form'), field = n => form.locator('.fields:not([inert])').getByLabel(n, { exact: true }).and(form.locator('input,select')), press = async n => { await form.getByRole('button', { name: n, exact: true }).click(); if (n === 'New entry') await until(async () => await form.locator('.where').textContent() === 'New' && !await form.locator('.fields').evaluate(e => e.inert), true); }, state = () => form.locator('.state').textContent();
  const read = at => p.evaluate(at => T.g.read(at), at), list = () => p.evaluate(async () => (await T.g.outbox.list()).map(e => e.state));
  const fill = async (item, quantity) => { await field('item').selectOption(item); await field('quantity').fill(quantity); };
  return { p, ctx, form, field, press, state, read, list, fill, open: row => p.evaluate(r => T.g.openForm('Orders', r), row), errors };
}

test('fill in a new row, fix what is wrong, and hand it in', async t => {
  const s = await start(t), { p, form, field } = s; await s.open();
  assert.equal(await form.locator('h2').textContent(), 'Orders'); assert.equal(await form.locator('.where').textContent(), 'New'); assert.equal(await form.locator('.wrong:visible').count(), 0);
  await s.press('Submit'); await until(s.state, /things need fixing/); assert.deepEqual(await form.locator('.wrong:visible').allTextContents(), ['Fill this in.', 'Fill this in.']); await shot(p, 'form-wrong');
  await s.fill('Juice', '99'); await field('quantity').blur(); await until(() => form.locator('.wrong:visible').allTextContents(), ['This needs a whole number from 1 to 50.']);
  await field('quantity').fill('12'); await field('day').fill('2027-01-05'); await field('code').fill('0123'); await field('code').blur();
  await until(() => form.locator('output:visible').textContent(), '18.00'); // the rule, as in the sheet
  assert.deepEqual(service.requests, []);
  await s.press('Submit'); await until(s.state, 'Sent.'); await until(() => field('status').inputValue(), 'accepted'); await shot(p, 'form-sent');
  const [{ entry, headers, id }] = service.requests, { savedAt, book, ...rest } = entry;
  assert.deepEqual(rest, { id, form: 'Orders', formVersion: 4, rows: [{ id: 'r2', values: { item: 'Juice', quantity: 12, total: 18, day: '2027-01-05', code: '0123', status: null } }] });
  assert.equal(headers['x-who'], 'me'); assert.ok(book.length > 20); assert.ok(Math.abs(Date.parse(savedAt) - Date.now()) < 60000);
  assert.deepEqual((await s.read('a3:f3'))[0].filter((_, i) => i !== 3), ['Juice', 12, 18, '0123', 'accepted']); assert.equal(service.taken.size, 1);
  await s.press('New entry'); assert.equal(await field('item').inputValue(), ''); assert.equal(await form.locator('.where').textContent(), 'New');
  await form.getByRole('button', { name: 'The one before' }).click(); await until(() => field('code').inputValue(), '0123'); assert.equal(await s.state(), 'Sent.');
  await form.getByRole('button', { name: 'Close' }).click(); await until(() => form.count(), 0); assert.equal(await p.locator('.app').evaluate(a => a.inert), false);
});

test('offline: it is saved, survives a reload, can be taken back, and goes when there is a connection', async t => {
  const s = await start(t, { keep: 'shop' }), { p, ctx } = s; await s.open(); await ctx.setOffline(true);
  await s.fill('Tea', '3'); await s.press('Submit'); await until(s.state, /^Saved on this device\. It will be sent when you're online/); await shot(p, 'form-offline');
  await until(() => p.locator('.out').textContent(), '1 waiting to send'); assert.deepEqual(service.requests, []);
  await s.press('Take back'); await until(s.state, /Taken back/); await until(s.list, []);
  await s.press('Submit'); await until(s.list, ['waiting']); await s.press('New entry'); await s.fill('Juice', '4'); await s.press('Submit'); await until(s.list, ['waiting', 'waiting']);
  await ctx.setOffline(false); await until(s.list, ['sent', 'sent']); assert.deepEqual(service.entries().map(e => e.rows[0].values.quantity), [3, 4]);
  await until(() => s.read('f3:f4'), [['accepted'], ['accepted']]);
  // Closed while it waits, and sent by the next page that opens.
  await ctx.setOffline(true); await s.press('New entry'); await s.fill('Lemonade', '5'); await s.press('Submit'); await until(s.list, ['sent', 'sent', 'waiting']); await ctx.setOffline(false).catch(() => {});
  await p.close({ runBeforeUnload: false });
  const again = await start(t, { keep: 'shop' }, { ctx }); await until(again.list, ['sent', 'sent', 'sent']); await until(() => again.read('f5:f5'), [['accepted']]); assert.equal(service.taken.size, 3); assert.deepEqual(again.errors, []);
});

test('what the service may say', async t => {
  const answers = [[422, { problems: [{ row: 'r2', field: 'quantity', message: 'Only 8 left.' }] }], [409, { rows: [{ id: 'r2', values: { quantity: 6, item: 'Tea' } }] }], [400, { message: 'No such shop.' }], [401], [503, {}, { 'Retry-After': '1' }], 'cut', 'late', [200, '<html>Sign in to the Wi-Fi</html>']];
  const s = await start(t, {}, { behave: () => answers.shift() }), { p, form, field } = s; await s.open(); await s.fill('Tea', '9'); await s.press('Submit');
  await until(() => form.locator('.wrong:visible').allTextContents(), ['Only 8 left.']); await until(() => p.locator('.out').textContent(), '1 needs fixing'); await shot(p, 'form-422');
  await field('quantity').fill('8'); await s.press('Submit'); await until(s.state, /Someone changed this first/); assert.match(await form.locator('.two').textContent(), /quantity86/); await shot(p, 'form-409');
  await s.press('Send mine'); await until(s.state, /The service didn't take this\. No such shop\./); assert.equal(service.requests[2].entry.replace, true); assert.equal(new Set(service.requests.map(r => r.id)).size, 3); // what changed has a new key
  await s.press('Try again'); await until(s.state, /Sign in again/); assert.equal(service.requests[3].id, service.requests[2].id);
  await s.press('I\'ve signed in'); await until(s.state, /tried again/); const at = Date.now(); assert.equal(await form.getByRole('button', { name: 'Take back' }).count(), 0);
  await until(() => service.requests.length > 5, true); assert.ok(Date.now() - at > 700, 'sooner than it asked'); // then cut, and late
  await until(async () => { await p.evaluate(() => T.g.outbox.send()); return service.taken.size; }, 1); await until(async () => { await p.evaluate(() => T.g.outbox.send()); return s.state(); }, 'Sent.'); assert.equal(service.taken.size, 1); assert.equal(new Set(service.requests.slice(2).map(r => r.id)).size, 1);
  // The 200 that isn't an answer.
  await s.press('New entry'); await s.fill('Tea', '1'); await s.press('Submit'); await until(s.state, /can't read/); await s.press('Try again'); await until(s.state, 'Sent.'); assert.equal(service.taken.size, 1 + 1);
});

test('a button pressed slowly still counts, though what was typed just before changes the form meanwhile', async t => {
  const s = await start(t), { form, field } = s, slowly = name => form.getByRole('button', { name, exact: true }).click({ delay: 400 }); await s.open();
  await s.fill('Tea', '99'); await slowly('Submit'); await until(s.state, /needs? fixing/); // the message about 99 would push the button away
  await field('quantity').fill('3'); await slowly('Submit'); await until(s.state, 'Sent.');
  await slowly('New entry'); await until(() => form.locator('.where').textContent(), 'New'); await until(() => form.locator('.fields').evaluate(e => e.inert), false);
  await s.fill('Juice', '4'); await slowly('Submit'); await until(() => service.taken.size, 2);
});

test('their version can be kept instead, and a reply can\'t reach other rows or rules', async t => {
  let first = true; const s = await start(t, {}, { behave: () => first ? (first = false, [409, { rows: [{ id: 'r1', values: { quantity: 7, total: 99 } }, { id: 'r9', values: { item: 'Tea' } }] }]) : undefined }), { form } = s;
  await s.open(2); await s.press('Submit'); await until(s.state, /Which one is right/); await s.press('Use theirs');
  await until(() => s.read('a2:c2'), [['Tea', 7, 10.5]]); assert.deepEqual(await s.read('a10:a10'), [[null]]); await until(s.list, []); assert.equal(service.taken.size, 0);
  assert.equal(await form.locator('.where').textContent(), '1 of 1');
});

test('checks are set from the menu, and a sheet without names can be a form', async t => {
  const s = await start(t, { book: undefined }), { p } = s, root = p.locator('#a'), dialog = root.getByRole('dialog');
  await p.evaluate(() => T.g.load([{ name: 'Ann', age: 9 }, { name: 'Bo', age: 11 }]));
  await p.evaluate(() => T.g.apply({ ops: [{ op: 'name', target: { target: 'sheet', sheet: 's1' }, to: 'Club' }, { op: 'name', target: { target: 'column', sheet: 's1', column: 0 }, to: null }, { op: 'name', target: { target: 'column', sheet: 's1', column: 1 }, to: null }] }));
  const act = async n => { await root.getByRole('button', { name: 'Do…' }).click(); await dialog.getByRole('button', { name: n, exact: true }).click(); };
  await act('Check what goes in column A…'); await dialog.getByLabel('It must be filled in').check(); await dialog.getByLabel('It must be', { exact: true }).selectOption('list'); await dialog.getByRole('button', { name: 'OK' }).click();
  await until(() => dialog.locator('.wrong').textContent(), 'Write at least one.'); await dialog.getByLabel('The list, one on each line').fill('Ann\nBo\n\nCy'); await shot(p, 'checks'); await dialog.getByRole('button', { name: 'OK' }).click(); await until(() => dialog.count(), 0);
  assert.deepEqual(await p.evaluate(async () => (await T.g.save()).sheets[0].columns.find(c => c.id === 0).checks), [{ check: 'needed' }, { check: 'list', values: ['Ann', 'Bo', 'Cy'] }]);
  await act('Fill in as a form'); await until(() => s.form.locator('h2').textContent(), 'Club'); await until(() => s.form.locator('.label').allTextContents(), ['Column A', 'Column B']); assert.equal(await s.form.getByRole('button', { name: 'Submit' }).count(), 0); await shot(p, 'form-plain');
  await s.press('New entry'); await s.field('Column A').selectOption('Cy'); await s.field('Column B').fill('10'); await p.keyboard.press('Escape'); await until(() => s.form.count(), 0);
  assert.deepEqual(await s.read('a3:b3'), [['Cy', 10]]);
});

test('a host can submit rows, sees the counts, and can end the session', async t => {
  const s = await start(t, { user: 'ann' }), { p } = s;
  const say = (f, a) => p.evaluate(f, a);
  await say(() => { T.seen = []; T.g.on('outbox', c => T.seen.push(c)); return T.g.outbox.hold(true); });
  await say(() => T.g.set('a3:b4', [['Juice', 5], ['Milk', 0]]));
  assert.deepEqual((await say(() => T.g.submit('Orders!2:4'))).problems.map(x => [x.row, x.field, x.message]), [[4, 'item', 'Choose Tea, Juice or Lemonade.'], [4, 'quantity', 'This needs a whole number from 1 to 50.']]);
  const r = await say(() => T.g.submit('Orders!2:3')); assert.equal(r.saved, true); await until(() => say(() => T.seen.at(-1)), { waiting: 1, attention: 0, signIn: false });
  assert.equal(await say(() => T.code(T.g.submit('Orders!a2:b3'))), 'bad_range'); assert.equal(await say(() => T.g.outbox.signOut()), 1); assert.deepEqual(await s.list(), ['waiting']);
  await say(() => T.g.outbox.hold(false)); await until(s.list, ['sent']); assert.equal(service.entries()[0].rows.length, 2); await until(() => s.read('f2:f4'), [['accepted'], ['accepted'], [null]]);
  assert.equal(await say(() => T.g.outbox.signOut()), 0); assert.deepEqual(await s.list(), []);
  assert.equal(await say(async () => { const el = document.createElement('div'); document.body.append(el); const g = await T.createGridlet(el, { assetBase: '/gridlet/', view: null }); const c = await T.code(g.submit('2:2')); await g.destroy(); return c; }), 'not_on');
});

test('only the form, on a phone, with storage switched off', async t => {
  const s = await start(t, { forms: { Orders: { service: 'orders', title: 'Your order', only: true, given: ['status'] } } }, { device: 'phone', behave: () => 'cut', init: () => { IDBFactory.prototype.open = () => { throw new DOMException('no', 'SecurityError'); }; } }), { p, form } = s;
  await until(() => form.locator('h2').textContent(), 'Your order'); assert.equal(await form.getByRole('button', { name: 'Close' }).count(), 0); await p.keyboard.press('Escape'); assert.equal(await form.count(), 1);
  await until(() => form.locator('.label:visible').count(), 4); await shot(p, 'form-phone'); await s.fill('Tea', '2'); await s.press('Submit'); await until(s.state, /couldn't be saved on this device/); await shot(p, 'form-loose');
  service.behave = () => undefined; await until(async () => { await p.evaluate(() => T.g.outbox.send()); return s.state(); }, 'Sent.'); assert.equal(service.taken.size, 1);
  await until(() => form.locator('output:visible').allTextContents(), ['3.00', 'accepted']);
});

/** The order sheet, with scripts and buttons for those that start with a click. */
async function scripted(t, scripts, options = {}, how = {}) {
  const ctx = await browser.newContext(DEVICES.desktop); await ctx.addInitScript(scripts => {
    let real; Object.defineProperty(globalThis, 'T', { configurable: true, get: () => real, set: v => { const make = v.make; v.make = o => { o.book.scripts = scripts.map((source, i) => ({ id: `x${i}`, source })); o.book.sheets[0].buttons = scripts.flatMap((s, i) => [...s.matchAll(/^on click of \[(.+)\]/gm)].map(m => ({ id: `b${i}`, label: m[1] }))); return make(o); }; real = v; } });
  }, scripts);
  t.after(() => ctx.close());
  service.behave = how.behave ?? (() => undefined); service.requests.length = 0; service.taken.clear();
  const s = await start(t, options, { ctx }); t.after(() => assert.deepEqual(s.errors, []));
  const root = s.p.locator('#a'), cell = (r, c) => root.locator(`:is(.pins,.body) [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`);
  return { ...s, root, cell, note: () => root.locator('.note').textContent().catch(() => ''), click: n => root.getByRole('button', { name: n, exact: true }).click(), said: () => root.getByRole('dialog').locator('h2').textContent().catch(() => '') };
}
const CHECK = 'on check of Orders\nif row.quantity > 10 and row.item is "Tea" then\nmark row.quantity with "No more than 10 of " & row.item & "."\nend\nend';

test('a script submits rows once its changes are kept, and hears what came of it', async t => {
  const s = await scripted(t, ['on click of [Send]\nset row.code to "0042"\nsubmit row to orders.new\ntell "Saved."\nend\non click of [Fail]\nsubmit row to orders\nset row.item to 1 / 0\nend\non reply from orders.new\nset row.code to "0043"\ntell "Order " & reply.data.number & " is in." quietly\nend'], {}, { behave: () => [200, { number: 77 }] });
  await s.cell(1, 0).click(); await s.click('Send'); await until(s.said, 'Saved.'); assert.deepEqual(service.requests, []); assert.deepEqual(await s.list(), []);
  await s.p.keyboard.press('Enter'); await until(s.list, ['sent']);
  assert.deepEqual(service.requests.map(r => [r.url ?? '/service/orders/new', r.entry.rows]), [['/service/orders/new', [{ id: 'r1', values: { item: 'Tea', quantity: 2, total: 3, day: null, code: '0042', status: null } }]]]);
  await until(s.note, 'Order 77 is in.'); await until(() => s.read('e2'), [['0043']]);
  // A script that fails sends nothing.
  await s.click('Fail'); await until(s.note, /Nothing was changed/); assert.deepEqual(await s.list(), ['sent']); assert.equal(service.requests.length, 1);
});

test('scripts check rows too: in the form, before a script submits, and for the host', async t => {
  const s = await scripted(t, [CHECK, 'on click of [Send]\nsubmit row to orders\nend\non click of [Look]\ntry\ncheck Orders\ntell "Good."\notherwise\ntell problem.message\nend\nend\non click of [Lost]\nsubmit row to nowhere\nend']);
  await s.cell(1, 0).click(); await s.click('Look'); await until(s.said, 'Good.'); await s.p.keyboard.press('Enter');
  await s.p.evaluate(() => T.g.set('b2', 12)); await s.click('Send'); await until(s.note, /Row 2, quantity: No more than 10 of Tea\. Nothing was changed/);
  await s.click('Look'); await until(s.said, 'Row 2, quantity: No more than 10 of Tea.'); await s.p.keyboard.press('Enter'); await until(s.said, '');
  assert.deepEqual(await s.p.evaluate(() => T.g.submit('Orders!2:2')), { problems: [{ row: 2, field: 'quantity', message: 'No more than 10 of Tea.' }] });
  await s.click('Lost'); await until(s.note, /no service called "nowhere"/);
  await s.open(2); await s.press('Submit'); await until(() => s.form.locator('.wrong:visible').allTextContents(), ['No more than 10 of Tea.']);
  await s.field('quantity').fill('9'); await s.press('Submit'); await until(s.list, ['sent']); assert.equal(service.requests.length, 1);
});

test('where the person is can start a script', async t => {
  const s = await scripted(t, ['on select of quantity\nset h1 to row.item & cell_count()\nend\nto cell_count()\ngive count(Orders.quantity)\nend']);
  await s.cell(1, 0).click(); await s.cell(1, 1).click(); await until(() => s.read('h1'), [['Tea1']]); await s.cell(0, 1).click();
});

test('what a script takes back, it doesn\'t send', async t => {
  const s = await scripted(t, ['on change of quantity\nsubmit row to orders\nif row.quantity is 7 then\nundo\nend\nend']);
  const type = async n => { await s.cell(1, 1).click(); await s.p.keyboard.type(n); await s.p.keyboard.press('Enter'); };
  await type('7'); await until(() => s.read('b2'), [[2]]); assert.deepEqual(await s.list(), []);
  await type('8'); await until(s.list, ['sent']); assert.deepEqual(service.requests.map(r => r.entry.rows[0].values.quantity), [8]);
});

test('a locked sheet is only for reading, as a form too', async t => {
  const s = await start(t), { field } = s;
  await s.p.evaluate(() => T.g.apply({ ops: [{ op: 'lock', sheet: 's1', on: true }] }));
  const before = await s.read('a2:f2'); await s.open(2);
  for (const [name, text] of [['quantity', '9'], ['day', '2027-01-05'], ['code', '0123']]) { await field(name).fill(text); await field(name).blur(); await s.p.waitForTimeout(150); assert.deepEqual(await s.read('a2:f2'), before, name); }
  await until(() => s.p.getByText('Only buttons and scripts can change this sheet.').count().then(n => n > 0), true);
  if (process.env.FORM_SHOTS) await shot(s.p, 'form-locked');
});

/** A visit: allergies, and only then which; a product from another sheet; a price that can change while it is new. */
const src = text => ({ text, dialect: 'patter' }), visit = extensions => ({ extensions, forms: { Orders: { service: 'orders' }, Visit: { service: 'orders' } }, user: 'ann' });
async function visits(t, extensions) {
  const s = await start(t, visit(extensions)), { p } = s;
  await p.evaluate(async src => {
    const s = await T.g.save(), one = s.sheets[0], { checks, ...blank } = one; void checks;
    const of = (id, name, columns, cells) => ({ ...blank, id, name, headings: 0, columns: columns.map((c, id) => ({ id, ...c })), cells: cells.flatMap((r, row) => r.map((v, col) => ({ row, col, content: { t: 'text', v } }))) });
    await T.g.load({ ...s, scripts: [{ id: 'x', source: 'on change of Visit!c:c\n  set Visit!f1 to user()\nend' }], sheets: [one, of('s2', 'Visit', [
      { name: 'allergies', checks: [{ check: 'list', values: ['yes', 'no'] }, { check: 'needed' }, { check: 'question', text: 'Any allergies?' }] },
      { name: 'which', checks: [{ check: 'show', when: { ...src, text: 'allergies is "yes"' } }, { check: 'needed' }, { check: 'question', text: 'Which ones?', help: 'Such as nuts' }] },
      { name: 'drink', checks: [{ check: 'from', sheet: 's3', column: 0 }] },
      { name: 'note', checks: [{ check: 'needed', when: { ...src, text: 'drink is "Other"' } }, { check: 'change', when: { ...src, text: 'drink is not "Water"' } }] }], []),
      of('s3', 'Drinks', [{ name: 'name' }], [['Water'], ['Tea'], ['Other'], ['Tea']])] });
  }, src(''));
  await p.evaluate(() => T.g.openForm('Visit')); return s;
}
const shownFields = s => s.form.locator('.field:visible .label').allTextContents();

test('questions: a form asks only for what matters, and sends only that', async t => {
  const s = await visits(t, ['questions']), { form, p, field: by } = s;
  assert.deepEqual(await shownFields(s), ['Any allergies?', 'drink', 'note']);
  assert.deepEqual(await by('drink').locator('option').allTextContents(), ['Choose one', 'Water', 'Tea', 'Other']);
  // Enter goes to the question that the answer brought up.
  await by('Any allergies?').selectOption('yes'); await by('Any allergies?').press('Enter'); await until(() => by('Which ones?').evaluate(e => e === e.getRootNode().activeElement), true);
  assert.equal(await form.getByText('Such as nuts').isVisible(), true); await by('drink').selectOption('Other'); await s.press('Submit');
  await until(() => form.locator('.wrong:visible').allTextContents(), ['Fill this in.', 'Fill this in.']); assert.equal(await by('note').getAttribute('aria-required'), 'true');
  await by('Which ones?').fill('nuts'); await by('Any allergies?').selectOption('no'); await until(() => shownFields(s), ['Any allergies?', 'drink', 'note']);
  await by('note').fill('Juice'); await by('drink').selectOption('Water'); await until(() => by('note').isVisible(), false); await shot(p, 'form-questions');
  await s.press('Submit'); await until(s.state, 'Sent.');
  // The sheet keeps the hidden answer, but it isn't sent.
  assert.deepEqual(service.entries().at(-1).rows[0].values, { allergies: 'no', drink: 'Water', note: 'Juice' }); assert.deepEqual(await s.read('Visit!a1:d1'), [['no', 'nuts', 'Water', 'Juice']]);
  await until(() => s.read('Visit!f1:f1'), [['ann']]); // who is signed in stays so when a book is loaded
});

test('questions are optional: without them a form asks for everything, and the book keeps the rules', async t => {
  const s = await visits(t, ['forms']);
  assert.deepEqual(await shownFields(s), ['allergies', 'which', 'drink', 'note']);
  const loaded = await s.p.evaluate(() => performance.getEntriesByType('resource').some(e => e.name.includes('gridlet-questions'))); assert.equal(loaded, false);
  await s.form.getByRole('button', { name: 'Close' }).click(); const checks = () => s.p.evaluate(async () => (await T.g.save()).sheets[1].columns[1].checks.map(c => c.check));
  await s.p.getByRole('button', { name: 'Do…' }).click(); await s.p.getByRole('button', { name: /^Check what goes in/ }).click();
  const w = s.p.getByRole('dialog'); await w.waitFor(); assert.equal(await w.getByText('More about this question').count(), 0); await w.getByRole('button', { name: 'OK' }).click(); await w.waitFor({ state: 'detached' });
  assert.deepEqual(await checks(), ['show', 'needed', 'question']);
});

test('questions are set in the window for checks', async t => {
  const s = await visits(t, ['questions']), { p } = s; await s.form.getByRole('button', { name: 'Close' }).click();
  await p.getByRole('gridcell').nth(2).click();
  const open = async () => { await p.getByRole('button', { name: 'Do…' }).click(); await p.getByRole('button', { name: /^Check what goes in/ }).click(); await w.waitFor(); }, w = p.getByRole('dialog'), by = n => w.getByLabel(n, { exact: true });
  await open(); assert.equal(await by('It must be').inputValue(), 'from'); assert.equal(await by('Which column').locator('option:checked').textContent(), 'Drinks: name');
  await w.getByText('More about this question').click(); await by('What the form asks').fill('What to drink?'); await by('Ask it only if').fill('alergies is "no"'); await shot(p, 'questions-window');
  await w.getByRole('button', { name: 'OK' }).click(); await w.getByText('Gridlet doesn\'t understand alergies here.').waitFor();
  await by('Ask it only if').fill('= allergies is \u201cno\u201d'); await w.getByRole('button', { name: 'OK' }).click(); await w.waitFor({ state: 'detached' });
  assert.deepEqual(await p.evaluate(async () => (await T.g.save()).sheets[1].columns[2].checks), [{ check: 'from', sheet: 's3', column: 0 }, { check: 'show', when: { text: 'allergies is "no"', dialect: 'patter' } }, { check: 'question', text: 'What to drink?' }]);
  await open(); assert.equal(await by('Ask it only if').inputValue(), 'allergies is "no"');
});
