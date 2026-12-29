// Spike 3: do compiled formulas still beat a ready-made vectorised Wasm engine when the work is text?
// Formulas: (join) first & " " & last   (if) if status = "paid" then price else 0   (seek) exact match into 10,000 rows.
// Rivals: (1) one fused loop per formula; (2) ready-made Wasm loops over 1,024-row chunks, one step at a time (the join
// is also tried with a ready-made "join any number of parts" loop); (3) plain JavaScript over JS strings.
// Store: 1-byte tag + 8-byte payload per cell; input text is interned UTF-8, payload = id. Text comparison ignores
// capitals (LANGUAGE.md 3), so each string also has a "fold id": the id of its case-folded form.
// Joined text is measured two ways: left un-interned (payload = offset + length) and interned in a Wasm hash table.
// Run: ASC=/path/to/asc.js node spikes/wasm-text.mjs [node|chromium]   (needs Playwright + Chromium for the latter)
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const asc = (await import(process.env.ASC ? pathToFileURL(process.env.ASC) : 'assemblyscript/asc')).default;
const require = createRequire(import.meta.url);

// Tags: 0 blank, 1 number, 2 text, 3 problem (spreads)
const SRC = `@external("e","fuel") declare let fuel: i32;
let soff: usize = 0, slen: usize = 0, sfold: usize = 0, heap: usize = 0;             // input string table
let slots: usize = 0, ioff: usize = 0, ilen: usize = 0, mask: u32 = 0, count: u32 = 0; // interned results
export function init(o: usize, l: usize, f: usize, h: usize, sl: usize, io: usize, il: usize, m: u32): void { soff = o; slen = l; sfold = f; heap = h; slots = sl; ioff = io; ilen = il; mask = m }
export function forget(): void { memory.fill(slots, 0, (<usize>mask + 1) << 2); count = 0 }
export function interned(): u32 { return count }
@inline function T(p: usize, i: i32): u32 { return load<u8>(p + i) }
@inline function setT(p: usize, i: i32, t: u32): void { store<u8>(p + i, <u8>t) }
@inline function P(p: usize, i: i32): u64 { return load<u64>(p + (<usize>i << 3)) }
@inline function setP(p: usize, i: i32, v: u64): void { store<u64>(p + (<usize>i << 3), v) }
@inline function num(ot: usize, ov: usize, i: i32, v: f64): void { setT(ot, i, 1); store<f64>(ov + (<usize>i << 3), v) }
@inline function U(p: usize, id: u32): u32 { return load<u32>(p + (<usize>id << 2)) }
@inline function cpy(d: usize, s: usize, n: u32): void { for (let k: u32 = 0; k < n; k += 8) store<u64>(d + k, load<u64>(s + k)) } // may overrun by 7
@inline function tick(): void { if (--fuel < 0) unreachable() }

function hash(p: usize, n: u32): u32 { let h: u32 = 2166136261 ^ n, k: u32 = 0;
  for (; k + 4 <= n; k += 4) h = (h ^ load<u32>(p + k)) * 0x9E3779B1; for (; k < n; k++) h = (h ^ <u32>load<u8>(p + k)) * 16777619; return h ^ (h >> 15) }
@inline function same(a: usize, b: usize, n: u32): bool { return memory.compare(a, b, n) == 0 }
// Returns the id (from 1) of the bytes at off; a new one keeps them.
function intern(off: u32, n: u32): u32 { const p = <usize>off; let s = hash(p, n) & mask;
  while (true) { const id = U(slots, s); if (id == 0) break; if (U(ilen, id) == n && same(<usize>U(ioff, id), p, n)) return id; s = (s + 1) & mask }
  const id = ++count; store<u32>(slots + (<usize>s << 2), id); store<u32>(ioff + (<usize>id << 2), off); store<u32>(ilen + (<usize>id << 2), n); return id }

// ---- join: compiled
export function c_join(at: usize, av: usize, bt: usize, bv: usize, ot: usize, ov: usize, n: i32, top: u32, keep: bool): u32 {
  for (let s = 0; s < n; s += 1024) { tick(); const e = min(s + 1024, n);
    for (let i = s; i < e; i++) { const ta = T(at, i), tb = T(bt, i);
      if (ta == 3 || tb == 3) { setT(ot, i, 3); continue }
      let d = <usize>top;
      if (ta == 2) { const id = <u32>P(av, i), l = U(slen, id); cpy(d, heap + U(soff, id), l); d += l }
      store<u8>(d, 32); d++;
      if (tb == 2) { const id = <u32>P(bv, i), l = U(slen, id); cpy(d, heap + U(soff, id), l); d += l }
      const len = <u32>d - top; setT(ot, i, 2);
      if (keep) { const before = count, id = intern(top, len); setP(ov, i, id); if (count != before) top += len }
      else { setP(ov, i, <u64>top | (<u64>len << 32)); top += len } } }
  return top }
// ---- join: ready-made. desc = k times (tags, payloads, payloadIsId)
export function v_join(desc: usize, k: i32, ot: usize, ov: usize, n: i32, top: u32): u32 {
  tick();
  for (let i = 0; i < n; i++) { let d = <usize>top, bad = false;
    for (let j = 0; j < k; j++) { const q = desc + j * 12, t = T(load<u32>(q), i);
      if (t == 3) { bad = true; break }
      if (t == 2) { const v = P(load<u32>(q, 4), i); let o: usize, l: u32;
        if (load<u32>(q, 8)) { o = heap + U(soff, <u32>v); l = U(slen, <u32>v) } else { o = <usize><u32>v; l = <u32>(v >> 32) }
        cpy(d, o, l); d += l } }
    if (bad) { setT(ot, i, 3); continue }
    const len = <u32>d - top; setT(ot, i, 2); setP(ov, i, <u64>top | (<u64>len << 32)); top += len }
  return top }
export function v_intern(t: usize, v: usize, ot: usize, ov: usize, n: i32, top: u32): u32 {
  for (let i = 0; i < n; i++) { const tag = T(t, i); setT(ot, i, tag); if (tag != 2) continue;
    const r = P(v, i), len = <u32>(r >> 32); cpy(<usize>top, <usize><u32>r, len); const before = count, id = intern(top, len); setP(ov, i, id); if (count != before) top += len }
  return top }

// ---- if
@inline function take(st: usize, sv: usize, j: i32, ot: usize, ov: usize, i: i32): void { const t = T(st, j); if (t == 0) num(ot, ov, i, 0); else { setT(ot, i, t); setP(ov, i, P(sv, j)) } }
export function c_if(st: usize, sv: usize, pt: usize, pv: usize, ot: usize, ov: usize, n: i32, want: u32): void {
  for (let s = 0; s < n; s += 1024) { tick(); const e = min(s + 1024, n);
    for (let i = s; i < e; i++) { const t = T(st, i); if (t == 3) setT(ot, i, 3); else if (t == 2 && U(sfold, <u32>P(sv, i)) == want) take(pt, pv, i, ot, ov, i); else num(ot, ov, i, 0) } } }
// no fold ids: compare bytes, folding ASCII only (enough for the literal "paid")
export function c_ifb(st: usize, sv: usize, pt: usize, pv: usize, ot: usize, ov: usize, n: i32): void {
  for (let s = 0; s < n; s += 1024) { tick(); const e = min(s + 1024, n);
    for (let i = s; i < e; i++) { const t = T(st, i); if (t == 3) { setT(ot, i, 3); continue }
      let yes = false; if (t == 2) { const id = <u32>P(sv, i); yes = U(slen, id) == 4 && (load<u32>(heap + U(soff, id)) | 0x20202020) == 0x64696170 }
      if (yes) take(pt, pv, i, ot, ov, i); else num(ot, ov, i, 0) } } }
export function v_eq(st: usize, sv: usize, want: u32, ot: usize, ov: usize, n: i32): void {
  tick(); for (let i = 0; i < n; i++) { const t = T(st, i); if (t == 3) setT(ot, i, 3); else num(ot, ov, i, t == 2 && U(sfold, <u32>P(sv, i)) == want ? 1 : 0) } }
export function v_pick(ct: usize, cv: usize, at: usize, av: usize, bt: usize, bv: usize, ot: usize, ov: usize, n: i32): void {
  for (let i = 0; i < n; i++) { if (T(ct, i) == 3) { setT(ot, i, 3); continue } if (load<f64>(cv + (<usize>i << 3)) != 0) take(at, av, i, ot, ov, i); else take(bt, bv, i, ot, ov, i) } }

// ---- seek: index by fold id (the index is a library function, shared by both Wasm engines)
export function index(kt: usize, kv: usize, ix: usize, n: i32, ids: i32): void {
  memory.fill(ix, 255, <usize>ids << 2); for (let i = n - 1; i >= 0; i--) if (T(kt, i) == 2) store<i32>(ix + (<usize>U(sfold, <u32>P(kv, i)) << 2), i) }
@inline function find(t: usize, v: usize, i: i32, ix: usize): i32 { return T(t, i) == 2 ? load<i32>(ix + (<usize>U(sfold, <u32>P(v, i)) << 2)) : -1 }
export function c_seek(t: usize, v: usize, gt: usize, gv: usize, ix: usize, ot: usize, ov: usize, n: i32): void {
  for (let s = 0; s < n; s += 1024) { tick(); const e = min(s + 1024, n);
    for (let i = s; i < e; i++) { const r = find(t, v, i, ix); if (r < 0) setT(ot, i, 3); else take(gt, gv, r, ot, ov, i) } } }
export function v_match(t: usize, v: usize, ix: usize, rows: usize, n: i32): void { tick(); for (let i = 0; i < n; i++) store<i32>(rows + (<usize>i << 2), find(t, v, i, ix)) }
export function v_take(rows: usize, gt: usize, gv: usize, ot: usize, ov: usize, n: i32): void {
  for (let i = 0; i < n; i++) { const r = load<i32>(rows + (<usize>i << 2)); if (r < 0) setT(ot, i, 3); else take(gt, gv, r, ot, ov, i) } }
// no fold ids: hash the folded bytes and compare them
@inline function folded(v: usize, i: i32): u32 { return U(sfold, <u32>P(v, i)) }
export function index_b(kt: usize, kv: usize, tab: usize, m: u32, n: i32): void {
  memory.fill(tab, 0, (<usize>m + 1) << 2);
  for (let i = 0; i < n; i++) { if (T(kt, i) != 2) continue; const f = folded(kv, i), l = U(slen, f), p = heap + U(soff, f); let s = hash(p, l) & m;
    while (true) { const r = U(tab, s); if (r == 0) { store<u32>(tab + (<usize>s << 2), i + 1); break } const g = folded(kv, r - 1); if (U(slen, g) == l && same(heap + U(soff, g), p, l)) break; s = (s + 1) & m } } }
export function c_seekb(t: usize, v: usize, kv: usize, gt: usize, gv: usize, tab: usize, m: u32, ot: usize, ov: usize, n: i32): void {
  for (let s = 0; s < n; s += 1024) { tick(); const e = min(s + 1024, n);
    for (let i = s; i < e; i++) { let found = -1;
      if (T(t, i) == 2) { const f = folded(v, i), l = U(slen, f), p = heap + U(soff, f); let h = hash(p, l) & m;
        while (true) { const r = U(tab, h); if (r == 0) break; const g = folded(kv, r - 1); if (U(slen, g) == l && same(heap + U(soff, g), p, l)) { found = r - 1; break } h = (h + 1) & m } }
      if (found < 0) setT(ot, i, 3); else take(gt, gv, found, ot, ov, i) } } }

// ---- one screen: copy n result strings into one buffer and note each length in UTF-16 units
export function gather(t: usize, v: usize, n: i32, out: usize, lens: usize, ids: bool): u32 {
  let d = out;
  for (let i = 0; i < n; i++) { let o: usize = 0, l: u32 = 0;
    if (T(t, i) == 2) { const x = P(v, i); if (ids) { o = <usize>U(ioff, <u32>x); l = U(ilen, <u32>x) } else { o = <usize><u32>x; l = <u32>(x >> 32) } }
    let units: u32 = 0; for (let k: u32 = 0; k < l; k++) { const c = load<u8>(o + k); store<u8>(d + k, c); units += <u32>((c & 0xC0) != 0x80) + <u32>(c >= 0xF0) }
    d += l; store<u32>(lens + (<usize>i << 2), units) }
  return <u32>(d - out) }`;

const PAGES = 6000;
async function compile(src) {
  let bin; const { error, stderr } = await asc.main(['m.ts', '-o', 'm.wasm', '-O3', '--runtime', 'stub', '--importMemory', '--initialMemory', String(PAGES), '--noAssert', '--enable', 'mutable-globals', '--enable', 'bulk-memory'],
    { readFile: n => (n === 'm.ts' ? src : null), writeFile: (n, d) => { if (n === 'm.wasm') bin = d; }, listFiles: () => [] });
  if (error) throw new Error(stderr.toString()); return [...bin];
}

async function bench({ bin, PAGES, N }) {
  const mem = new WebAssembly.Memory({ initial: PAGES }), fuel = new WebAssembly.Global({ value: 'i32', mutable: true }, 2 ** 31 - 1);
  const w = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bin)), { env: { memory: mem, abort() {} }, e: { fuel } }).exports;
  const u8 = new Uint8Array(mem.buffer), u32 = new Uint32Array(mem.buffer), i32 = new Int32Array(mem.buffer), f64 = new Float64Array(mem.buffer);
  const enc = new TextEncoder(), dec = new TextDecoder(), K = 1024, R = 10000;
  let top = 1 << 20; const alloc = n => { const p = top; top = (top + n + 71) & ~7; if (top > PAGES * 65536) throw new Error('out of memory'); return p; };
  const col = n => ({ t: alloc(n), v: alloc(n * 8) }), at = (c, s = 0) => [c.t + s, c.v + s * 8];
  let seed = 1; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = a => a[(rnd() * a.length) | 0];

  // string table
  const S = [''], ids = new Map([['', 0]]), FOLD = [0];
  const add = s => { let id = ids.get(s); if (id !== undefined) return id; id = S.length; S.push(s); ids.set(s, id); const f = s.toUpperCase().toLowerCase(); FOLD[id] = f === s ? id : add(f); return id; };
  const syl = ['an', 'be', 'jo', 'ma', 'li', 'sé', 'zoë', 'łu', 'ño', 'kar', 'ssø', 'Ελ', 'юр', '明', 'ta', 'ri', 'von', 'de', 'o’', 'ström'];
  const word = () => { let s = pick(syl) + pick(syl) + (rnd() < .5 ? pick(syl) : ''); return s[0].toUpperCase() + s.slice(1); };
  const uniq = (n, f) => { const s = new Set(); while (s.size < n) s.add(f()); return [...s].map(add); };
  const firsts = uniq(500, word).concat(add('José'), add('🙂 Ann')), lasts = uniq(5000, word).concat(add('Straße'), add('Ñúñez'));
  const keys = Array.from({ length: R }, (_, i) => add(`${word()}-${i}`));
  const keysUpper = keys.map(k => add(S[k].toUpperCase())), missing = Array.from({ length: 200 }, (_, i) => add(`nö-${i}`));
  const statuses = ['paid', 'paid', 'Paid', 'PAID', 'open', 'open', 'overdue', 'payé', 'paid ', 'раid'].map(add);
  const notes = ['free', 'gratuit', 'по запросу'].map(add);
  const bytes = S.map(s => enc.encode(s)), heapLen = bytes.reduce((a, b) => a + b.length + 8, 0);
  const soff = alloc(S.length * 4), slen = alloc(S.length * 4), sfold = alloc(S.length * 4), heap = alloc(heapLen);
  { let o = 0; bytes.forEach((b, id) => { u32[(soff >> 2) + id] = o; u32[(slen >> 2) + id] = b.length; u32[(sfold >> 2) + id] = FOLD[id]; u8.set(b, heap + o); o += b.length; }); }

  const first = col(N), last = col(N), status = col(N), price = col(N), want = col(N), key = col(R), give = col(R), o = col(N), r = col(N), sj = col(N);
  const set = (c, i, t, v) => { u8[c.t + i] = t; if (t === 1) f64[(c.v >> 3) + i] = v; else { u32[(c.v >> 2) + 2 * i] = t === 2 ? v : 0; u32[(c.v >> 2) + 2 * i + 1] = 0; } };
  const cell = (c, i, list) => { const x = rnd(); if (x < .05) set(c, i, 0); else if (x < .07) set(c, i, 3); else set(c, i, 2, pick(list)); };
  for (let i = 0; i < N; i++) { cell(first, i, firsts); cell(last, i, lasts); cell(status, i, statuses);
    const x = rnd(); if (x < .05) set(price, i, 0); else if (x < .07) set(price, i, 3); else if (x < .12) set(price, i, 2, pick(notes)); else set(price, i, 1, rnd() * 100);
    const y = rnd(); cell(want, i, y < .7 ? keys : y < .95 ? keysUpper : missing); }
  for (let i = 0; i < R; i++) { set(key, i, 2, keys[i]); const x = rnd(); if (x < .05) set(give, i, 0); else if (x < .5) set(give, i, 2, pick(lasts)); else set(give, i, 1, i); }

  // scratch
  const outBytes = N * 48 + 4096, hc = alloc(outBytes), hv = alloc(outBytes), hi = alloc(outBytes), hs = alloc(outBytes);
  const MASK = (1 << 22) - 1, slots = alloc((MASK + 1) * 4), ioff = alloc((N + 2) * 4), ilen = alloc((N + 2) * 4);
  w.init(soff, slen, sfold, heap, slots, ioff, ilen, MASK);
  const ix = alloc(S.length * 4), BM = (1 << 15) - 1, tab = alloc((BM + 1) * 4), rows = alloc(K * 4);
  const t1 = col(K), t2 = col(K), t3 = col(K), zero = col(K), sp = col(K), desc = alloc(64);
  const spaceAt = alloc(8); u8[spaceAt] = 32;
  for (let i = 0; i < K; i++) { set(zero, i, 1, 0); u8[sp.t + i] = 2; u32[(sp.v >> 2) + 2 * i] = spaceAt; u32[(sp.v >> 2) + 2 * i + 1] = 1; }
  const parts = list => list.forEach(([c, s, isId], j) => u32.set([c.t + s, c.v + s * 8, isId], (desc >> 2) + 3 * j));
  const chunks = f => { for (let s = 0; s < N; s += K) f(s, Math.min(K, N - s)); };
  const paid = FOLD[add('paid')];

  const med = x => +x.sort((a, b) => a - b)[x.length >> 1].toFixed(2);
  const time = (f, reps = 13, drop = 4, before) => { const ts = []; for (let i = 0; i < reps; i++) { before?.(); const t = performance.now(); f(); ts.push(performance.now() - t); } return med(ts.slice(drop)); };
  const ref = (c, i) => dec.decode(u8.subarray(u32[(c.v >> 2) + 2 * i], u32[(c.v >> 2) + 2 * i] + u32[(c.v >> 2) + 2 * i + 1]));
  const byId = (c, i) => { const id = u32[(c.v >> 2) + 2 * i]; return dec.decode(u8.subarray(u32[(ioff >> 2) + id], u32[(ioff >> 2) + id] + u32[(ilen >> 2) + id])); };
  // one comparable value per row
  const read = (c, text) => { const a = new Array(N); for (let i = 0; i < N; i++) { const t = u8[c.t + i]; a[i] = t === 1 ? f64[(c.v >> 3) + i] : t === 2 ? text(c, i) : t === 3 ? null : false; } return a; };
  const inText = (c, i) => S[u32[(c.v >> 2) + 2 * i]];
  const check = (name, got, exp) => { for (let i = 0; i < N; i++) if (got[i] !== exp[i]) throw new Error(`${name} differs at row ${i}: ${got[i]} / ${exp[i]}`); };
  const out = { rows: N };

  // ---- join
  const jsT = new Uint8Array(N); let jsV = new Array(N), used;
  const jsJoin = () => { for (let i = 0; i < N; i++) { const a = first.t + i, b = last.t + i, ta = u8[a], tb = u8[b];
    if (ta === 3 || tb === 3) { jsT[i] = 3; jsV[i] = null; continue; }
    const s = (ta === 2 ? S[u32[(first.v >> 2) + 2 * i]] : '') + ' ' + (tb === 2 ? S[u32[(last.v >> 2) + 2 * i]] : ''); s.charCodeAt(0); jsT[i] = 2; jsV[i] = s; } };
  const join = {};
  join.compiled = time(() => { used = w.c_join(...at(first), ...at(last), ...at(o), N, hc, false) - hc; });
  join['ready-made, two at a time'] = time(() => { let h = hv, h2 = hs; chunks((s, n) => { parts([[first, s, 1], [sp, 0, 0]]); w.v_join(desc, 2, ...at(t1), n, h2); parts([[t1, 0, 0], [last, s, 1]]); h = w.v_join(desc, 2, ...at(r, s), n, h); }); });
  const exp = read(o, ref); check('join pairwise', read(r, ref), exp);
  join['ready-made, n-part join'] = time(() => { let h = hv; chunks((s, n) => { parts([[first, s, 1], [sp, 0, 0], [last, s, 1]]); h = w.v_join(desc, 3, ...at(r, s), n, h); }); });
  check('join n-part', read(r, ref), exp);
  join.javascript = time(jsJoin); check('join js', jsV.map((v, i) => jsT[i] === 3 ? null : v), exp);
  join['bytes per result'] = +(used / N).toFixed(1);
  out['first & " " & last'] = join;

  const keep = {};
  let kept = hi; // end of the interned bytes: a later run must not write over them
  keep['compiled, new strings'] = time(() => { kept = w.c_join(...at(first), ...at(last), ...at(o), N, hi, true); }, 7, 2, () => w.forget());
  keep['compiled, all seen before'] = time(() => { if (w.c_join(...at(first), ...at(last), ...at(o), N, kept, true) !== kept) throw new Error('interned twice'); }, 7, 2);
  check('interned compiled', read(o, byId), exp); keep['distinct results'] = w.interned();
  const viaChunks = () => { let h = hi; chunks((s, n) => { parts([[first, s, 1], [sp, 0, 0], [last, s, 1]]); w.v_join(desc, 3, ...at(t1), n, hs); h = w.v_intern(...at(t1), ...at(r, s), n, h); }); };
  const split = () => { let h = hi; chunks((s, n) => { w.c_join(...at(first, s), ...at(last, s), ...at(t1), n, hs, false); h = w.v_intern(...at(t1), ...at(r, s), n, h); }); };
  keep['compiled join, then intern per chunk, new strings'] = time(split, 7, 2, () => w.forget()); check('interned split', read(r, byId), exp);
  keep['ready-made, new strings'] = time(viaChunks, 7, 2, () => w.forget()); check('interned ready-made', read(r, byId), exp);
  let map = new Map(); const jsId = new Int32Array(N);
  const jsKeep = () => { for (let i = 0; i < N; i++) { const a = first.t + i, b = last.t + i, ta = u8[a], tb = u8[b]; if (ta === 3 || tb === 3) continue;
    const s = (ta === 2 ? S[u32[(first.v >> 2) + 2 * i]] : '') + ' ' + (tb === 2 ? S[u32[(last.v >> 2) + 2 * i]] : ''); let id = map.get(s); if (id === undefined) map.set(s, id = map.size + 1); jsId[i] = id; } };
  keep['javascript Map, new strings'] = time(jsKeep, 5, 1, () => { map = new Map(); });
  { const back = [...map.keys()]; for (let i = 0; i < N; i++) if (exp[i] !== null && back[jsId[i] - 1] !== exp[i]) throw new Error('js intern differs at ' + i); }
  out['the same, results interned'] = keep; map = null;

  // ---- if
  const cond = {}, sF = sfold >> 2;
  cond['compiled, fold ids'] = time(() => w.c_if(...at(status), ...at(price), ...at(o), N, paid));
  const exp2 = read(o, inText);
  cond['compiled, compare bytes'] = time(() => w.c_ifb(...at(status), ...at(price), ...at(r), N)); check('if bytes', read(r, inText), exp2);
  cond['ready-made, fold ids'] = time(() => chunks((s, n) => { w.v_eq(...at(status, s), paid, ...at(t1), n); w.v_pick(...at(t1), ...at(price, s), ...at(zero), ...at(r, s), n); }));
  check('if ready-made', read(r, inText), exp2);
  cond['javascript, fold ids'] = time(() => { for (let i = 0; i < N; i++) { const t = u8[status.t + i];
    if (t === 3) u8[r.t + i] = 3;
    else if (t === 2 && u32[sF + u32[(status.v >> 2) + 2 * i]] === paid) { const p = u8[price.t + i]; if (p === 0) { u8[r.t + i] = 1; f64[(r.v >> 3) + i] = 0; } else { u8[r.t + i] = p; f64[(r.v >> 3) + i] = f64[(price.v >> 3) + i]; } }
    else { u8[r.t + i] = 1; f64[(r.v >> 3) + i] = 0; } } });
  check('if js', read(r, inText), exp2);
  out['if status = "paid" then price else 0'] = cond;

  // ---- seek
  const seek = {};
  seek['build index, 10k rows, fold ids'] = time(() => w.index(...at(key), ix, R, S.length));
  seek['build index, 10k rows, bytes'] = time(() => w.index_b(...at(key), tab, BM, R));
  seek['compiled, fold ids'] = time(() => w.c_seek(...at(want), ...at(give), ix, ...at(o), N));
  const exp3 = read(o, inText);
  seek['compiled, hash bytes'] = time(() => w.c_seekb(...at(want), key.v, ...at(give), tab, BM, ...at(r), N)); check('seek bytes', read(r, inText), exp3);
  seek['ready-made, fold ids'] = time(() => chunks((s, n) => { w.v_match(...at(want, s), ix, rows, n); w.v_take(rows, ...at(give), ...at(r, s), n); })); check('seek ready-made', read(r, inText), exp3);
  const gives = new Array(R); for (let i = 0; i < R; i++) { const t = u8[give.t + i]; gives[i] = t === 2 ? S[u32[(give.v >> 2) + 2 * i]] : t === 1 ? f64[(give.v >> 3) + i] : 0; }
  let jsOut = new Array(N);
  const jsSeek = f => () => { const m = new Map(); for (let i = R - 1; i >= 0; i--) m.set(f(u32[(key.v >> 2) + 2 * i]), i);
    for (let i = 0; i < N; i++) { const row = u8[want.t + i] === 2 ? m.get(f(u32[(want.v >> 2) + 2 * i])) : undefined; jsOut[i] = row === undefined ? null : gives[row]; } };
  seek['javascript, Map on fold ids'] = time(jsSeek(id => u32[sF + id])); check('seek js ids', jsOut, exp3);
  seek['javascript, Map on folded strings'] = time(jsSeek(id => S[u32[sF + id]])); check('seek js strings', jsOut, exp3);
  seek['found'] = exp3.filter(v => v !== null).length;
  out['exact match into 10,000 rows'] = seek;

  // ---- one screen of strings (1,500 cells), mean of 200 different screens
  const SC = 1500, gb = alloc(SC * 64), gl = alloc(SC * 4), M = 200;
  w.c_join(...at(first), ...at(last), ...at(o), N, hc, false); w.forget(); w.c_join(...at(first), ...at(last), ...at(sj), N, hi, true);
  const startOf = j => (j * 4999) % (N - SC); let sink = 0, size = 0;
  const screen = f => { let j = 0; const run = () => { for (let k = 0; k < M; k++) f(startOf(j++ % M)); }; return +(time(run, 9, 3) / M).toFixed(4); };
  const each = s => { const a = new Array(SC); for (let i = 0; i < SC; i++) a[i] = u8[o.t + s + i] === 2 ? ref(o, s + i) : null; sink += a.length; return a; };
  const slice = (text, lens) => { const a = new Array(SC); let p = 0; for (let i = 0; i < SC; i++) { const e = p + lens[i]; a[i] = text.slice(p, e); sink += a[i].charCodeAt(0) | 0; p = e; } return a; };
  const once = s => { size = w.gather(...at(o, s), SC, gb, gl, false); return slice(dec.decode(u8.subarray(gb, gb + size)), u32.subarray(gl >> 2, (gl >> 2) + SC)); };
  { const a = each(12345), b = once(12345); for (let i = 0; i < SC; i++) if ((a[i] ?? '') !== b[i]) throw new Error('screen differs at ' + i); }
  const cache = new Array(w.interned() + 1);
  const cached = s => { const a = new Array(SC); for (let i = 0; i < SC; i++) { const id = u32[(sj.v >> 2) + 2 * (s + i)]; a[i] = u8[sj.t + s + i] === 2 ? (cache[id] ??= byId(sj, s + i)) : null; } sink += a.length; return a; };
  for (let k = 0; k < M; k++) cached(startOf(k));
  const view = { 'decode each string': screen(each), 'gather in Wasm, decode once, slice': screen(once), 'JS cache by interned id, warm': screen(cached) };
  view['bytes per screen'] = size;
  if (typeof Worker !== 'undefined') { // add the hop between threads: gathered buffer sent there and back, then decoded
    const wk = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>postMessage(e.data,[e.data.b,e.data.l])'])));
    const hop = s => new Promise(ok => { const n = w.gather(...at(o, s), SC, gb, gl, false), m = { b: u8.slice(gb, gb + n).buffer, l: u32.slice(gl >> 2, (gl >> 2) + SC).buffer };
      wk.onmessage = e => { slice(dec.decode(e.data.b), new Uint32Array(e.data.l)); ok(); }; wk.postMessage(m, [m.b, m.l]); });
    const ts = []; for (let k = 0; k < 7; k++) { const t = performance.now(); for (let j = 0; j < M; j++) await hop(startOf(j)); ts.push((performance.now() - t) / M); }
    view['gather, two thread hops, decode, slice'] = +med(ts.slice(2)); wk.terminate(); }
  out['one screen, ms'] = view; out.sink = sink > 0;
  return out;
}

const where = process.argv[2] || 'chromium', N = +(process.argv[3] || 1e6);
const bin = await compile(SRC);
console.log('All engines are checked to give the same answer in every row. Times are median ms.');
if (where === 'node') console.log('node', process.version, JSON.stringify(await bench({ bin, PAGES, N }), null, 1));
else {
  let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
  const b = await pw.chromium.launch(), p = await b.newPage(); console.log('chromium', b.version(), JSON.stringify(await p.evaluate(bench, { bin, PAGES, N }), null, 1)); await b.close();
}
