// Spike: is it affordable to compile every formula to WebAssembly, and where does CSP stop us?
// Run: node spikes/wasm-compile.mjs   (needs Playwright + Chromium)
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

function bench() {
  const u = n => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
  const f64 = x => [...new Uint8Array(new Float64Array([x]).buffer)];
  const sec = (id, b) => [id, ...u(b.length), ...b];
  const str = s => [s.length, ...[...s].map(c => c.charCodeAt(0))];
  // Each function is a column kernel: for i in 0..n: out[i] = a[i] * b[i] + K   (K makes every shape distinct)
  function module(count, seed) {
    const bodies = [];
    for (let k = 0; k < count; k++) {
      const code = [1, 1, 0x7f, 0x03, 0x40,
        0x20, 2, 0x20, 4, 0x6a,
        0x20, 0, 0x20, 4, 0x6a, 0x2b, 3, 0, 0x20, 1, 0x20, 4, 0x6a, 0x2b, 3, 0, 0xa2, 0x44, ...f64(seed + k), 0xa0,
        0x39, 3, 0,
        0x20, 4, 0x41, 8, 0x6a, 0x22, 4, 0x20, 3, 0x49, 0x0d, 0, 0x0b, 0x0b];
      for (const b of u(code.length)) bodies.push(b);
      for (const b of code) bodies.push(b);
    }
    const ex = []; for (let k = 0; k < count; k++) ex.push(...str('f' + k), 0, ...u(k));
    return new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0,
      ...sec(1, [1, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 0]),
      ...sec(2, [1, ...str('e'), ...str('m'), 2, 0, 1]),
      ...sec(3, [...u(count), ...Array(count).fill(0)]),
      ...sec(7, [...u(count), ...ex]),
    ].concat([10], u(u(count).length + bodies.length), u(count), bodies));
  }
  const mem = new WebAssembly.Memory({ initial: 400 }), imp = { e: { m: mem } };
  const N = 1e6, A = 0, B = N * 8, O = N * 16, heap = new Float64Array(mem.buffer);
  for (let i = 0; i < N; i++) { heap[i] = i; heap[N + i] = 2; }
  const stats = a => { a.sort((x, y) => x - y); return { p50: +a[a.length >> 1].toFixed(3), p95: +a[Math.floor(a.length * .95)].toFixed(3) }; };
  const load = (n, seed) => { const b = module(n, seed), t = performance.now(); const x = new WebAssembly.Instance(new WebAssembly.Module(b), imp).exports; x.f0(A, B, O, 8); return [performance.now() - t, x]; };
  const res = {}, keep = [];
  for (let i = 0; i < 50; i++) load(1, 1e6 + i);
  const one = []; for (let i = 0; i < 1000; i++) { const [t, x] = load(1, i); one.push(t); keep.push(x); }
  res['one new formula, own module (ms)'] = stats(one);
  for (const n of [100, 1000, 10000]) { const a = []; for (let i = 0; i < 9; i++) a.push(load(n, i * 1e5)[0]); res[`${n} distinct formulas, one module (ms)`] = stats(a); }
  const w = load(1, 7)[1].f0, wt = []; for (let i = 0; i < 40; i++) { const t = performance.now(); w(A, B, O, N * 8); wt.push(performance.now() - t); }
  res['1M rows of a*b+k, Wasm (ms)'] = stats(wt.slice(20));
  const ref = o => i => heap[o + i], lit = k => () => k, bin = (f, a, b) => i => f(a(i), b(i));
  const tree = bin((a, b) => a + b, bin((a, b) => a * b, ref(0), ref(N)), lit(7));
  const jt = []; for (let i = 0; i < 40; i++) { const t = performance.now(); for (let j = 0; j < N; j++) heap[2 * N + j] = tree(j); jt.push(performance.now() - t); }
  res['1M rows of a*b+k, JS closures (ms)'] = stats(jt.slice(20));
  return res;
}
console.log('node', bench());

const probe = `try{new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]));R('allowed')}catch(e){R('BLOCKED')}`;
const page = `<!doctype html><script src=/main.js></script>`;
const srv = http.createServer((q, s) => {
  const p = new URL(q.url, 'http://x').pathname;
  const strict = p === '/strict' || p === '/strict-worker.js';
  if (strict) s.setHeader('content-security-policy', "script-src 'self'; frame-src *");
  s.setHeader('content-type', p.endsWith('.js') ? 'text/javascript' : 'text/html');
  if (p === '/main.js') return s.end(`window.out={};{const R=v=>out.page=v;${probe}}
    for(const n of ['strict-worker','open-worker']){const w=new Worker('/'+n+'.js');w.onmessage=e=>out[n]=e.data}
    addEventListener('message',e=>out.iframe=e.data);
    addEventListener('DOMContentLoaded',()=>{const f=document.createElement('iframe');f.src='http://127.0.0.1:'+location.port+'/frame';document.body.append(f)})`);
  if (p.endsWith('worker.js')) return s.end(`const R=v=>postMessage(v);${probe}`);
  if (p === '/frame') return s.end(`<script>const R=v=>parent.postMessage(v,'*');${probe}</script>`);
  s.end(p === '/blank' ? '<!doctype html>' : page);
}).listen(0, async () => {
  const base = `http://localhost:${srv.address().port}`;
  const b = await pw.chromium.launch(), t = await b.newPage();
  await t.goto(base + '/blank');
  console.log('chromium', b.version(), await t.evaluate(bench));
  await t.goto(base + '/strict');
  await t.waitForFunction(() => Object.keys(out).length === 4, null, { timeout: 5000 }).catch(() => {});
  console.log("host page CSP script-src 'self':", await t.evaluate(() => out));
  await b.close(); srv.close();
});
