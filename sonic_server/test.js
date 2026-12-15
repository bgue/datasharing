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
process.env.TTL_DAYS = '30';
process.env.TRUST_FLY_IP = '1';
const { start, sweep } = require('./server.js');

let server, base, host;
test.before(async () => {
  server = start();
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port; host = new URL(base).host;
});
test.after(() => { server.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

let ipN = 0;
const freshIp = () => '10.0.0.' + (++ipN);
const post = (body, opts = {}) => fetch(base + '/api/tapes', {
  method: 'POST',
  headers: Object.assign({ 'Content-Type': 'application/json', Origin: base, 'Fly-Client-IP': opts.ip || freshIp() }, opts.headers || {}),
  body: typeof body === 'string' || body instanceof Uint8Array || body instanceof FormData ? body : JSON.stringify(body)
});
const linkTape = { kind: 'link', synth: 'mode_garden_looper_synth.html', hash: 'v=1&key=2&bpm=90&bars=2&loop=AAE' };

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
  assert.match(land, /og:title" content="A loop from Mode Garden/);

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

test('rate limits one device to 10 uploads per 10 minutes', async () => {
  const ip = freshIp();
  for (let i = 0; i < 10; i++) assert.strictEqual((await post(linkTape, { ip })).status, 201);
  const r = await post(linkTape, { ip });
  assert.strictEqual(r.status, 429);
  assert.ok(+r.headers.get('retry-after') > 0);
  assert.strictEqual((await post(linkTape)).status, 201, 'another device is fine');
});

test('multipart tape with audio layers, served with byte ranges', async () => {
  const fd = new FormData();
  fd.append('manifest', new Blob([JSON.stringify({ kind: 'tape', synth: 'handpan_steel_drum_synth.html', bpm: 96, layers: [{ name: 'Handpan' }, { name: 'Steel' }] })], { type: 'application/json' }), 'manifest.json');
  const a0 = new Uint8Array(5000).map((_, i) => i % 251), a1 = new Uint8Array(1234).fill(7);
  fd.append('layer0', new Blob([a0], { type: 'audio/mp4' }), '0.m4a');
  fd.append('layer1', new Blob([a1], { type: 'audio/wav' }), '1.wav');
  const r = await fetch(base + '/api/tapes', { method: 'POST', headers: { Origin: base, 'Fly-Client-IP': freshIp() }, body: fd });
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
  assert.strictEqual((await fetch(base + '/api/tapes', { method: 'POST', headers: { Origin: base, 'Fly-Client-IP': freshIp() }, body: bad })).status, 415);
});

test('ids are not guessable and there is no listing', async () => {
  assert.strictEqual((await fetch(base + '/api/tapes')).status, 405);
  assert.strictEqual((await fetch(base + '/api/tapes/AAAAAAAAAAAAAAAAAAAAAA')).status, 404);
  assert.strictEqual((await fetch(base + '/api/tapes/short')).status, 404);
});

test('tapes expire 30 days after they were last opened', async () => {
  const j = await (await post(linkTape)).json();
  const metaFile = path.join(DATA, 'tapes', j.id.slice(0, 2), j.id, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  meta.lastOpened = Date.now() - 29 * 86400e3;   // opened 29 days ago: still there, and opening it renews it
  fs.writeFileSync(metaFile, JSON.stringify(meta));
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 200);
  assert.ok(JSON.parse(fs.readFileSync(metaFile, 'utf8')).lastOpened > Date.now() - 60e3, 'opening renews it');
  meta.lastOpened = Date.now() - 31 * 86400e3;
  fs.writeFileSync(metaFile, JSON.stringify(meta));
  await sweep();
  assert.ok(!fs.existsSync(path.dirname(metaFile)), 'the sweep removed it');
  assert.strictEqual((await fetch(base + '/api/tapes/' + j.id)).status, 404);
});

test('card QR links open their synth', async () => {
  const r = await fetch(base + '/c/tr808-work', { redirect: 'manual' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.get('location'), '/tr808_workstation_synth.html');
  assert.strictEqual((await fetch(base + '/c/unknown-card', { redirect: 'manual' })).headers.get('location'), '/index.html');
});
