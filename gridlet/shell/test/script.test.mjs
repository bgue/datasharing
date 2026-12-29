// Compiled scripts in real WebAssembly: the core's own store, compiler and runner with a one-sheet book in place of packet E.
// Run: node --test test/script.test.mjs. The first run builds test/script/core, which needs cargo and its wasm32 target.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test, { before } from 'node:test';

const crate = fileURLToPath(new URL('./script/core/', import.meta.url));
let core, fuel, said;

before(() => {
  execFileSync('cargo', ['rustc', '--quiet', '--release', '--offline', '-j2', '--target', 'wasm32-unknown-unknown', '--', '-C', 'link-args=--export-table --growable-table'], { cwd: crate, stdio: 'inherit' });
  fuel = new WebAssembly.Global({ value: 'i32', mutable: true }, 0);
  const lib = new WebAssembly.Table({ element: 'anyfunc', initial: 1024 });
  const text = (at, n) => new TextDecoder().decode(new Uint8Array(core.memory.buffer, at, n));
  const host = {
    compile(at, n, count) {
      const module = new WebAssembly.Module(new Uint8Array(core.memory.buffer, at, n).slice());
      const k = new WebAssembly.Instance(module, { g: { memory: core.memory, fuel, lib } }).exports;
      const first = core.__indirect_function_table.grow(count);
      for (let i = 0; i < count; i++) core.__indirect_function_table.set(first + i, k[`k${i}`]);
      return first;
    },
    library: (place, index) => lib.set(place, core.__indirect_function_table.get(index)),
    set_fuel: n => { fuel.value = n; },
    seed: () => 1, release() {}, fuel: () => fuel.value, now: () => performance.now(), random: () => Math.random(), answer() {}, changed() {}, today: () => 0,
    said: (what, n, at, length) => said.push([['tell', 'failed', 'kept', 'mistake', 'stopped'][what], n, text(at, length)]),
  };
  core = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(crate + 'target/wasm32-unknown-unknown/release/script_bench.wasm')), { host }).exports;
  core.bench_start();
});

/** Runs lines in a handler. Gives what happened, how many slices it took, and milliseconds. */
function run(body, slices = 0xffffffff, before = '') {
  const bytes = new TextEncoder().encode(`${before}on open\n${body}\nend`), at = core.bench_alloc(bytes.length);
  new Uint8Array(core.memory.buffer, at, bytes.length).set(bytes);
  said = [];
  const start = performance.now(), n = core.bench_run(at, bytes.length, slices) >>> 0;
  return { said, slices: n, ms: performance.now() - start };
}
/** The best of a few, since the browser's compiler improves code as it runs. */
function best(name, body, check, before) {
  const all = Array.from({ length: 5 }, () => { const r = run(body, undefined, before); check(r); return r.ms; });
  console.log(`${name}: ${Math.min(...all).toFixed(1)} ms (first ${all[0].toFixed(1)} ms)`);
  return Math.min(...all);
}

test('runs, tells, fails and is undone', () => {
  assert.deepEqual(run('set a1 to 5\ntell a1 * 2\ntell "é" & a1').said, [['tell', 0, '10'], ['tell', 0, 'é5'], ['kept', 1, '']]);
  assert.deepEqual(run('set a1 to 6\nset a2 to "x"\nset a3 to a2 + 1').said, [['failed', 4, 'Can\'t use "x" as a number.']]);
  assert.deepEqual(run('tell a1 & isblank').said[0].slice(0, 2), ['mistake', 2]);
  assert.deepEqual(run('tell a1 & a2').said[0], ['tell', 0, '5']);
});
test('an endless loop can be stopped', () => {
  const r = run('repeat while yes\nset a1 to a1 + 1\nend', 10);
  assert.deepEqual([r.slices, r.said], [11, [['stopped', 0, '']]]);
  assert.deepEqual(run('tell a1').said[0], ['tell', 0, '5']);
});
test('speed', () => {
  const tells = want => r => assert.deepEqual(r.said[0], ['tell', 0, want]);
  const loop = best('1,000,000 loop turns, set n to n + 1', 'set n to 0\nrepeat 1000000 times\nset n to n + 1\nend\ntell n', tells('1000000'));
  best('1,000,000 turns of repeat while, with an if', 'set n to 0\nset k to 0\nrepeat while n < 1000000\nset n to n + 1\nif n > 500000 then\nset k to k + n\nend\nend\ntell k', tells('375000250000'));
  best('1,000,000 calls of a function', 'set n to 0\nrepeat 1000000 times\nset n to f(n)\nend\ntell n', tells('1000000'), 'to f(x)\ngive x + 1\nend\n');
  const writes = best('100,000 cell writes', 'set n to 0\nrepeat for each row in Sheet\nset n to n + 1\nset row.two to n\nend', r => assert.deepEqual(r.said, [['kept', 100000, '']]));
  best('100,000 cell writes undone', 'set n to 0\nrepeat for each row in Sheet\nset n to n + 1\nset row.three to n\nend\nset a9 to 1 / 0', r => assert.equal(r.said[0][0], 'failed'));
  best('100,000 cells read and added up', 'set n to 0\nrepeat for each row in Sheet\nset n to n + row.two\nend\ntell n', tells('5000050000'));
  // Far slower than measured, to notice only a real mistake on a busy machine.
  assert.ok(loop < 1000 && writes < 1000, `${loop} ms, ${writes} ms`);
});
