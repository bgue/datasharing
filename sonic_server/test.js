'use strict';
// Run: node --test   (from sonic_server/). Starts the server on a random port with a temp data dir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sonic-test-'));
process.env.DATA_DIR = DATA;
process.env.PORT = '0';
delete process.env.TTL_DAYS;   // the default: 90 days
process.env.TRUST_FLY_IP = '1';
process.env.AUDIO_UPLOADS = '1';   // off by default; the sound-file tests need it
process.env.ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';
const ADMIN = { Authorization: 'Bearer ' + process.env.ADMIN_TOKEN };
const { start, sweep, keys, _setFreeBytes } = require('./server.js');

let server, base, host;
test.before(async () => {
  server = start();
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port; host = new URL(base).host;
});
test.after(() => { server.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

let ipN = 0;
const freshIp = () => '10.0.' + (ipN >> 8) + '.' + (++ipN & 255);
// A device token from a fresh card code (straight from the key store, as the admin API would mint).
const freshToken = () => keys().redeem(keys().mint('tr808-work', 1)[0].code).token;
let TOKEN;
test.before(() => { TOKEN = freshToken(); });
const post = (body, opts = {}) => fetch(base + '/api/tapes', {
  method: 'POST',
  headers: Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': opts.ip || freshIp(), Authorization: 'Bearer ' + (opts.token || freshToken()) }, opts.headers || {}),
  body: typeof body === 'string' || body instanceof Uint8Array || body instanceof FormData ? body : JSON.stringify(body)
});
const linkTape = { kind: 'link', synth: 'mode_garden_looper_synth.html', hash: 'v=1&key=2&bpm=90&bars=2&loop=AAE' };

test('the image gets every file the server needs', { skip: !fs.existsSync(path.join(__dirname, '..', 'Dockerfile')) }, () => {
  const copied = /^COPY (sonic_server\/server\.js .*) \.\/$/m.exec(fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8'))[1].split(' ').map(x => path.basename(x));
  for (const f of copied.filter(x => x.endsWith('.js'))) for (const m of fs.readFileSync(path.join(__dirname, f), 'utf8').matchAll(/require\('\.\/([^']+)'\)/g)) assert.ok(copied.includes(path.basename(m[1])), f + ' needs ' + m[1] + ', and the Dockerfile does not copy it');
});
test('Storage: what is on the volume, for the admin only', async () => {
  const get = (d, h) => fetch(base + '/api/admin/disk?dir=' + encodeURIComponent(d || ''), { headers: h === undefined ? ADMIN : h });
  await (await post(linkTape)).json(); assert.strictEqual((await get('', {})).status, 401);
  const j = await (await get()).json(), t = j.folders.find(x => x.name === 'tapes'); assert.ok(j.total > 0 && j.free > 0 && t.files > 0 && t.bytes > 0);
  const k = await (await get('tapes')).json(); assert.strictEqual(k.dir, 'tapes'); assert.ok(k.folders.length + k.files.length > 0);
  for (const bad of ['..', 'tapes/../..', 'nope', '.ssh']) assert.ok([400, 404].includes((await get(bad)).status), bad);
});
test('Traffic: totals by day, for the admin only', async () => {
  const get = (h) => fetch(base + '/api/admin/traffic?days=7', { headers: h }); assert.strictEqual((await get({})).status, 401);
  const a = (await (await get(ADMIN)).json()).days; await (await fetch(base + '/index.html')).text(); await fetch(base + '/healthz'); await new Promise(r => setTimeout(r, 50));
  const b = await (await get(ADMIN)).json(); assert.ok(a.length === 7 || a.length === 6); assert.ok(b.days[0].bytes > a[0].bytes + 5000); assert.strictEqual(b.days[0].asks, a[0].asks + 2, 'the page and the first count, not the health check'); assert.strictEqual(typeof b.phones, 'number');
});
test('serves the suite', async () => {
  const r = await fetch(base + '/');
  assert.strictEqual(r.status, 200);
  assert.match(await r.text(), /<html/i);
  assert.strictEqual((await fetch(base + '/sonic-core.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(r.headers.get('permissions-policy'), /microphone=\(self\)/);
});

test('static files cannot escape the folder or show private files', async () => {
  for (const p of ['/../sonic_server/server.js', '/%2e%2e/sonic_server/server.js', '/synth_collab_relay.py', '/.git/config']) {
    const r = await fetch(base + p);
    assert.strictEqual(r.status, 404, p);
  }
});

test('the fix list: ask, read, tick off, delete', async () => {
  const ask = (b, ip) => fetch(base + '/api/fixes', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': ip || freshIp(), 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X)' }, body: JSON.stringify(b) });
  const list = async () => (await (await fetch(base + '/api/fixes', { headers: { Authorization: 'Bearer ' + TOKEN } })).json()).fixes;
  const good = { synth: 'bounce_box_synth.html', text: '  no\n sound <b>\u202e ', who: 'AMY', tape: 'a'.repeat(22) };
  const { n } = await (await ask(good)).json(), x = (await list()).find(y => y.n === n);
  assert.strictEqual(x.text, 'no  sound <b>'); assert.strictEqual(x.name, 'Bounce Box'); assert.strictEqual(x.who, 'AMY'); assert.ok(!('phone' in x));
  assert.strictEqual(x.tape, null, 'that tape does not exist'); assert.strictEqual(x.open, '/bounce_box_synth.html');
  const id = (await (await post(noteTape())).json()).id, m = (await (await ask(Object.assign({}, good, { tape: id }))).json()).n, y2 = (await list()).find(y => y.n === m);
  assert.strictEqual(y2.tape, 'notes'); assert.strictEqual(y2.open, '/t/' + id);
  for (const bad of [{ text: ' ' }, { text: 5 }, { synth: '../x.html' }, { synth: 'nope.html' }]) assert.strictEqual((await ask(Object.assign({}, good, bad))).status, 400);
  assert.strictEqual((await fetch(base + '/api/fixes', { method: 'POST', body: '{}', headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.strictEqual((await fetch(base + '/api/fixes')).status, 401, 'codes are on here');
  const ip = freshIp(); let last; for (let i = 0; i < 9; i++) last = await ask(good, ip); assert.strictEqual(last.status, 429);
  const admin = (m, body) => fetch(base + '/api/admin/fixes/' + n, { method: m, headers: Object.assign({ 'Content-Type': 'application/json' }, ADMIN), body: JSON.stringify(body || {}) });
  const seen = (await (await fetch(base + '/api/admin/fixes', { headers: ADMIN })).json()).fixes.find(y => y.n === n); assert.strictEqual(seen.phone, 'iPhone 17.2'); assert.strictEqual(seen.tape, good.tape);
  assert.strictEqual((await fetch(base + '/api/admin/fixes/' + n, { method: 'DELETE' })).status, 401);
  await admin('POST'); assert.strictEqual((await list()).find(y => y.n === n).done, true);
  await admin('DELETE'); assert.ok(!(await list()).some(y => y.n === n));
});

test('no tokens without a code while codes are needed', async () => {
  assert.strictEqual((await fetch(base + '/api/pass', { method: 'POST', headers: { Origin: base } })).status, 403);
  assert.strictEqual((await fetch(base + '/api/scores')).status, 401);
});

test('a saved sound can be a short link too', async () => {
  const j = await (await post({ kind: 'link', synth: 'bounce_box_synth.html', hash: 'patch=eyJhIjoxfQ==' })).json();
  assert.ok((await (await fetch(base + '/t/' + j.id)).text()).includes('/bounce_box_synth.html#patch=eyJhIjoxfQ=='));
  for (const hash of ['patch=', 'patch=a"><script>', 'tape=x']) assert.strictEqual((await post({ kind: 'link', synth: 'bounce_box_synth.html', hash })).status, 400, hash);
});

test('link tape: create, read, landing redirect, delete', async () => {
  const r = await post(linkTape);
  assert.strictEqual(r.status, 201);
  const j = await r.json();
  assert.match(j.id, /^[A-Za-z0-9_-]{22}$/);
  assert.ok(j.deleteToken.length >= 32);
  assert.strictEqual(j.url, base.replace('127.0.0.1', '127.0.0.1') + '/t/' + j.id);

  const g = await fetch(base + '/api/tapes/' + j.id);
  assert.deepStrictEqual(await g.json(), linkTape);

  const land = await (await fetch(base + '/t/' + j.id)).text();
  assert.ok(land.includes('/mode_garden_looper_synth.html#v=1&amp;key=2'), 'landing points at the synth with the hash');
  assert.match(land, /og:title" content="A sound from Note Garden/);

  const wrong = await fetch(base + '/api/tapes/' + j.id, { method: 'DELETE', headers: { Origin: base, Authorization: 'Bearer nope' } });
  assert.strictEqual(wrong.status, 403);
  const del = await fetch(base + '/api/tapes/' + j.id, { method: 'DELETE', headers: { Origin: base, Authorization: 'Bearer ' + j.deleteToken } });
  assert.strictEqual(del.status, 204);
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 404);
  assert.strictEqual((await fetch(base + '/t/' + j.id)).status, 404);
});

test('refuses other origins, missing origin, bad synths and bad JSON', async () => {
  assert.strictEqual((await post(linkTape, { headers: { Origin: 'https://evil.example' } })).status, 403);
  const noOrigin = await fetch(base + '/api/tapes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(linkTape) });
  assert.strictEqual(noOrigin.status, 403);
  assert.strictEqual((await post(Object.assign({}, linkTape, { synth: '../server.js' }))).status, 400);
  assert.strictEqual((await post(Object.assign({}, linkTape, { synth: 'nope_synth.html' }))).status, 400);
  assert.strictEqual((await post('{not json')).status, 400);
  assert.strictEqual((await post([1, 2])).status, 400);
  assert.strictEqual((await post('x', { headers: { 'Content-Type': 'text/plain' } })).status, 415);
});

test('refuses uploads over 3 MB', async () => {
  const big = JSON.stringify({ kind: 'tape', synth: 'tr808_workstation_synth.html', blob: 'x'.repeat(3 * 1024 * 1024) });
  const r = await post(big).catch(e => ({ status: 'reset' }));
  assert.ok(r.status === 413 || r.status === 'reset', 'got ' + r.status);
});

const noteTape = () => ({ kind: 'notes', synth: 'air_harp_synth.html', tape: { v: 2, bpm: 104, beats: 16, layers: [{ y: 'air_harp_synth', m: 0, s: {}, v: {}, f: ['pluckBeam'], e: [[0, 0, 3, 0.5]], n: [[0, 60, 90, 400, 0]] }] } });
test('note tape: stored, read back, and its link opens the synth with ?tape=', async () => {
  const r = await post(noteTape());
  assert.strictEqual(r.status, 201);
  const j = await r.json();
  assert.deepStrictEqual((await (await fetch(base + '/api/tapes/' + j.id)).json()).tape, noteTape().tape);
  const page = await (await fetch(base + '/t/' + j.id)).text();
  assert.ok(page.includes('/air_harp_synth.html?tape=' + j.id) && page.includes('A tape from'), page);
  for (const bad of [t => { t.v = 1; }, t => { t.bpm = 9999; }, t => { t.layers = []; }, t => { t.layers[0].y = '../server'; }, t => { delete t.layers[0].e; }, t => { t.layers = new Array(17).fill(t.layers[0]); }]) {
    const n = noteTape(); bad(n.tape); assert.strictEqual((await post(n)).status, 400, String(bad));
  }
  assert.strictEqual((await post({ kind: 'notes', tape: noteTape().tape })).status, 400, 'no synth');
});

test('by default sound files are refused and uploads stop at 256 KB', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonic-noaudio-'));
  const env = Object.assign({}, process.env, { DATA_DIR: dir, REQUIRE_CARD: '0', PORT: '0' }); delete env.AUDIO_UPLOADS;
  const code = "const s=require('./server.js').start();s.once('listening',()=>console.log('PORT='+s.address().port))";
  const child = require('child_process').spawn(process.execPath, ['-e', code], { env, cwd: __dirname });
  try {
    const port = await new Promise((ok, no) => { let o = ''; child.stdout.on('data', d => { o += d; const m = /PORT=(\d+)/.exec(o); if (m) ok(m[1]); }); child.on('exit', no); });
    const b = 'http://127.0.0.1:' + port, H = { 'Content-Type': 'application/json', Origin: b };
    const send = body => fetch(b + '/api/tapes', { method: 'POST', headers: H, body: JSON.stringify(body) });
    assert.strictEqual((await send(noteTape())).status, 201);
    assert.strictEqual((await send(linkTape)).status, 201);
    // codes are off: a phone gets its own token by asking, and the board is open to look at
    const get = async () => (await (await fetch(b + '/api/pass', { method: 'POST', headers: { Origin: b } })).json()).token, t1 = await get(), t2 = await get();
    assert.ok(t1 && t2 && t1 !== t2);
    assert.deepStrictEqual(await (await fetch(b + '/api/me')).json(), { open: true });
    assert.strictEqual((await fetch(b + '/api/scores')).status, 200);
    const bar = (t, id, n) => fetch(b + '/api/chains' + (id ? '/' + id + '/bars' : ''), { method: 'POST', headers: Object.assign({ Authorization: 'Bearer ' + t }, H), body: JSON.stringify(Object.assign({ bar: { name: 'AB', voice: 0, ev: [0, 1] } }, id ? { n } : { len: 4, bpm: 96, key: 0, scale: 'pent' })) });
    const c = await (await bar(t1)).json();
    assert.strictEqual((await bar(t1, c.id, 1)).status, 409, 'the same phone cannot write twice in a row');
    assert.strictEqual((await bar(t2, c.id, 1)).status, 200);
    assert.strictEqual((await send({ kind: 'tape', synth: 'air_harp_synth.html', tracks: [] })).status, 400);
    const fd = new FormData(); fd.append('manifest', JSON.stringify({ kind: 'tape', synth: 'air_harp_synth.html' })); fd.append('layer0', new Blob([new Uint8Array(100)], { type: 'audio/wav' }), '0.wav');
    assert.strictEqual((await fetch(b + '/api/tapes', { method: 'POST', headers: { Origin: b }, body: fd })).status, 415);
    const big = noteTape(); big.pad = 'x'.repeat(300 * 1024);
    const r = await send(big).catch(() => ({ status: 'reset' })); assert.ok(r.status === 413 || r.status === 'reset', 'got ' + r.status);
  } finally { await new Promise(r => { if (child.exitCode !== null) return r(); child.removeAllListeners('exit'); child.once('exit', r); child.kill(); }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rate limits one device to 10 uploads per 10 minutes, wherever it is', async () => {
  const token = freshToken();
  for (let i = 0; i < 10; i++) assert.strictEqual((await post(linkTape, { token })).status, 201);
  const r = await post(linkTape, { token });   // a new IP each time: the limit follows the card
  assert.strictEqual(r.status, 429);
  assert.ok(+r.headers.get('retry-after') > 0);
  assert.strictEqual((await post(linkTape, { token: freshToken() })).status, 201, 'another device is fine');
});

test('many devices on one school Wi-Fi share a looser IP limit', async () => {
  const ip = freshIp();
  for (let i = 0; i < 30; i++) assert.strictEqual((await post(linkTape, { ip, token: freshToken() })).status, 201);
});

test('multipart tape with audio layers, served with byte ranges', async () => {
  const fd = new FormData();
  fd.append('manifest', new Blob([JSON.stringify({ kind: 'tape', synth: 'handpan_steel_drum_synth.html', bpm: 96, layers: [{ name: 'Handpan' }, { name: 'Steel' }] })], { type: 'application/json' }), 'manifest.json');
  const a0 = new Uint8Array(5000).map((_, i) => i % 251), a1 = new Uint8Array(1234).fill(7);
  fd.append('layer0', new Blob([a0], { type: 'audio/mp4' }), '0.m4a');
  fd.append('layer1', new Blob([a1], { type: 'audio/wav' }), '1.wav');
  const r = await fetch(base + '/api/tapes', { method: 'POST', headers: { Origin: base, 'Fly-Client-IP': freshIp(), Authorization: 'Bearer ' + TOKEN }, body: fd });
  assert.strictEqual(r.status, 201);
  const j = await r.json();
  assert.strictEqual(j.layers, 2);
  const l0 = await fetch(base + '/api/tapes/' + j.id + '/layers/0.m4a');
  assert.strictEqual(l0.headers.get('content-type'), 'audio/mp4');
  assert.deepStrictEqual(new Uint8Array(await l0.arrayBuffer()), a0);
  const part = await fetch(base + '/api/tapes/' + j.id + '/layers/0', { headers: { Range: 'bytes=100-199' } });
  assert.strictEqual(part.status, 206);
  assert.deepStrictEqual(new Uint8Array(await part.arrayBuffer()), a0.slice(100, 200));
  const l1 = await fetch(base + '/api/tapes/' + j.id + '/layers/1');
  assert.strictEqual((await l1.arrayBuffer()).byteLength, 1234);
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id + '/layers/2')).status, 404);
  const land = await (await fetch(base + '/t/' + j.id)).text();
  assert.ok(land.includes('/handpan_steel_drum_synth.html?tape=' + j.id));

  const bad = new FormData();
  bad.append('manifest', JSON.stringify({ kind: 'tape' }));
  bad.append('layer0', new Blob(['<script>'], { type: 'text/html' }), 'x.html');
  assert.strictEqual((await fetch(base + '/api/tapes', { method: 'POST', headers: { Origin: base, 'Fly-Client-IP': freshIp(), Authorization: 'Bearer ' + TOKEN }, body: bad })).status, 415);
});

test('ids are not guessable and there is no listing', async () => {
  assert.strictEqual((await fetch(base + '/api/tapes')).status, 405);
  assert.strictEqual((await fetch(base + '/api/tapes/AAAAAAAAAAAAAAAAAAAAAA')).status, 404);
  assert.strictEqual((await fetch(base + '/api/tapes/short')).status, 404);
});

test('tapes expire 90 days after they were last opened', async () => {
  const j = await (await post(linkTape)).json();
  const metaFile = path.join(DATA, 'tapes', j.id.slice(0, 2), j.id, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  meta.lastOpened = Date.now() - 89 * 86400e3;   // opened 89 days ago: still there, and opening it renews it
  fs.writeFileSync(metaFile, JSON.stringify(meta));
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 200);
  assert.ok(JSON.parse(fs.readFileSync(metaFile, 'utf8')).lastOpened > Date.now() - 60e3, 'opening renews it');
  meta.lastOpened = Date.now() - 91 * 86400e3;
  fs.writeFileSync(metaFile, JSON.stringify(meta));
  await sweep();
  assert.ok(!fs.existsSync(path.dirname(metaFile)), 'the sweep removed it');
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 404);
});

test('card QR links open their synth', async () => {
  const r = await fetch(base + '/c/tr808-work', { redirect: 'manual' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.get('location'), '/tr808_workstation_synth.html?from=card');
  assert.strictEqual((await fetch(base + '/c/unknown-card', { redirect: 'manual' })).headers.get('location'), '/index.html');
});

// ---------------------------------------------------------------------------
// Card codes, reports, admin
// ---------------------------------------------------------------------------
const api = (p, body, headers = {}, method = 'POST') => fetch(base + p, {
  method, headers: Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp() }, headers),
  body: body === undefined ? undefined : JSON.stringify(body)
});

test('uploads need a working card token', async () => {
  assert.strictEqual((await post(linkTape, { token: 'x' })).status, 401);
  assert.strictEqual((await post(linkTape, { headers: { Authorization: '' } })).status, 401);
  assert.strictEqual((await post(linkTape, { token: 'A'.repeat(32) })).status, 401);
});

test('admin mints codes; a code activates up to 3 phones; typos are forgiven', async () => {
  assert.strictEqual((await api('/api/admin/codes', { card: 'tr808-work', count: 2 })).status, 401, 'needs the admin token');
  assert.strictEqual((await api('/api/admin/codes', { card: 'nope', count: 2 }, ADMIN)).status, 400);
  const j = await (await api('/api/admin/codes', { card: 'air-harp02', count: 2, note: 'test batch' }, ADMIN)).json();
  assert.strictEqual(j.codes.length, 2);
  const c = j.codes[0];
  assert.match(c.code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.match(c.serial, /^air-harp02#\d{4}$/);
  assert.ok(c.url.endsWith('/c/air-harp02?k=' + c.code));
  const csv = await (await fetch(base + '/api/admin/codes', { method: 'POST', headers: Object.assign({ Accept: 'text/csv', 'Content-Type': 'application/json' }, ADMIN), body: JSON.stringify({ card: 'air-harp02', count: 3 }) })).text();
  assert.strictEqual(csv.trim().split('\n').length, 4);
  assert.match(csv, /^serial,card,code,url\n/);

  const typed = c.code.toLowerCase().replace('-', ' ').replace(/0/g, 'o').replace(/1/g, 'l');   // what a kid might type
  const r1 = await api('/api/redeem', { code: typed });
  assert.strictEqual(r1.status, 200);
  const d1 = await r1.json();
  assert.strictEqual(d1.card, 'air-harp02');
  assert.strictEqual((await api('/api/me', undefined, { Authorization: 'Bearer ' + d1.token }, 'GET')).status, 200);
  assert.strictEqual((await api('/api/redeem', { code: c.code })).status, 200);
  assert.strictEqual((await api('/api/redeem', { code: c.code })).status, 200);
  assert.strictEqual((await api('/api/redeem', { code: c.code })).status, 409, 'a 4th phone is refused while the others are in use');
  assert.strictEqual((await api('/api/redeem', { code: 'ZZZZ-ZZZZ' })).status, 404);
  assert.strictEqual((await api('/api/redeem', { code: c.code }, { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await post(linkTape, { token: d1.token })).status, 201);

  // revoke the card: every phone on it stops
  assert.strictEqual((await api('/api/admin/revoke', { serial: c.serial }, ADMIN)).status, 200);
  assert.strictEqual((await post(linkTape, { token: d1.token })).status, 401);
  assert.strictEqual((await api('/api/redeem', { code: c.code })).status, 403);
  // reset frees it again (new phone), old tokens stay off
  assert.strictEqual((await api('/api/admin/reset', { code: c.code }, ADMIN)).status, 200);
  assert.strictEqual((await api('/api/redeem', { code: c.code })).status, 200);
  assert.strictEqual((await post(linkTape, { token: d1.token })).status, 401);
});

test('codes are not stored in plain text', async () => {
  const [{ code }] = keys().mint('tr808-work', 1);
  keys().flush();
  const raw = fs.readFileSync(path.join(DATA, 'keys', 'keys.json'), 'utf8');
  assert.ok(!raw.includes(code.replace('-', '')) && !raw.includes(code));
});

test('guessing codes is rate limited', async () => {
  const ip = freshIp();
  let last;
  for (let i = 0; i < 11; i++) last = await api('/api/redeem', { code: 'ABCD-EFG' + (i % 10) }, { 'Fly-Client-IP': ip });
  assert.strictEqual(last.status, 429);
});

test('card QR with a code: activation page, code kept out of the page URL', async () => {
  const [{ code }] = keys().mint('tr808-work', 1);
  const r = await fetch(base + '/c/tr808-work?k=' + code);
  assert.strictEqual(r.status, 200);
  const html = await r.text();
  assert.match(r.headers.get('content-security-policy'), /script-src 'nonce-/);
  assert.ok(html.includes(JSON.stringify(code.replace('-', ''))), 'the page carries the code to redeem');
  assert.ok(html.includes('href="/tr808_workstation_synth.html?from=card"'));
  assert.match(html, /history\.replaceState/);
  assert.strictEqual((await fetch(base + '/c/tr808-work?k=<script>', { redirect: 'manual' })).status, 302, 'junk codes just open the synth');
});

test('reports from 3 networks hide a tape; admin can see who made it, restore, revoke, delete', async () => {
  const token = freshToken();
  const j = await (await post(linkTape, { token })).json();
  for (let i = 0; i < 2; i++) assert.strictEqual((await api('/api/tapes/' + j.id + '/report', { reason: 'mean words' })).status, 202);
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 200, 'two reports: still up');
  const same = freshIp();
  await api('/api/tapes/' + j.id + '/report', {}, { 'Fly-Client-IP': same });
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 404, 'third network: hidden');
  assert.strictEqual((await fetch(base + '/t/' + j.id)).status, 404);

  const rep = await (await fetch(base + '/api/admin/reports', { headers: ADMIN })).json();
  assert.strictEqual(rep.reports[0].id, j.id);
  assert.strictEqual(rep.reports[0].reason, '');
  const info = await (await fetch(base + '/api/admin/tapes/' + j.id, { headers: ADMIN })).json();
  assert.strictEqual(info.hidden, true);
  assert.match(info.serial, /^tr808-work#/);
  assert.strictEqual(info.deleteHash, undefined);
  assert.strictEqual(info.manifest.hash, linkTape.hash);

  assert.strictEqual((await api('/api/admin/tapes/' + j.id + '/restore', {}, ADMIN)).status, 200);
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 200, 'restored');
  for (let i = 0; i < 3; i++) await api('/api/tapes/' + j.id + '/report', {});
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 200, 'a restored tape is not hidden again by reports');

  assert.strictEqual((await api('/api/admin/revoke', { tape: j.id }, ADMIN)).status, 200);
  assert.strictEqual((await post(linkTape, { token })).status, 401, 'the uploader\'s phone is off');
  assert.strictEqual((await fetch(base + '/api/admin/tapes/' + j.id, { method: 'DELETE', headers: ADMIN })).status, 204);
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 404);
});

test('admin API refuses wrong tokens and slows guessers', async () => {
  const ip = freshIp();
  let last;
  for (let i = 0; i < 11; i++) last = await fetch(base + '/api/admin/stats', { headers: { Authorization: 'Bearer wrong-token-wrong-token-wrong', 'Fly-Client-IP': ip } });
  assert.strictEqual(last.status, 429);
  const s = await (await fetch(base + '/api/admin/stats', { headers: ADMIN })).json();
  assert.ok(s.codes > 0 && s.devices > 0);
});

test('landing page remembers the tape for the report button, under a strict CSP', async () => {
  const j = await (await post(linkTape)).json();
  const r = await fetch(base + '/t/' + j.id);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await r.text();
  const nonce = /nonce-([^']+)'/.exec(r.headers.get('content-security-policy'))[1];
  assert.ok(html.includes('<script nonce="' + nonce + '">'));
  assert.ok(html.includes("sessionStorage.setItem('sonic-tape', \"" + j.id + '")'));
});

test('HSTS only over HTTPS', async () => {
  assert.strictEqual((await fetch(base + '/')).headers.get('strict-transport-security'), null);
  assert.match((await fetch(base + '/', { headers: { 'X-Forwarded-Proto': 'https' } })).headers.get('strict-transport-security'), /max-age=/);
});

// ---------------------------------------------------------------------------
// Self-hosted pages, CSP, robustness
// ---------------------------------------------------------------------------
test('no page loads anything from another site', () => {
  const dir = path.join(__dirname, '..', 'sonic_suite');
  for (const f of fs.readdirSync(dir).filter(f => /\.(html|js)$/.test(f))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/(src|href)=["']https?:\/\/|@import url\(['"]?https?:|cdn\.|fonts\.g/.test(src), f + ' points at another site');
  }
});

test('synth pages get a strict CSP; MediaPipe pages also allow WebAssembly on iOS 15', async () => {
  const r = await fetch(base + '/tr808_workstation_synth.html?from=card');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';/);
  assert.match(csp, /connect-src 'self'/);
  assert.ok(!/unsafe-eval'[^;]*unsafe-eval|'unsafe-eval';/.test(csp.replace("'wasm-unsafe-eval'", '')), 'no unsafe-eval');
  const mp = (await fetch(base + '/air_drum_kit_synth.html')).headers.get('content-security-policy');
  assert.match(mp, /'wasm-unsafe-eval' 'unsafe-eval'/);
  const font = await fetch(base + '/vendor/fonts/inter-latin-400-normal.woff2');
  assert.strictEqual(font.status, 200);
  assert.strictEqual(font.headers.get('content-type'), 'font/woff2');
  assert.match(font.headers.get('cache-control'), /max-age=604800/);
  assert.strictEqual((await fetch(base + '/synth_suite_architecture.md')).status, 404);
});

test('one IPv6 /64 counts as one device for limits', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await api('/api/redeem', { code: 'QQQQ-QQQ' + (i % 10) }, { 'Fly-Client-IP': '2001:db8:aa:bb::' + (i + 1).toString(16) });
  assert.strictEqual(last.status, 429);
  assert.strictEqual((await api('/api/redeem', { code: 'QQQQ-QQQQ' }, { 'Fly-Client-IP': '2001:db8:aa:bc::1' })).status, 404, 'the next /64 is separate');
});

test('X-Forwarded-Host cannot change the links the server hands out', async () => {
  const j = await (await post(linkTape, { headers: { 'X-Forwarded-Host': 'evil.example' } })).json();
  assert.ok(j.url.startsWith(base + '/t/'), j.url);
});

test('a layer file vanishing mid-request does not crash the server', async () => {
  const fd = new FormData();
  fd.append('manifest', JSON.stringify({ kind: 'tape', synth: 'handpan_steel_drum_synth.html' }));
  fd.append('layer0', new Blob([new Uint8Array(100)], { type: 'audio/wav' }), '0.wav');
  const j = await (await fetch(base + '/api/tapes', { method: 'POST', headers: { Origin: base, 'Fly-Client-IP': freshIp(), Authorization: 'Bearer ' + freshToken() }, body: fd })).json();
  fs.rmSync(path.join(DATA, 'tapes', j.id.slice(0, 2), j.id, 'layers', '0'));
  await fetch(base + '/api/tapes/' + j.id + '/layers/0').then(r => r.arrayBuffer()).catch(() => null);
  assert.strictEqual((await fetch(base + '/healthz')).status, 200, 'still up');
});

test('leaderboard: needs a card, counts per level, ranks by questions answered', async () => {
  const S = (method, body, token, p = '/api/scores', extra) => fetch(base + p, { method, headers: Object.assign({ 'Content-Type': 'application/json', Origin: base }, token ? { Authorization: 'Bearer ' + token } : {}, extra || {}), body: body && JSON.stringify(body) });
  const a = freshToken(), b = freshToken();
  assert.strictEqual((await S('GET')).status, 401);
  assert.strictEqual((await S('POST', { name: 'Ana', level: 1, fielded: 5, right: 5 })).status, 401);
  assert.strictEqual((await S('POST', { name: 'Ana', level: 1, fielded: 5, right: 5 }, a, '/api/scores', { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await S('POST', { name: 'Ana', level: 1, fielded: 10, right: 9 }, a)).status, 200);
  assert.strictEqual((await S('POST', { name: 'Zoë 2', level: 1, fielded: 30, right: 3 }, b)).status, 200);
  const g = await (await S('GET', null, a)).json();
  assert.deepStrictEqual(g.levels[1].map(x => [x.rank, x.name, x.fielded, x.right, !!x.you]), [[1, 'Zoë 2', 30, 3, false], [2, 'Ana', 10, 9, true]]);
  assert.deepStrictEqual(g.levels[2], []);
  assert.ok(!JSON.stringify(g).includes('device') && !JSON.stringify(g).includes('#'), 'no card or device ids');
  // the first post may cover several levels, but a phone can't pour in more than 200 at once
  assert.strictEqual((await (await S('POST', { name: 'Ana', level: 2, fielded: 60, right: 50 }, a)).json()).accepted, 60);
  assert.strictEqual((await (await S('POST', { name: 'Ana', level: 3, fielded: 200, right: 200 }, a)).json()).accepted, 130);
  // and neither does a new name on the same phone
  assert.strictEqual((await (await S('POST', { name: 'Ana Two', level: 1, fielded: 200, right: 200 }, a)).json()).accepted, 0);
  for (const bad of [{ name: '<b>x</b>' }, { name: '' }, { name: 'x'.repeat(15) }, { level: 5 }, { level: '1' }, { fielded: 201 }, { fielded: -1 }, { right: 6 }, { fielded: 1.5 }])
    assert.strictEqual((await S('POST', Object.assign({ name: 'Ana', level: 1, fielded: 5, right: 5 }, bad), a)).status, 400, JSON.stringify(bad));
  assert.strictEqual((await S('POST', { name: 'aNa', level: 1, fielded: 1, right: 1 }, b)).status, 409, 'name is taken');
  assert.strictEqual((await S('POST', { from: 'Zoë 2', to: 'ana' }, b, '/api/scores/rename')).status, 409);
  assert.strictEqual((await S('POST', { from: 'Zoë 2', to: 'Zed' }, b, '/api/scores/rename')).status, 200);
  assert.strictEqual((await S('DELETE', { name: 'Ana' }, b)).status, 404, 'cannot remove someone else');
  // saved to disk, and the admin can take a name down
  const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'scores.json'), 'utf8'));
  assert.deepStrictEqual(disk.entries.map(e => e.name), ['Ana', 'Zed', 'Ana Two']);
  assert.strictEqual((await fetch(base + '/api/admin/scores')).status, 401);
  const list = (await (await fetch(base + '/api/admin/scores', { headers: ADMIN })).json()).entries;
  assert.strictEqual((await fetch(base + '/api/admin/scores/' + list.find(e => e.name === 'Zed').id, { method: 'DELETE', headers: ADMIN })).status, 200);
  assert.strictEqual((await S('DELETE', { name: 'Ana' }, a)).status, 200);
  assert.deepStrictEqual((await (await S('GET', null, a)).json()).levels[1], []);
});

test('leaderboard: a tape sent with initials counts once, and carries them', async () => {
  const a = freshToken();
  const send = (body, t) => fetch(base + '/api/tapes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', Origin: base }, { Authorization: 'Bearer ' + t }), body: JSON.stringify(body) });
  const tape = noteTape(), two = noteTape(); two.tape.bpm = 90;
  const first = await send(Object.assign({ by: 'TPX' }, tape), a); assert.strictEqual(first.status, 201);
  assert.strictEqual((await (await fetch(base + '/api/tapes/' + (await first.json()).id)).json()).by, 'TPX');
  await send(Object.assign({ by: 'TPX' }, tape), a); await send(Object.assign({ by: 'TPX' }, two), a); await send(two, a);
  for (const by of ['KKK', 'abc', 'ABCD', 7]) assert.strictEqual((await send(Object.assign({ by }, tape), a)).status, 400, String(by));
  const rows = (await (await fetch(base + '/api/scores', { headers: { Authorization: 'Bearer ' + a } })).json()).tapes.filter(x => x.name === 'TPX');
  assert.deepStrictEqual(rows.map(x => [x.tapes, x.you]), [[2, true]]);
});

test('leaderboard: the same initials on two phones are one person', async () => {
  const S = async (method, body, token, p = '/api/scores') => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Origin: base, Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) }); return { status: r.status, j: await r.json() }; };
  const a = freshToken(), b = freshToken(), row = async (t) => (await S('GET', null, t)).j.levels[4].map(x => [x.name, x.fielded, !!x.you]);
  assert.strictEqual((await S('POST', { name: 'JB', level: 4, fielded: 9, right: 5 }, a)).status, 200);
  assert.strictEqual((await S('POST', { name: 'JB', level: 4, fielded: 4, right: 4 }, b)).status, 200);
  assert.strictEqual((await S('POST', { name: 'JB', level: 4, fielded: 1, right: 1 }, b)).j.fielded, 5);
  assert.deepStrictEqual(await row(b), [['JB', 14, true]]); assert.deepStrictEqual(await row(a), [['JB', 14, true]]);
  assert.strictEqual((await S('POST', { from: 'JB', to: 'JBX' }, b, '/api/scores/rename')).status, 200);
  assert.strictEqual((await S('POST', { from: 'JBX', to: 'JB' }, b, '/api/scores/rename')).status, 200, 'changing to initials someone else has');
  assert.deepStrictEqual(await row(b), [['JB', 14, true]]);
  assert.strictEqual((await S('POST', { name: 'QQ', level: 4, fielded: 1, right: 1 }, b)).status, 200);
  assert.strictEqual((await S('POST', { from: 'QQ', to: 'JB' }, b, '/api/scores/rename')).status, 409, 'one row per phone for the same initials');
  assert.strictEqual((await S('POST', { name: 'FUK', level: 4, fielded: 1, right: 1 }, b)).status, 400);
  assert.strictEqual((await S('POST', { from: 'QQ', to: 'KKK' }, b, '/api/scores/rename')).status, 400);
  assert.strictEqual((await S('DELETE', { name: 'JB' }, a)).status, 200);
  assert.deepStrictEqual(await row(a), [['JB', 5, false], ['QQ', 1, false]], 'only what this phone scored goes');
});

// Keep this last: it empties the disk of tapes.
test('low disk: the least recently opened tapes make room, and uploads never stay blocked', async () => {
  const mk = async (daysAgo) => {
    const j = await (await post(linkTape)).json();
    const f = path.join(DATA, 'tapes', j.id.slice(0, 2), j.id, 'meta.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8')); m.lastOpened = Date.now() - daysAgo * 86400e3; fs.writeFileSync(f, JSON.stringify(m));
    return j.id;
  };
  const a = await mk(20), b = await mk(19), c = await mk(0);
  const count = () => fs.readdirSync(path.join(DATA, 'tapes')).reduce((n, s) => n + fs.readdirSync(path.join(DATA, 'tapes', s)).length, 0);
  const goal = count() - 2;   // the "disk" has room once two tapes are gone
  _setFreeBytes(async () => (count() <= goal ? 1e12 : 0));
  const r = await post(linkTape);
  assert.strictEqual(r.status, 201, 'the upload went through after making room');
  for (const [id, want] of [[a, 404], [b, 404], [c, 200]]) assert.strictEqual((await fetch(base + '/api/tapes/' + id)).status, want, id);

  _setFreeBytes(async () => 0);   // a disk that is full whatever we remove
  assert.strictEqual((await post(linkTape)).status, 507);
  _setFreeBytes(async () => 1e12);
  assert.strictEqual((await post(linkTape)).status, 201);
});

test('Pass the Loop: bars stay hidden until the last one, turns alternate, finished bars count', async () => {
  const S = async (m, p, body, token) => { const r = await fetch(base + p, { method: m, headers: Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp() }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json() }; };
  const a = freshToken(), b = freshToken(), bar = (name, v = 0) => ({ name, voice: v, ev: [0, 3, 4, 5, 13, 7] });
  const start = { len: 4, bpm: 100, key: 0, scale: 'pent', bar: bar('AA', 2) };
  assert.strictEqual((await S('POST', '/api/chains', start)).status, 401, 'a card is needed');
  for (const bad of [{ len: 5 }, { bpm: 9 }, { scale: '<b>' }, { bar: bar('Ana Smith') }, { bar: bar('KKK') }, { bar: { name: 'AA', voice: 0, ev: [16, 0] } }, { bar: { name: 'AA', voice: 0, ev: [] } }]) assert.strictEqual((await S('POST', '/api/chains', Object.assign({}, start, bad), a)).status, 400, JSON.stringify(bad));
  const made = await S('POST', '/api/chains', start, a); assert.strictEqual(made.status, 201);
  const id = made.j.id, add = (n, name, t) => S('POST', `/api/chains/${id}/bars`, { n, bar: bar(name) }, t);
  assert.strictEqual(made.j.url, base + '/p/' + id);
  assert.match((await fetch(base + '/p/' + id, { redirect: 'manual' })).headers.get('location'), /pass_the_loop_synth\.html\?loop=/);
  const seen = (await S('GET', '/api/chains/' + id)).j;
  assert.deepStrictEqual([seen.count, seen.done, seen.bars, seen.tail], [1, false, undefined, { voice: 2, ev: [13, 7] }], 'only the last beat shows');
  assert.strictEqual((await add(1, 'AA', a)).j.error, 'your_turn_is_over');
  const race = await Promise.all([add(1, 'BB', b), add(1, 'CC', freshToken())]);
  assert.deepStrictEqual(race.map(x => x.status).sort(), [200, 409], 'two people cannot both write bar 2');
  assert.strictEqual((await add(2, 'AA', a)).status, 200);
  const last = await add(3, 'BB', b); assert.strictEqual(last.status, 200);
  assert.ok(last.j.done && last.j.bars.length === 4 && !JSON.stringify(last.j).includes('device'), 'everything shows, but not whose phone');
  assert.strictEqual((await add(4, 'AA', a)).j.error, 'done');
  const board = (await S('GET', '/api/scores', null, a)).j.loops;
  assert.deepStrictEqual(board.find(x => x.you), { rank: 1, name: 'AA', bars: 2, loops: 1, you: true });
  assert.strictEqual((await S('GET', '/api/chains/AAAAAAAAAAAAAAAA')).status, 404);
  const f = path.join(DATA, 'chains', id + '.json'), c = JSON.parse(fs.readFileSync(f, 'utf8')); c.touched -= 91 * 86400e3; fs.writeFileSync(f, JSON.stringify(c));
  assert.strictEqual((await S('GET', '/api/chains/' + id)).status, 404, 'gone after 90 days');
});

test('backup: holds no plain codes, and restores only onto an empty server with the same pepper', async () => {
  const minted = keys().mint('tr808-work', 1)[0].code;
  const r = await fetch(base + '/api/admin/backup', { headers: ADMIN }), text = await r.text(), b = JSON.parse(text);
  assert.ok(b.scores.entries.length && Object.keys(b.keys.codes).length && !text.includes(minted) && !text.includes(minted.replace('-', '')));
  assert.strictEqual((await fetch(base + '/api/admin/backup')).status, 401);
  const put = (x) => fetch(base + '/api/admin/backup', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, ADMIN), body: JSON.stringify(x) });
  assert.strictEqual((await (await put(b)).json()).error, 'not_empty');
  assert.strictEqual((await (await put(Object.assign({}, b, { pepper: 'other' }))).json()).error, 'pepper');
  assert.strictEqual((await put({})).status, 400);
  // The same pepper on a new, empty server: the printed code works again.
  const { spawn } = require('child_process'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonic-restore-'));
  fs.mkdirSync(path.join(dir, 'keys')); fs.copyFileSync(path.join(DATA, 'keys', 'pepper'), path.join(dir, 'keys', 'pepper'));
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: Object.assign({}, process.env, { DATA_DIR: dir, PORT: '18943' }) });
  try {
    await new Promise((ok) => child.stdout.on('data', (d) => { if (/ on :/.test(d)) ok(); }));
    const u = 'http://127.0.0.1:18943';
    const back = await fetch(u + '/api/admin/backup', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, ADMIN), body: text });
    assert.strictEqual(back.status, 200, await back.clone().text());
    const red = await fetch(u + '/api/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: u }, body: JSON.stringify({ code: minted }) });
    assert.strictEqual(red.status, 200);
  } finally { await new Promise(r => { if (child.exitCode !== null) return r(); child.removeAllListeners('exit'); child.once('exit', r); child.kill(); }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the register, prizes, tape names and locked liner notes', async () => {
  const token = freshToken(), H = (t) => ({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp(), ...(t ? { Authorization: 'Bearer ' + t } : {}) });
  const ev = async (b, t) => { const r = await fetch(base + '/api/events', { method: 'POST', headers: H(t), body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  assert.deepStrictEqual(await ev({ what: 'open', synth: 'moss_synth.html' }), [200, {}]);
  assert.strictEqual((await ev({ what: 'prize', synth: 'moss_synth.html' }))[0], 400);
  assert.strictEqual((await ev({ what: 'open', synth: '../x.html' }))[0], 400);
  assert.strictEqual((await fetch(base + '/api/events', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' })).status, 403);
  const files = fs.readdirSync(path.join(__dirname, '../sonic_suite')).filter(f => /_synth\.html$/.test(f));
  assert.deepStrictEqual((await ev({ what: 'open', synth: files[0], who: 'PRZ', opened: files.slice(0, 9).concat(files[0], 'nope_synth.html') }, token))[1], { points: 0, got: [] });
  const ten = { what: 'open', synth: files[0], who: 'PRZ', opened: files.slice(0, 10) };
  assert.deepStrictEqual((await ev(ten, token))[1], { points: 100, got: [{ points: 100, words: '10 synths opened' }] });
  assert.deepStrictEqual((await ev(ten, token))[1], { points: 100, got: [] });
  // a tape with a name, then a friend's remix of it
  const L = (n) => ({ y: 'air_harp_synth', e: [[n, 0, 1]], n: [] }), tape = (layers, name) => ({ v: 2, bpm: 90, beats: 16, name, layers });
  const up = async (b, t) => (await post(Object.assign({ kind: 'notes', synth: 'air_harp_synth.html' }, b), { token: t })).json();
  const a = await up({ by: 'PRZ', tape: tape([L(1)], ' Rainy\n <b>bus ' + 'x'.repeat(60)) }, token);
  assert.deepStrictEqual(a.prizes, { points: 200, got: [{ points: 100, words: 'First share' }] });
  const got = await (await fetch(base + '/api/tapes/' + a.id)).json(); assert.strictEqual(got.tape.name, 'Rainy b bus ' + 'x'.repeat(18));
  assert.match(await (await fetch(base + '/t/' + a.id)).text(), /og:title" content="Rainy b bus x+, a tape by PRZ"/);
  const t2 = freshToken();
  assert.deepStrictEqual((await up({ by: 'REM', from: a.id, tape: tape([L(1)]) }, t2)).prizes.got.map(x => x.words), ['First share']);   // nothing added
  assert.deepStrictEqual((await up({ by: 'REM', from: a.id, tape: tape([L(9)]) }, t2)).prizes.got, []);   // nothing of theirs left
  assert.deepStrictEqual((await up({ by: 'REM', from: a.id, tape: tape([L(1), L(2)]) }, t2)).prizes, { points: 200, got: [{ points: 100, words: 'First remix' }] });
  assert.deepStrictEqual((await up({ by: 'PRZ', from: a.id, tape: tape([L(1), L(3)]) }, token)).prizes.got, []);   // your own tape
  const board = (await (await fetch(base + '/api/scores', { headers: H(token) })).json()).points;
  assert.deepStrictEqual(board.filter(x => /PRZ|REM/.test(x.name)).map(x => [x.name, x.points, !!x.you]).sort(), [['PRZ', 200, true], ['REM', 200, false]]);
  // saving tapes: 10 points each, 20 a day, and the same one once
  const save = async (key, w = 'SAV', t = token) => (await fetch(base + '/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp(), Authorization: 'Bearer ' + t }, body: JSON.stringify({ what: 'save', synth: 'moss_synth.html', who: w, key }) })).json();
  assert.deepStrictEqual(await save('tape1'), { points: 10, got: [{ points: 10, words: 'Tape saved' }] }); assert.deepStrictEqual(await save('tape1'), { points: 10, got: [] });
  for (let i = 2; i < 23; i++) await save('tape' + i);
  assert.strictEqual((await save('tape50')).points, 200); assert.strictEqual((await save('<bad>')).points, 200);
  // the same person on another machine: the points add up, but first prizes, the 20 a day and the same tape count once
  assert.deepStrictEqual(await save('tape51', 'SAV', t2), { points: 200, got: [] });
  assert.deepStrictEqual(await save('tape9', 'TWO'), { points: 10, got: [{ points: 10, words: 'Tape saved' }] }); assert.strictEqual((await save('tape9', 'TWO', t2)).points, 10); assert.strictEqual((await save('tapeB', 'TWO', t2)).points, 20);
  const t3 = freshToken(), again = await up({ by: 'PRZ', tape: tape([L(1)], ' Rainy\n <b>bus ' + 'x'.repeat(60)) }, t3); assert.deepStrictEqual(again.prizes, { points: 200, got: [] });
  assert.deepStrictEqual((await ev(ten, t3))[1], { points: 200, got: [] });
  const both = await (await fetch(base + '/api/scores', { headers: H(t3) })).json(); assert.deepStrictEqual(both.points.filter(x => /PRZ|TWO/.test(x.name)).map(x => [x.name, x.points, !!x.you]), [['PRZ', 200, true], ['TWO', 20, false]]);
  assert.deepStrictEqual(both.tapes.filter(x => x.name === 'PRZ').length, 1);
  // the register
  assert.strictEqual((await fetch(base + '/api/admin/events')).status, 401);
  const reg = await (await fetch(base + '/api/admin/events?who=PRZ', { headers: ADMIN })).json();
  assert.ok(reg.counts.open >= 4 && reg.events.some(e => e.what === 'tape' && /^Rainy/.test(e.name)) && reg.events.some(e => e.what === 'prize') && reg.events.every(e => e.who === 'PRZ'));
  // liner notes
  const js = async () => (await fetch(base + '/liner-notes.js')).text(), lock = (b) => fetch(base + '/api/admin/notes', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, ADMIN), body: JSON.stringify(b) });
  const whole = await js(); assert.match(whole, /made the TR-808/); assert.doesNotMatch(whole, /"locked"/);
  assert.strictEqual((await lock({ cards: [1, 2], who: ['prz'] })).status, 200); assert.strictEqual((await lock({ cards: [999] })).status, 400); assert.strictEqual((await lock({ cards: [1], who: ['TOOLONG'] })).status, 400);
  const cut = await js(); assert.doesNotMatch(cut, /made the TR-808/); assert.strictEqual(cut.match(/"locked":true/g).length, 2);
  const notes = async (w) => (await (await fetch(base + '/api/notes?who=' + w)).json()).notes.map(x => x.n);
  assert.deepStrictEqual([await notes('PRZ'), await notes('REM'), await notes('')], [[1, 2], [], []]);
  await lock({ cards: 'all' }); assert.strictEqual((await js()).match(/"locked":true/g).length, 69); await lock({ cards: 'all', locked: false }); assert.strictEqual(await js(), whole);
});

test('a tape’s travels: who started it, who changed it, who sent it on', async () => {
  const L = (y, n) => ({ y, e: [[n, 0, 1]], n: [] }), H = () => ({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp() });
  const up = async (by, from, layers, name) => (await post({ kind: 'notes', synth: 'moss_synth.html', by, from, tape: { v: 2, bpm: 90, beats: 16, name, layers } }, { token: freshToken() })).json();
  const trip = async (id) => { const r = await fetch(base + '/api/tapes/' + id + '/travels', { headers: H() }); return r.status === 200 ? r.json() : r.status; };
  const a = L('moss_synth', 1), b = L('air_harp_synth', 2), c = L('blip_synth', 3);
  const one = await up('AAA', undefined, [a], 'Bus'), two = await up('BBB', one.id, [a, b, b], 'Bus'), three = await up('CCC', two.id, [b, b, c]), other = await up('DDD', one.id, [a]);
  const t = await trip(two.id);
  assert.deepStrictEqual(t.steps.map(s => [s.by, s.layers, s.add, s.chg]), [['AAA', 1, ['moss_synth'], undefined], ['BBB', 3, ['air_harp_synth', 'air_harp_synth'], 1], ['CCC', 3, ['blip_synth'], 1]]);
  assert.deepStrictEqual(Object.keys(t), ['steps']);   // nobody is noted for only opening it
  assert.strictEqual((await trip(one.id)).steps.length, 4);   // both branches
  for (const x of [one, two, three, other]) assert.ok(!JSON.stringify(await trip(three.id)).includes(x.id));   // no ids get out
  await fetch(base + '/api/tapes/' + one.id, { method: 'DELETE', headers: { Origin: base, Authorization: 'Bearer ' + one.deleteToken } });
  assert.deepStrictEqual((await trip(three.id)).steps.map(s => s.by), ['AAA', 'BBB', 'CCC']);   // the trail outlives the first link
  assert.strictEqual(await trip(one.id), 404); assert.strictEqual(await trip('xx'), 404);
});

test('a mix: kept, noted in the travels, and junk is turned away', async () => {
  const L = (x) => ({ y: 'moss_synth', e: [[1, 0, 1]], n: [], x }), up = (by, from, layers, mix) => post({ kind: 'notes', synth: 'moss_synth.html', by, from, tape: { v: 2, bpm: 90, beats: 16, layers, mix } }, { token: freshToken() });
  const one = await (await up('AAA', undefined, [L()])).json(), two = await (await up('BBB', one.id, [L({ lv: -6, p: [-1, 0], k: [[4, 0, 1, 0, 1]], mv: { b: 4, m: 1, q: [0, 0, 1, 0] } })], { rk: 1 })).json();
  const got = await (await fetch(base + '/api/tapes/' + two.id)).json(); assert.deepStrictEqual([got.tape.layers[0].x.p, got.tape.mix], [[-1, 0], { rk: 1 }]);
  const steps = (await (await fetch(base + '/api/tapes/' + two.id + '/travels', { headers: { Origin: base, 'Fly-Client-IP': freshIp() } })).json()).steps; assert.deepStrictEqual(steps.map(s => [s.by, s.add, s.mix]), [['AAA', ['moss_synth'], undefined], ['BBB', [], 1]]);
  for (const [x, m] of [[{ lv: 'loud' }], [[]], ['x'], [{ k: Array(9).fill([1, 0, 0, 0, 0]) }], [{ mv: { q: Array(65).fill(0) } }], [undefined, { rk: 'big' }], [undefined, { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1 }]]) assert.strictEqual((await up('CCC', undefined, [L(x)], m)).status, 400);
});

test('My tapes: the server keeps a copy, two phones share it, nobody loses work', async () => {
  const T = (id, rev, name, n) => ({ id, rev, made: 1e12, at: 1e12, from: '', by: '', junk: 'x', tape: { v: 2, bpm: 90, beats: 16, name, layers: [{ y: 'moss_synth', e: [[n || 1, 0, 1]], n: [] }] } });
  const call = async (path, body, cookie, more) => { const r = await fetch(base + '/api/shelf' + path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp() }, cookie ? { Cookie: cookie } : {}, more), body: JSON.stringify(body) }); return { status: r.status, set: r.headers.get('set-cookie') || '', j: await r.json() }; };
  const put = (r, ...b) => ({ base: b, r });
  let r = await call('', { have: {}, put: [], gone: {} }); assert.deepStrictEqual([r.j, r.set], [{ none: true }, '']);   // nothing to keep, no list
  r = await call('', { have: { a1: null }, put: [put(T('a1', 'r1', 'Bus'))] }); const A = r.set.split(';')[0];
  assert.deepStrictEqual([r.j.saved, r.j.fresh, r.j.phones], [['a1'], true, 1]); assert.match(r.set, /HttpOnly; SameSite=Strict/); assert.match(r.set, /Max-Age=32140800/);
  assert.match((await call('', { have: {} }, A, { 'X-Forwarded-Proto': 'https' })).set, /Secure/);
  r = await call('', { have: {}, put: [] }, A); assert.strictEqual(r.j.tapes[0].tape.name, 'Bus'); assert.ok(!('junk' in r.j.tapes[0]));   // the phone forgot, and gets it back
  assert.strictEqual((await call('/move', {})).status, 404);
  const { code } = (await call('/move', {}, A)).j, both = await Promise.all([call('/join', { code }), call('/join', { code })]);   // only one of them wins
  assert.deepStrictEqual(both.map(x => x.status).sort(), [200, 404]); const B = both.find(x => x.status === 200).set.split(';')[0]; assert.notStrictEqual(A, B);
  r = await call('', { have: {} }, B); assert.deepStrictEqual([r.j.tapes.length, r.j.phones], [1, 2]);
  r = await call('', { have: { a1: null }, put: [put(T('a1', 'r2', 'Bus', 2), 'r1')] }, A); assert.deepStrictEqual(r.j.saved, ['a1']);
  r = await call('', { have: { a1: null }, put: [put(T('a1', 'r3', 'Bus', 3), 'r1')] }, B); assert.deepStrictEqual([r.j.saved, r.j.clash[0].rev], [[], 'r2']);   // changed on both
  r = await call('', { have: { a1: null }, put: [put(T('a1', 'r4', 'Bus', 4), 'r1', 'r2')] }, A); assert.deepStrictEqual(r.j.saved, ['a1']);   // the answer to r2 got lost on the way
  r = await call('', { have: {}, gone: { a1: ['r2'] } }, B); assert.deepStrictEqual([r.j.removed, r.j.tapes[0].rev], [[], 'r4']);   // deleted there, changed here since: it stays
  r = await call('', { have: {}, gone: { a1: ['r4'] } }, B); assert.deepStrictEqual(r.j.removed, ['a1']);
  r = await call('', { have: { a1: 'r4', zz: 'q' } }, A); assert.deepStrictEqual([r.j.gone, r.j.want], [['a1'], ['zz']]);
  r = await call('', { have: { a1: null }, put: [put(T('a1', 'r4', 'Bus', 4))] }, A); assert.deepStrictEqual(r.j.saved, ['a1']);   // Undo
  const bad = [Object.assign(T('b1', 'r', 'x'), { tape: { v: 2 } }), T('../b', 'r', 'x'), T('b2', 'r', 'x'.repeat(9), 'y'.repeat(300000)), null];
  r = await call('', { have: {}, put: bad.map(x => put(x)) }, A); assert.deepStrictEqual([r.j.saved, r.j.no.sort()], [[], ['b1', 'b2']]);
  r = await call('', { have: {}, put: Array.from({ length: 130 }, (_, i) => put(T('m' + i, 'r', 'M'))) }, A); assert.strictEqual(r.j.saved.length, 119);
  assert.strictEqual((await call('', { have: {} }, A, { Origin: 'https://evil.example' })).status, 403);
  assert.deepStrictEqual((await call('', { have: {} }, 'sonic_tapes=' + 'x'.repeat(32))).j, { none: true });
  assert.ok(!fs.readdirSync(path.join(DATA, 'shelves', 'phones')).some(f => f.includes(A.split('=')[1])));   // only a hash of the cookie is stored
  const age = (days) => { for (const s of fs.readdirSync(path.join(DATA, 'shelves', 'lists'))) { const f = path.join(DATA, 'shelves', 'lists', s, 'shelf.json'), L = JSON.parse(fs.readFileSync(f)); L.seen = Date.now() - days * 86400e3; fs.writeFileSync(f, JSON.stringify(L)); } };
  age(371); await sweep(); assert.strictEqual((await call('', { have: {} }, A)).j.tapes.length, 120);
  age(373); await sweep(); assert.deepStrictEqual((await call('', { have: {} }, A)).j, { none: true }); assert.deepStrictEqual([fs.readdirSync(path.join(DATA, 'shelves', 'lists')), fs.readdirSync(path.join(DATA, 'shelves', 'phones'))], [[], []]);
});

test('two phones: a room, two seats, messages, the time', async () => {
  const H = (more) => Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp() }, more || {}), A = 'a'.repeat(16), B = 'b'.repeat(16);
  const { id } = await (await fetch(base + '/api/duo', { method: 'POST', headers: H() })).json(); assert.match(id, /^[A-Za-z0-9_-]{16}$/);
  const say = (b, more) => fetch(base + '/api/duo/' + id, { method: 'POST', headers: H(more), body: JSON.stringify(b) });
  const line = async (me) => {
    const stop = new AbortController(), r = await fetch(base + '/api/duo/' + id + '/live?me=' + me, { signal: stop.signal }); if (r.status !== 200) { const j = await r.json(); return { status: r.status, error: j.error }; }
    const rd = r.body.getReader(), got = []; let buf = '';
    return { status: 200, stop: () => stop.abort(), next: async () => { while (!got.length) { buf += Buffer.from((await rd.read()).value).toString(); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const s = buf.slice(0, i); buf = buf.slice(i + 2); if (s.startsWith('data: ')) got.push(JSON.parse(s.slice(6))); } } return got.shift(); } };
  };
  assert.strictEqual((await say({ me: A })).status, 403);   // not in the room yet
  const a = await line(A); assert.deepStrictEqual(await a.next(), { seat: 0, here: 1 });
  const b = await line(B); assert.deepStrictEqual(await b.next(), { seat: 1, here: 2 }); assert.deepStrictEqual(await a.next(), { here: 2 });
  assert.strictEqual((await line('c'.repeat(16))).error, 'full'); assert.strictEqual((await line('x')).error, 'bad_key');
  const t = (await (await say({ me: A, m: { hi: 1 } })).json()).t; assert.ok(Math.abs(t - Date.now()) < 1000); assert.deepStrictEqual(await b.next(), { m: { hi: 1 }, seat: 0 });
  await say({ me: B }); await say({ me: B, m: 2 }); assert.deepStrictEqual(await a.next(), { m: 2, seat: 1 });   // asking the time sends nothing on
  assert.strictEqual((await say({ me: A, m: 'x'.repeat(3000) })).status, 403); assert.strictEqual((await say({ me: A }, { Origin: 'https://evil.example' })).status, 403);
  b.stop(); assert.deepStrictEqual(await a.next(), { here: 1 }); const b2 = await line(B); assert.strictEqual((await b2.next()).seat, 1); a.stop(); b2.stop();
  assert.strictEqual((await fetch(base + '/api/duo/' + 'z'.repeat(16) + '/live?me=' + A)).status, 404);
});

test('Band Room: four seats, a code, what is kept, the leader, leaving, opening again', async () => {
  const H = (more) => Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': freshIp() }, more || {}), K = (c) => c.repeat(16), post = (p, b, more) => fetch(base + '/api/band' + p, { method: 'POST', headers: H(more), body: JSON.stringify(b) });
  const { id, code } = await (await post('', {})).json(); assert.match(id, /^[A-Za-z0-9_-]{16}$/); assert.match(code, /^[A-HJ-NP-Z]{5}$/);
  assert.deepStrictEqual(await (await fetch(base + '/api/band/code/' + code.toLowerCase(), { headers: H() })).json(), { id });
  const ip = { 'Fly-Client-IP': freshIp() }; let last; for (let i = 0; i < 21; i++) last = await fetch(base + '/api/band/code/IIIII', { headers: H(ip) }); assert.strictEqual(last.status, 429);   // nobody can try them all
  const line = async (me, n, room) => {
    const stop = new AbortController(), r = await fetch(base + '/api/band/' + (room || id) + '/live?me=' + me + '&n=' + (n || ''), { signal: stop.signal }); if (r.status !== 200) return { error: (await r.json()).error };
    const rd = r.body.getReader(), got = []; let buf = ''; return { stop: () => stop.abort(), next: async () => { while (!got.length) { const x = await rd.read(); if (x.done) return 'closed'; buf += Buffer.from(x.value).toString(); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const s = buf.slice(0, i); buf = buf.slice(i + 2); if (s.startsWith('data: ')) got.push(JSON.parse(s.slice(6))); } } return got.shift(); } };
  };
  const A = K('a'), B = K('b'), C = K('c'), a = await line(A, 'bg'); assert.deepStrictEqual([await a.next(), await a.next()], [{ seat: 0, code, set: null, last: [null, null, null, null] }, { here: [[0, 'BG', 1]] }]);
  const t = (await (await post('/' + id, { me: A, set: { bpm: 90 }, last: ['beat'] })).json()).t; assert.ok(Math.abs(t - Date.now()) < 1000);
  const b = await line(B, 'j<o>'); assert.deepStrictEqual(await b.next(), { seat: 1, code, set: { bpm: 90 }, last: [['beat'], null, null, null] }); assert.deepStrictEqual(await b.next(), { here: [[0, 'BG', 1], [1, 'JO', 1]] }); assert.deepStrictEqual(await a.next(), { here: [[0, 'BG', 1], [1, 'JO', 1]] });
  await post('/' + id, { me: B, m: 7 }); assert.deepStrictEqual(await a.next(), { m: 7, seat: 1 }); await post('/' + id, { me: B });   // asking the time sends nothing on
  assert.strictEqual((await (await post('/' + id, { me: B, set: { bpm: 200 } })).json()).error, 'not_leader'); assert.strictEqual((await (await post('/' + id, { me: B, out: 0 })).json()).error, 'not_leader');
  assert.strictEqual((await post('/' + id, { me: C, m: 1 })).status, 403); assert.strictEqual((await post('/' + id, { me: A, m: 1 }, { Origin: 'https://evil.example' })).status, 403); assert.strictEqual((await post('/' + id, { me: A, m: 'x'.repeat(41000) })).status, 403);
  await post('/' + id, { me: B, last: ['bass'] }); assert.deepStrictEqual(await a.next(), { last: ['bass'], seat: 1 });
  const voice = 'v'.repeat(160000); assert.strictEqual((await post('/' + id, { me: B, talk: voice })).status, 403); assert.strictEqual((await post('/' + id + '?talk', { me: B, talk: voice })).status, 200); assert.deepStrictEqual(await a.next(), { talk: voice, seat: 1 });   // big ones only with ?talk
  let busy; for (let i = 0; i < 12; i++) busy = await post('/' + id + '?talk', { me: B, talk: i }); assert.strictEqual(busy.status, 429); for (let i = 0; i < 11; i++) assert.deepStrictEqual(await a.next(), { talk: i, seat: 1 });
  a.stop(); assert.deepStrictEqual(await b.next(), { here: [[0, 'BG', 0], [1, 'JO', 1]] }); assert.strictEqual((await post('/' + id, { me: B, set: { bpm: 80 } })).status, 200);   // JO leads while BG is away
  const a2 = await line(A, 'BG'); assert.deepStrictEqual(await a2.next(), { seat: 0, code, set: { bpm: 80 }, last: [['beat'], ['bass'], null, null] }); await a2.next(); await b.next();
  const c = await line(C, 'AL'), d = await line(K('d')); assert.strictEqual((await c.next()).seat, 2); assert.strictEqual((await d.next()).seat, 3); assert.strictEqual((await line(K('e'))).error, 'full'); assert.strictEqual((await line('x')).error, 'bad_key');
  await post('/' + id, { me: A, out: 2 }); let x; do x = await c.next(); while (!x.out); assert.strictEqual(await c.next(), 'closed'); assert.strictEqual((await line(C)).error, 'out'); assert.strictEqual((await line(K('e'))).error, 'shut');   // a room somebody was taken out of stays shut
  await post('/' + id, { me: K('d'), bye: true }); await post('/' + id, { me: A, bye: true }); await post('/' + id, { me: B, bye: true }); assert.strictEqual((await line(A)).error, 'not_found'); assert.strictEqual((await fetch(base + '/api/band/code/' + code, { headers: H() })).status, 404);
  assert.deepStrictEqual(await (await post('', { id, code })).json(), { id, code }); assert.deepStrictEqual(await (await post('', { id, code: 'AAAAA' })).json(), { id, code }); const off = new AbortController(), d2 = await fetch(base + '/api/band/' + id + '/live?me=' + B + '&s=1', { signal: off.signal }); assert.match(Buffer.from((await d2.body.getReader().read()).value).toString(), /"seat":1,/); off.abort();   // after a restart, whoever is first opens it again
});

test('every morning at 10: what was used enough, what happened, what is new', async () => {
  const { createMorning } = require('./morning.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonic-morn-')), ten = Date.UTC(2026, 11, 27, 16), H = 3600e3;
  let now = ten - H, log = [], news = [{ title: 'A' }, { title: 'B', from: '2026-12-29' }], shut = new Set(); const ev = (what, synth, at, who) => log.push({ what, synth, at, who }), all = [[1, 'tr808_workstation_synth.html'], [8, 'cellular_groovebox_synth.html'], [2, 'air_harp_synth.html'], [54, 'wave_bench_synth.html'], [55, 'blip_synth.html']].map(([n, file]) => ({ n, file, name: 'S' + n }));
  const make = () => createMorning({ dataDir: dir, now: () => now, writeJsonAtomic: async (f, x) => fs.writeFileSync(f, JSON.stringify(x)), register: { read: async () => ({ events: log }), canRead: (n) => !shut.has(n) }, synths: () => all, board: () => [{ rank: 1, name: 'AAA', points: 10 }], news: () => news });
  let m = make();
  for (let i = 0; i < 9; i++) ev('record', 'air_harp_synth.html', ten - 50 * H, 'AAA');
  for (let i = 0; i < 4; i++) ev('tape', 'wave_bench_synth.html', ten - 2 * H, 'BBB');
  ev('setup', 'wave_bench_synth.html', ten - H, 'BBB'); ev('record', 'air_harp_synth.html', ten + 1, 'AAA'); ev('open', 'blip_synth.html', ten - H);
  assert.deepStrictEqual(await m.today(true), { open: { 'tr808_workstation_synth.html': 1, 'cellular_groovebox_synth.html': 8 }, today: null });   // not 10 yet
  now = ten + 5 * H; const [a] = await Promise.all([m.today(true), m.today(true), m.feed()]);   // nobody came until 3
  assert.deepStrictEqual(a.today.unlocked.map(x => [x.n, x.why]), [[1, ''], [8, ''], [54, '5 shares']]); assert.strictEqual(a.open['wave_bench_synth.html'], 54); assert.ok(!a.open['air_harp_synth.html']);   // the tenth one was after 10
  assert.deepStrictEqual([a.today.did.shares, a.today.did.recordings, a.today.news, a.today.top.name, a.today.board.length], [5, 0, [news[0]], 'S55', 1]); assert.ok(!('people' in a.today)); assert.ok(!(await m.today(false)).today.board);
  let f = await m.feed(); assert.strictEqual(f.days.length, 1); assert.deepStrictEqual(f.days[0].people, { BBB: { shares: 5 } }); assert.deepStrictEqual([f.close[0].name, f.close[0].recordings, f.now.did.recordings, f.next], ['S2', 10, 1, ten + 24 * H]);
  m = make(); now = ten + 72 * H; shut.add(1); const b = await m.today(true);   // a restart, and two mornings nobody came
  assert.deepStrictEqual([b.today.day, b.today.unlocked.map(x => x.n), b.today.news, b.today.since], ['2026-12-30', [2], [news[1]], ten]); assert.ok(!b.open['tr808_workstation_synth.html']);   // locked on the desk
  now = ten + 96 * H; assert.strictEqual((await m.today(true)).today, null); assert.strictEqual((await m.feed()).days.length, 3);   // a quiet day
  fs.rmSync(path.join(dir, 'mornings.json')); m = make(); now = Date.UTC(2026, 11, 30, 17); await m.today(true);   // the 31st went out early
  now = Date.UTC(2026, 11, 31, 15, 29); assert.strictEqual((await m.feed()).next, Date.UTC(2026, 11, 31, 15, 30)); news.push({ title: 'C', from: '2026-12-31' });
  now += 2 * 60e3; const e = await m.today(true); assert.deepStrictEqual([e.today.day, e.today.news.map(x => x.title)], ['2026-12-31', ['C']]);
  news.push({ title: 'D' }); now = Date.UTC(2026, 11, 31, 17); const n0 = (await m.feed()).days.length; assert.strictEqual((await m.today(true)).today.day, '2026-12-31'); assert.strictEqual((await m.feed()).next, Date.UTC(2027, 0, 1, 16)); assert.strictEqual(n0, (await m.feed()).days.length);   // nothing more at 10
  now = Date.UTC(2027, 0, 1, 16, 1); assert.deepStrictEqual((await m.today(true)).today.news.map(x => x.title), ['D']);
  // dated today, and released after 10: it goes on today's, once, and the card has a new mark so it shows again
  news.push({ title: 'E', from: '2027-01-01' }, { title: 'F', from: '2027-01-02' }); now += 3600e3; for (const k of [1, 2]) { const t = (await m.today(true)).today; assert.deepStrictEqual([t.day, t.mark, t.news.map(x => x.title)], ['2027-01-01', '2027-01-01+1', ['E', 'D']]); }
  fs.rmSync(dir, { recursive: true, force: true });
  // and the real one
  const r = await fetch(base + '/api/today'), j = await r.json(); assert.strictEqual(r.status, 200); assert.strictEqual(j.open['tr808_workstation_synth.html'], 1);
  assert.strictEqual((await fetch(base + '/api/admin/feed')).status, 401); const g = await (await fetch(base + '/api/admin/feed', { headers: ADMIN })).json(); assert.ok(g.now.did.recordings >= 0 && g.open.length === 16);
});

// ---------- recordings that go with a tape ----------
const { idOf } = require('./clips.js');
function clipWav(n, k) {
  const b = Buffer.alloc(44 + n, 0xff); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(7, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(32000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = (i * k) & 255; return b;
}
const putClip = (id, b, h) => fetch(base + '/api/clips/' + id, { method: 'PUT', headers: Object.assign({ Origin: base, 'Fly-Client-IP': freshIp(), Authorization: 'Bearer ' + TOKEN }, h || {}), body: b });
const clipIs = async (id, method) => (await fetch(base + '/api/clips/' + id, { method: method || 'GET', headers: { 'Fly-Client-IP': freshIp() } })).status;

test('recordings: only real ones, and only heard through a tape', async () => {
  const b = clipWav(3200, 7), id = idOf(b), bad = Buffer.from(b); bad[20] = 1;
  assert.strictEqual(await clipIs(id, 'HEAD'), 404);
  assert.strictEqual((await putClip(id, bad)).status, 400); assert.strictEqual((await putClip(idOf(bad), bad)).status, 400); assert.strictEqual((await putClip('a'.repeat(22), b)).status, 400);
  assert.strictEqual((await putClip(id, Buffer.from('<script>alert(1)</script>'.repeat(9)))).status, 400);
  assert.strictEqual((await putClip(id, b, { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await putClip(id, b, { Authorization: '' })).status, 401);
  const big = clipWav(32000 * 13, 3), res = await putClip(idOf(big), big).then(r => r.status, () => 413); assert.strictEqual(res, 413);
  assert.strictEqual((await putClip(id, b)).status, 204); assert.strictEqual((await putClip(id, b)).status, 204);
  assert.strictEqual(await clipIs(id, 'HEAD'), 200); assert.strictEqual(await clipIs(id), 404);   // here, but no tape uses it
  const pads = '3:0:Clap:*' + id, notes = { kind: 'notes', synth: 'wave_bench_synth.html', tape: { v: 2, bpm: 100, layers: [{ y: 'wave_bench_synth', v: { pads }, e: [[0, 0]], n: [] }] } };
  const one = await (await post(notes)).json(), two = await (await post({ kind: 'link', synth: 'wave_bench_synth.html', hash: 'v=1&' + new URLSearchParams({ pads }) })).json();
  const got = await fetch(base + '/api/clips/' + id); assert.strictEqual(got.status, 200); assert.strictEqual(got.headers.get('content-type'), 'audio/wav'); assert.ok(Buffer.from(await got.arrayBuffer()).equals(b));
  const del = (t) => fetch(base + '/api/tapes/' + t.id, { method: 'DELETE', headers: { Origin: base, Authorization: 'Bearer ' + t.deleteToken, 'Fly-Client-IP': freshIp() } });
  await sweep(); assert.strictEqual(await clipIs(id), 200);
  assert.strictEqual((await del(one)).status, 204); assert.strictEqual(await clipIs(id), 200);   // the other tape still uses it
  assert.strictEqual((await del(two)).status, 204); assert.strictEqual(await clipIs(id), 404); assert.strictEqual(await clipIs(id, 'HEAD'), 404);   // gone with the last one
});

test('pages: one of each id, and nothing asked of the core that it does not have', () => {
  const dir = path.join(__dirname, '..', 'sonic_suite'), src = fs.readFileSync(path.join(dir, 'sonic-core.js'), 'utf8');
  const has = new Set([...src.matchAll(/core\.([a-zA-Z]+) = /g)].map(m => m[1]).concat(['voice', 'spec', 'dry']));
  for (const f of fs.readdirSync(dir).filter(f => /\.html$/.test(f))) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8'), ids = [...s.replace(/<script[\s\S]*?<\/script>/g, '').matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.deepStrictEqual(ids.filter((x, i) => ids.indexOf(x) !== i), [], f);
    if (s.includes('sonic-core.js')) for (const m of s.matchAll(/\bcore\.([a-zA-Z]+)\(/g)) assert.ok(has.has(m[1]), f + ' core.' + m[1]);
  }
});

test('recordings: a hidden tape hides them, an expired one takes them along, and unused ones go', async () => {
  const send = async (k) => { const b = clipWav(1600, k), id = idOf(b); await putClip(id, b); const t = await (await post({ kind: 'link', synth: 'wave_bench_synth.html', hash: 'v=1&pads=1%3A0%3AHm%3A*' + id })).json(); return { id, dir: path.join(DATA, 'tapes', fs.readdirSync(path.join(DATA, 'tapes')).find(s => fs.existsSync(path.join(DATA, 'tapes', s, t.id))), t.id, 'meta.json') }; };
  const edit = (f, o) => fs.writeFileSync(f, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(f)), o)));
  const a = await send(11), b = await send(13); edit(a.dir, { hidden: true }); assert.strictEqual(await clipIs(a.id), 404); assert.strictEqual(await clipIs(b.id), 200);
  edit(b.dir, { lastOpened: Date.now() - 91 * 86400e3 }); await sweep(); assert.strictEqual(await clipIs(b.id, 'HEAD'), 404); assert.strictEqual(await clipIs(a.id, 'HEAD'), 200);
  const w = clipWav(800, 17), id = idOf(w); await putClip(id, w); await sweep(); assert.strictEqual(await clipIs(id, 'HEAD'), 200);
  const old = new Date(Date.now() - 2 * 3600e3); fs.utimesSync(path.join(DATA, 'clips', id + '.wav'), old, old); await sweep(); assert.strictEqual(await clipIs(id, 'HEAD'), 404);
});
