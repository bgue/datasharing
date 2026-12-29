// Spike: does an IndexedDB outbox with idempotency keys deliver each submission exactly once in effect, through crashes?
// A tiny outbox page and a deduping HTTP service on 127.0.0.1; we cut connections, drop replies, close tabs and SIGKILL
// the Chromium that this script started (by pid, never by name). Killing a process does NOT simulate power loss.
// Run: node spikes/outbox-crash.mjs [seed]   (needs Linux, Playwright + Chromium; temp profiles go in $TMPDIR)
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
let seed = +process.argv[2] || 1;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, sleep = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now(), tmp = mkdtempSync(tmpdir() + '/outbox-');

// ---- service: one effect per key; every request is logged so we can see what dedupe absorbed
const effects = new Map(), log = [];
let down = false, dropRate = 0, delay = 0;
const api = http.createServer((q, s) => {
  s.setHeader('Access-Control-Allow-Origin', '*'); s.setHeader('Access-Control-Allow-Headers', 'content-type,idempotency-key,x-send');
  if (q.method === 'OPTIONS') return s.end();
  let body = ''; q.on('data', d => body += d); q.on('end', async () => {
    if (down) return q.socket.destroy();
    if (delay) await sleep(delay);
    const key = q.headers['idempotency-key'];
    log.push({ key, send: q.headers['x-send'] });
    if (!effects.has(key)) effects.set(key, body);          // check and record in one synchronous step
    if (rnd() < dropRate) return q.socket.destroy();        // recorded, but the reply never arrives
    s.end('{}');
  });
});

// ---- page: the outbox under test
const APP = `<!doctype html><script>
const Q = new URLSearchParams(location.search), API = Q.get('api'), DUR = Q.get('dur') || 'strict';
const ack = id => window.shown ? window.shown(id) : 0;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let dbp; const db = () => dbp ||= new Promise((ok, no) => { const r = indexedDB.open('gridlet', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('outbox', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function write(fn, onRequest) {          // resolves only on transaction complete
  const tx = (await db()).transaction('outbox', 'readwrite', { durability: DUR }), r = fn(tx.objectStore('outbox'));
  if (onRequest) r.onsuccess = () => { onRequest(); const end = Date.now() + 100;   // control only: hold the commit off
    (function spin() { if (Date.now() < end) r.source.count().onsuccess = spin; })(); };
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = () => no(tx.error); });
}
const all = async () => (await req((await db()).transaction('outbox').objectStore('outbox').getAll())).sort((a, b) => a.seq - b.seq);
let n = 0;
async function submit(id, pad = 0) {
  const e = { id, seq: Date.now() * 1000 + n++, state: 'waiting', tries: 0, pad: 'x'.repeat(pad) };
  // early=1 is the negative control: says "saved" when the request succeeds, with the commit held 100 ms behind.
  await write(s => s.add(e), Q.has('early') ? () => ack(id) : null);
  if (!Q.has('early')) ack(id);
}
async function drain() {
  for (const e of await all()) {
    if (e.state === 'sent') continue;          // 'sending' left by a dead page is sent again, same key
    e.state = 'sending'; e.tries++; await write(s => s.put(e));
    try {
      const r = await fetch(API, { method: 'POST', signal: AbortSignal.timeout(2000), body: JSON.stringify({ id: e.id }),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': e.id, 'X-Send': e.id + ':' + Math.random() } });
      if (!r.ok) throw Error(r.status);
      e.state = 'sent'; await write(s => s.put(e));
    } catch { e.state = 'waiting'; await write(s => s.put(e)); return; }
  }
}
let busy = false;
async function flush() {
  if (busy || Q.has('hold')) return; busy = true;
  try { Q.has('nolock') ? await drain() : await navigator.locks.request('outbox', drain); } catch (x) { window.flushError = String(x); }
  busy = false;
}
const undo = id => navigator.locks.request('outbox', async () => { const e = (await all()).find(x => x.id === id); if (e?.state === 'waiting') { await write(s => s.delete(id)); return { undone: true, tries: e.tries }; } return { undone: false }; });
async function burst(ids, gap) { for (const id of ids) { await submit(id); flush(); if (gap) await new Promise(r => setTimeout(r, gap)); } }
setInterval(flush, 40);
</script>`;
const web = http.createServer((q, s) => {
  s.setHeader('Content-Type', 'text/html');
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/host') return s.end(`<!doctype html><iframe name=f ${u.searchParams.has('box') ? 'sandbox="allow-scripts"' : ''} src="${u.searchParams.get('src').replace(/"/g, '&quot;')}"></iframe>`);
  s.end(APP);
});
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const apiUrl = `http://127.0.0.1:${await listen(api)}/submit`, webPort = await listen(web);
const app = (more = '', host = '127.0.0.1') => `http://${host}:${webPort}/app?api=${encodeURIComponent(apiUrl)}${more}`;

// ---- a browser we start ourselves, so we hold its pid
const launched = new Set();
function tree(pid) {                                        // pid and its descendants
  const kids = new Map();
  for (const d of readdirSync('/proc')) if (/^\d+$/.test(d)) try {
    const st = readFileSync(`/proc/${d}/stat`, 'utf8'), pp = +st.slice(st.lastIndexOf(')') + 2).split(' ')[1];
    (kids.get(pp) || kids.set(pp, []).get(pp)).push(+d);
  } catch {}
  const out = [pid]; for (let i = 0; i < out.length; i++) out.push(...(kids.get(out[i]) || []));
  return out;
}
async function launch(dir, prefs) {
  if (prefs) { mkdirSync(dir + '/Default', { recursive: true }); writeFileSync(dir + '/Default/Preferences', JSON.stringify(prefs)); }
  const proc = spawn(pw.chromium.executablePath(), ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TMPDIR: tmp } });   // a killed browser leaves temp files
  const exited = new Promise(r => proc.once('exit', r)); launched.add(proc);
  const ws = await new Promise((ok, no) => {
    let err = ''; const t = setTimeout(() => no(Error('no DevTools: ' + err.slice(-500))), 15000);
    proc.stderr.on('data', d => { err = (err + d).slice(-4000); const m = err.match(/DevTools listening on (ws:\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
  });
  const browser = await pw.chromium.connectOverCDP(ws), ctx = browser.contexts()[0];
  let dead = false;
  const kill = () => { if (!dead) { dead = true; const pids = tree(proc.pid); for (const p of pids) try { process.kill(p, 'SIGKILL'); } catch {} } return exited.then(() => launched.delete(proc)); };
  return { browser, ctx, kill, get dead() { return dead; } };
}
process.on('exit', () => { for (const p of launched) p.kill('SIGKILL'); });
async function open(ctx, url, onShown) {
  const p = await ctx.newPage(); if (onShown) await p.exposeFunction('shown', onShown);
  await p.goto(url); return p;
}
const states = p => p.evaluate(async () => (await all()).map(e => [e.id, e.state, e.tries]));
async function drained(p, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if ((await states(p)).every(s => s[1] === 'sent')) return true;
  return false;
}

// ---- 1. chaos: submit in bursts while things break
async function chaos(dur, target) {
  const dir = `${tmp}/${dur}`, acked = new Set(), faults = { killMidway: 0, killOnShown: 0, closeTab: 0, cut: 0, none: 0 }, fromEffects = effects.size, fromLog = log.length;
  let b, pages = [], n = 0, killAfter = Infinity;
  const onShown = id => { acked.add(id); if (--killAfter <= 0) { killAfter = Infinity; b.kill(); } };
  const start = async () => {
    if (!b || b.dead) { await b?.kill(); b = await launch(dir); pages = []; }
    pages = pages.filter(p => !p.isClosed());
    while (pages.length < 2) pages.push(await open(b.ctx, app('&dur=' + dur), onShown));
  };
  dropRate = 0.04;
  for (let round = 0; acked.size < target; round++) {
    await start();
    const kind = Object.keys(faults)[round % 5], size = Math.min(40, target - acked.size + 3), ids = Array.from({ length: size }, () => `${dur}-${n++}`);
    faults[kind]++;
    if (kind === 'killOnShown') killAfter = 1 + Math.floor(rnd() * size);
    const work = pages[0].evaluate(([i]) => burst(i, 1), [ids]).catch(() => {});
    if (kind !== 'none' && kind !== 'killOnShown') {
      await sleep(10 + rnd() * 150);
      if (kind === 'killMidway') await b.kill();
      if (kind === 'closeTab') await pages[0].close();
      if (kind === 'cut') { down = true; api.closeAllConnections(); await sleep(80); down = false; }
    }
    await work; killAfter = Infinity;
    if (!b.dead && kind === 'none' && rnd() < 0.5) await sleep(60);
  }
  await start(); dropRate = 0;
  const settled = await drained(pages[0]), stored = await states(pages[0]);
  await b.kill();
  const reqs = log.slice(fromLog), keys = new Set(reqs.map(r => r.key));
  const resent = reqs.length - new Set(reqs.map(r => r.send)).size;
  return { durability: dur, shownAsSaved: acked.size, serverEffects: effects.size - fromEffects, inOutbox: stored.length, settled,
    LOST: [...acked].filter(id => !effects.has(id)).length,
    DUPLICATED_EFFECTS: (effects.size - fromEffects) - keys.size,
    savedButNeverShown: stored.filter(s => !acked.has(s[0])).length, cutOffBeforeSaved: n - new Set([...acked, ...stored.map(s => s[0])]).size,
    requests: reqs.length, repeatsAbsorbedByKey: reqs.length - keys.size, resentByBrowserItself: resent, faults };
}

// ---- 2. kill the instant the page says "saved", with 4 MB entries; the early=1 run must lose some or this proves nothing
// (without the 100 ms hold, an early "saved" also survived in our runs: the gap is too narrow for a kill over CDP to hit)
async function killOnShown(dur, early, rounds) {
  const dir = `${tmp}/k-${dur}-${early}`; let lost = 0;
  for (let i = 0; i < rounds; i++) {
    let b = await launch(dir), id = 'k' + i, killed;
    const p = await open(b.ctx, app(`&hold&dur=${dur}${early ? '&early' : ''}`), () => { killed = b.kill(); });
    await p.evaluate(([i]) => submit(i, 4e6), [id]).catch(() => {});
    await killed; b = await launch(dir);
    const q = await open(b.ctx, app('&hold'));
    if (!(await states(q)).some(s => s[0] === id)) lost++;
    await b.kill();
  }
  return { durability: dur, shownBeforeCommit: early, kills: rounds, lostAfterShown: lost };
}
async function timing() {
  const b = await launch(`${tmp}/time`), out = {};
  for (const dur of ['strict', 'relaxed']) {
    const p = await open(b.ctx, app('&hold&dur=' + dur));
    out[dur + 'MsPerCommit'] = +(await p.evaluate(async d => { const t = performance.now(); for (let i = 0; i < 100; i++) await submit(d + 't' + i); return (performance.now() - t) / 100; }, dur)).toFixed(2);
  }
  await b.kill(); return out;
}

// ---- 3. two tabs flushing the same queue
async function twoTabs(lock) {
  const b = await launch(`${tmp}/tabs-${lock}`), pre = `t${+lock}-`, from = log.length;
  const h = await open(b.ctx, app('&hold'));
  await h.evaluate(async pre => { for (let i = 0; i < 40; i++) await submit(pre + i); }, pre);
  delay = 3;
  const tabs = await Promise.all([0, 1].map(() => open(b.ctx, app('&hold' + (lock ? '' : '&nolock')))));
  await Promise.all(tabs.map(p => p.evaluate(() => { Q.delete('hold'); return flush(); })));
  await drained(tabs[0]); delay = 0;
  const reqs = log.slice(from), r = { webLocks: lock, entries: 40, requests: reqs.length, effects: new Set(reqs.map(x => x.key)).size };
  await b.kill(); return r;
}

// ---- 4. Undo of a "waiting" entry whose reply was lost
async function undoAfterLostReply() {
  const b = await launch(`${tmp}/undo`), p = await open(b.ctx, app('&hold'));
  dropRate = 1;
  await p.evaluate(async () => { await submit('undo-1'); Q.delete('hold'); await flush(); Q.set('hold', 1); });
  dropRate = 0;
  const u = await p.evaluate(() => undo('undo-1'));
  await b.kill(); return { ...u, serviceHasItAnyway: effects.has('undo-1') };
}

// ---- 5. private window (new context)
async function privateWindow() {
  const b = await launch(`${tmp}/private`), ask = p => p.evaluate(async () => ({ persistGranted: await navigator.storage.persist(), entries: (await all()).length }));
  const normal = await open(b.ctx, app('&hold')), c = await b.browser.newContext(), p = await open(c, app('&hold'));
  await normal.evaluate(() => submit('normal-1'));
  await p.evaluate(() => submit('private-1'));
  const before = await ask(p); await c.close();
  const c2 = await b.browser.newContext(), after = await ask(await open(c2, app('&hold')));
  const r = { normalPersistGranted: (await ask(normal)).persistGranted, privateShownSaved: true, private: before, privateEntriesAfterWindowClosed: after.entries };
  await b.kill(); return r;
}

// ---- 6. iframes and blocked storage
const look = frame => frame.evaluate(async () => {
  try { const had = (await all()).map(e => e.id); await submit('by-' + location.hostname + '-' + Math.random()); return { sees: had.length, persistGranted: await navigator.storage.persist(), locks: !!(await navigator.locks.request('x', () => true)) }; }
  catch (e) { return { error: e.name + ': ' + e.message.slice(0, 90) }; }
});
async function framed(name, prefs, box = false) {
  const b = await launch(`${tmp}/frame-${name}`, prefs), out = {};
  try {
    const top = await open(b.ctx, app('&hold'));
    out.firstPartyTopLevel = await look(top);
    for (const [label, host] of [['sameOriginFrame', '127.0.0.1'], ['crossSiteFrame', 'localhost']]) {
      const p = await open(b.ctx, `http://${host}:${webPort}/host?${box ? 'box&' : ''}src=${encodeURIComponent(app('&hold'))}`);
      const f = p.frame('f'); await f.waitForLoadState(); out[label] = await look(f);
    }
  } catch (e) { out.failed = e.message.slice(0, 200); }
  await b.kill(); return out;
}

// ---- 7. quota
async function quota() {
  const dir = `${tmp}/quota`; let b = await launch(dir), p = await open(b.ctx, app('&hold'));
  const cdp = await b.ctx.newCDPSession(p);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(p.url()).origin, quotaSize: 3e6 });
  const r = await p.evaluate(async () => {
    let shown = 0;
    try { for (; shown < 100; shown++) { const a = new Uint8Array(3e5); for (let i = 0; i < a.length; i += 65536) crypto.getRandomValues(a.subarray(i, i + 65536));
      await write(s => s.add({ id: 'q' + shown, seq: shown, state: 'waiting', tries: 0, pad: a })); } return { shown, error: 'none' }; }
    catch (e) { return { shown, error: e?.name }; }
  });
  await b.kill(); b = await launch(dir); p = await open(b.ctx, app('&hold'));
  r.storedAfterKill = (await states(p)).length; await b.kill(); return r;
}

try {
  const run = async (name, fn) => { const t = Date.now(); try { console.log(name, JSON.stringify(await fn())); } catch (e) { console.log(name, 'FAILED', e.message.split('\n')[0]); process.exitCode = 1; } console.log(`  (${((Date.now() - t) / 1000).toFixed(1)} s)`); down = false; dropRate = delay = 0; };
  await run('chaos', () => chaos('strict', 500));
  await run('chaos', () => chaos('relaxed', 500));
  for (const [d, early] of [['strict', false], ['relaxed', false], ['relaxed', true]]) await run('killOnShown', () => killOnShown(d, early, 8));
  await run('commitTime', timing);
  await run('twoTabs', () => twoTabs(true));
  await run('twoTabs', () => twoTabs(false));
  await run('undo', undoAfterLostReply);
  await run('privateWindow', privateWindow);
  await run('frames', () => framed('default'));
  await run('frames3pCookiesBlocked', () => framed('block3p', { profile: { cookie_controls_mode: 1 } }));
  await run('framesAllStorageBlocked', () => framed('blockall', { profile: { default_content_setting_values: { cookies: 2 } } }));
  await run('framesSandboxed', () => framed('sandbox', undefined, true));
  await run('quota', quota);
} finally {
  for (const p of launched) p.kill('SIGKILL');
  api.close(); web.close(); api.closeAllConnections(); web.closeAllConnections();
  await sleep(200); rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  console.log(`total ${((Date.now() - T0) / 1000).toFixed(1)} s`);
}
