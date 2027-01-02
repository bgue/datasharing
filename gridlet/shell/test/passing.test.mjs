// What the small server does with entries afterwards: on to a Google sheet, and a mail. Against a pretend Google and a pretend mail server that fail in every way. Needs dist/.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { make } from '../../server/build.mjs';
import { launch, patient } from './browser.mjs';

let dir, out, start, Google, Store, mailer, browser; const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const KEY = { type: 'service_account', client_email: 'gridlet@school.iam.gserviceaccount.com', private_key: privateKey }, FILE = 'A'.repeat(44), LINK = `https://docs.google.com/spreadsheets/d/${FILE}/edit#gid=0`;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'gridlet-')); out = dir + '/server/'; [browser] = await Promise.all([launch(), make(out)]); const get = f => import(pathToFileURL(out + f)); ({ start } = await get('server.mjs')); ({ Google } = await get('google.mjs')); ({ Store } = await get('store.mjs')); ({ mailer } = await get('passing.mjs')); });
after(async () => { await browser?.close(); await rm(dir, { recursive: true, force: true }); });
const until = async (f, want, most = 8000) => { let got; const stop = Date.now() + most; for (;;) { got = await f(); try { want instanceof RegExp ? assert.match(String(got), want) : assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) throw e; } await new Promise(r => setTimeout(r, 25)); } };

/** As Google's guide says: all of a batch or nothing, a mark is taken once, rows go below the last. `fault` says what goes wrong with a request. */
async function pretend(t) {
  const g = { tabs: new Map([[0, { title: 'Sheet1', rows: [] }]]), marks: new Map(), asked: 0, batches: 0, shared: true, fault: () => null };
  const batch = requests => {
    const tabs = new Map([...g.tabs].map(([k, v]) => [k, { ...v, rows: [...v.rows] }])), marks = new Map(g.marks), bad = m => { throw Error(m); };
    for (const r of requests) {
      const [[kind, x]] = Object.entries(r);
      if (kind === 'addSheet') { const p = x.properties; if (tabs.has(p.sheetId) || [...tabs.values()].some(t => t.title === p.title)) bad('that tab exists'); tabs.set(p.sheetId, { title: p.title, rows: [] }); }
      else if (kind === 'updateCells') tabs.get(x.start.sheetId).rows[0] = x.rows[0].values;
      else if (kind === 'createDeveloperMetadata') { const m = x.developerMetadata; if (!tabs.has(m.location.sheetId)) bad('No grid with id'); if (marks.has(m.metadataId)) bad('id in use'); marks.set(m.metadataId, m); }
      else if (kind === 'deleteDeveloperMetadata') { if (!marks.delete(x.dataFilter.developerMetadataLookup.metadataId)) bad('no such mark'); }
      else if (kind === 'appendCells') { if (!tabs.has(x.sheetId)) bad('No grid with id'); tabs.get(x.sheetId).rows.push(...x.rows.map(r => r.values)); } else bad('what?');
    }
    Object.assign(g, { tabs, marks }); g.batches++;
  };
  const s = http.createServer(async (q, a) => {
    let text = ''; for await (const c of q) text += c; const say = (status, body, headers = {}) => { a.writeHead(status, { 'Content-Type': 'application/json', ...headers }); a.end(JSON.stringify(body)); }, no = (status, message) => say(status, { error: { code: status, message } });
    if (q.url === '/token') { const p = new URLSearchParams(text), [h, b, sign] = p.get('assertion').split('.'), c = JSON.parse(Buffer.from(b, 'base64url')); assert.ok(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, sign, 'base64url')); assert.equal(c.iss, KEY.client_email); assert.equal(c.aud, 'https://oauth2.googleapis.com/token'); assert.ok(c.exp - c.iat <= 3600); return say(200, { access_token: 'token', expires_in: 3600, token_type: 'Bearer' }); }
    g.asked++; if (q.headers.authorization !== 'Bearer token') return no(401, 'no'); const fault = g.fault(q); if (fault === 'before') return q.socket.destroy(); if (fault === 'busy') return no(429, 'Too many'); if (fault === 'broken') return no(503, 'x'); if (!g.shared) return no(403, 'The caller does not have permission'); if (!q.url.startsWith(`/v4/spreadsheets/${FILE}`)) return no(404, 'not found');
    const mark = /developerMetadata\/(\d+)$/.exec(q.url); if (mark) return g.marks.has(+mark[1]) ? say(200, g.marks.get(+mark[1])) : no(404, 'No developer metadata');
    if (q.method === 'GET') return say(200, { sheets: [...g.tabs].map(([sheetId, t]) => ({ properties: { ...(sheetId ? { sheetId } : {}), title: t.title } })) });
    const { requests } = JSON.parse(text); if (fault === 'late') { q.socket.destroy(); setTimeout(() => { try { batch(requests); } catch { /* it had come already */ } }, 60); return; }
    try { batch(requests); } catch (e) { return no(400, 'Invalid requests: ' + e.message); } if (fault === 'after') return q.socket.destroy(); say(200, { spreadsheetId: FILE, replies: [] });
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); }); const base = `http://127.0.0.1:${s.address().port}`; g.at = { api: base, token: base + '/token', patience: 3000 }; g.tab = () => [...g.tabs].find(([k]) => k)?.[1];
  g.seen = () => g.tab()?.rows.slice(1).map(r => r.slice(1).map(c => c.userEnteredValue ? Object.values(c.userEnteredValue)[0] : null)); return g;
}
/** Takes mail, or says no. */
async function post(t) {
  const m = { got: [], no: null }; const s = net.createServer(c => { let text = '', data = false; c.on('error', () => {}); c.write('220 hi\r\n'); c.on('data', d => { text += d; for (let i; (i = text.indexOf(data ? '\r\n.\r\n' : '\r\n')) >= 0;) { const line = text.slice(0, i); text = text.slice(i + (data ? 5 : 2)); if (data) { m.got.push(line); data = false; if (m.silent) return c.destroy(); c.write('250 ok\r\n'); } else if (/^EHLO/i.test(line)) c.write('250 hi\r\n'); else if (/^RCPT/i.test(line) && m.no) c.write(m.no + '\r\n'); else if (/^DATA/i.test(line)) { data = true; c.write('354 go\r\n'); } else if (/^QUIT/i.test(line)) c.end('221 bye\r\n'); else c.write('250 ok\r\n'); } }); });
  await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => s.close()); m.mail = await mailer({ host: '127.0.0.1', port: s.address().port, from: 'forms@school.example' }); return m;
}
const sheet = columns => ({ gridlet: '0.1', name: 'Club', region: 'en-GB', names: [], looks: [], scripts: [], sheets: [{ id: 's1', name: 'Visits', rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 1, frozenRows: 0, frozenCols: 0, hidden: [], rows: [], whens: [], buttons: [], columns, cells: [] }] });
const BOOK = sheet([{ id: 0, name: 'name' }, { id: 1, name: 'age' }, { id: 2, name: 'day', checks: [{ check: 'date' }] }]); let n = 0;
async function up(t, options) {
  const said = [], data = join(dir, 'd' + ++n), s = await start({ data, port: 0, say: x => said.push(x), passing: { gap: 5, gather: 30 }, ...options }); let open = true; const close = async () => { if (open) { open = false; await s.close(); } }; t.after(close); const key = /\n\n {4}(\S+)\n/.exec(said[0])?.[1], base = `http://127.0.0.1:${s.port}`;
  const api = async (path, method = 'GET', body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; }, form = (await api('forms', 'POST', { book: BOOK, sheet: 'Visits' })).body.id;
  const hand = async (...values) => { const id = `some-entry-key-${++n}`; const r = await fetch(`${base}/f/${form}/entries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': id }, body: JSON.stringify({ id, rows: values.map((v, i) => ({ id: 'r' + i, values: v })) }) }); assert.equal(r.status, 200, await r.text()); }, about = async () => (await api('forms')).body.forms.find(f => f.id === form).passes;
  return { s, base, key, data, api, form, hand, about, close };
}

test('entries go on to a Google sheet, those from before too, and nothing in them is a formula there', async t => {
  const g = await pretend(t), { api, form, hand, about } = await up(t, { google: new Google(KEY, g.at) }), path = `forms/${form}/google`; await hand({ name: 'Ann', age: 9, day: '2026-03-04' });
  assert.equal((await api('forms')).body.can.google, KEY.client_email); assert.equal((await api(path, 'POST', { sheet: 'https://example.com/x' })).status, 400); g.shared = false; const no = await api(path, 'POST', { sheet: LINK }); assert.equal(no.status, 422); assert.equal(no.body.message, `Share the Google sheet with ${KEY.client_email}, as an editor.`); assert.deepEqual(await about(), {}); g.shared = true;
  assert.equal((await api(path, 'POST', { sheet: LINK })).status, 200); await until(g.seen, [['Ann', 9, 46085]]); assert.equal(g.tab().title, 'Visits'); assert.deepEqual(g.tab().rows[0].map(c => c.userEnteredValue.stringValue), ['handed in (UTC)', 'name', 'age', 'day']);
  await hand({ name: '=IMPORTXML("http://x")', age: 1 }, { name: '+1', age: 2 }); await until(() => g.seen().length, 3); assert.ok(!JSON.stringify([...g.tabs]).includes('formulaValue')); assert.deepEqual(g.tab().rows[2][1], { userEnteredValue: { stringValue: '=IMPORTXML("http://x")' } }); await until(async () => (await about()).google.waiting, 0);
  // Its owner takes the sheet away: it says so, waits, and goes on when told.
  g.shared = false; await hand({ name: 'Bo' }); await until(async () => (await about()).google.trouble, /^Share the Google sheet/); assert.equal((await about()).google.waiting, 1); g.shared = true; await api(path, 'POST', { again: true }); await until(() => g.seen().length, 4); await until(async () => (await about()).google.trouble, null);
  const [tab] = [...g.tabs].find(([k]) => k); g.tabs.delete(tab); await hand({ name: 'Cy' }); await until(async () => (await about()).google.trouble, /^Its tab in the Google sheet is gone/);
  assert.equal((await api(path, 'DELETE')).status, 200); assert.deepEqual(await about(), {}); assert.equal((await api(path, 'POST', { again: true })).status, 404); await hand({ name: 'Di' }); await new Promise(r => setTimeout(r, 100)); assert.equal(g.tabs.size, 1);
  assert.equal((await api(`forms/${form}/mail`, 'POST', { to: 'a@b.example', every: 'soon', page: 'http://x' })).status, 409);
});
test('10,000 entries arrive once each and in order, while Google fails and the server is killed', async t => {
  const g = await pretend(t), data = join(dir, 'many'); (await start({ data, port: 0, say: () => {} }).then(s => s.close())); const store = new Store(join(data, 'gridlet.db')); store.db.exec('PRAGMA synchronous = OFF');
  const form = store.share({ title: 'Visits', sheet: 's1', book: BOOK, questions: ['name', 'age', 'day'], notes: [], ends: null }), at = new Date().toISOString(), add = i => store.add(form, 'k' + i, at, [{ id: 'r1', values: { name: 'n' + i, age: i } }]); for (let i = 0; i < 9000; i++) add(i); store.pass(form, 'google', { file: FILE, tab: 7, mark: 0, marks: [], after: 0, open: null, tries: 0, trouble: null, next: 0 });
  g.tabs.set(7, { title: 'Visits', rows: [[]] }); let turn = 0, looks = 0, faults = {}; g.fault = q => { const f = q.method === 'POST' ? [null, 'after', null, 'late', null, 'busy', null, 'before', 'broken', null][turn++ % 10] : looks++ % 7 === 3 ? 'broken' : null; if (f) faults[f] = (faults[f] ?? 0) + 1; return f; };
  const run = join(out, 'child.mjs'); await writeFile(run, `import { start } from './server.mjs'; import { Google } from './google.mjs'; await start({ data: ${JSON.stringify(data)}, port: 0, google: new Google(${JSON.stringify(KEY)}, ${JSON.stringify(g.at)}), passing: { gap: 4, gather: 10, most: 60 } }); console.log('up');`);
  let child, kills = 0; const go = () => new Promise(ok => { child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', run], { stdio: ['ignore', 'pipe', 'inherit'] }); child.stdout.once('data', ok); child.once('exit', ok); }), end = () => new Promise(ok => { if (child.exitCode !== null || child.signalCode) return ok(); child.once('exit', ok); child.kill('SIGKILL'); }); t.after(end);
  await go(); const stop = Date.now() + 50_000; let next = 9000; while (g.tab().rows.length <= 10_000 && Date.now() < stop) { await new Promise(r => setTimeout(r, 100 + Math.random() * 250)); if (kills < 25) { await end(); kills++; for (let i = 0; i < 40 && next < 10_000; i++) add(next++); await go(); } }
  await new Promise(r => setTimeout(r, 300)); store.close(); t.diagnostic(`${kills} kills, ${g.batches} batches, went wrong: ${JSON.stringify(faults)}, marks kept: ${g.marks.size}`);
  assert.deepEqual(g.tab().rows.slice(1).map(r => r[2].userEnteredValue.numberValue), Array.from({ length: 10_000 }, (_, i) => i)); assert.ok(kills > 10); assert.ok(g.marks.size < g.batches - 20); // old marks are tidied up, mostly
});
test('what an owner takes back stays here, and what a backup brings back is not taken for sent', async t => {
  const g = await pretend(t), google = new Google(KEY, g.at), one = await up(t, { google }), { api, form, hand, about, data } = one, path = `forms/${form}/google`; await api(path, 'POST', { sheet: LINK }); await hand({ name: 'a' }); await until(() => g.seen().length, 1); await until(async () => (await about()).google.waiting, 0);
  // An entry that came after the backup was made is there, and its batch has left a mark.
  await one.close(); const old = join(dir, 'old'); await cp(data, old, { recursive: true }); const s2 = await start({ data, port: 0, say: () => {}, google, passing: { gap: 5, gather: 30 } }); s2.store.add(form, 'some-entry-b', new Date().toISOString(), [{ id: 'r1', values: { name: 'b' } }]); const api2 = (port, p, method, body) => fetch(`http://127.0.0.1:${port}/api/${p}`, { method, headers: { Authorization: `Bearer ${one.key}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); await api2(s2.port, path, 'POST', { again: true }); await until(() => g.seen().length, 2); await new Promise(r => setTimeout(r, 50)); await s2.close();
  const s3 = await start({ data: old, port: 0, say: () => {}, google, passing: { gap: 40, gather: 30 } }); t.after(() => s3.close()); const say = (k, name) => s3.store.add(form, k, new Date().toISOString(), [{ id: 'r1', values: { name } }]), again = () => api2(s3.port, path, 'POST', { again: true }), state = () => s3.store.passes()[0].state;
  say('some-entry-c', 'c'); await again(); await until(() => g.seen().map(r => r[0]), ['a', 'b', 'c']); await until(() => state().trouble, null);
  // One that is only slow isn't a mistake.
  let posts = 0; g.fault = q => q.method === 'POST' && posts++ === 0 ? 'late' : null; say('some-entry-d', 'd'); await again(); await until(() => g.seen().map(r => r[0]), ['a', 'b', 'c', 'd']); await until(() => [state().trouble, state().open], [null, null]);
  // While it is being tried again, one entry goes, then the whole form.
  g.fault = q => q.method === 'POST' ? 'before' : null; say('some-entry-e', 'PRIVATE'); say('some-entry-f', 'f'); await again(); await until(() => state().trouble, 'Google can\'t be reached.'); const { n } = s3.store.entries(form, 0, 1e6).find(e => e.rows[0].name === 'PRIVATE'); assert.equal((await api2(s3.port, `forms/${form}/entries/${n}`, 'DELETE')).status, 200); g.fault = () => null; await until(() => g.seen().map(r => r[0]), ['a', 'b', 'c', 'd', 'f']);
  const errors = [], was = console.error; console.error = (...a) => errors.push(a); t.after(() => { console.error = was; }); g.fault = q => q.method === 'POST' ? 'before' : null; say('some-entry-g', 'PRIVATE'); await again(); await until(() => state().trouble, 'Google can\'t be reached.'); assert.equal((await api2(s3.port, `forms/${form}`, 'DELETE')).status, 200); g.fault = () => null; await new Promise(r => setTimeout(r, 400)); assert.equal(g.seen().length, 5); assert.deepEqual(errors, []);
});
test('a mail server that never says it has the mail gets it three times at most', async t => {
  const m = await post(t), { api, form, hand, s } = await up(t, { mail: m.mail }); await api(`forms/${form}/mail`, 'POST', { to: 'a@b.example', every: 'day', page: 'https://forms.example/x' }); assert.equal(m.got.length, 1);
  const p = s.store.passes()[0]; m.silent = true; void p; await hand({ name: 'Ann' }); await until(() => m.got.length, 4); await until(() => s.store.passes()[0].state.open, null); await new Promise(r => setTimeout(r, 300)); assert.equal(m.got.length, 4); assert.equal(new Set(m.got.slice(1).map(x => /Message-ID: (.*)/i.exec(x)[1])).size, 1);
});
test('a mail says that some came, not what, and not too often', async t => {
  const m = await post(t), { api, form, hand, about, close, data } = await up(t, { mail: m.mail }), path = `forms/${form}/mail`, plain = i => m.got[i].replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  for (const b of [{ to: '' }, { to: 'x' }, { to: 'a@b.example\r\nBcc: c@d.example', every: 'often' }, { to: 'a@b.example', every: 'toString' }, { to: 'a@b.example', page: 'javascript:1' }]) assert.equal((await api(path, 'POST', { every: 'soon', page: 'http://x', ...b })).status, 400, JSON.stringify(b)); assert.equal(m.got.length, 0);
  m.no = '550 no such person'; const no = await api(path, 'POST', { to: 'a@b.example', every: 'soon', page: 'https://forms.example/x' }); assert.equal(no.status, 422); assert.match(no.body.message, /no such person/); m.no = null;
  assert.equal((await api(path, 'POST', { to: 'a@b.example, c@d.example', every: 'soon', page: 'https://forms.example/x' })).status, 200); assert.equal(m.got.length, 1); assert.match(plain(0), /To: a@b\.example, c@d\.example/);
  await hand({ name: 'SECRET Ann' }, { name: 'SECRET Al' }); await until(() => m.got.length, 2); assert.match(plain(1), /\r\n\r\n1 new entry in "Visits"\./); assert.match(plain(1), /https:\/\/forms\.example\//); assert.match(plain(1), /Auto-Submitted: auto-generated/i); assert.ok(!m.got.join().includes('SECRET'));
  await hand({ name: 'Bo' }); await hand({ name: 'Cy' }); await new Promise(r => setTimeout(r, 200)); assert.equal(m.got.length, 2); await close(); // the next is due in five minutes, also after a new start
  const again = await post(t), store = new Store(join(data, 'gridlet.db')); const s2 = await start({ data, port: 0, mail: again.mail, passing: { gap: 5, gather: 30 } }); await new Promise(r => setTimeout(r, 200)); assert.equal(again.got.length, 0); await s2.close();
  const [p] = store.passes(); store.pass(form, 'mail', { ...p.state, last: 0 }); again.no = '451 later'; const s3 = await start({ data, port: 0, mail: again.mail, passing: { gap: 5, gather: 30 } }); t.after(() => s3.close()); await until(() => store.passes()[0].state.trouble, 'The mail server can\'t be reached.'); again.no = null; await until(() => again.got.length, 1); assert.match(again.got[0], /\r\n\r\n2 new entries in "Visits"\./); await until(() => store.passes()[0].state.open, null); store.close(); void about;
});
test('set up by hand', async t => {
  const g = await pretend(t), m = await post(t), { base, key, hand } = await up(t, { google: new Google(KEY, g.at), mail: m.mail }), ctx = await browser.newContext({ locale: 'en-GB', viewport: { width: 800, height: 1000 } }), p = await ctx.newPage(), errors = []; t.after(() => ctx.close()); p.setDefaultTimeout(patient(8000)); p.on('pageerror', e => errors.push(String(e))); await hand({ name: 'Ann' }); const shot = async n => { if (process.env.SERVER_SHOTS) await p.screenshot({ path: `${process.env.SERVER_SHOTS}/${n}.png`, fullPage: true }); }, press = n => p.getByRole('button', { name: n, exact: true }).click(), news = want => until(() => p.locator('#news').textContent(), want);
  await p.goto(base); await p.getByLabel('Your key').fill(key); await press('Open'); await press('Pass on…'); await p.getByText(KEY.client_email).waitFor(); await shot('pass-on'); g.shared = false; await p.getByLabel('Address of the Google sheet').fill(LINK); await press('Pass entries on'); await news(/^Share the Google sheet with/); g.shared = true; await press('Pass entries on'); await news('Entries go to your Google sheet now.'); await until(() => g.seen().length, 1);
  await press('Pass on…'); await p.getByLabel('Tell me when entries come').fill('a@b.example'); await press('Send me mails'); await news(/^A first mail is on its way/); assert.equal(m.got.length, 1); await press('Pass on…'); await p.getByText('To a@b.example. At most once an hour.').waitFor(); await p.getByText('Everything has arrived there.').waitFor(); assert.equal(await p.getByRole('link', { name: 'Open the Google sheet' }).getAttribute('href').then(h => h.startsWith(LINK.split('/edit')[0])), true); await shot('passed-on');
  await p.getByRole('button', { name: 'Stop' }).last().click(); await news('Stopped.'); await press('Pass on…'); await p.getByLabel('Tell me when entries come').waitFor(); assert.deepEqual(errors, []);
});
