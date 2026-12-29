// Writes small modules by hand, with the same imports as the core's, and runs each three ways.
import { parts } from './drive.mjs';

const vec = (...items) => [...leb(items.length), ...items.flat()], str = s => [s.length, ...Buffer.from(s)];
export const leb = n => { const out = []; do { out.push(n % 128 | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return out; };
export const sleb = n => { n = BigInt(n); const out = []; for (;;) { const b = Number(n & 127n); n >>= 7n; if (n === 0n && !(b & 64) || n === -1n && b & 64) return [...out, b]; out.push(b | 128); } };
const part = (id, body) => [id, ...leb(body.length), ...body];
export const I = 0x7f, L = 0x7e, D = 0x7c;
export const get = n => [0x20, ...leb(n)], set = n => [0x21, ...leb(n)], tee = n => [0x22, ...leb(n)], int = n => [0x41, ...sleb(n | 0)], long = n => [0x42, ...sleb(BigInt.asIntN(64, BigInt(n)))];
/** An f64 by its bits. */
export const bits = n => [0x44, ...Array.from({ length: 8 }, (_, i) => Number(n >> BigInt(8 * i) & 255n))];
/** `types`: [params, results]. `funcs`: { type, locals, code }. The last is exported as k0. Type 0 is always a library function, 1 a kernel. */
export function module(funcs, types = []) {
  const all = [[[I, I, I], []], [[I, I], [I]], ...types];
  return new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0,
    ...part(1, vec(...all.map(([p, r]) => [0x60, p.length, ...p, r.length, ...r]))),
    ...part(2, vec([...str('g'), ...str('memory'), 2, 0, 1], [...str('g'), ...str('fuel'), 3, I, 1], [...str('g'), ...str('lib'), 1, 0x70, 0, 0])),
    ...part(3, vec(...funcs.map(f => leb(f.type ?? 1)))),
    ...part(7, vec([...str('k0'), 0, ...leb(funcs.length - 1)])),
    ...part(10, vec(...funcs.map(({ locals = [], code }) => { const body = [...vec(...locals.map(t => [1, t])), ...code, 0x0b]; return [...leb(body.length), ...body]; })))]);
}

/** Runs of k0 before its source is written, and some to spare. */
const WARM = 450;
/**
 * A module in real WebAssembly, in closures and in source, each with its own memory. `library(i, view, args, count, out)`
 * is what the module calls. Only the first `used` bytes of memory are looked at. `run(before, frame, n)` lets each start from the same memory and gives the answers of all three.
 */
export function three(bytes, library = () => {}, warm = () => {}, used = 65536) {
  let asked = 0;
  const machine = (WA, memory, grow) => {
    const fuel = new WA.Global({ value: 'i32', mutable: true }, 0), lib = new WA.Table({ element: 'anyfunc', initial: 8 });
    const call = i => (a, n, out) => library(i, new DataView(memory.buffer), a, n, out, grow);
    for (let i = 0; i < 4; i++) lib.set(i, WA === WebAssembly ? shell(call(i)) : call(i));
    const { k0 } = new WA.Instance(new WA.Module(bytes), { g: { memory, fuel, lib } }).exports;
    return (before, frame, n, fuelBefore = 1000) => {
      new Uint8Array(memory.buffer).fill(0, 0, used); new Uint8Array(memory.buffer).set(before); fuel.value = fuelBefore;
      let gave; try { gave = k0(frame, n); } catch (e) { if (!(e instanceof WebAssembly.RuntimeError || e instanceof RangeError || /unreachable|library/.test(e.message))) throw e; return { trap: true }; }
      return { gave, fuel: fuel.value, memory: Buffer.from(memory.buffer.slice(0, used)).toString('latin1') };
    };
  };
  const real = new WebAssembly.Memory({ initial: 1 }), plain = () => { const m = { buffer: new ArrayBuffer(65536) }; return [m, () => { const b = new ArrayBuffer(m.buffer.byteLength + 65536); new Uint8Array(b).set(new Uint8Array(m.buffer)); m.buffer.transfer?.(); m.buffer = b; }]; };
  const all = [machine(WebAssembly, real, () => real.grow(1)), machine(parts.imitation(() => false), ...plain()), machine(parts.imitation(() => { asked++; return true; }), ...plain())];
  for (let i = 0; i < WARM; i++) warm(all[2]);
  const run = (...a) => all.map(f => f(...a));
  return { run, source: () => asked > 0 };
}
/** A JavaScript function as one that a WebAssembly table takes. */
export function shell(f, params = [I, I, I], results = []) {
  const m = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...part(1, vec([0x60, params.length, ...params, results.length, ...results])), ...part(2, vec([...str('a'), ...str('f'), 0, 0])), ...part(7, vec([...str('f'), 0, 0]))]);
  return new WebAssembly.Instance(new WebAssembly.Module(m), { a: { f } }).exports.f;
}
