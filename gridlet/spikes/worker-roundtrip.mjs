// Spike: can a key press reach pixels within 16 ms with the core in a Web Worker, a canvas grid, and no SharedArrayBuffer?
// The worker holds 1M rows and sends the visible page as display-ready UTF-8 text plus style ids in transferred buffers.
// Run: node spikes/worker-roundtrip.mjs [cpuRate=1] [devicePixelRatio=1]   (needs Playwright + Chromium)
// "work" = input event -> canvas drawn and rasterised (forced by a 1px read-back).
// "frame" = input event -> just after headless Chromium's next 60 Hz frame. Neither one is light leaving a display.
// The core here is a plain JS loop, not Wasm with a dependency graph: its recalc time is a floor.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
const rate = +(process.argv[2] || 1), dpr = +(process.argv[3] || 1);

function core() {
  const N = 1048576, CHAIN = 100000, COLS = 12, a = new Float64Array(N), chain = new Float64Array(N), enc = new TextEncoder();
  const fmt = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (let i = 0; i < N; i++) a[i] = (i * 7919 % 10007) / 100;
  const recalc = () => { let s = 0; for (let i = 0; i < CHAIN; i++) chain[i] = s += a[i]; };
  recalc();
  const view = (first, rows) => {
    const text = new Uint8Array(rows * COLS * 24), ends = new Uint32Array(rows * COLS), styles = new Uint16Array(rows * COLS);
    let at = 0, k = 0;
    for (let r = first; r < first + rows; r++) for (let c = 0; c < COLS; c++, k++) {
      const v = c === 1 ? chain[r] : a[(r + c * 31) % N];
      at += enc.encodeInto(fmt.format(v), text.subarray(at)).written; ends[k] = at; styles[k] = c % 3;
    }
    return { first, rows, text: text.buffer, ends: ends.buffer, styles: styles.buffer };
  };
  const spin = ms => { const end = performance.now() + ms; while (performance.now() < end); };
  let slow = 1; // emulated slow worker: busy-wait (slow - 1) x the time the real work took
  onmessage = ({ data: m }) => {
    if (m.op === 'slow') { slow = m.x; return; }
    if (m.op === 'spin') { const t = performance.now(); let x = 0; for (let i = 0; i < 3e7; i++) x = (x + i * i) % 1000003; postMessage({ id: m.id, ms: performance.now() - t, x }); return; }
    if (m.op === 'busy') { spin(m.ms); postMessage({ id: m.id }); return; }
    const t0 = performance.now(); if (m.op === 'commit') { a[m.row] = m.value; recalc(); }
    const t1 = performance.now(), v = view(m.first, m.rows), t2 = performance.now();
    spin((t2 - t0) * (slow - 1));
    postMessage({ id: m.id, ...v, recalc: (t1 - t0) * slow, format: (t2 - t1) * slow }, [v.text, v.ends, v.styles]);
  };
}

function shell(workerSource) {
  const W = 1280, H = 720, ROW = 20, HEAD = 40, COLS = 12, CW = W / COLS, VIS = (H - HEAD) / ROW, MARGIN = 34, N = 1048576;
  const canvas = document.querySelector('canvas'), dpr = devicePixelRatio;
  canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.cssText = `width:${W}px;height:${H}px`;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true }); ctx.scale(dpr, dpr);
  const worker = new Worker(URL.createObjectURL(new Blob([`(${workerSource})()`]))), pending = new Map(), dec = new TextDecoder();
  let id = 0, page = null, top = 0, typed = '', mode = 'type';
  worker.onmessage = ({ data }) => { pending.get(data.id)(data); pending.delete(data.id); };
  const ask = m => new Promise(res => { pending.set(++id, res); worker.postMessage({ ...m, id }); });
  const decode = v => { const bytes = new Uint8Array(v.text), ends = new Uint32Array(v.ends); let from = 0;
    return { first: v.first, rows: v.rows, styles: new Uint16Array(v.styles), cells: Array.from(ends, e => { const s = dec.decode(bytes.subarray(from, e)); from = e; return s; }) }; };
  const flush = () => ctx.getImageData(0, 0, 1, 1);
  const drawLine = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, HEAD); ctx.fillStyle = '#000'; ctx.font = '14px Arial'; ctx.textAlign = 'left'; ctx.fillText(typed, 8, 26); };
  const draw = () => { // whole canvas; returns how many visible rows the current page could not supply
    ctx.fillStyle = '#fff'; ctx.fillRect(0, HEAD, W, H - HEAD); ctx.strokeStyle = '#ddd'; ctx.beginPath();
    for (let y = 0; y <= VIS; y++) { ctx.moveTo(0, HEAD + y * ROW + .5); ctx.lineTo(W, HEAD + y * ROW + .5); }
    for (let c = 1; c < COLS; c++) { ctx.moveTo(c * CW + .5, HEAD); ctx.lineTo(c * CW + .5, H); }
    ctx.stroke(); ctx.textAlign = 'right'; let missing = 0;
    for (let y = 0; y < VIS; y++) {
      const r = top + y - (page ? page.first : 0);
      if (!page || r < 0 || r >= page.rows) { missing++; continue; }
      for (let c = 0; c < COLS; c++) { const s = page.styles[r * COLS + c];
        ctx.font = s === 1 ? 'bold 13px Arial' : '13px Arial'; ctx.fillStyle = s === 2 ? '#063' : '#111';
        ctx.fillText(page.cells[r * COLS + c], (c + 1) * CW - 6, HEAD + y * ROW + 15); }
    }
    drawLine(); return missing;
  };
  const pageFor = () => ({ first: Math.max(0, Math.min(N - VIS - 2 * MARGIN, top - MARGIN)), rows: VIS + 2 * MARGIN });
  const afterFrame = () => new Promise(res => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => res(performance.now()); c.port2.postMessage(0); }));
  const samples = [];
  addEventListener('keydown', async e => {
    const t0 = e.timeStamp, s = { wait: performance.now() - t0 };
    if (mode === 'type') { typed = (typed + e.key).slice(-40); drawLine(); flush(); s.work = performance.now() - t0; }
    else {
      const v = await ask({ op: 'commit', row: 0, value: samples.length + 1, ...pageFor() }), got = performance.now();
      page = decode(v); draw(); flush(); s.work = performance.now() - t0;
      Object.assign(s, { recalc: v.recalc, format: v.format, roundTrip: got - t0 - s.wait, decodeDraw: s.work - (got - t0) });
    }
    s.frame = (await afterFrame()) - t0; samples.push(s);
  });
  window.spike = {
    ask,
    async start(m) { mode = m; samples.length = 0; typed = ''; page = decode(await ask({ op: 'view', ...pageFor() })); draw(); flush(); },
    count: () => samples.length, samples: () => samples,
    slow: x => worker.postMessage({ op: 'slow', x }),
    mainSpin() { const t = performance.now(); let x = 0; for (let i = 0; i < 3e7; i++) x = (x + i * i) % 1000003; return { ms: performance.now() - t, x }; },
    async scroll(step, frames) { // step = rows per frame; 'jump' = scrollbar drag to a random place every frame
      top = 500000; page = decode(await ask({ op: 'view', ...pageFor() }));
      const out = { interval: [], work: [], page: [], missing: [] }; let inFlight = false, last = 0, seed = 1;
      await new Promise(done => { const tick = now => {
        if (last) out.interval.push(now - last); last = now;
        top = step === 'jump' ? (seed = seed * 48271 % 2147483647) % (N - 100) : top + step;
        const t = performance.now(), centre = page.first + MARGIN;
        if (!inFlight && Math.abs(top - centre) > MARGIN / 2) { inFlight = true;
          ask({ op: 'view', ...pageFor() }).then(v => { page = decode(v); out.page.push(performance.now() - t); inFlight = false; }); }
        out.missing.push(draw()); flush(); out.work.push(performance.now() - t);
        out.work.length < frames ? requestAnimationFrame(tick) : done();
      }; requestAnimationFrame(tick); });
      return out;
    },
  };
}

const q = (xs, p) => xs.length ? +[...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)].toFixed(1) : null;
const stat = xs => `${q(xs, .5)} / ${q(xs, .95)}`;
const b = await pw.chromium.launch(), p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dpr });
p.on('pageerror', e => { console.error(e); process.exit(1); });
await p.setContent('<body style=margin:0><canvas></canvas>');
await p.evaluate(`(${shell})(${JSON.stringify(core.toString())})`);
const spins = () => p.evaluate(async () => ({ main: spike.mainSpin().ms, worker: (await spike.ask({ op: 'spin' })).ms }));
await spins(); const base = await spins();
const cdp = await p.context().newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate });
console.log(`chromium ${b.version()}, cpu rate ${rate}, dpr ${dpr}; all times ms, median / p95`);
if (rate > 1) {
  const slowed = await spins();
  console.log(`CDP throttle slowdown of a fixed loop: main ${(slowed.main / base.main).toFixed(2)}x, worker ${(slowed.worker / base.worker).toFixed(2)}x`);
  // Can the worker target be throttled directly?
  const bs = await b.newBrowserCDPSession(), { targetInfos } = await bs.send('Target.getTargets'), w = targetInfos.find(t => t.type === 'worker');
  if (w) {
    const { sessionId } = await bs.send('Target.attachToTarget', { targetId: w.targetId, flatten: false });
    const reply = new Promise(res => { bs.on('Target.receivedMessageFromTarget', e => JSON.parse(e.message).id === 1 && res(e.message)); setTimeout(() => res('no reply'), 2000); });
    await bs.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: 1, method: 'Emulation.setCPUThrottlingRate', params: { rate } }) });
    console.log('throttle sent to worker target:', await reply);
  } else console.log('no worker target visible to CDP');
}

async function keys(mode, n, key, busy) {
  await p.evaluate(m => spike.start(m), mode);
  let running = !!busy;
  const load = busy ? (async () => { while (running) await p.evaluate(ms => spike.ask({ op: 'busy', ms }), busy); })() : null;
  for (let i = 0; i < n; i++) {
    await p.waitForTimeout(3 + (i * 7) % 17); // drift against the frame clock
    await p.keyboard.press(key);
    await p.waitForFunction(i => spike.count() > i, i);
  }
  running = false; await load;
  const s = await p.evaluate(() => spike.samples());
  return Object.fromEntries(Object.keys(s[0]).map(k => [k, stat(s.map(x => x[k]))]));
}
console.log('(a) typing, worker idle    ', await keys('type', 120, 'x'));
console.log('(a) typing, worker busy    ', await keys('type', 120, 'x', 200));
for (const x of rate > 1 ? [1, rate] : [1]) {
  await p.evaluate(x => spike.slow(x), x);
  const label = x > 1 ? `, worker emulated ${x}x slower` : '';
  console.log(`(b) commit + 100k recalc${label}`, await keys('commit', 80, 'Enter'));
  for (const step of x === rate || rate === 1 ? [3, 20, 'jump'] : []) { // throttled: scroll with the slow worker only, to stay under 60 s
    const r = await p.evaluate(([s]) => spike.scroll(s, 240), [step]);
    console.log(`(c) scroll ${step} rows/frame${label}`, { frameInterval: stat(r.interval), mainWork: stat(r.work), pageArrival: stat(r.page),
      framesOver25ms: r.interval.filter(v => v > 25).length, framesWithBlankRows: `${r.missing.filter(Boolean).length}/${r.missing.length}` });
  }
}
await b.close();
