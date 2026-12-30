// Forms that only collect, on a device that people share: what one person writes must be nowhere once the service has it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { makeService } from './forms/service.mjs';
import { launch } from './browser.mjs';

let browser, site; const service = makeService();
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({ core: process.env.GRIDLET_CORE ?? buildCore(), service: (q, a) => service.handle(q, a), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:740px}' } }))]);
});
after(async () => { await browser?.close(); site?.close(); });
const until = async (f, want, what = '') => { let got; const stop = Date.now() + 7000; for (;;) { got = await f(); try { want instanceof RegExp ? assert.match(String(got), want) : assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); } };
const src = text => ({ text, dialect: 'patter' });
const sheet = (id, name, columns, cells = []) => ({ id, name, rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 1, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [], columns, cells });
const BOOK = { gridlet: '0.1', name: 'Clinic', region: 'en-GB', names: [], looks: [], scripts: [], sheets: [
  sheet('s1', 'Visits', [{ id: 0, name: 'name', checks: [{ check: 'needed' }] }, { id: 1, name: 'age', checks: [{ check: 'number', min: 1, max: 120 }] }, { id: 2, name: 'day', checks: [{ check: 'date' }] }, { id: 3, name: 'code', checks: [{ check: 'pattern', regex: '\\d{4}' }] }, { id: 4, name: 'next year', rule: src('age + 1') }]),
  sheet('s2', 'Count', [{ id: 0, name: 'all' }], [{ row: 1, col: 0, content: { t: 'formula', src: src('count(Visits.name)') } }]) ] };
async function start(t, options = {}, { ctx, behave } = {}) {
  if (behave !== undefined || !ctx) { service.behave = behave ?? (() => undefined); service.requests.length = 0; service.taken.clear(); }
  const own = !ctx; ctx ??= await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, locale: 'en-GB' }); const p = await ctx.newPage(), errors = []; p.setDefaultTimeout(7000);
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T); t.after(async () => { if (own) await ctx.close(); assert.deepEqual(errors, []); });
  await p.evaluate(o => T.make({ extensions: ['forms'], scripts: true, services: { clinic: { url: '/service/clinic' } }, forms: { Visits: { service: 'clinic', mode: 'collect' } }, ...o }), { book: BOOK, ...options });
  const root = p.locator('#a'), form = p.locator('.form'), field = n => form.getByLabel(n, { exact: true }).and(form.locator('input,select')), press = n => form.getByRole('button', { name: n, exact: true }).click(), blank = async () => { await until(() => form.locator('.fields').evaluate(e => !e.inert && e.children.length > 0), true); assert.deepEqual(await form.locator('.fields input').evaluateAll(l => l.map(i => i.value)), ['', '', '', '']); };
  await field('name').waitFor();
  return { p, ctx, root, form, field, press, blank, state: () => form.locator('.state').textContent(), list: () => p.evaluate(async () => (await T.g.outbox.list()).map(e => e.state)),
    fill: async (name, age = '40') => { await field('name').fill(name); await field('age').fill(age); await field('day').fill('2026-03-04'); await field('code').fill('0123'); await field('code').blur(); },
    shot: async n => { if (process.env.COLLECT_SHOTS) await p.screenshot({ path: `${process.env.COLLECT_SHOTS}/${n}.png` }); } };
}
/** Everywhere a page can keep something, and everything the grid can still tell. */
const everywhere = p => p.evaluate(async () => {
  const out = [document.documentElement.outerHTML, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.cookie, location.href, JSON.stringify(history.state), ...await caches.keys()], want = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const see = root => { for (const e of root.querySelectorAll('*')) { if ('value' in e) out.push(String(e.value)); if (e.shadowRoot) { out.push(e.shadowRoot.innerHTML); see(e.shadowRoot); } } }; see(document);
  for (const { name } of await indexedDB.databases()) { const db = await want(indexedDB.open(name)); for (const s of db.objectStoreNames) { const o = db.transaction(s).objectStore(s); out.push(name + s + JSON.stringify(await want(o.getAll())) + JSON.stringify(await want(o.getAllKeys()))); } db.close(); }
  out.push(JSON.stringify(await T.g.save()), JSON.stringify(await T.g.outbox.list()));
  const before = JSON.stringify(await T.g.save()); for (const way of ['undo', 'redo']) for (let i = 0; i < 5; i++) { await T.g[way]().catch(() => {}); out.push(JSON.stringify(await T.g.save())); } if (JSON.stringify(await T.g.save()) !== before) out.push('UNDONE');
  return out.join('\n');
});

test('one after another, and nothing of the last person is left anywhere', async t => {
  const s = await start(t, { keep: 'clinic' }), { p, form, field } = s; assert.equal(await form.locator('header button:visible').count(), 0); await s.shot('collect-blank');
  await s.fill('Zebedee Quark'); await until(() => form.locator('output:visible').allTextContents(), ['41']); assert.match(await everywhere(p), /Zebedee/); // the search itself works
});
test('nothing is left once the service has it', async t => {
  const saved = []; const s = await start(t, { keep: 'clinic' }), { p, form, field } = s; await p.exposeFunction('told', x => { saved.push(x); }); await p.evaluate(() => { T.g.on('save', () => told('save')); });
  for (const name of ['Zebedee Quark', 'Yolanda Quark']) {
    await s.fill(name); await s.press('Submit'); await until(() => form.locator('h2').textContent(), 'Thank you'); await until(s.state, 'Sent.'); await s.shot('collect-thanks');
    const all = await everywhere(p); for (const x of ['Zebedee', 'Yolanda', 'Quark', '2026-03-04', '0123', 'UNDONE']) assert.ok(!all.includes(x), `${x} is still there`); assert.deepEqual(await s.list(), []);
    await p.keyboard.press('Escape'); assert.equal(await form.count(), 1); await s.press('New entry'); await s.blank();
  }
  const [a, b] = service.requests.map(r => r.entry); assert.deepEqual(a.rows[0].values, { name: 'Zebedee Quark', age: 40, day: '2026-03-04', code: '0123', 'next year': 41 }); assert.equal(b.rows[0].values.name, 'Yolanda Quark');
  assert.notEqual(a.rows[0].id, b.rows[0].id); assert.match(a.rows[0].id, /^r\d+$/); assert.equal(a.book, b.book); await new Promise(r => setTimeout(r, 1200)); assert.deepEqual(saved, []);
  assert.deepEqual(await p.evaluate(() => T.g.read('Count!a2:a2')), [[0]]);
});
test('offline it waits, also through a reload, and is gone once it has been sent', async t => {
  const s = await start(t, { keep: 'clinic' }), { p, ctx, form } = s; await ctx.setOffline(true);
  for (const name of ['Zebedee', 'Yolanda']) { await s.fill(name); await s.press('Submit'); await until(s.state, /^Saved on this device\. It will be sent/); assert.equal(await form.getByRole('button', { name: 'Take back' }).count(), 0); await s.press('New entry'); await s.blank(); }
  assert.deepEqual(await s.list(), ['waiting', 'waiting']); await until(() => form.getByRole('button', { name: '2 waiting to send' }).count(), 1); await s.shot('collect-offline');
  await form.getByRole('button', { name: '2 waiting to send' }).click(); const box = form.getByRole('dialog'); await until(() => box.textContent(), /2 waiting to send.*Visits/); assert.ok(!/Zebedee|Take back|Show/.test(await box.textContent())); await s.shot('collect-queue'); await box.getByRole('button', { name: 'OK' }).click(); assert.equal(await box.count(), 0);
  await s.fill('Half done'); await p.close(); await ctx.setOffline(false);
  const again = await start(t, { keep: 'clinic' }, { ctx }); await again.blank(); await until(again.list, []); assert.deepEqual(service.entries().map(e => e.rows[0].values.name), ['Zebedee', 'Yolanda']);
  assert.ok(!/Zebedee|Yolanda|Half done/.test(await everywhere(again.p)));
});
test('what the service finds wrong comes back to be fixed: at once, or later, but only that', async t => {
  const s = await start(t, {}, { behave: e => { const { age, name } = e.rows[0].values; return age > 100 ? [422, { problems: [{ row: e.rows[0].id, field: 'age', message: `${name} is too old.` }] }] : name === 'Lost' ? [404, {}] : name === 'Twice' ? [409, {}] : undefined; } }), { p, ctx, form, field } = s;
  await s.fill('Zebedee', '110'); await s.press('Submit'); await until(() => form.locator('.wrong:visible').allTextContents(), ['Zebedee is too old.']); assert.equal(await form.locator('h2').textContent(), 'Visits'); await s.shot('collect-fix');
  assert.deepEqual(await Promise.all(['name', 'age', 'day', 'code'].map(n => field(n).inputValue())), ['Zebedee', '110', '2026-03-04', '0123']);
  await field('age').fill('90'); await s.press('Submit'); await until(s.state, 'Sent.'); assert.deepEqual(await s.list(), []); const [x, y] = service.requests; assert.equal(x.entry.rows[0].id, y.entry.rows[0].id); assert.notEqual(x.id, y.id); assert.deepEqual(y.entry.rows[0].values, { ...x.entry.rows[0].values, age: 90, 'next year': 91 }); assert.ok(!/Zebedee/.test(await everywhere(p)));
  // Later: the next person is already there, and what they have typed isn't touched.
  await s.press('New entry'); await ctx.setOffline(true); await s.fill('Yolanda', '105'); await s.press('Submit'); await until(s.state, /^Saved/); await s.press('New entry'); await s.blank(); await field('name').fill('Xavier'); await ctx.setOffline(false);
  await until(() => form.getByRole('button', { name: '1 needs fixing' }).count(), 1); assert.equal(await field('name').inputValue(), 'Xavier'); await s.press('Submit'); await until(s.state, 'Sent.');
  await s.press('1 needs fixing'); await form.getByRole('dialog').getByRole('button', { name: 'Show' }).click(); await until(() => field('name').inputValue().catch(() => ''), 'Yolanda'); await until(() => form.locator('.wrong:visible').allTextContents(), ['Yolanda is too old.']);
  // Leaving it is fine: it is still there for whoever looks after it.
  await s.press('Start again'); await s.press('Clear everything?'); await s.blank(); assert.deepEqual(await s.list(), ['fix']); await s.press('1 needs fixing'); await form.getByRole('dialog').getByRole('button', { name: 'Don\'t send' }).click(); await until(s.list, []); await form.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  for (const name of ['Lost', 'Twice']) { await s.fill(name); await s.press('Submit'); await until(s.state, /^The service didn't take this/); await s.press('New entry'); await s.blank(); } assert.deepEqual(await s.list(), ['help', 'help']);
});
test('starting again clears what was typed, after asking', async t => {
  const s = await start(t), { p, form, field } = s; assert.equal(await form.getByRole('button', { name: 'Start again' }).count(), 0); await s.fill('Zebedee'); await s.press('Start again'); assert.equal(await field('name').inputValue(), 'Zebedee'); await s.press('Clear everything?'); await s.blank(); assert.ok(!/Zebedee/.test(await everywhere(p)));
});
test('what the host changes meanwhile stays, and no two rows share a name', async t => {
  const s = await start(t), { p, form, field } = s; await s.fill('Zebedee');
  await p.evaluate(async () => { await T.g.set('Count!b2', 'kept'); await T.g.type('Count!c2', '=1+1'); await T.g.apply({ ops: [{ op: 'name', target: { target: 'column', sheet: 's2', column: 1 }, to: 'extra' }] }); });
  await s.press('Submit'); await until(s.state, 'Sent.'); assert.deepEqual(await p.evaluate(() => T.g.read('Count!a2:c2')), [[0, 'kept', 2]]); await s.press('New entry'); await s.blank(); await s.fill('Yolanda'); await s.press('Submit'); await until(s.state, 'Sent.'); assert.deepEqual(await p.evaluate(() => T.g.read('Count!a2:c2')), [[0, 'kept', 2]]);
  // Another book from the host is what everyone after starts from.
  await s.press('New entry'); await s.blank(); await p.evaluate(async b => { b.sheets[1].cells = [{ row: 1, col: 0, content: { t: 'text', v: 'new' } }]; await T.g.load(b); }, structuredClone(BOOK)); await s.fill('Xavier'); await s.press('Submit'); await until(s.state, 'Sent.'); assert.deepEqual(await p.evaluate(() => T.g.read('Count!a2:a2')), [['new']]);
  assert.equal(new Set(service.requests.map(r => r.entry.rows[0].id)).size, 3);
});
test('earlier rows can\'t be opened, and it needs a service', async t => {
  const s = await start(t), say = f => s.p.evaluate(f); assert.match(await say(() => T.g.openForm('Visits', 2).then(() => '', e => `${e.code} ${e.message}`)), /^bad_range "Visits" only collects new entries/);
  await s.p.evaluate(b => T.make({ extensions: ['forms'], book: b, forms: { Visits: { mode: 'collect' } } }, 'b'), BOOK); assert.match(await say(() => T.g.openForm('Visits').then(() => '', e => `${e.code} ${e.message}`)), /^unknown No service is set/);
});
