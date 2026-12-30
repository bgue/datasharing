// The small server (../../server), as it is given out: in a browser, against bad requests, and killed again and again. Needs dist/: run build.mjs first.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { make } from '../../server/build.mjs';
import { launch } from './browser.mjs';

let dir, out, start, browser;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'gridlet-')); out = dir + '/server/'; [browser] = await Promise.all([launch(), make(out)]); ({ start } = await import(pathToFileURL(out + 'server.mjs'))); });
after(async () => { await browser?.close(); await rm(dir, { recursive: true, force: true }); });
const until = async (f, want) => { let got; const stop = Date.now() + 8000; for (;;) { got = await f(); try { want instanceof RegExp ? assert.match(String(got), want) : assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) throw e; } await new Promise(r => setTimeout(r, 25)); } };
const src = text => ({ text, dialect: 'patter' }), T = v => ({ t: 'text', v }), N = v => ({ t: 'number', v });
const sheet = (id, name, columns, cells = [], more = {}) => ({ id, name, rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 1, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [], columns, cells, ...more });
const BOOK = { gridlet: '0.1', name: 'Club', region: 'en-GB', looks: [], names: [{ name: 'fee', at: { sheet: 's3', row: 0, col: 0, rows: 1, cols: 1 } }], scripts: [{ id: 'x', name: 'x', text: 'on hi\nend\n' }], sheets: [
  sheet('s1', 'Members', [{ id: 0, name: 'name', checks: [{ check: 'needed' }, { check: 'question', text: 'Your name' }] }, { id: 1, name: 'age', checks: [{ check: 'number', min: 5, max: 99, whole: true }] }, { id: 2, name: 'team', checks: [{ check: 'from', sheet: 's2', column: 0 }] }, { id: 3, name: 'parent', checks: [{ check: 'needed' }, { check: 'show', when: src('age < 18') }] }, { id: 4, name: 'to pay', rule: src('if(age < 18, fee / 2, fee)') }, { id: 5, name: 'likes', checks: [{ check: 'list', values: ['Tea', 'Cake', '3'], many: true }] }, { id: 6, name: 'day', checks: [{ check: 'date' }] }],
    [{ row: 1, col: 0, content: T('SECRET Zebedee') }, { row: 1, col: 1, content: N(77) }]),
  sheet('s2', 'Teams', [{ id: 0, name: 'team' }, { id: 1, name: 'coach' }], [{ row: 1, col: 0, content: T('Red') }, { row: 2, col: 0, content: T('Blue') }, { row: 1, col: 1, content: T('SECRET coach') }]),
  sheet('s3', 'Money', [], [{ row: 0, col: 0, content: N(20) }], { headings: 0 }), sheet('s4', 'Diary', [{ id: 0, name: 'x' }], [{ row: 1, col: 0, content: T('SECRET diary') }])] };
/** The part that decides what goes out, by itself. */
const entriesModule = async () => { const f = join(dir, 'entries.mjs'); await build({ entryPoints: [fileURLToPath(new URL('../../server/src/entries.ts', import.meta.url))], outfile: f, bundle: true, platform: 'node', format: 'esm', logLevel: 'warning' }); return f; };
let n = 0; const id = () => `test-key-${String(++n).padStart(10, '0')}`;
async function up(t, options = {}) {
  const said = [], data = join(dir, 'd' + ++n), s = await start({ data, port: 0, say: x => said.push(x), ...options }); t.after(() => s.close()); const key = /\n\n {4}(\S+)\n/.exec(said[0])[1], base = `http://127.0.0.1:${s.port}`;
  const api = async (path, method = 'GET', body, headers = {}) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) }), text = await r.text(); return { status: r.status, body: /json/.test(r.headers.get('content-type')) ? JSON.parse(text) : text, headers: r.headers }; };
  const share = async (more = {}) => (await api('forms', 'POST', { book: BOOK, sheet: 'Members', ...more })).body.id;
  const post = async (form, values, { key = id(), headers = {}, ...more } = {}) => { const r = await fetch(`${base}/f/${form}/entries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...headers }, body: JSON.stringify({ id: key, savedAt: new Date().toISOString(), rows: [{ id: 'r7', values }], ...more }) }); return { status: r.status, body: await r.json(), wait: r.headers.get('retry-after') }; };
  return { s, base, key, api, share, post, data, entries: async f => (await api(`forms/${f}/entries`)).body.entries.flatMap(e => e.rows) };
}
const GOOD = { name: 'Ann', age: 30, team: 'Red', likes: ['Tea', 3], day: '2026-03-04' };

test('from a file to a link to an entry, as people do it', async t => {
  const { base, key, entries, s } = await up(t), ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, locale: 'en-GB' }), p = await ctx.newPage(), errors = []; t.after(() => ctx.close()); p.setDefaultTimeout(8000);
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/status of 401/.test(m.text())) errors.push(m.text()); }); const shot = async (p, n) => { if (process.env.SERVER_SHOTS) await p.screenshot({ path: `${process.env.SERVER_SHOTS}/${n}.png`, fullPage: true }); };
  await p.goto(base); await p.getByLabel('Your key').fill('wrong'); await p.getByRole('button', { name: 'Open' }).click(); await until(() => p.locator('#news').textContent(), 'That isn\'t the key.');
  await p.getByLabel('Your key').fill(key); await p.getByRole('button', { name: 'Open' }).click(); await p.getByLabel('A file saved by Gridlet').setInputFiles({ name: 'club.gridlet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(BOOK)) });
  await until(() => p.locator('#look').textContent(), /It asks for: name, age, team, parent, to pay, likes, day\..*"team" in "Teams".*everything in "Money".*Scripts are left out/); await p.getByLabel('Title').fill('Join the club'); await shot(p, 'owner-share'); await p.getByRole('button', { name: 'Make a link' }).click();
  const link = await p.getByLabel('Link', { exact: true }).inputValue(); assert.match(link, new RegExp(`^${base}/f/[\\w-]{22}$`));
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, locale: 'en-GB' }), f = await phone.newPage(); t.after(() => phone.close()); f.setDefaultTimeout(8000); f.on('pageerror', e => errors.push(String(e))); f.on('console', m => { if (m.type() === 'error' && !/status of (422|410)/.test(m.text())) errors.push(m.text()); });
  await f.goto(link); const form = f.locator('.form'), field = n => form.getByLabel(n, { exact: true }).and(form.locator('input,select')); await field('Your name').fill('Ann'); await field('age').fill('12'); await field('team').selectOption('Blue'); await field('parent').fill('Eve'); await form.getByText('Cake').click(); await until(() => form.locator('output:visible').allTextContents(), ['10']); await shot(f, 'form');
  assert.equal(await f.title(), 'Join the club'); await form.getByRole('button', { name: 'Submit' }).click(); await until(() => form.locator('.state').textContent(), 'Sent.'); const fid = link.split('/').at(-1);
  assert.deepEqual(await entries(fid), [{ name: 'Ann', age: 12, team: 'Blue', parent: 'Eve', 'to pay': 10, likes: ['Cake'], day: null }]);
  await p.reload(); await p.getByRole('button', { name: 'See the entries' }).click(); await p.locator('.sheet').getByText('Eve').first().waitFor(); await shot(p, 'owner-entries');
  const wait = p.waitForEvent('download'); await p.getByRole('button', { name: 'Download as CSV' }).click(); const text = await readFile(await (await wait).path(), 'utf8'); assert.match(text, /^\ufeffhanded in,name,age,team,parent,to pay,likes,day\r\n20[^,]*,Ann,12,Blue,Eve,10,Cake,\r\n$/);
  await p.getByRole('button', { name: 'Close it' }).click(); await p.getByText('Closed.').waitFor(); await f.reload(); await until(() => f.locator('#note').textContent(), 'This form is closed.');
  await p.getByRole('button', { name: 'Delete' }).click(); await p.getByRole('button', { name: /its entry\?/ }).click(); await until(() => p.locator('#list .card').count(), 0); assert.equal(s.store.forms().length, 0); assert.deepEqual(errors, []);
});
test('only what the form needs goes out with the link', async t => {
  const { base, share } = await up(t), f = await share(), text = await (await fetch(`${base}/f/${f}/book`)).text(), { book } = JSON.parse(text);
  for (const x of ['SECRET', 'Zebedee', 'coach', 'Diary', '77', 'on hi']) assert.ok(!text.includes(x), `${x} went out`); assert.deepEqual(book.sheets.map(s => [s.name, s.cells.length]), [['Members', 0], ['Teams', 2], ['Money', 1]]);
});
test('an entry is checked again here, whatever the page says', async t => {
  const { share, post, entries } = await up(t), f = await share(), fails = async (values, ...want) => { const r = await post(f, values); assert.equal(r.status, 422, JSON.stringify(r)); assert.deepEqual(r.body.problems.map(p => [p.row, p.field, p.message]), want.map(([a, b]) => ['r7', a, b])); };
  await fails({ age: 30 }, ['name', 'Fill this in.']); await fails({ ...GOOD, age: 40.5 }, ['age', 'This needs a whole number from 5 to 99.']); await fails({ ...GOOD, age: 9 }, ['parent', 'Fill this in.']); await fails({ ...GOOD, team: 'Green' }, ['team', 'Choose one from the list.']);
  await fails({ ...GOOD, likes: ['Tea', 'Rum'] }, ['likes', 'Choose one or more from the list.']); await fails({ ...GOOD, admin: true }, ['admin', 'This isn\'t a question in this form any more.']); await fails({}, ['name', 'Fill this in.'], ['parent', 'Fill this in.']); assert.equal((await post(f, { ...GOOD, name: 'x'.repeat(10001) })).status, 422);
  // What a rule works out isn't theirs to say, nor is an answer to a question that wasn't asked. And a text stays a text.
  assert.equal((await post(f, { ...GOOD, name: '=1+1', 'to pay': 0, parent: 'hidden' })).status, 200); assert.deepEqual(await entries(f), [{ name: '=1+1', age: 30, team: 'Red', 'to pay': 20, likes: ['Tea', 3], day: '2026-03-04' }]);
});
test('the same entry is kept once, however often and at once it comes', async t => {
  const { s, share, post, entries } = await up(t), f = await share(), g = await share(), key = id(), all = await Promise.all(Array.from({ length: 20 }, () => post(f, GOOD, { key }))); for (const r of all) assert.deepEqual([r.status, r.body], [200, { rows: [{ id: 'r7', values: {} }] }]);
  assert.equal((await entries(f)).length, 1); assert.equal((await post(g, GOOD, { key })).status, 200); assert.equal((await entries(g)).length, 1); // a key belongs to its form
  s.store.set(f, true, null); assert.equal((await post(f, GOOD, { key })).status, 200); assert.equal((await post(f, GOOD)).status, 410); // the answer to the first may have been lost
});
test('ended, full, withdrawn and too many', async t => {
  const { s, share, post, api } = await up(t, { limits: { entries: 2, perMinute: 12 } }), now = Date.now(), f = await share({ ends: now - 60_000 }), at = ms => ({ savedAt: new Date(ms).toISOString() });
  assert.equal((await post(f, GOOD)).status, 410); assert.equal((await post(f, GOOD, at(now - 120_000))).status, 200); s.store.set(f, false, now - 15 * 864e5); assert.equal((await post(f, GOOD, at(now - 16 * 864e5))).status, 410);
  const g = await share(); for (const want of [200, 200, 410]) assert.equal((await post(g, GOOD)).status, want); await api(`forms/${g}`, 'DELETE'); assert.equal((await post(g, GOOD)).status, 404);
  let r; for (let i = 0; i < 12; i++) r = await post(f, GOOD); assert.equal(r.status, 429); assert.ok(+r.wait >= 1);
});
test('requests that mean harm', async t => {
  const { s, base, share, api, key } = await up(t, { limits: { thinking: 700 } }), f = await share(), send = (path, o = {}) => fetch(base + path, o).then(r => r.status), J = { 'Content-Type': 'application/json' }, P = (body, headers = J) => ({ method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), E = `/f/${f}/entries`, k = id(), H = { ...J, 'Idempotency-Key': k };
  assert.equal(await send(E, P('{', H)), 400); assert.equal(await send(E, P([], H)), 400); assert.equal(await send(E, P({ id: k, rows: [] }, { 'Content-Type': 'text/plain', 'Idempotency-Key': k })), 415); assert.equal(await send(E, P({ id: 'other', rows: [{ id: 'r1', values: GOOD }] }, H)), 400);
  for (const rows of [undefined, [], {}, [null], [{ id: 'x', values: {} }], [{ id: 'r1', values: [] }], [{ id: 'r1', values: { name: { a: 1 } } }], [{ id: 'r1', values: { name: [[1]] } }], [{ id: 'r1', values: GOOD }, { id: 'r1', values: GOOD }], Array.from({ length: 51 }, (_, i) => ({ id: 'r' + i, values: GOOD }))]) assert.equal(await send(E, P({ id: k, rows }, H)), 400, JSON.stringify(rows)?.slice(0, 80));
  assert.equal(await send(E, P('"' + 'x'.repeat(300 * 1024), H)).catch(() => 413), 413); assert.equal(await send(E), 405); assert.equal(await send(`/f/${f}`, { method: 'DELETE' }), 405);
  // Paths outside its own files. Sent by hand, as fetch would tidy them.
  const raw = path => new Promise((ok, no) => http.get({ host: '127.0.0.1', port: s.port, path }, r => { r.resume(); ok(r.statusCode); }).on('error', no)); for (const p of ['/files/../main.mjs', '/files/%2e%2e/main.mjs', '/app/../../d1/gridlet.db', '/gridlet.db', '//etc/passwd', '/files/', '/app/owner.html/', '/f/' + 'A'.repeat(22) + '/book', '/f/__proto__/book']) assert.equal(await raw(p), 404, p); for (const p of ['//', 'http://[']) assert.equal(await raw(p), 400, p);
  // Nothing of the owner's without the key, and guessing gets slow.
  for (const path of ['forms', `forms/${f}/entries`, `forms/${f}/csv`]) assert.equal(await send('/api/' + path), 401); assert.equal((await api('forms/' + 'A'.repeat(22))).status, 404); const seen = []; for (let i = 0; i < 12; i++) seen.push(await send('/api/forms', { headers: { Authorization: 'Bearer guess' + i } })); assert.equal(seen.at(-1), 429); assert.equal((await api('forms')).status, 200);
  const page = await fetch(`${base}/f/${f}`); assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/); assert.equal(page.headers.get('access-control-allow-origin'), null); assert.match(page.headers.get('x-robots-tag'), /noindex/); assert.ok(!(await readFile(join(s.store.db.location()))).includes(key));
  // Books that aren't, and one that takes for ever: the next is answered all the same.
  for (const book of [null, 3, {}, { gridlet: '0.1' }, { gridlet: '0.1', sheets: [null] }, { gridlet: '0.1', sheets: [{ name: 'Members', cells: [{}], columns: [{}], rowOrder: [], colOrder: [] }] }]) assert.equal((await api('forms', 'POST', { book, sheet: 'Members' })).status, 422, JSON.stringify(book)); assert.equal((await api('forms', 'POST', { book: BOOK, sheet: 'Nope' })).status, 422);
  const cells = [], heavy = structuredClone(BOOK); for (let r = 0; r < 3000; r++) cells.push({ row: r, col: 0, content: { t: 'formula', src: src('sum(B1:B1048576) + sum(B1:B900000)') } }, { row: r, col: 1, content: N(r) }); heavy.sheets[2].cells = cells;
  const [slow, fine] = await Promise.all([api('forms', 'POST', { book: heavy, sheet: 'Members' }), api('forms', 'POST', { book: BOOK, sheet: 'Members' })]); assert.ok([201, 422].includes(slow.status)); t.diagnostic(`a heavy book: ${slow.status} ${slow.body.message ?? ''}`); assert.equal(fine.status, 201);
});
test('today is the day where the form was filled in', async t => {
  const book = { ...BOOK, names: [], sheets: [sheet('s1', 'F', [{ id: 0, name: 'born', checks: [{ check: 'date' }] }, { id: 1, name: 'parent', checks: [{ check: 'needed' }, { check: 'show', when: src('born > today() - 6570') }] }, { id: 2, name: 'day', rule: src('today()') }])] };
  const { api, post, entries } = await up(t), f = (await api('forms', 'POST', { book, sheet: 'F' })).body.id, r = await post(f, { born: '1980-01-01' }, { savedAt: '2026-12-01T23:30:00-05:00' }); assert.deepEqual([r.status, r.body.problems], [200, undefined]); assert.equal((await post(f, { born: '2020-01-01' })).body.problems?.[0].field, 'parent');
  assert.equal((await post(f, { born: '1980-01-01' }, { savedAt: '2099-01-01T00:00:00Z' })).status, 200); const [a, b] = await entries(f); assert.equal(a.day, '2026-12-01'); assert.equal(b.day, new Date().toISOString().slice(0, 10));
});
test('nothing that formulas came to, and no filter, goes out', async t => {
  const book = structuredClone(BOOK); book.sheets[0].cells.push({ row: 0, col: 0, content: { t: 'formula', src: src('"Paid so far: " & sum(B2:B9)') }, last: T('Paid so far: LEAK1') }); delete book.sheets[0].columns[0].name;
  book.sheets[1].columns[0] = { ...book.sheets[1].columns[0], keep: { any: 'LEAK2' }, rule: undefined, total: src('"LEAK3"'), checks: [{ check: 'list', values: ['LEAK4'] }] }; book.sheets[0].columns[1].keep = { any: 'LEAK5' };
  const { outgoing } = await import(pathToFileURL(await entriesModule())); assert.doesNotMatch(JSON.stringify(outgoing(book, 'Members')), /LEAK/);
});
test('two questions of one name are refused, and days that don\'t exist', async t => {
  const { api, share, post } = await up(t), two = structuredClone(BOOK); two.sheets[0].columns[5].checks.push({ check: 'question', name: 'Age' }); const r = await api('forms', 'POST', { book: two, sheet: 'Members' }); assert.equal(r.status, 422); assert.match(r.body.message, /"age" and "likes" have the same name|"likes" and "age"/);
  const f = await share(); for (const day of ['2026-02-31', '2026-99-99', '2026-02-29T10:00', '2026-01-01T99:00']) { const r = await post(f, { ...GOOD, day }); assert.equal(r.status, 422, day); assert.deepEqual(r.body.problems.map(p => p.field), ['day']); } assert.equal((await post(f, { ...GOOD, day: '2028-02-29' })).status, 200);
  const far = { ...BOOK, names: [], sheets: [sheet('s1', 'F', [{ id: 0, name: 'n' }, { id: 1, name: 'd', checks: [{ check: 'date' }] }, { id: 2, name: 'due', rule: src('d + n') }])] }, g = (await api('forms', 'POST', { book: far, sheet: 'F' })).body.id; for (const n of [1e9, -1e9, 1e300]) { const r = await post(g, { n, d: '2026-01-01' }); assert.equal(r.status, 422, String(n)); assert.equal(r.body.problems[0].field, 'due'); }
});
test('those who ask for much and never read it take no memory, and are let go', async t => {
  const big = structuredClone(BOOK); big.sheets[1].cells = Array.from({ length: 20_000 }, (_, i) => ({ row: i + 1, col: 0, content: T(`Team ${i} ${'x'.repeat(60)}`) }));
  const { s, share } = await up(t, { limits: { idle: 1500, life: 4000 } }), f = await share({ book: big }), before = process.memoryUsage().rss, socks = Array.from({ length: 4 }, () => { const k = net.connect(s.port, '127.0.0.1'); k.on('error', () => {}); k.pause(); k.write(`GET /f/${f}/book HTTP/1.1\r\nHost: x\r\n\r\n`.repeat(400)); return k; });
  t.after(() => socks.forEach(k => k.destroy())); await new Promise(r => setTimeout(r, 1200)); const grew = (process.memoryUsage().rss - before) / 1e6; t.diagnostic(`1,600 unread requests took ${grew.toFixed(0)} MB`); assert.ok(grew < 200, `${grew} MB`); await until(async () => s.connections(), 0);
});
test('a form holds only so much, and all of it can be fetched', async t => {
  const { share, post, api } = await up(t, { limits: { held: 6e6 } }), g = await share(), rows = n => Array.from({ length: 20 }, (_, i) => ({ id: 'r' + i, values: { ...GOOD, name: `${n} ${'y'.repeat(9900)}` } })); let last, taken = 0; for (let i = 0; i < 60; i++) { last = await post(g, {}, { rows: rows(i) }); if (last.status !== 200) break; taken++; } assert.equal(last.status, 410); assert.equal(last.body.message, 'This form is full.');
  let got = 0, pages = 0; for (let after = 0; ;) { const { entries } = (await api(`forms/${g}/entries?after=${after}`)).body; if (!entries.length) break; pages++; got += entries.length; after = entries.at(-1).n; } assert.equal(got, taken); assert.ok(pages > 1); assert.equal((await api(`forms/${g}/csv`)).body.trimEnd().split('\r\n').length, 1 + taken * 20);
});
test('one home is one address', async () => {
  const { home } = await import(pathToFileURL(out + 'server.mjs')); for (const [a, b] of [['8.8.8.8:1234', '8.8.8.8'], ['8.8.8.8', '8.8.8.8'], ['::ffff:8.8.8.8', '8.8.8.8'], ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'], ['[2001:0db8:1:2::9]:443', '2001:db8:1:2'], ['2001:db8::1', '2001:db8:0:0'], ['::1', '0:0:0:0'], ['fe80::1%eth0', 'fe80:0:0:0']]) assert.equal(home(a), b, a);
});
test('a form that never finishes is given up, and the others are still answered', async t => {
  const { Checker } = await import(pathToFileURL(out + 'checker.mjs')), engine = join(dir, 'slow.mjs'); await writeFile(engine, "import { parentPort } from 'node:worker_threads'; parentPort.on('message', m => { if (m.ask === 'hang') for (;;); if (m.ask === 'die') process.exit(1); parentPort.postMessage({ n: m.n, done: m.ask }); });");
  const c = new Checker(pathToFileURL(engine), new URL('file:///'), 400); t.after(() => c.close()); const all = ['a', 'hang', 'b', 'die', 'c', 'hang', 'd'], got = await Promise.all(all.map(ask => c.ask({ ask })));
  assert.deepEqual(got.map(g => g.done ?? g.message), ['a', 'This took too long to work out.', 'b', 'The engine stopped.', 'c', 'This took too long to work out.', 'd']); assert.equal(c.busy, 0); assert.equal((await c.ask({ ask: 'e' })).done, 'e');
});
test('nothing in the CSV can run in Excel', async t => {
  const { share, post, api } = await up(t), f = await share(); for (const name of ['=cmd|1', '+1', '-1', '@x', '\tx', 'a,"b"\nc', 'x;=1+1;', 'x\t=1+1', 'x\n =1+1', 'x;"=1+1"']) assert.equal((await post(f, { ...GOOD, name })).status, 200);
  const { body } = await api(`forms/${f}/csv`); for (const x of [",'=cmd|1,", ",'+1,", ",'-1,", ",'@x,", ",'\tx,", ',"a,""b""\nc",', ",x;'=1+1;,", ",x\t'=1+1,", `"x\n '=1+1"`, `"x;""'=1+1"""`]) assert.ok(body.includes(x), x);
});
test('killed again and again, it loses nothing and keeps nothing twice', async t => {
  const data = join(dir, 'killed'), port = 20000 + Math.floor(Math.random() * 20000), base = `http://127.0.0.1:${port}`; let child, key = '', over = false, kills = 0;
  const run = () => new Promise(ok => { child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', out + 'main.mjs', '--data', data, '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] }); child.stdout.on('data', d => { key ||= /\n\n {4}(\S+)\n/.exec(d)?.[1] ?? ''; if (/Ready/.test(d)) ok(); }); }), end = () => new Promise(r => { child.once('exit', r); child.kill('SIGKILL'); }); await run();
  const f = (await (await fetch(base + '/api/forms', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ book: BOOK, sheet: 'Members' }) })).json()).id;
  const killer = (async () => { while (!over) { await new Promise(r => setTimeout(r, 150 + Math.random() * 500)); if (over) break; await end(); kills++; await run(); } })(), sure = []; const stop = Date.now() + 12_000; let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (Date.now() < stop) { const i = next++, k = `kill-key-${String(i).padStart(10, '0')}`; for (;;) { const r = await fetch(`${base}/f/${f}/entries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': k }, body: JSON.stringify({ id: k, rows: [{ id: 'r' + i, values: { ...GOOD, name: 'P' + i } }] }) }).then(r => r.status, () => 0); if (r === 200) break; assert.ok([0, 429, 500, 503].includes(r), String(r)); await new Promise(r => setTimeout(r, 40)); } sure.push('P' + i); await new Promise(r => setTimeout(r, 25)); } }));
  over = true; await killer; const got = []; for (let after = 0; ;) { const { entries } = await (await fetch(`${base}/api/forms/${f}/entries?after=${after}`, { headers: { Authorization: `Bearer ${key}` } })).json(); if (!entries.length) break; got.push(...entries.map(e => e.rows[0].name)); after = entries.at(-1).n; } await end();
  t.diagnostic(`${kills} kills, ${sure.length} entries`); assert.ok(kills > 5 && sure.length > 40); assert.deepEqual(got.sort(), sure.sort());
});
