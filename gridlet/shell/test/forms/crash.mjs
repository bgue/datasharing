// The gate of M6: entries handed in while everything goes wrong at random. Each one that was called saved must reach the service, and none twice.
// Kills only the Chromium that it started, by pid. Killing a process is not the same as a power cut.
// Run: node test/forms/crash.mjs [entries=1000] [seed=1]     GRIDLET_CORE=path uses a core that is built already.
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { serve } from '../../demo/serve.mjs';
import { buildCore } from '../engine/core.mjs';
import { makeService } from './service.mjs';
const require = createRequire(import.meta.url); let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
const MANY = +(process.argv[2] ?? 1000), SEED = +(process.argv[3] ?? 1); let seed = SEED;
const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, sleep = ms => new Promise(r => setTimeout(r, ms)), tmp = mkdtempSync(tmpdir() + '/forms-');

let calm = false, down = false;
const service = makeService(() => { if (calm) return; if (down) return 'cut'; const r = rnd(); return r < .03 ? 'late' : r < .05 ? 'cut' : r < .06 ? [503, {}, { 'Retry-After': '0' }] : undefined; });
const js = readFileSync(new URL('../join/page.js', import.meta.url), 'utf8');
const site = await serve({ core: process.env.GRIDLET_CORE ?? buildCore(), service: (q, a) => service.handle(q, a), more: { '/test.html': '<!doctype html><meta charset=utf-8><title>t</title><script type=module src=/test.js></script><body>', '/test.js': js } });

function tree(pid) {
  const kids = new Map(), out = [pid];
  for (const d of readdirSync('/proc')) if (/^\d+$/.test(d)) try { const st = readFileSync(`/proc/${d}/stat`, 'utf8'), up = +st.slice(st.lastIndexOf(')') + 2).split(' ')[1]; kids.set(up, [...kids.get(up) ?? [], +d]); } catch { /* gone */ }
  for (const p of out) out.push(...kids.get(p) ?? []);
  return out;
}
let live = null;
async function launch() {
  const proc = spawn(pw.chromium.executablePath(), ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + tmp, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] }), over = new Promise(r => proc.once('exit', r));
  live = proc;
  const ws = await new Promise((ok, no) => { let err = ''; const t = setTimeout(() => no(Error(err.slice(-400))), 20000); proc.stderr.on('data', d => { err += d; const m = /DevTools listening on (ws:\S+)/.exec(err); if (m) { clearTimeout(t); ok(m[1]); } }); });
  const browser = await pw.chromium.connectOverCDP(ws), b = { ctx: browser.contexts()[0], dead: false, kill() { if (!b.dead) { b.dead = true; for (const p of tree(proc.pid)) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } return over; } };
  return b;
}
process.on('exit', () => { live?.kill('SIGKILL'); });

const saved = new Set(), faults = { kill: 0, killOnSaved: 0, closeTab: 0, connection: 0, worker: 0, none: 0 }; let onSaved = () => {};
async function open(b) {
  const p = await b.ctx.newPage(); await p.exposeFunction('told', id => { saved.add(id); onSaved(); });
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T);
  await p.evaluate(async many => {
    await T.make({ keep: 'crash', view: null, extensions: ['forms'], services: { s: { url: '/service/x' } }, forms: { Sheet1: 's' }, book: Array.from({ length: many }, (_, i) => ({ n: i + 1, status: '' })) });
    T.name = (await T.g.save()).sheets[0].name;
    T.burst = async (from, count) => { for (let i = 0; i < count; i++) { const r = await T.g.submit(`${T.name}!${from + i}:${from + i}`); if (r.saved) told(r.id); } };
  }, MANY);
  return p;
}
const T0 = Date.now(); let b = await launch(), p = await open(b), spare = null, at = 1;
for (let round = 0; at <= MANY; round++) {
  const kind = Object.keys(faults)[round % 6], count = Math.min(20 + Math.floor(rnd() * 40), MANY - at + 1); faults[kind]++;
  if (b.dead) { b = await launch(); spare = null; p = await open(b); } else if (p.isClosed()) { p = spare && !spare.isClosed() ? spare : await open(b); spare = null; await p.evaluate(() => T.g.takeOver()).catch(() => {}); }
  if (!spare && rnd() < .3) spare = await open(b).catch(() => null); // a second tab, sending too
  if (kind === 'killOnSaved') { let n = 1 + Math.floor(rnd() * count); onSaved = () => { if (!--n) { onSaved = () => {}; void b.kill(); } }; }
  const work = p.evaluate(([a, c]) => T.burst(a, c), [at, count]).catch(() => {});
  if (kind === 'worker') { await sleep(rnd() * 200); await p.evaluate(() => T.kill()).catch(() => {}); }
  if (kind === 'kill') { await sleep(rnd() * 400); await b.kill(); }
  if (kind === 'closeTab') { await sleep(rnd() * 400); await p.close().catch(() => {}); }
  if (kind === 'connection') { down = true; await sleep(100 + rnd() * 200); down = false; }
  await work; onSaved = () => {}; at += count;
  if (round % 10 === 9) console.error(`${at - 1} handed in, ${saved.size} saved, ${service.entries().length} arrived, ${Math.round((Date.now() - T0) / 1000)} s`);
}
calm = true; if (b.dead) b = await launch(); else await p.close().catch(() => {});
await spare?.close().catch(() => {}); p = await open(b); const end = Date.now() + 120000; let left;
do { await p.evaluate(() => T.g.outbox.send()); await sleep(200); left = await p.evaluate(async () => (await T.g.outbox.list()).filter(e => e.state !== 'sent').length); } while (left && Date.now() < end);
const marks = await p.evaluate(async many => (await T.g.read(`b1:b${many}`)).filter(r => r[0] === 'accepted').length, MANY); await b.kill();

const entries = service.entries(), rows = entries.map(e => e.rows[0].id), requests = service.requests.length;
const result = { entries: MANY, seed: SEED, calledSaved: saved.size, arrived: entries.length, LOST: [...saved].filter(id => !service.taken.has(id)).length, TWICE: rows.length - new Set(rows).size, stillWaiting: left, rowsMarkedAccepted: marks, requests, repeatsIgnoredByKey: requests - new Set(service.requests.map(r => r.id)).size, faults, seconds: Math.round((Date.now() - T0) / 1000) };
console.log(JSON.stringify(result, null, 1));
site.close(); await sleep(300); rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
process.exit(result.LOST || result.TWICE || left || marks !== entries.length ? 1 : 0);
