// Forms that only collect, on a device that people share: what one person writes must be nowhere once the service has it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { makeService } from './forms/service.mjs';
import { launch, patient } from './browser.mjs';
import { camera, HIDDEN, seen } from './photo.mjs';

let browser, site; const service = makeService();
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({ core: process.env.GRIDLET_CORE ?? buildCore(), service: (q, a) => service.handle(q, a), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:740px}' } }))]);
});
after(async () => { await browser?.close(); site?.close(); });
const until = async (f, want, what = '') => { let got; const stop = Date.now() + patient(7000); for (;;) { got = await f(); try { want instanceof RegExp ? assert.match(String(got), want) : assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); } };
const src = text => ({ text, dialect: 'patter' });
const sheet = (id, name, columns, cells = []) => ({ id, name, rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 1, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [], columns, cells });
const BOOK = { gridlet: '0.1', name: 'Clinic', region: 'en-GB', names: [], looks: [], scripts: [], sheets: [
  sheet('s1', 'Visits', [{ id: 0, name: 'name', checks: [{ check: 'needed' }] }, { id: 1, name: 'age', checks: [{ check: 'number', min: 1, max: 120 }] }, { id: 2, name: 'day', checks: [{ check: 'date' }] }, { id: 3, name: 'code', checks: [{ check: 'pattern', regex: '\\d{4}' }] }, { id: 4, name: 'next year', rule: src('age + 1') }]),
  sheet('s2', 'Count', [{ id: 0, name: 'all' }], [{ row: 1, col: 0, content: { t: 'formula', src: src('count(Visits.name)') } }]) ] };
async function start(t, options = {}, { ctx, behave, clock } = {}) {
  if (behave !== undefined || !ctx) { service.behave = behave ?? (() => undefined); service.requests.length = 0; service.taken.clear(); }
  const own = !ctx; ctx ??= await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, locale: 'en-GB' }); const p = await ctx.newPage(), errors = []; p.setDefaultTimeout(patient(7000));
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  if (clock) await p.clock.install();
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T); t.after(async () => { if (own) await ctx.close(); assert.deepEqual(errors, []); });
  await p.evaluate(o => T.make({ extensions: ['forms'], scripts: true, services: { clinic: { url: '/service/clinic' } }, forms: { Visits: { service: 'clinic', mode: 'collect' } }, ...o }), { book: BOOK, ...options });
  const root = p.locator('#a'), form = p.locator('.form'), field = n => form.locator('.fields:not([inert])').getByLabel(n, { exact: true }).and(form.locator('input,select')), press = n => form.getByRole('button', { name: n, exact: true }).click(), blank = async () => { await until(() => form.locator('.fields').evaluate(e => !e.inert && e.children.length > 0), true); assert.deepEqual(await form.locator('.fields input').evaluateAll(l => l.map(i => i.value)), ['', '', '', '']); };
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
test('what is being typed stays when the sheet changes', async t => {
  const s = await start(t), { p, field } = s; await s.blank(); await field('name').click(); await p.keyboard.type('Zeb');
  await p.evaluate(() => T.g.set('Count!b2', 'kept')); await p.waitForTimeout(300); assert.equal(await field('name').inputValue(), 'Zeb'); await p.keyboard.type('edee');
  await s.press('Submit'); await until(s.state, 'Sent.'); assert.equal(service.requests[0].entry.rows[0].values.name, 'Zebedee');
});
const PHOTOS = { ...BOOK, sheets: [sheet('s1', 'Visits', [{ id: 0, name: 'name', checks: [{ check: 'needed' }] }, { id: 1, name: 'photo', checks: [{ check: 'needed' }, { check: 'photo' }] }])] };
test('a photo is made small here, and nothing of the big one is sent or kept', async t => {
  const s = await start(t, { book: PHOTOS }), { p, form, field } = s, pick = form.locator('input[type=file]'), big = await camera(p); assert.ok(big.length > 1.2e6, String(big.length)); assert.ok(big.includes(HIDDEN));
  await field('name').fill('Zebedee'); await s.press('Submit'); await until(s.state, 'One thing needs fixing.'); assert.equal(await form.locator('.wrong:visible').textContent(), 'Fill this in.');
  await pick.setInputFiles({ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') }); await until(() => form.locator('.wrong:visible').textContent(), 'This picture can\'t be opened. Try another.');
  // Handed in at once: it waits for the picture.
  await pick.setInputFiles({ name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: big }); await s.press('Submit'); await until(s.state, 'Sent.'); const { entry } = service.requests.at(-1), name = entry.rows[0].values.photo; assert.match(name, /^photo-[0-9a-f]{32}\.jpg$/); assert.deepEqual(Object.keys(entry.files), [name]);
  const small = Buffer.from(entry.files[name], 'base64'); assert.ok(small.length <= 1e6, String(small.length)); assert.ok(!small.includes(HIDDEN) && !small.includes('Exif')); assert.deepEqual(await seen(p, entry.files[name]), [1200, 1600, 'red', 'blue']); assert.ok(!(await everywhere(p)).includes(entry.files[name].slice(5000, 5040)));
  await s.press('New entry'); await until(() => form.locator('canvas').count(), 0); await field('name').fill('Yolanda'); await pick.setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: big }); await form.locator('canvas').waitFor(); await s.shot('photo'); await s.press('Remove'); await until(() => form.locator('canvas').count(), 0); await s.press('Submit'); await until(s.state, 'One thing needs fixing.');
});
test('whatever else a browser writes into a photo is taken out', async () => {
  const { outputFiles: [js] } = await build({ entryPoints: [new URL('../src/forms/photo.ts', import.meta.url).pathname], bundle: true, write: false, format: 'esm' }), { bare } = await import('data:text/javascript;base64,' + Buffer.from(js.contents).toString('base64')), seg = (kind, text) => { const b = Buffer.from(text), h = Buffer.from([0xff, kind, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); }, top = Buffer.from([0xff, 0xd8]), keep = [seg(0xe0, 'JFIF'), seg(0xee, 'Adobe'), seg(0xdb, 'table'), seg(0xc0, 'frame')], end = Buffer.concat([seg(0xda, 'scan'), Buffer.from([1, 2, 0xff, 0, 0xff, 0xe1, 3, 0xff, 0xd9])]);
  const out = Buffer.from(await bare(new Uint8Array(Buffer.concat([top, keep[0], seg(0xe1, 'Exif place'), seg(0xe2, 'ICC'), keep[1], seg(0xfe, 'a comment'), seg(0xed, 'IPTC'), keep[2], keep[3], end]))).arrayBuffer()); assert.deepEqual(out, Buffer.concat([top, ...keep, end]));
});
test('a photo waits offline, comes back to be fixed, and its size can be set', async t => {
  const small = { book: PHOTOS, forms: { Visits: { service: 'clinic', mode: 'collect', photoSize: 400 } } }; let bad = true; const s = await start(t, small, { behave: () => bad ? [422, { problems: [{ field: 'name', message: 'Who?' }] }] : undefined }), { p, form, field } = s, big = await camera(p, 1600, 1200);
  await p.evaluate(() => T.g.outbox.hold(true)); await field('name').fill('Zebedee'); await form.locator('input[type=file]').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: big }); await form.locator('canvas').waitFor(); await s.press('Submit'); await until(s.state, /^Saved on this device/);
  await p.evaluate(() => T.g.outbox.hold(false)); await until(() => form.locator('.wrong:visible').allTextContents(), ['Who?']); await form.locator('canvas').waitFor(); bad = false; await field('name').fill('Yolanda'); await s.press('Submit'); await until(s.state, 'Sent.');
  const [a, b] = service.requests.map(r => r.entry); assert.deepEqual(a.files, b.files); assert.deepEqual((await seen(p, Object.values(b.files)[0])).slice(0, 2), [300, 400]);
  await p.evaluate(b => T.make({ extensions: ['forms'], book: b, services: { c: { url: '/service/c' } }, forms: { Visits: { service: 'c', mode: 'collect', photoSize: 9 } } }, 'b'), PHOTOS); assert.match(await p.evaluate(() => T.g.openForm('Visits').then(() => '', e => e.message)), /^photoSize must be/);
});
test('a photo in a sheet that people also see: set by hand, sent as SurveyJS does, and asked for again if it is gone', async t => {
  const { p } = await start(t), make = () => p.evaluate(() => T.make({ keep: 'photos', extensions: ['forms'], services: { c: { url: '/service/c', answers: 'plain' } }, forms: { Visits: { service: 'c' } }, book: [{ name: 'Ann', photo: '' }] }, 'b')), root = p.locator('#b'), dialog = root.getByRole('dialog'), form = root.locator('.form'), act = async n => { await root.getByRole('button', { name: 'Do…' }).click(); await dialog.getByRole('button', { name: n, exact: true }).click(); }; service.behave = () => [200, {}];
  await make(); await p.evaluate(() => T.g.apply({ ops: [{ op: 'name', target: { target: 'sheet', sheet: 's1' }, to: 'Visits' }] })); await root.locator('[aria-rowindex="2"] > [aria-colindex="3"]').click(); await act('Check what goes in photo…'); await dialog.getByLabel('It must be', { exact: true }).selectOption('A photo'); await dialog.getByRole('button', { name: 'OK' }).click(); await until(() => dialog.count(), 0);
  assert.deepEqual(await p.evaluate(async () => (await T.g.save()).sheets[0].columns[1].checks), [{ check: 'photo' }]); await p.evaluate(() => T.g.openForm('Visits', 1)); const pick = form.locator('input[type=file]'), big = { name: 'a.jpg', mimeType: 'image/jpeg', buffer: await camera(p, 800, 600) }, state = () => form.locator('.state').textContent(), send = () => form.getByRole('button', { name: /^Submit/ }).click();
  await pick.setInputFiles(big); await form.locator('canvas').waitFor(); const name = await p.evaluate(() => T.g.get('Visits!b1')); assert.match(name, /^photo-/);
  await p.reload(); await p.waitForFunction(() => !!globalThis.T); await make(); await p.evaluate(() => T.g.openForm('Visits', 1)); await until(() => form.getByText('Another photo').count(), 1); await send(); await until(state, 'One thing needs fixing.'); assert.match(await form.locator('.wrong:visible').textContent(), /isn't on this page any more/);
  await pick.setInputFiles(big); await form.locator('canvas').waitFor(); await send(); await until(state, 'Sent.'); const { photo: [sent], ...rest } = service.requests.at(-1).entry; assert.deepEqual(rest, { name: 'Ann' }); assert.equal(sent.type, 'image/jpeg'); assert.match(sent.content, /^data:image\/jpeg;base64,\/9j\//);
  // It has arrived, so changing something else later doesn't need it again.
  await p.reload(); await p.waitForFunction(() => !!globalThis.T); await make(); await p.evaluate(() => T.g.openForm('Visits', 1)); await form.locator('input').first().fill('Bo'); await form.locator('input').first().blur(); await send(); await until(state, 'Sent.'); assert.deepEqual(service.requests.at(-1).entry, { name: 'Bo', photo: sent.name });
});
test('boxes ticked quickly on a slow device all stay ticked', async t => {
  const likes = { ...BOOK, sheets: [sheet('s1', 'Visits', [{ id: 1, name: 'name' }, { id: 0, name: 'likes', checks: [{ check: 'list', values: ['Tea', 'Milk', 'Cake'], many: true }] }])] }, { p, form } = await start(t, { book: likes }); await form.locator('.fields:not([inert]) .ticks').waitFor();
  // Answers come late, so what was read before a tick arrives after it.
  await p.evaluate(async () => { T.late = 200; const boxes = [...T.el.querySelector('grid-let').shadowRoot.querySelectorAll('.ticks input')], rest = ms => new Promise(r => setTimeout(r, ms)); for (const b of boxes) { b.click(); await rest(310); } await rest(1200); T.late = 0; });
  assert.deepEqual(await form.locator('.ticks input').evaluateAll(l => l.map(b => b.checked)), [true, true, true]); await form.getByRole('button', { name: 'Submit' }).click(); await until(() => form.locator('.state').textContent(), 'Sent.'); assert.deepEqual(service.requests.at(-1).entry.rows[0].values.likes, ['Tea', 'Milk', 'Cake']);
});
test('earlier rows can\'t be opened, and it needs a service', async t => {
  const s = await start(t), say = f => s.p.evaluate(f); assert.match(await say(() => T.g.openForm('Visits', 2).then(() => '', e => `${e.code} ${e.message}`)), /^bad_range "Visits" only collects new entries/);
  await s.p.evaluate(b => T.make({ extensions: ['forms'], book: b, forms: { Visits: { mode: 'collect' } } }, 'b'), BOOK); assert.match(await say(() => T.g.openForm('Visits').then(() => '', e => `${e.code} ${e.message}`)), /^unknown No service is set/);
});
const timed = (t, more, extra) => start(t, { forms: { Visits: { service: 'clinic', mode: 'collect', ...more } } }, extra);
/** Moves the page's clock on. */
const later = (p, seconds) => p.clock.fastForward(seconds * 1000);
test('a form that someone left asks, then clears itself', async t => {
  const s = await timed(t, {}, { clock: true }), { p, form, field } = s, ask = form.getByRole('alertdialog');
  await later(p, 3600); assert.equal(await ask.count(), 0); // nothing to clear
  await s.fill('Zebedee'); await later(p, 260); assert.equal(await ask.count(), 0); await field('age').focus(); await p.keyboard.press('ArrowLeft'); await later(p, 260); assert.equal(await ask.count(), 0); // touched meanwhile
  await later(p, 15); await until(() => ask.textContent(), /Are you still there\?This form clears itself in \d\d seconds\.I'm still here/); await s.shot('collect-idle');
  await ask.getByRole('button').click(); await until(() => ask.count(), 0); assert.equal(await field('name').inputValue(), 'Zebedee'); await later(p, 265); assert.equal(await ask.count(), 0);
  await later(p, 10); await ask.waitFor(); await p.keyboard.press('Enter'); await until(() => ask.count(), 0); assert.deepEqual(service.requests, []); assert.equal(await field('name').inputValue(), 'Zebedee');
  await later(p, 275); await ask.waitFor(); await later(p, 31); await until(() => ask.count(), 0); await s.blank(); assert.ok(!/Zebedee/.test(await everywhere(p)));
  // Still in the box, so not yet in the sheet. And asleep past the whole time: no question, as nobody is there.
  await field('name').click(); await p.keyboard.type('Yol'); await later(p, 3600); await s.blank(); assert.equal(await ask.count(), 0); assert.ok(!/Yol/.test(await everywhere(p)));
  await s.fill('Xavier'); await s.press('Submit'); await until(s.state, 'Sent.'); await later(p, 301); await s.blank(); assert.equal(await ask.count(), 0); assert.equal(await form.locator('h2').textContent(), 'Visits');
});
test('the times can be set, and what needed fixing isn\'t lost', async t => {
  const s = await timed(t, { clearAfter: 1, clearWarning: 20 }, { clock: true, behave: () => [422, { message: 'No.' }] }), { p, form } = s, ask = form.getByRole('alertdialog');
  await s.fill('Zebedee'); await s.press('Submit'); await until(s.state, 'No.'); await until(async () => await s.form.locator('.fields').evaluate(e => !e.inert) && await s.field('name').inputValue({ timeout: 500 }).catch(() => ''), 'Zebedee'); await later(p, 35); assert.equal(await ask.count(), 0); await later(p, 8); await until(() => ask.textContent(), /in 1\d seconds/); await later(p, 21); await s.blank(); assert.deepEqual(await s.list(), ['fix']); assert.equal(await form.getByRole('button', { name: '1 needs fixing' }).count(), 1);
  const off = await timed(t, { clearAfter: false }, { clock: true }); await off.fill('Yolanda'); await later(off.p, 86400); await off.p.waitForTimeout(100); assert.equal(await off.field('name').inputValue(), 'Yolanda'); assert.equal(await off.form.getByRole('alertdialog').count(), 0);
  for (const [k, v] of [['clearAfter', 0], ['clearAfter', '5'], ['clearAfter', -1], ['clearWarning', false], ['clearWarning', 9999]]) assert.match(await off.p.evaluate(async ([b, k, v]) => { await T.make({ extensions: ['forms'], book: b, services: { c: { url: '/service/c' } }, forms: { Visits: { service: 'c', mode: 'collect', [k]: v } } }, 'x' + k + v); return T.g.openForm('Visits').then(() => '', e => `${e.code} ${e.message}`); }, [BOOK, k, v]), new RegExp(`^bad_value ${k} must be`));
});

test('earlier entries: read from the service and searched, only where that is switched on', async t => {
  const plain = await start(t); assert.equal(await plain.form.getByRole('button', { name: 'Earlier entries' }).count(), 0);
  const s = await start(t, { forms: { Visits: { service: 'clinic', mode: 'collect', browse: true, clearAfter: 1, clearWarning: 20 } } }, { clock: true }), { p, form } = s, asked = []; let status = 200;
  const ALL = Array.from({ length: 60 }, (_, i) => ({ came: Date.UTC(2026, 2, 4, 9, 60 - i), values: { name: `Person ${60 - i}`, age: 20 + i, day: '2026-03-04', extra: '<b>x</b>' } }));
  await p.route(/service\/clinic(\?|$)/, r => { const q = r.request(); if (q.method() !== 'GET') return r.fallback(); const u = new URL(q.url()), find = u.searchParams.get('find') ?? '', from = +(u.searchParams.get('before') ?? 0), part = ALL.slice(from, from + 10); asked.push([find, from]); return r.fulfill({ status, json: { rows: part.filter(e => e.values.name.includes(find)), next: from + 10 < 60 ? from + 10 : null } }); });
  const box = form.getByRole('dialog'), list = () => box.locator('.found b').allTextContents();
  await s.fill('Half done'); await s.press('Earlier entries'); await until(async () => (await list()).length, 30); await s.shot('browse'); await box.getByRole('button', { name: 'Show more' }).click(); await until(async () => (await list()).length, 60); assert.equal(await box.getByRole('button', { name: 'Show more' }).isVisible(), false);
  // One that is only found far down: it goes on looking by itself.
  asked.length = 0; await box.getByLabel('Search').fill('Person 3'); await p.clock.runFor(400); await until(list, ['Person 39', 'Person 38', 'Person 37', 'Person 36', 'Person 35', 'Person 34', 'Person 33', 'Person 32', 'Person 31', 'Person 30', 'Person 3']); assert.deepEqual(asked.map(a => a[1]), [0, 10, 20, 30, 40, 50]);
  await box.getByRole('button', { name: /Person 38/ }).click(); await until(() => box.locator('dd').allTextContents(), ['Person 38', '42', '4 Mar 2026', '<b>x</b>']); await s.shot('browse-one'); await box.getByRole('button', { name: 'The one before this' }).click(); await until(() => box.locator('dd').first().textContent(), 'Person 37'); await box.getByRole('button', { name: 'Back to the list' }).click(); await until(async () => (await list()).length, 11);
  await box.getByLabel('Search').fill('nobody'); await p.clock.runFor(400); await box.getByText('Nothing found.').waitFor(); for (const [code, text] of [[401, 'Sign in again'], [403, 'can\'t be looked at here'], [500, 'didn\'t give any']]) { status = code; await box.getByLabel('Search').press('Enter'); await box.getByText(text).waitFor(); }
  // What was being typed is still there, and a form that someone leaves takes the list away too.
  status = 200; await p.keyboard.press('Escape'); await until(() => box.count(), 0); assert.equal(await s.field('name').inputValue(), 'Half done'); await s.press('Earlier entries'); await until(async () => (await list()).length, 30); await p.clock.runFor(70_000); await until(() => box.count(), 0); await until(() => s.field('name').inputValue(), ''); assert.ok(!/Person 4|Half done/.test(await everywhere(p)));
});
