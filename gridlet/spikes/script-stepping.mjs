// Spike: can a compiled script be stepped line by line, and can a failed script be undone exactly? (SPEC 5 and 6, D21)
// Builds on script-pausing.mjs. A tiny script compiler (tree -> flat intermediate steps -> AssemblyScript state machine)
// emits:  S  plain structured code, cannot pause (yardstick, timing only)
//         R  release: resume points only where a script must pause (ask, fuel, call); locals in Wasm locals;
//            innermost loops that cannot pause in the middle stay ordinary Wasm loops
//         R0 release with everything as a state machine (timing only, to show what that costs)
//         D  debug build, rival (a): a resume point and a stop check before every statement; locals in memory
//         B  one build, rival (b): the same resume points and checks, locals in Wasm locals
// Undo: an undo log, and copy-on-write of 1,024-row chunks. Everything is checked against a plain JavaScript
// reference interpreter that undoes by copying the whole sheet.
// Run: ASC=/path/to/node_modules/assemblyscript/dist/asc.js node spikes/script-stepping.mjs [seed]
//   parts: ONLY=test | time (default: both)
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const asc = (await import(process.env.ASC ? pathToFileURL(process.env.ASC) : 'assemblyscript/asc')).default;
const require = createRequire(import.meta.url);

// ---------------------------------------------------------------- memory map (bytes)
const M = { CTL: 1024, STAMP: 2048, BP: 8192, STACK: 65536, TAGS: 1 << 20, VALS: 2 << 20, LOG: 10 << 20, SNAPS: 26 << 20, PAGES: 1024 };
const LOG_CAP = 1 << 20, CHUNK = 1024, SNAP = 16 + CHUNK + CHUNK * 8, SNAP_CAP = Math.floor((M.PAGES * 65536 - M.SNAPS) / SNAP);
// control block: everything a run owns lives in memory, so another build of the same script can take over
const C = { logN: 0, snapN: 4, cur: 8, epochs: 12, dbg: 16, limit: 20, fuel: 24, slice: 28, top: 32, failLine: 36, q: 40, ret: 48, answer: 56 };
const ST = { DONE: 0, ASK: 1, FUEL: 2, STEP: 3, FAIL: 4, STOP: 5 };

// ---------------------------------------------------------------- the script tree (what a parser would give)
// expr: number | {v:slot} | {cell:expr} | [op, a, b]     stmt: {k, line, ...}
const V = v => ({ v }), CELL = i => ({ cell: i });
function number(prog) { // give each statement a source line and print the source
  let line = 0; const src = [];
  const show = (f, e) => typeof e === 'number' ? String(e) : e.cell !== undefined ? `cell(${show(f, e.cell)})` : e.v !== undefined ? f.names[e.v] : `(${show(f, e[1])} ${e[0]} ${show(f, e[2])})`;
  for (const f of prog.fns) {
    const put = (d, s) => { src[++line] = '  '.repeat(d) + s; return line; };
    put(0, `to ${f.name}(${f.names.slice(0, f.params).join(', ')})`);
    const walk = (list, d) => { for (const s of list) {
      const E = e => show(f, e);
      if (s.k === 'set') s.line = put(d, `set ${f.names[s.v]} to ${E(s.e)}`);
      else if (s.k === 'write') s.line = put(d, `set cell(${E(s.i)}) to ${E(s.e)}`);
      else if (s.k === 'clear') s.line = put(d, `clear cell(${E(s.i)})`);
      else if (s.k === 'ask') s.line = put(d, `ask into ${f.names[s.v]}`);
      else if (s.k === 'call') s.line = put(d, `set ${f.names[s.v]} to ${prog.fns[s.fn].name}(${s.args.map(E).join(', ')})`);
      else if (s.k === 'fail') s.line = put(d, `fail if ${E(s.c)}`);
      else if (s.k === 'break') s.line = put(d, 'stop repeating');
      else if (s.k === 'stop') s.line = put(d, 'stop');
      else if (s.k === 'give') s.line = put(d, `give ${E(s.e)}`);
      else if (s.k === 'if') { s.line = put(d, `if ${E(s.c)} then`); walk(s.a, d + 1); if (s.b.length) { put(d, 'else'); walk(s.b, d + 1); } put(d, 'end'); }
      else if (s.k === 'loop') { s.line = put(d, `repeat ${E(s.n)} times  # ${f.names[s.v]}`); walk(s.body, d + 1); put(d, 'end'); }
      else if (s.k === 'try') { s.line = put(d, 'try'); walk(s.body, d + 1); put(d, 'otherwise'); walk(s.other, d + 1); put(d, 'end'); }
    } };
    walk(f.body, 1); put(0, 'end');
  }
  prog.src = src; return prog;
}

// ---------------------------------------------------------------- tree -> flat intermediate steps
// line n | set | write | clear | jump L | unless c L | ask | call | fail c | mark k | keep k | give | stop | fuel L | label
function lower(fn) {
  const out = []; let labels = 0, tries = 0, maxTry = 0, handler = null; const loops = [];
  const e = (op, o = {}) => out.push({ op, handler, ...o });
  const walk = list => { for (const s of list) {
    const line = s.line;
    if (s.k === 'loop') { // the header line is met before every test, so stepping shows each turn
      const head = ++labels, end = ++labels; e('set', { v: s.v, e: 0, line }); e('label', { l: head, loop: s, end }); e('line', { line });
      e('unless', { c: ['<', V(s.v), s.n], l: end }); loops.push({ end, tries }); walk(s.body); loops.pop();
      e('set', { v: s.v, e: ['+', V(s.v), 1], line }); e('fuel', { l: head }); e('jump', { l: head }); e('label', { l: end }); continue; }
    e('line', { line });
    if (s.k === 'if') { const no = ++labels, end = ++labels; e('unless', { c: s.c, l: no }); walk(s.a); e('jump', { l: end }); e('label', { l: no }); walk(s.b); e('label', { l: end }); }
    else if (s.k === 'try') { const other = ++labels, end = ++labels, level = tries, outer = handler;
      e('mark', { level }); tries++; maxTry = Math.max(maxTry, tries); handler = { level, l: other }; walk(s.body);
      handler = outer; tries--; e('keep', { level }); e('jump', { l: end }); e('label', { l: other }); walk(s.other); e('label', { l: end }); }
    else if (s.k === 'break') { const lp = loops.at(-1); for (let k = tries - 1; k >= lp.tries; k--) e('keep', { level: k }); e('jump', { l: lp.end }); }
    else if (s.k === 'give' || s.k === 'stop') { for (let k = tries - 1; k >= 0; k--) e('keep', { level: k }); e(s.k, { ...s }); }
    else e(s.k, { ...s }); // set write clear ask call fail
  } };
  walk(fn.body); e('give', { e: 0, line: 0 });
  // resume points, numbered the same for every build: entry, labels, before each statement, after ask, at each call
  let states = 1;
  for (const i of out) if (['label', 'line', 'call'].includes(i.op)) i.state = states++; else if (i.op === 'ask') i.after = states++;
  return { steps: out, maxTry };
}
const layout = fn => { const { steps, maxTry } = lower(fn); const locals = 16 + 8 * maxTry; return { steps, maxTry, locals, size: locals + 16 * fn.names.length }; };

// A loop body that R may keep as ordinary code: nothing in it can pause, and nothing needs the state machine to jump.
const plainBody = (list, inTry) => list.every(s => ['set', 'write', 'clear', 'break'].includes(s.k) || (s.k === 'fail' && !inTry) || (s.k === 'if' && plainBody(s.a, inTry) && plainBody(s.b, inTry)));

// ---------------------------------------------------------------- code generation
function runtime(N, journal) { // journal: 'none' | 'log' | 'cow' | 'any' (chosen by the host, for tests)
  return `
@inline const CTL: usize = ${M.CTL}; @inline const STAMP: usize = ${M.STAMP}; @inline const BP: usize = ${M.BP}; @inline const STACK: usize = ${M.STACK};
@inline const TAGS: usize = ${M.TAGS}; @inline const VALS: usize = ${M.VALS}; @inline const LOG: usize = ${M.LOG}; @inline const SNAPS: usize = ${M.SNAPS};
${journal === 'any' ? 'let J: i32 = 1; export function setJournal(j: i32): void { J = j }' : `@inline const J: i32 = ${{ none: 0, log: 1, cow: 2 }[journal]};`}
@inline function idx(x: f64): usize { return <usize>(<u32>x % ${N}) }
@inline function g(o: usize): i32 { return load<i32>(CTL + o) } @inline function s(o: usize, v: i32): void { store<i32>(CTL + o, v) }
function snapshot(c: i32): void { const n = g(${C.snapN}); if (n >= ${SNAP_CAP}) unreachable();
  const p = SNAPS + <usize>n * ${SNAP}; store<i32>(p, c); store<i32>(p, load<i32>(STAMP + (<usize>c << 2)), 4);
  memory.copy(p + 16, TAGS + <usize>c * ${CHUNK}, ${CHUNK}); memory.copy(p + 16 + ${CHUNK}, VALS + <usize>c * ${CHUNK * 8}, ${CHUNK * 8});
  store<i32>(STAMP + (<usize>c << 2), g(${C.cur})); s(${C.snapN}, n + 1) }
@inline function write(i: usize, tag: u8, val: f64): void {
  if (J == 1) { const n = g(${C.logN}); if (n >= ${LOG_CAP}) unreachable(); const p = LOG + (<usize>n << 4);
    store<i32>(p, <i32>i); store<i32>(p, <i32>load<u8>(TAGS + i), 4); store<u64>(p, load<u64>(VALS + (i << 3)), 8); s(${C.logN}, n + 1) }
  else if (J == 2) { const c = <i32>(i >> 10); if (load<i32>(STAMP + (<usize>c << 2)) != g(${C.cur})) snapshot(c) }
  store<u8>(TAGS + i, tag); store<f64>(VALS + (i << 3), val) }
// entering a try: remember where the journal is, and (chunks) start a new epoch
function mark(at: usize): void { if (J == 2) { store<i32>(at, g(${C.snapN})); store<i32>(at, g(${C.cur}), 4); const e = g(${C.epochs}) + 1; s(${C.epochs}, e); s(${C.cur}, e) }
  else store<i32>(at, g(${C.logN})) }
// leaving a try that worked: the log needs nothing; chunk copies the outer part already holds are dropped
function keep(at: usize): void { if (J != 2) return; const parent = load<i32>(at, 4); let w = load<i32>(at);
  for (let r = w, n = g(${C.snapN}); r < n; r++) { const p = SNAPS + <usize>r * ${SNAP}; const c = load<i32>(p);
    store<i32>(STAMP + (<usize>c << 2), parent);
    if (load<i32>(p, 4) != parent) { if (w != r) memory.copy(SNAPS + <usize>w * ${SNAP}, p, ${SNAP}); w++ } }
  s(${C.snapN}, w); s(${C.cur}, parent) }
function back(to: i32): void {
  if (J == 1) { for (let n = g(${C.logN}) - 1; n >= to; n--) { const p = LOG + (<usize>n << 4); const i = <usize>load<i32>(p);
      store<u8>(TAGS + i, <u8>load<i32>(p, 4)); store<u64>(VALS + (i << 3), load<u64>(p, 8)) } s(${C.logN}, to) }
  else if (J == 2) { for (let n = g(${C.snapN}) - 1; n >= to; n--) { const p = SNAPS + <usize>n * ${SNAP}; const c = load<i32>(p);
      memory.copy(TAGS + <usize>c * ${CHUNK}, p + 16, ${CHUNK}); memory.copy(VALS + <usize>c * ${CHUNK * 8}, p + 16 + ${CHUNK}, ${CHUNK * 8});
      store<i32>(STAMP + (<usize>c << 2), load<i32>(p, 4)) } s(${C.snapN}, to) } }
function undoTo(at: usize): void { back(load<i32>(at)); if (J == 2) s(${C.cur}, load<i32>(at, 4)) }
export function setSlice(n: i32): void { s(${C.slice}, n); s(${C.fuel}, n) }
export function abort_(): void { back(0); s(${C.cur}, 1) }
export function begin(): void { memory.fill(STAMP, 0, 4096); s(${C.logN}, 0); s(${C.snapN}, 0); s(${C.cur}, 1); s(${C.epochs}, 1); s(${C.failLine}, 0);
  store<i32>(STACK, 0); store<i32>(STACK, 0, 4); frame0() }
`;
}
// One program -> functions `${p}f${n}` and an export `${p}run`
function compileFns(prog, build, p = '') {
  const inMem = build === 'D', checks = build === 'D' || build === 'B', loops = build === 'R';
  const L = prog.fns.map(layout);
  let out = '';
  prog.fns.forEach((fn, n) => {
    const { steps, locals, size } = L[n], at = v => locals + 16 * v;
    const R = v => inMem ? `load<f64>(f, ${at(v)})` : `l${v}`, W = (v, x) => inMem ? `store<f64>(f, ${x}, ${at(v)})` : `l${v} = ${x}`;
    const E = e => typeof e === 'number' ? `${e}.0` : e.cell !== undefined ? `load<f64>(VALS + (idx(${E(e.cell)}) << 3))` : e.v !== undefined ? R(e.v)
      : e[0] === '<' ? `<f64>(${E(e[1])} < ${E(e[2])})` : `(${E(e[1])} ${e[0]} ${E(e[2])})`;
    const spill = inMem ? '' : fn.names.map((_, v) => `store<f64>(f, l${v}, ${at(v)}); store<u8>(f, 1, ${at(v) + 8});`).join(' ');
    const leave = (state, status) => `store<i32>(f, ${state}, 4); ${spill} return ${status};`;
    const goto = Object.fromEntries(steps.filter(i => i.op === 'label').map(i => [i.l, i.state]));
    const failed = h => h ? `undoTo(f + ${16 + 8 * h.level}); pc = ${goto[h.l]}; continue;` : `return ${ST.FAIL};`;
    let body = 'case 0: {}\n', cur = 0;
    const plainBlock = (list) => list.map(s => s.k === 'set' ? `${W(s.v, E(s.e))};` : s.k === 'write' ? `write(idx(${E(s.i)}), 1, ${E(s.e)});`
      : s.k === 'clear' ? `write(idx(${E(s.i)}), 0, 0.0);` : s.k === 'break' ? 'break;' : s.k === 'fail' ? `if (${E(s.c)} != 0.0) { s(${C.failLine}, ${s.line}); return ${ST.FAIL} }`
      : `if (${E(s.c)} != 0.0) { ${plainBlock(s.a)} } else { ${plainBlock(s.b)} }`).join('\n');
    let skipTo = 0;
    for (const i of steps) {
      if (skipTo) { if (i.op === 'label' && i.l === skipTo) { skipTo = 0; body += `case ${i.state}: {}\n`; } continue; }
      if (i.op === 'label' && i.loop && loops && plainBody(i.loop.body, !!i.handler)) { const s = i.loop; skipTo = i.end;
        body += `case ${i.state}: {}\nwhile (true) { if (!(${R(s.v)} < ${E(s.n)})) break;\n${plainBlock(s.body)}\n${W(s.v, `${R(s.v)} + 1.0`)};\n` +
          `{ const u = g(${C.fuel}) - 1; s(${C.fuel}, u); if (u < 0) { s(${C.fuel}, g(${C.slice})); s(${C.top}, <i32>f); ${leave(i.state, ST.FUEL)} } } }\n`; }
      else if (i.op === 'label') body += `case ${i.state}: {}\n`; // falls through from above
      else if (i.op === 'line') { cur = i.line;
        if (checks) body += `if (g(${C.dbg}) && (<i32>f <= g(${C.limit}) || load<u8>(BP + ${i.line}))) { store<i32>(f, ${i.line}, 8); s(${C.top}, <i32>f); ${leave(i.state, ST.STEP)} }\ncase ${i.state}: {}\n`; }
      else if (i.op === 'set') body += `${W(i.v, E(i.e))};\n`;
      else if (i.op === 'write') body += `write(idx(${E(i.i)}), 1, ${E(i.e)});\n`;
      else if (i.op === 'clear') body += `write(idx(${E(i.i)}), 0, 0.0);\n`;
      else if (i.op === 'jump') body += `pc = ${goto[i.l]}; continue;\n`;
      else if (i.op === 'unless') body += `if (${E(i.c)} == 0.0) { pc = ${goto[i.l]}; continue }\n`;
      else if (i.op === 'fuel') body += `{ const u = g(${C.fuel}) - 1; s(${C.fuel}, u); if (u < 0) { s(${C.fuel}, g(${C.slice})); s(${C.top}, <i32>f); ${leave(goto[i.l], ST.FUEL)} } }\n`;
      else if (i.op === 'ask') body += `s(${C.q}, ${cur}); s(${C.top}, <i32>f); store<i32>(f, ${cur}, 8); ${leave(i.after, ST.ASK)}\ncase ${i.after}: {}\n${W(i.v, `load<f64>(CTL + ${C.answer})`)};\n`;
      else if (i.op === 'fail') body += `if (${E(i.c)} != 0.0) { s(${C.failLine}, ${i.line}); ${failed(i.handler)} }\n`;
      else if (i.op === 'mark') body += `mark(f + ${16 + 8 * i.level});\n`;
      else if (i.op === 'keep') body += `keep(f + ${16 + 8 * i.level});\n`;
      else if (i.op === 'give') body += `store<f64>(CTL + ${C.ret}, ${E(i.e)}); return ${ST.DONE};\n`;
      else if (i.op === 'stop') body += `return ${ST.STOP};\n`;
      else if (i.op === 'call') { const t = L[i.fn], cf = `f + ${size}`, callee = prog.fns[i.fn];
        // too deep: 150 frames at most (LANGUAGE 4); the frame header's fourth word is the depth
        body += `if (load<i32>(f, 12) >= 150) { s(${C.failLine}, ${i.line}); ${failed(i.handler)} }\n` +
          `{ const c = ${cf}; store<i32>(c, ${i.fn}); store<i32>(c, 0, 4); store<i32>(c, 0, 8); store<i32>(c, load<i32>(f, 12) + 1, 12);\n` +
          callee.names.map((_, v) => `store<f64>(c, ${v < callee.params ? E(i.args[v]) : '0.0'}, ${t.locals + 16 * v}); store<u8>(c, 1, ${t.locals + 16 * v + 8});`).join(' ') +
          ` }\nstore<i32>(f, ${cur}, 8);\ncase ${i.state}: {}\n{ const r = ${p}f${i.fn}(${cf}); if (r != 0) {\n` +
          `  if (r == ${ST.FAIL}) { ${failed(i.handler)} }\n  if (r == ${ST.STOP}) return r;\n  ${leave(i.state, 'r')} } }\n${W(i.v, `load<f64>(CTL + ${C.ret})`)};\n`; }
    }
    out += `function ${p}f${n}(f: usize): i32 { let pc = load<i32>(f, 4);\n${inMem ? '' : fn.names.map((_, v) => `let l${v} = load<f64>(f, ${at(v)});`).join(' ')}\nwhile (true) { switch (pc) {\n${body}default: unreachable(); } } return 0 }\n`;
  });
  return out;
}
const entry = (p, prog) => `export function ${p}run(): i32 { let r = ${p}f0(STACK); if (r == ${ST.FAIL}) abort_(); if (r == ${ST.STOP}) r = 0; return r }\n`;
const initMain = fn => { const { locals } = layout(fn); return `store<i32>(STACK, 0, 8); store<i32>(STACK, 1, 12); ` + fn.names.map((_, v) => `store<f64>(STACK, 0.0, ${locals + 16 * v}); store<u8>(STACK, 1, ${locals + 16 * v + 8});`).join(' '); };
// frame0 differs per program, so a module with many programs gets one begin() per program
function moduleFor(progs, build, N, journal) {
  let src = runtime(N, journal).replace('frame0() }', '}'), body = '';
  progs.forEach((prog, k) => { const p = progs.length > 1 ? `p${k}_` : '';
    body += compileFns(prog, build, p) + entry(p, prog) + `export function ${p}start(): void { begin(); ${initMain(prog.fns[0])} }\n`; });
  return src + body;
}
// S: structured code, no pausing, no checks. Only for scripts without ask and try.
function structured(prog, N, journal) {
  const E = e => typeof e === 'number' ? `${e}.0` : e.cell !== undefined ? `load<f64>(VALS + (idx(${E(e.cell)}) << 3))` : e.v !== undefined ? `l${e.v}`
    : e[0] === '<' ? `<f64>(${E(e[1])} < ${E(e[2])})` : `(${E(e[1])} ${e[0]} ${E(e[2])})`;
  const block = list => list.map(s => s.k === 'set' ? `l${s.v} = ${E(s.e)};` : s.k === 'write' ? `write(idx(${E(s.i)}), 1, ${E(s.e)});`
    : s.k === 'if' ? `if (${E(s.c)} != 0.0) { ${block(s.a)} } else { ${block(s.b)} }`
    : s.k === 'loop' ? `l${s.v} = 0.0; while (l${s.v} < ${E(s.n)}) { ${block(s.body)} l${s.v} += 1.0; { const u = g(${C.fuel}) - 1; s(${C.fuel}, u); if (u < 0) unreachable() } }`
    : s.k === 'call' ? `l${s.v} = f${s.fn}(${s.args.map(E).join(', ')});` : s.k === 'give' ? `return ${E(s.e)};` : '').join('\n');
  return runtime(N, journal).replace('frame0() }', '}') + prog.fns.map((f, n) => `function f${n}(${f.names.slice(0, f.params).map((_, v) => `l${v}: f64`).join(', ')}): f64 {
  ${f.names.slice(f.params).map((_, v) => `let l${v + f.params}: f64 = 0.0;`).join(' ')}\n${block(f.body)}\nreturn 0.0 }`).join('\n') +
    `\nexport function start(): void { begin() }\nexport function run(): i32 { f0(); return 0 }\n`;
}
async function compile(src, want) {
  let bin, wat;
  const { error, stderr } = await asc.main(['m.ts', '-O3', '--runtime', 'stub', '--importMemory', '--initialMemory', String(M.PAGES), '--noAssert', '--enable', 'bulk-memory', '-o', 'm.wasm', ...(want ? ['-t', 'm.wat'] : [])],
    { readFile: n => (n === 'm.ts' ? src : null), writeFile: (n, d) => { if (n === 'm.wasm') bin = d; if (n === 'm.wat') wat = d; }, listFiles: () => [] });
  if (error) throw new Error(stderr.toString().slice(0, 2000));
  return want ? { bin, wat } : bin;
}

// ---------------------------------------------------------------- the debugger's host side (reads frames from memory)
function meta(prog) { return prog.fns.map(f => { const l = layout(f); return { name: f.name, names: f.names, size: l.size, locals: l.locals }; }); }
function frames(mem, m) {
  const i32 = new Int32Array(mem.buffer), f64 = new Float64Array(mem.buffer), top = i32[(M.CTL + C.top) >> 2], out = [];
  for (let f = M.STACK; f <= top; ) { const d = m[i32[f >> 2]]; out.push({ fn: d.name, line: i32[(f + 8) >> 2], vars: d.names.map((n, v) => [n, f64[(f + d.locals + 16 * v) >> 3]]) }); f += d.size; }
  return out;
}

// ---------------------------------------------------------------- reference model: a tree walker, undo by copying everything
function reference(prog, sheet) {
  const stack = [], g = walkTree(prog, sheet, stack); g.stackView = () => stack; return g;
}
function* walkTree(prog, sheet, stack) {
  const copy = () => ({ t: sheet.tags.slice(), v: sheet.vals.slice() }), back = c => { sheet.tags.set(c.t); sheet.vals.set(c.v); };
  const N = sheet.tags.length, ix = x => (x >>> 0) % N;
  const stats = { tryRollbacks: 0, calleeFails: 0, failsAfterAsk: 0, nestedRollbacks: 0, fails: 0 };
  function* call(n, args, depth) {
    const fn = prog.fns[n], l = fn.names.map((_, i) => args[i] ?? 0), me = { fn: fn.name, vars: l, line: 0 }; stack.push(me);
    const ev = e => typeof e === 'number' ? e : e.cell !== undefined ? sheet.vals[ix(ev(e.cell))] : e.v !== undefined ? l[e.v]
      : e[0] === '+' ? ev(e[1]) + ev(e[2]) : e[0] === '-' ? ev(e[1]) - ev(e[2]) : e[0] === '*' ? ev(e[1]) * ev(e[2]) : e[0] === '%' ? ev(e[1]) % ev(e[2]) : +(ev(e[1]) < ev(e[2]));
    function* at(line) { me.line = line; yield { type: 'line', line }; }
    let tryDepth = 0;
    function* block(list) { // returns null | {k:'break'|'give'|'fail'|'stop'}
      for (const s of list) {
        if (s.k === 'loop') { for (l[s.v] = 0; ; l[s.v]++) { yield* at(s.line); if (!(l[s.v] < ev(s.n))) break; const r = yield* block(s.body);
          if (r) { if (r.k === 'break') break; return r; } } continue; }
        yield* at(s.line);
        if (s.k === 'set') l[s.v] = ev(s.e);
        else if (s.k === 'write') { const i = ix(ev(s.i)), v = ev(s.e); sheet.vals[i] = v; sheet.tags[i] = 1; }
        else if (s.k === 'clear') { const i = ix(ev(s.i)); sheet.vals[i] = 0; sheet.tags[i] = 0; }
        else if (s.k === 'ask') { l[s.v] = yield { type: 'ask', line: s.line }; stats.asked = true; }
        else if (s.k === 'call') { if (depth >= 150) return { k: 'fail', line: s.line };
          const r = yield* call(s.fn, s.args.map(ev), depth + 1); if (r.k === 'give') l[s.v] = r.value; else { if (r.k === 'fail') r.deep = true; return r; } }
        else if (s.k === 'fail') { if (ev(s.c) !== 0) { stats.fails++; return { k: 'fail', line: s.line }; } }
        else if (s.k === 'if') { const r = yield* block(ev(s.c) !== 0 ? s.a : s.b); if (r) return r; }
        else if (s.k === 'try') { const c = copy(); tryDepth++; const r = yield* block(s.body); tryDepth--;
          if (r?.k === 'fail') { back(c); stats.tryRollbacks++; if (tryDepth) stats.nestedRollbacks++; if (r.deep) stats.calleeFails++; if (stats.asked) stats.failsAfterAsk++;
            const r2 = yield* block(s.other); if (r2) return r2; }
          else if (r) return r; }
        else if (s.k === 'break') return { k: 'break' };
        else if (s.k === 'stop') return { k: 'stop' };
        else if (s.k === 'give') return { k: 'give', value: ev(s.e) };
      }
      return null;
    }
    const r = (yield* block(fn.body)) ?? { k: 'give', value: 0 };
    stack.pop(); return r;
  }
  const start = copy(), r = yield* call(0, [], 1);
  if (r.k === 'fail') back(start);
  return { status: r.k === 'fail' ? ST.FAIL : ST.DONE, line: r.line, stats };
}

// ---------------------------------------------------------------- random scripts
const rng = seed => { let s = seed % 2147483646 + 1; const r = () => (s = (s * 48271) % 2147483647) / 2147483647; r.int = n => Math.floor(r() * n); return r; };
function randomProgram(r) {
  const NF = 3, fns = [];
  for (let n = 0; n < NF; n++) {
    const params = n ? 2 : 0, names = ['d', 'x', 'a', 'b', 'c'].slice(n ? 0 : 0);
    const work = [2, 3, 4]; if (!n) work.push(0, 1);
    let loopVars = 0, calls = 0;
    const val = () => r.int(3) === 0 ? r.int(1009) : r.int(8) === 0 ? CELL(['*', V(work[r.int(3)]), 7]) : V(r.int(5));
    const expr = () => r.int(2) ? val() : r.int(5) === 0 ? ['%', ['+', ['-', val(), val()], 2000003], 1009] : ['%', ['+', ['*', val(), 1 + r.int(30)], val()], 1009];
    const where = () => ['+', ['*', expr(), 5 + r.int(3)], r.int(9)];
    const fails = () => ['<', ['%', expr(), 3 + r.int(12)], 1];
    const stmt = (depth, inLoop) => {
      for (;;) {
        const k = r.int(16);
        if (k < 2) return { k: 'set', v: work[r.int(work.length)], e: expr() };
        if (k < 6) return { k: 'write', i: where(), e: expr() };
        if (k === 6) return { k: 'clear', i: where() };
        if (k === 7) return { k: 'ask', v: work[r.int(work.length)] };
        if (k === 8 && calls < 3) { calls++; const to = 1 + r.int(2); // recursion is bounded by d
          const c = { k: 'call', v: work[r.int(3)], fn: to, args: [n ? ['-', V(0), 1] : 3, expr()] };
          return n ? { k: 'if', c: ['<', 0, V(0)], a: [c], b: [] } : c; }
        if (k === 9) return { k: 'fail', c: fails() };
        if (k === 10 && depth < 3) return { k: 'if', c: ['<', expr(), expr()], a: list(depth + 1, inLoop), b: r.int(2) ? list(depth + 1, inLoop) : [] };
        if (k === 11 && depth < 2 && loopVars < 2) { const v = names.length; names.push('i' + loopVars++); return { k: 'loop', v, n: 1 + r.int(3), body: list(depth + 1, true) }; }
        if ((k === 12 || k === 13) && depth < 3) return { k: 'try', body: [...list(depth + 1, inLoop), ...(r.int(2) ? [r.int(2) ? { k: 'fail', c: fails() } : { k: 'fail', c: 1 }] : [])], other: list(depth + 1, inLoop) };
        if (k === 14 && inLoop && r.int(2)) return { k: 'break' };
        if (k === 15 && r.int(4) === 0) return n && r.int(3) ? { k: 'give', e: expr() } : { k: 'stop' };
      }
    };
    const list = (depth, inLoop) => Array.from({ length: 1 + r.int(depth ? 3 : 7) }, () => stmt(depth, inLoop));
    fns.push({ name: n ? 'f' + n : 'main', params, names, body: list(0, false) });
  }
  return number({ fns });
}
function randomSheet(r, N) { const tags = new Uint8Array(N), vals = new Float64Array(N);
  for (let i = 0; i < N; i++) if (r.int(3)) { tags[i] = 1; vals[i] = r.int(1009); } return { tags, vals }; }

// ---------------------------------------------------------------- tests (Node)
const same = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
const assert = (c, m) => { if (!c) throw new Error(m); };
function host(bins, N) {
  const mem = new WebAssembly.Memory({ initial: M.PAGES });
  const ex = Object.fromEntries(Object.entries(bins).map(([k, b]) => [k, new WebAssembly.Instance(new WebAssembly.Module(b), { env: { memory: mem, abort() { throw new Error('abort'); } } }).exports]));
  const i32 = new Int32Array(mem.buffer), f64 = new Float64Array(mem.buffer);
  const set = (o, v) => (i32[(M.CTL + o) >> 2] = v), get = o => i32[(M.CTL + o) >> 2];
  return { mem, ex, set, get, tags: new Uint8Array(mem.buffer, M.TAGS, N), vals: new Float64Array(mem.buffer, M.VALS, N), bp: new Uint8Array(mem.buffer, M.BP, 4096),
    answer: v => (f64[(M.CTL + C.answer) >> 3] = v), load(sheet) { this.tags.set(sheet.tags); this.vals.set(sheet.vals); this.bp.fill(0); set(C.dbg, 0); set(C.fuel, 0x7fffffff); set(C.slice, 0x7fffffff); } };
}
async function tests(seed) {
  const r = rng(seed), N = 5000, NP = 45, progs = [], totals = { programs: 0, runs: 0, stepsCompared: 0, asks: 0, fuelYields: 0, breakpointStops: 0, stoppedByPerson: 0, handOvers: 0, tryRollbacks: 0, nestedRollbacks: 0, calleeFails: 0, failsAfterAsk: 0, wholeRunFails: 0 };
  while (progs.length < NP) { const p = randomProgram(r), sheet = randomSheet(rng(seed + progs.length + 7), N);
    const g = reference(p, { tags: sheet.tags.slice(), vals: sheet.vals.slice() }); let n = 0, x = g.next(); while (!x.done && ++n < 1500) x = g.next(1 + n % 13);
    if (x.done && n > 6) { p.sheet = sheet; progs.push(p); } }
  const bins = {}; for (const b of ['R', 'D', 'B']) bins[b] = await compile(moduleFor(progs, b, N, 'any'));
  const h = host(bins, N);
  // drive compiled and reference together; `mode`: run | step | break
  function drive(k, build, journal, mode, opt = {}) {
    const prog = progs[k], m = meta(prog), sheet = { tags: prog.sheet.tags.slice(), vals: prog.sheet.vals.slice() };
    h.load(prog.sheet); let e = h.ex[build]; e.setJournal(journal); e[`p${k}_start`]();
    const slice = opt.slice ?? 0x7fffffff; h.set(C.slice, slice); h.set(C.fuel, slice);
    const lines = new Set(); if (mode === 'break') for (let i = 0; i < 4; i++) { const l = 1 + r.int(prog.src.length - 1); lines.add(l); h.bp[l] = 1; }
    if (mode !== 'run') { h.set(C.dbg, 1); h.set(C.limit, mode === 'step' ? 0x7fffffff : 0); }
    const g = reference(prog, sheet); let x = g.next(), events = 0, answers = 0; const what = `program ${k} build ${build} journal ${journal} ${mode} seed ${seed}`;
    for (;;) {
      // advance the reference to the next event the compiled script should stop at
      while (!x.done && x.value.type === 'line' && !(mode === 'step' || (mode === 'break' && lines.has(x.value.line)))) x = g.next();
      let s = e[`p${k}_run`]();
      while (s === ST.FUEL) { totals.fuelYields++; if (opt.stopAt !== undefined && events++ >= opt.stopAt) break; s = e[`p${k}_run`](); }
      if (opt.stopAt !== undefined && s !== ST.DONE && s !== ST.FAIL && (s === ST.FUEL || events++ >= opt.stopAt)) { // the Stop button
        e.abort_(); totals.stoppedByPerson++; assert(same(h.tags, prog.sheet.tags) && same(h.vals, prog.sheet.vals), what + ': Stop did not restore the sheet'); totals.runs++; return; }
      if (s === ST.STEP) { assert(!x.done && x.value.type === 'line', what + ': unexpected stop');
        const fr = frames(h.mem, m); assert(fr.at(-1).line === x.value.line, `${what}: stopped at line ${fr.at(-1).line}, expected ${x.value.line}`);
        assert(same(h.tags, sheet.tags) && same(h.vals, sheet.vals), what + ': sheet differs while paused');
        if (mode === 'step') totals.stepsCompared++; else totals.breakpointStops++;
        checkVars(fr, g, what); x = g.next(); continue; }
      if (s === ST.ASK) { assert(!x.done && x.value.type === 'ask', what + `: unexpected ask ${x.done ? 'after end' : x.value.type + x.value.line}`);
        assert(same(h.tags, sheet.tags) && same(h.vals, sheet.vals), what + ': sheet differs at ask');
        const a = 1 + (answers++ * 37) % 101; h.answer(a); x = g.next(a); totals.asks++;
        // start in the release build, press Step while a question is open: the debug build takes over the same memory
        if (opt.handOver && build === 'R' && e === h.ex.R) { e = h.ex.D; e.setJournal(journal); h.set(C.dbg, 1); h.set(C.limit, 0x7fffffff); mode = 'step'; totals.handOvers++; }
        continue; }
      assert(x.done, what + `: compiled ended early (status ${s}), reference at line ${x.value?.line}`);
      assert(s === x.value.status, `${what}: status ${s} != ${x.value.status}`);
      if (s === ST.FAIL) { assert(h.get(C.failLine) === x.value.line, `${what}: failed at line ${h.get(C.failLine)} != ${x.value.line}`); totals.wholeRunFails++; assert(same(sheet.tags, prog.sheet.tags), 'model'); }
      assert(same(h.tags, sheet.tags) && same(h.vals, sheet.vals), what + ': final sheet differs');
      if (mode === 'run' && opt.count) for (const key of ['tryRollbacks', 'nestedRollbacks', 'calleeFails', 'failsAfterAsk']) totals[key] += x.value.stats[key];
      totals.runs++; return;
    }
  }
  function checkVars(fr, g, what) {
    const model = g.stackView(); assert(fr.length === model.length, `${what}: ${fr.length} frames, expected ${model.length}`);
    fr.forEach((f, i) => { assert(f.fn === model[i].fn, what + ': wrong function');
      f.vars.forEach(([n, v], j) => assert(Object.is(v, model[i].vars[j]), `${what}: line ${f.line} ${f.fn}.${n} = ${v}, expected ${model[i].vars[j]}`)); });
  }
  for (let k = 0; k < NP; k++) {
    totals.programs++;
    for (const journal of [1, 2]) {
      drive(k, 'R', journal, 'run', { count: journal === 1 }); drive(k, 'D', journal, 'step'); drive(k, 'B', journal, 'step');
      drive(k, 'R', journal, 'run', { slice: 1 }); drive(k, 'D', journal, 'break'); drive(k, 'B', journal, 'break', { slice: 3 });
      drive(k, 'R', journal, 'run', { handOver: true });
      for (let i = 0; i < 3; i++) { drive(k, 'B', journal, 'step', { stopAt: r.int(60) }); drive(k, 'R', journal, 'run', { stopAt: r.int(8), slice: 1 }); }
    }
  }
  return totals;
}

// ---------------------------------------------------------------- a script to watch being stepped
const DEMO = () => number({ fns: [
  { name: 'main', params: 0, names: ['total', 'i', 'price', 'v'], body: [
    { k: 'loop', v: 1, n: 3, body: [
      { k: 'set', v: 2, e: CELL(V(1)) },
      { k: 'call', v: 3, fn: 1, args: [V(2)] },
      { k: 'write', i: ['+', V(1), 10], e: V(3) },
      { k: 'set', v: 0, e: ['+', V(0), V(3)] } ] } ] },
  { name: 'discount', params: 1, names: ['price', 'off'], body: [
    { k: 'set', v: 1, e: ['%', V(0), 10] },
    { k: 'give', e: ['-', V(0), V(1)] } ] },
] });
async function demo() {
  const prog = DEMO(), m = meta(prog), bin = await compile(moduleFor([prog], 'D', 1024, 'log')), h = host({ D: bin }, 1024), e = h.ex.D;
  const sheet = { tags: new Uint8Array(1024), vals: new Float64Array(1024) }; [25, 47, 99].forEach((v, i) => { sheet.vals[i] = v; sheet.tags[i] = 1; });
  h.load(sheet); e.start(); h.set(C.dbg, 1);
  console.log('\n--- stepping demo ---'); prog.src.forEach((s, i) => s && console.log(String(i).padStart(3), s));
  const go = (label, limit) => { h.set(C.limit, limit); const s = e.run(); if (s !== ST.STEP) return console.log(label, '-> finished');
    const fr = frames(h.mem, m); console.log(label.padEnd(10), `-> line ${String(fr.at(-1).line).padStart(2)} |`, fr.map(f => `${f.fn}(${f.vars.map(v => v.join('=')).join(' ')})`).join(' > ')); };
  const STEP = 0x7fffffff, here = () => h.get(C.top);
  for (let i = 0; i < 4; i++) go('step', STEP);
  go('step', STEP); go('step out', here() - 1);
  h.bp[5] = 1; go('run to bp', 0); go('run to bp', 0); go('step over', here());
  e.abort_(); console.log('stop       -> sheet restored:', same(h.vals, sheet.vals) && same(h.tags, sheet.tags));
}

// ---------------------------------------------------------------- question 3: an edit while the script is paused
async function concurrent() {
  // A1 and A2 hold 100 and 0. The script moves 5 from A1 to A2, asks, then fails.
  const prog = number({ fns: [{ name: 'main', params: 0, names: ['x'], body: [
    { k: 'write', i: 0, e: ['-', CELL(0), 5] }, { k: 'write', i: 1, e: ['+', CELL(1), 5] }, { k: 'ask', v: 0 }, { k: 'fail', c: 1 } ] }] });
  const bin = await compile(moduleFor([prog], 'R', 4096, 'any')), h = host({ R: bin }, 4096), e = h.ex.R;
  const sheet = { tags: new Uint8Array(4096), vals: new Float64Array(4096) }; sheet.vals.set([100, 0, 7]); sheet.tags.fill(1, 0, 3);
  const scenario = (journal, edit, undo) => { h.load(sheet); e.setJournal(journal); e.start(); assert(e.run() === ST.ASK, 'ask'); edit(); if (undo) undo(); else { h.answer(0); assert(e.run() === ST.FAIL, 'fail'); } return `A1=${h.vals[0]} A2=${h.vals[1]} A3=${h.vals[2]} A4=${h.vals[3]}`; };
  const out = {};
  out['start'] = 'A1=100 A2=0 A3=7 A4=0';
  out['undo log; person types A1=500 (a cell the script changed)'] = scenario(1, () => (h.vals[0] = 500)) + '   <- the 500 is gone, silently';
  out['chunk copies; person types A3=8 (a cell the script never touched)'] = scenario(2, () => (h.vals[2] = 8)) + '   <- the 8 is gone';
  out['undo log; host inserts a row above A1 (positions move)'] = scenario(1, () => { h.vals.copyWithin(1, 0, 4000); h.tags.copyWithin(1, 0, 4000); h.vals[0] = 0; }) + '   <- wrong cells "restored"; the sheet is corrupt';
  // merge rule: put a cell back only if it still holds what the script wrote
  out['merge ("keep my later edits"); person types A1=500'] = scenario(1, () => (h.vals[0] = 500), () => { const written = [95, 5]; for (const i of [1, 0]) if (h.vals[i] === written[i]) h.vals[i] = sheet.vals[i]; }) + '   <- 500 was typed looking at a half-done sheet';
  // block / hold: nothing but the script writes until it ends; held edits are applied afterwards, in order
  h.load(sheet); e.setJournal(1); e.start(); e.run(); const held = [[2, 8], [0, 500]]; h.answer(0); e.run(); for (const [i, v] of held) h.vals[i] = v;
  out['RECOMMENDED: edits wait until the script ends'] = `A1=${h.vals[0]} A2=${h.vals[1]} A3=${h.vals[2]} A4=${h.vals[3]}   <- script fully undone, both edits kept`;
  assert(h.vals[0] === 500 && h.vals[1] === 0 && h.vals[2] === 8, 'held');
  return out;
}

// ---------------------------------------------------------------- timing scripts
const N_BIG = 1 << 20, ROWS = 100000;
const CALLS = () => number({ fns: [ // a column calculation with a function call per row
  { name: 'main', params: 0, names: ['total', 'i', 'v'], body: [ { k: 'loop', v: 1, n: ROWS, body: [
    { k: 'call', v: 2, fn: 1, args: [V(1)] }, { k: 'set', v: 0, e: ['+', V(0), V(2)] } ] } ] },
  { name: 'line', params: 1, names: ['i', 'p', 'q', 'v'], body: [
    { k: 'set', v: 1, e: CELL(V(0)) }, { k: 'set', v: 2, e: CELL(['+', V(0), ROWS]) }, { k: 'set', v: 3, e: ['*', V(1), V(2)] },
    { k: 'if', c: ['<', 100, V(3)], a: [{ k: 'set', v: 3, e: ['*', V(3), 2] }], b: [] },
    { k: 'write', i: ['+', V(0), 2 * ROWS], e: V(3) }, { k: 'give', e: V(3) } ] } ] });
const TIGHT = () => number({ fns: [ { name: 'main', params: 0, names: ['a', 'b', 'i'], body: [ // nothing but arithmetic on variables
  { k: 'loop', v: 2, n: 1000000, body: [ { k: 'set', v: 0, e: ['+', V(0), V(2)] }, { k: 'set', v: 1, e: ['+', ['*', V(1), 1], V(0)] },
    { k: 'if', c: ['<', 1000000, V(0)], a: [{ k: 'set', v: 0, e: ['-', V(0), 1000000] }], b: [] } ] } ] } ] });
// write `count` cells `stride` apart, then ask (so the run can be stopped with everything still to undo)
const WRITES = (count, stride) => number({ fns: [ { name: 'main', params: 0, names: ['i', 'x'], body: [
  { k: 'loop', v: 0, n: count, body: [ { k: 'write', i: ['*', V(0), stride], e: V(0) } ] }, { k: 'ask', v: 1 } ] } ] });

async function timings() {
  const mods = {}, sizes = {};
  for (const [name, make] of [['calls', CALLS], ['tight', TIGHT]]) {
    mods[`${name} S`] = await compile(structured(make(), N_BIG, 'none'));
    for (const b of ['R', 'R0', 'D', 'B']) mods[`${name} ${b}`] = await compile(moduleFor([make()], b, N_BIG, 'none'));
  }
  const shapes = { '1 cell': [1, 1], '1,000 in a row (1 chunk)': [1000, 1], '1,000 spread (1,000 chunks)': [1000, 1024], '100,000 in a row (98 chunks)': [100000, 1], '100,000 spread (977 chunks)': [100000, 10] };
  for (const [s, [n, st]] of Object.entries(shapes)) for (const j of ['none', 'log', 'cow']) mods[`w ${s} ${j}`] = await compile(moduleFor([WRITES(n, st)], 'R', N_BIG, j));
  // size over a corpus of random scripts, so that one hand-picked script does not decide it
  { const r = rng(5), corpus = Array.from({ length: 25 }, () => randomProgram(r)), stmts = corpus.reduce((a, p) => a + p.fns.reduce((b, f) => b + layout(f).steps.filter(i => i.op === 'line').length, 0), 0);
    const empty = (await compile(moduleFor([number({ fns: [{ name: 'main', params: 0, names: ['x'], body: [] }] })], 'R', 5000, 'log'))).length;
    for (const b of ['R', 'D', 'B']) { const n = (await compile(moduleFor(corpus, b, 5000, 'log'))).length; sizes[`${b}, 25 random scripts (${stmts} statements)`] = `${n} B, ${((n - empty) / stmts).toFixed(0)} B per statement`; } }
  for (const k of Object.keys(mods)) if (k.startsWith('calls') || k.startsWith('tight')) sizes[k] = mods[k].length + ' B';
  const { wat } = await compile(moduleFor([CALLS()], 'D', N_BIG, 'log'), true);
  sizes['br_table used for the resume dispatch'] = /br_table/.test(wat);

  let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
  const browser = await pw.chromium.launch(), page = await browser.newPage();
  await page.route('https://spike.test/', r => r.fulfill({ contentType: 'text/html', body: '<p>', headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } }));
  await page.route('https://spike.test/m/*', r => r.fulfill({ contentType: 'application/wasm', body: Buffer.from(mods[decodeURIComponent(r.request().url().split('/m/')[1])]), headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' } }));
  // isolation only gives the page a finer clock
  await page.goto('https://spike.test/').catch(() => {});
  const res = await page.evaluate(async ({ names, M, C, ST, N, ROWS, shapes }) => {
    const mem = new WebAssembly.Memory({ initial: M.PAGES }), i32 = new Int32Array(mem.buffer), ex = {};
    for (const n of names) ex[n] = (await WebAssembly.instantiate(await (await fetch('/m/' + encodeURIComponent(n))).arrayBuffer(), { env: { memory: mem, abort() {} } })).instance.exports;
    const tags = new Uint8Array(mem.buffer, M.TAGS, N), vals = new Float64Array(mem.buffer, M.VALS, N), bp = new Uint8Array(mem.buffer, M.BP, 4096);
    let s = 1; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < ROWS; i++) { vals[i] = Math.floor(rnd() * 40); vals[ROWS + i] = Math.floor(rnd() * 10); tags[i] = tags[ROWS + i] = 1; }
    const set = (o, v) => (i32[(M.CTL + o) >> 2] = v);
    const med = a => a.sort((x, y) => x - y)[a.length >> 1];
    const prep = e => { e.start(); set(C.dbg, 0); set(C.fuel, 0x7fffffff); set(C.slice, 0x7fffffff); };
    const out = { clockIsolated: crossOriginIsolated, notSteppingMs: {}, undo: {} };
    const variants = { S: ['S', 0], R: ['R', 0], R0: ['R0', 0], 'D, debugger off': ['D', 0], 'D, a breakpoint set elsewhere': ['D', 1], 'B, debugger off': ['B', 0], 'B, a breakpoint set elsewhere': ['B', 1] };
    for (const work of ['calls', 'tight']) {
      const t = {}, results = new Set();
      for (let pass = 0; pass < 14; pass++) for (const [label, [b, dbg]] of Object.entries(variants)) {
        const e = ex[`${work} ${b}`]; const ts = [];
        for (let k = 0; k < 3; k++) { prep(e); if (dbg) { set(C.dbg, 1); set(C.limit, 0); bp.fill(0); bp[4000] = 1; } const t0 = performance.now(); const st = e.run(); ts.push(performance.now() - t0); if (st !== ST.DONE) throw new Error(label + ' status ' + st); }
        if (work === 'calls') { let sum = 0; for (let i = 2 * ROWS; i < 3 * ROWS; i++) sum += vals[i]; results.add(sum); }
        if (pass > 3) (t[label] ??= []).push(...ts);
      }
      if (results.size > 1) throw new Error('builds disagree');
      for (const [l, a] of Object.entries(t)) out.notSteppingMs[`${work === 'calls' ? '100,000 rows with a call' : '1M turns, variables only'} | ${l}`] = `${med(a).toFixed(2)}  (${(med(a) / med(t.R)).toFixed(2)}x R)`;
    }
    for (const [shape, [n]] of Object.entries(shapes)) for (const j of ['none', 'log', 'cow']) {
      const e = ex[`w ${shape} ${j}`], small = n < 100000, inner = n === 1 ? 2000 : n === 1000 ? (shape.includes('spread') ? 4 : 200) : 1;
      const once = () => { prep(e); if (e.run() !== ST.ASK) throw new Error('no ask'); };
      const forward = [], whole = [], back = [];
      for (let rep = 0; rep < 16; rep++) {
        let t0 = performance.now(); for (let k = 0; k < inner; k++) once(); const f = (performance.now() - t0) / inner;
        if (j !== 'none') { if (inner > 1) { t0 = performance.now(); for (let k = 0; k < inner; k++) { once(); e.abort_(); } whole.push((performance.now() - t0) / inner - f); }
          else { once(); t0 = performance.now(); e.abort_(); back.push(performance.now() - t0); } }
        if (rep > 4) forward.push(f);
      }
      const row = (out.undo[shape] ??= {});
      row[`${j}: run us`] = +(med(forward) * 1000).toFixed(2);
      if (j !== 'none') row[`${j}: rollback us`] = +(med((inner > 1 ? whole : back).slice(5)) * 1000).toFixed(2);
    }
    // exactness after rollback at full size, and memory the journal took
    for (const j of ['log', 'cow']) for (const shape of Object.keys(shapes)) { const e = ex[`w ${shape} ${j}`]; const before = vals.slice(0, N), bt = tags.slice(0, N); prep(e); e.run();
      const used = j === 'log' ? i32[(M.CTL + C.logN) >> 2] * 16 : i32[(M.CTL + C.snapN) >> 2] * (16 + 9216); e.abort_();
      for (let i = 0; i < N; i++) if (!Object.is(vals[i], before[i]) || tags[i] !== bt[i]) throw new Error(`${shape} ${j}: cell ${i} not restored`);
      out.undo[shape][`${j}: journal bytes`] = used; }
    return out;
  }, { names: Object.keys(mods), M, C, ST, N: N_BIG, ROWS, shapes });
  console.log('\n--- chromium', browser.version(), '---'); await browser.close();
  console.log(JSON.stringify(res, null, 1));
  console.log('code size', JSON.stringify(sizes, null, 1));
}

// a failed `try` in a loop must not pile up journal; and recursion past 150 fails and is undone
async function limits() {
  const loop = number({ fns: [{ name: 'main', params: 0, names: ['i', 'j'], body: [ { k: 'try', body: [ { k: 'loop', v: 0, n: 5000, body: [
    { k: 'try', body: [ { k: 'write', i: V(0), e: 1 }, { k: 'write', i: 2000, e: V(0) } ], other: [] } ] } ], other: [] } ] }] });
  const deep = number({ fns: [ { name: 'main', params: 0, names: ['x'], body: [ { k: 'write', i: 0, e: 9 }, { k: 'call', v: 0, fn: 1, args: [0] } ] },
    { name: 'down', params: 1, names: ['n', 'x'], body: [ { k: 'call', v: 1, fn: 1, args: [['+', V(0), 1]] } ] } ] });
  const h = host({ a: await compile(moduleFor([loop], 'R', 8192, 'any')), b: await compile(moduleFor([deep], 'D', 8192, 'log')) }, 8192);
  const zero = { tags: new Uint8Array(8192), vals: new Float64Array(8192) }, out = {};
  for (const [j, name] of [[1, 'log'], [2, 'cow']]) { h.load(zero); const e = h.ex.a; e.setJournal(j); e.start(); assert(e.run() === ST.DONE, 'loop');
    out[`try inside a loop, 5,000 turns: ${name} entries left`] = h.get(j === 1 ? C.logN : C.snapN); e.abort_(); assert(same(h.vals, zero.vals) && same(h.tags, zero.tags), 'loop restore'); }
  h.load(zero); h.ex.b.start(); const s = h.ex.b.run(); assert(s === ST.FAIL && same(h.vals, zero.vals), 'deep'); out['recursion past 150'] = 'fails and is undone';
  return out;
}

// ----------------------------------------------------------------
const seed = Number(process.argv[2] ?? 1), only = process.env.ONLY;
if (only !== 'time') {
  console.log('seed', seed, JSON.stringify(await tests(seed), null, 1));
  console.log('limits', JSON.stringify(await limits(), null, 1));
  console.log('an edit while paused', JSON.stringify(await concurrent(), null, 1));
  await demo();
}
if (only !== 'test') await timings();
