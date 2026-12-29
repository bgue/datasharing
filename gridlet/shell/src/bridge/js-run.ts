import type { Expr, Func, Read, Step } from './js-read';

/*
 * Runs what `read` gives. Each expression and step becomes a closure, which needs nothing that a security policy forbids.
 * What runs often is written as JavaScript source instead where `new Function` is allowed, which is several times faster.
 *
 * For closures, steps are one flat list, and a jump gives the place to go on. So however many blocks are inside each other,
 * as in a long script, running them doesn't use up the stack.
 */

/** An f64 that is not a number, bit by bit: some engines keep only one such value, but a problem's payload can look like any. In sums it is NaN. */
export class Odd { constructor(readonly lo: number, readonly hi: number) {} valueOf() { return NaN; } }
type Real = number; // Or an `Odd`. The types don't say so, because sums and comparisons may treat it as a number.
const odd = (lo: number, hi: number) => new Odd(lo, hi) as unknown as Real;

const scratch = new ArrayBuffer(8), asReal = new Float64Array(scratch), asInts = new Int32Array(scratch), asLong = new BigUint64Array(scratch);
const real = (lo: number, hi: number): Real => { asInts[0] = lo; asInts[1] = hi; const x = asReal[0]!; return x === x ? x : odd(lo, hi); };
const split = (x: Real | Odd) => { if (typeof x === 'number') asReal[0] = x; else { asInts[0] = x.lo; asInts[1] = x.hi; } };
const outside = (): never => { throw new RangeError('memory access out of bounds'); };

/** The shared memory, as the last look at it found it. Addresses are from 0 up and may lie outside, which is an error as in WebAssembly. */
export class Memory {
  private u8!: Uint8Array; private i32!: Int32Array; private f64!: Float64Array; private size = 0; private buffer: ArrayBufferLike | null = null;
  constructor(private from: { readonly buffer: ArrayBufferLike }) { this.look(); }
  /** Needed after anything that can make the memory grow: whenever the core has run. */
  look() {
    const b = this.from.buffer;
    if (b === this.buffer) return;
    this.buffer = b; this.size = b.byteLength;
    this.u8 = new Uint8Array(b); this.i32 = new Int32Array(b); this.f64 = new Float64Array(b);
  }
  g1(a: number): number { return a < this.size ? this.u8[a]! : outside(); }
  g4(a: number): number {
    if (a + 4 > this.size) outside();
    if (!(a & 3)) return this.i32[a / 4]!;
    const m = this.u8; return m[a]! | m[a + 1]! << 8 | m[a + 2]! << 16 | m[a + 3]! << 24;
  }
  g8(a: number): Real {
    if (a + 8 > this.size) outside();
    if (a & 7) return real(this.g4(a), this.g4(a + 4));
    const x = this.f64[a / 8]!;
    return x === x ? x : odd(this.i32[a / 4]!, this.i32[a / 4 + 1]!);
  }
  gl(a: number): bigint { const lo = this.g4(a), hi = this.g4(a + 4); asInts[0] = lo; asInts[1] = hi; return asLong[0]!; }
  s1(a: number, n: number) { if (a >= this.size) outside(); this.u8[a] = n; }
  s4(a: number, n: number) {
    if (a + 4 > this.size) outside();
    if (!(a & 3)) { this.i32[a / 4] = n; return; }
    const m = this.u8; m[a] = n; m[a + 1] = n >> 8; m[a + 2] = n >> 16; m[a + 3] = n >> 24;
  }
  s8(a: number, x: Real) {
    if (a + 8 > this.size) outside();
    if (typeof x === 'number' && !(a & 7)) this.f64[a / 8] = x; else { split(x); this.pair(a, asInts[0]!, asInts[1]!); }
  }
  sl(a: number, n: bigint) { asLong[0] = n; this.pair(a, asInts[0]!, asInts[1]!); }
  pair(a: number, lo: number, hi: number) { if (a + 8 > this.size) outside(); this.s4(a, lo); this.s4(a + 4, hi); }
  copy(to: number, from: number) { this.pair(to, this.g4(from), this.g4(from + 4)); }
  fill(a: number, n: number, count: number) { if (a + count > this.size) outside(); this.u8.fill(n, a, a + count); }
}
export interface Around { memory: Memory; fuel: { value: number }; library: { get(i: number): unknown } }
type Any = number | bigint;
type Call = (...args: Any[]) => number;
type Locals = Any[];
type Get<T = number> = (l: Locals) => T;

const M64 = (1n << 64n) - 1n;
/** What closures and source both use. */
const help = {
  real,
  abs: (x: Real | Odd): Real => typeof x === 'number' ? Math.abs(x) : odd(x.lo, x.hi & 0x7fffffff),
  trunc32: (x: Real) => { x = +x; return x >= 1 ? x >= 4294967296 ? -1 : x | 0 : 0; },
  trunc64: (x: Real) => { x = +x; return x >= 1 ? x >= 18446744073709551616 ? M64 : BigInt(Math.trunc(x)) : 0n; },
  bits: (x: Real) => { split(x); return asLong[0]!; },
  low: (x: Real) => { split(x); return asInts[0]!; },
  unbits: (n: bigint) => { asLong[0] = n; return real(asInts[0]!, asInts[1]!); },
  wrap: (n: bigint) => Number(BigInt.asIntN(32, n)),
  cut: (n: bigint) => BigInt.asUintN(64, n),
  /** WebAssembly works out both before it chooses. */
  pick: <T>(a: T, b: T, c: number) => c ? a : b,
  trap: (): never => { throw new Error('unreachable'); },
  library: (f: unknown): Call => typeof f === 'function' ? f as Call : (() => { throw new TypeError('no such library function'); })(),
};

/** After so many calls and turns of loops, writing source is worth it. */
const OFTEN = 400;
/** Blocks inside each other that every browser's parser can take. */
const DEEP = 200;
/** The place after the last step of any function. */
const DONE = 2 ** 30;

/** `source` says whether `new Function` may be used, and is asked only when that would help. */
export function functions({ funcs }: Read, around: Around, source: () => boolean): Call[] {
  /** The second answer of the function that has just returned. No function gives more than two. */
  const back = { second: 0 as Any };
  const calls: Call[] = funcs.map((f, self) => {
    let code: Get[] | null = null, quick: Call | null = null, heat = 0;
    return (...l) => {
      if (quick) return quick(...l); // the core's table still holds this one
      if (heat > OFTEN && f.depth <= DEEP && source()) {
        // A parser may give up on what is very long. Closures always work.
        try { return (quick = calls[self] = written(f, around, calls, back))(...l); } catch (e) { if (quick || !(e instanceof SyntaxError || e instanceof RangeError)) throw e; heat = -Infinity; }
      }
      heat++;
      const c = code ??= closures(f.steps, around, calls, back);
      for (const x of f.locals) l.push(x);
      for (let at = 0; at < DONE;) {
        const to = c[at]!(l);
        if (to < 0) at++; else { if (to <= at) heat++; at = to; }
      }
      return l[0] as number; // where `return` has put it
    };
  });
  return calls;
}

// ---- closures

const NEXT = -1;
function closures(steps: Step[], { memory: m, fuel, library }: Around, calls: Call[], back: { second: Any }): Get[] {
  // Where each block starts, has its `else`, and ends.
  const start = new Map<number, number>(), other = new Map<number, number>(), end = new Map<number, number>(), loops = new Set<number>();
  let at = 0;
  for (const s of steps) switch (s.do) {
    case 'block': break;
    case 'loop': loops.add(s.id); start.set(s.id, at); break;
    case 'else': at++; other.set(s.id, at); break;
    case 'end': end.set(s.id, at); break;
    default: at++;
  }
  const place = (id: number) => (loops.has(id) ? start : end).get(id)!;
  const local = (e: Expr) => e.op === 'get' ? e.local : -1, fixed = (e: Expr | undefined) => e?.op === 'i' ? e.n : null;

  const address = (e: Expr, plus: number): Get => {
    const x = local(e), a = int(e);
    if (e.op === 'i.add') {
      const [u, v, k] = [local(e.a), local(e.b!), fixed(e.b)];
      if (u >= 0 && v >= 0) return l => ((l[u] as number) + (l[v] as number) >>> 0) + plus;
      if (u >= 0 && k !== null) return l => ((l[u] as number) + k >>> 0) + plus;
    }
    return x >= 0 ? l => ((l[x] as number) >>> 0) + plus : l => (a(l) >>> 0) + plus;
  };
  const any = (e: Expr): Get<Any> => e.op[0] === 'l' ? long(e) : e.op[0] === 'd' ? num(e) : int(e);
  /** For what is the same for every type; the caller knows which it is. */
  const plain = (e: Expr): Get<Any> => {
    switch (e.op) {
      case 'get': { const x = e.local; return l => l[x]!; }
      case 'tee': { const x = e.local, a = any(e.a); return l => l[x] = a(l); }
      case 'select': { const a = any(e.a), b = any(e.b), c = int(e.c); return l => { const x = a(l), y = b(l); return c(l) ? x : y; }; }
      default: throw Error(e.op);
    }
  };
  const int = (e: Expr): Get => {
    switch (e.op) {
      case 'i': { const { n } = e; return () => n; }
      case 'fuel': return () => fuel.value;
      case 'i.load': { const a = address(e.a, e.at); return l => m.g4(a(l)); }
      case 'i.load8': { const a = address(e.a, e.at); return l => m.g1(a(l)); }
      case 'i.eqz': { const a = int(e.a); return l => a(l) === 0 ? 1 : 0; }
      case 'i.wrap': { if (e.a.op === 'l.bits') { const a = num(e.a.a); return l => help.low(a(l)); } const a = long(e.a); return l => help.wrap(a(l)); }
      case 'i.trunc_u': { const a = num(e.a); return l => help.trunc32(a(l)); }
      case 'i.leq': { const a = long(e.a), b = long(e.b!); return l => a(l) === b(l) ? 1 : 0; }
    }
    if (e.op.startsWith('i.d')) {
      const { op, a: x, b: y } = e as { op: string; a: Expr; b: Expr };
      const a = num(x), b = num(y);
      switch (op) {
        case 'i.deq': return l => +a(l) === +b(l) ? 1 : 0;
        case 'i.dne': return l => +a(l) !== +b(l) ? 1 : 0;
        case 'i.dlt': return l => a(l) < b(l) ? 1 : 0;
        case 'i.dgt': return l => a(l) > b(l) ? 1 : 0;
        case 'i.dle': return l => a(l) <= b(l) ? 1 : 0;
      }
    }
    if (!/^i\./.test(e.op)) return plain(e) as Get;
    const { op, a: x, b: y } = e as { op: string; a: Expr; b: Expr }, a = int(x), k = fixed(y), u = local(x);
    if (k !== null) {
      const n = k >>> 0;
      switch (op) { // against a constant, mostly tags
        case 'i.add': return u >= 0 ? l => (l[u] as number) + k | 0 : l => a(l) + k | 0;
        case 'i.eq': return u >= 0 ? l => l[u] === k ? 1 : 0 : l => a(l) === k ? 1 : 0;
        case 'i.lt_u': return u >= 0 ? l => (l[u] as number) >>> 0 < n ? 1 : 0 : l => a(l) >>> 0 < n ? 1 : 0;
        case 'i.and': return l => a(l) & k;
        case 'i.shl': return l => a(l) << k;
      }
    }
    const b = int(y);
    switch (op) {
      case 'i.add': return l => a(l) + b(l) | 0;
      case 'i.sub': return l => a(l) - b(l) | 0;
      case 'i.and': return l => a(l) & b(l);
      case 'i.or': return l => a(l) | b(l);
      case 'i.xor': return l => a(l) ^ b(l);
      case 'i.shl': return l => a(l) << b(l);
      case 'i.eq': return l => a(l) === b(l) ? 1 : 0;
      case 'i.ne': return l => a(l) !== b(l) ? 1 : 0;
      case 'i.lt_u': return l => a(l) >>> 0 < b(l) >>> 0 ? 1 : 0;
      case 'i.gt_u': return l => a(l) >>> 0 > b(l) >>> 0 ? 1 : 0;
      case 'i.ge_u': return l => a(l) >>> 0 >= b(l) >>> 0 ? 1 : 0;
      case 'i.le_s': return l => a(l) <= b(l) ? 1 : 0;
      case 'i.ge_s': return l => a(l) >= b(l) ? 1 : 0;
      default: throw Error(op);
    }
  };
  const num = (e: Expr): Get<Real> => {
    switch (e.op) {
      case 'd': { const x = real(e.lo, e.hi); return () => x; }
      case 'd.load': { const a = address(e.a, e.at); return l => m.g8(a(l)); }
      case 'd.abs': { const a = num(e.a); return l => help.abs(a(l)); }
      case 'd.convert_u': { const a = int(e.a); return l => a(l) >>> 0; }
      case 'd.bits': { if (e.a.op === 'l.load') { const a = address(e.a.a, e.a.at); return l => m.g8(a(l)); } const a = long(e.a); return l => help.unbits(a(l)); }
      case 'd.add': { const a = num(e.a), b = num(e.b!); return l => a(l) + b(l); }
      case 'd.sub': { const a = num(e.a), b = num(e.b!); return l => a(l) - b(l); }
      case 'd.mul': { const a = num(e.a), b = num(e.b!); return l => a(l) * b(l); }
      case 'd.div': { const a = num(e.a), b = num(e.b!); return l => a(l) / b(l); }
      default: return plain(e) as Get;
    }
  };
  const long = (e: Expr): Get<bigint> => {
    switch (e.op) {
      case 'l': { const { n } = e; return () => n; }
      case 'l.load': { const a = address(e.a, e.at); return l => m.gl(a(l)); }
      case 'l.load8': { const a = address(e.a, e.at); return l => BigInt(m.g1(a(l))); }
      case 'l.load32': { const a = address(e.a, e.at); return l => BigInt(m.g4(a(l)) >>> 0); }
      case 'l.extend_u': { const a = int(e.a); return l => BigInt(a(l) >>> 0); }
      case 'l.bits': { const a = num(e.a); return l => help.bits(a(l)); }
      case 'l.trunc_u': { const a = num(e.a); return l => help.trunc64(a(l)); }
      case 'l.add': { const a = long(e.a), b = long(e.b!); return l => help.cut(a(l) + b(l)); }
      case 'l.and': { const a = long(e.a), b = long(e.b!); return l => a(l) & b(l); }
      case 'l.or': { const a = long(e.a), b = long(e.b!); return l => a(l) | b(l); }
      case 'l.shl': { const a = long(e.a), b = long(e.b!); return l => help.cut(a(l) << (b(l) & 63n)); }
      case 'l.shr_u': { const a = long(e.a), b = long(e.b!); return l => a(l) >> (b(l) & 63n); }
      default: return plain(e) as Get<bigint>;
    }
  };

  const code: Get[] = [];
  for (const s of steps) code.push(...one(s));
  return code;

  function one(s: Step): Get[] {
    switch (s.do) {
      case 'block': case 'loop': case 'end': return [];
      case 'set': { const x = s.local, a = any(s.a); return [l => { l[x] = a(l); return NEXT; }]; }
      case 'fuel': { const a = int(s.a); return [l => { fuel.value = a(l); return NEXT; }]; }
      case 'eval': { const a = any(s.a); return [l => { a(l); return NEXT; }]; }
      case 'i.store': { const a = address(s.a, s.at), b = int(s.b); return [l => { m.s4(a(l), b(l)); return NEXT; }]; }
      case 'i.store8': { const a = address(s.a, s.at), b = int(s.b); return [l => { m.s1(a(l), b(l)); return NEXT; }]; }
      case 'd.store': { const a = address(s.a, s.at), b = num(s.b); return [l => { m.s8(a(l), b(l)); return NEXT; }]; }
      case 'l.store': {
        const a = address(s.a, s.at), v = s.b;
        if (v.op === 'l.extend_u') { const b = int(v.a); return [l => { m.pair(a(l), b(l), 0); return NEXT; }]; }
        if (v.op === 'l.load') { const b = address(v.a, v.at); return [l => { m.copy(a(l), b(l)); return NEXT; }]; }
        const b = long(v); return [l => { m.sl(a(l), b(l)); return NEXT; }];
      }
      case 'fill': { const a = int(s.a), b = int(s.b), c = int(s.c); return [l => { m.fill(a(l) >>> 0, b(l), c(l) >>> 0); return NEXT; }]; }
      case 'call': {
        const f = s.func, args = s.args.map(any), [x, y] = s.into;
        return [l => {
          const given: Any[] = [];
          for (const a of args) given.push(a(l));
          const got = calls[f]!(...given);
          if (x !== undefined) { l[x] = got; if (y !== undefined) l[y] = back.second; }
          return NEXT;
        }];
      }
      case 'library': {
        const [a, b, c] = s.args.map(int) as [Get, Get, Get], f = int(s.place);
        return [l => { const x = a(l), y = b(l), z = c(l); help.library(library.get(f(l) >>> 0))(x, y, z); m.look(); return NEXT; }];
      }
      case 'trap': return [help.trap];
      case 'return': {
        const [a, b] = s.args.map(any);
        if (!a) return [() => DONE];
        return [b ? l => { const x = a(l); back.second = b(l); l[0] = x; return DONE; } : l => { l[0] = a(l); return DONE; }];
      }
      case 'jump': { const to = place(s.to); return [() => to]; }
      case 'jump_if': { const a = int(s.a), to = place(s.to); return [l => a(l) ? to : NEXT]; }
      case 'jump_table': { const a = int(s.a), to = s.to.map(place), last = to.length - 1; return [l => to[Math.min(a(l) >>> 0, last)]!]; }
      case 'if': { const a = int(s.a), to = other.get(s.id) ?? end.get(s.id)!; return [l => a(l) ? NEXT : to]; }
      case 'else': { const to = end.get(s.id)!; return [() => to]; }
    }
  }
}

// ---- source

/** `l3` is a local, `b3` a block. The rest are the names in the first line of what is made. */
function written(f: Func, { memory, fuel, library }: Around, calls: Call[], back: { second: Any }): Call {
  const odds: Real[] = [], loops = new Set<number>();
  /** Whether it can be left out, or done in another order. */
  const quiet = (e: Expr): boolean => e.op !== 'tee' && !/load/.test(e.op) && ['a', 'b', 'c'].every(k => { const x = (e as Record<string, unknown>)[k]; return x === undefined || quiet(x as Expr); });
  const address = (e: Expr, plus: number) => `(${text(e)}>>>0)+${plus}`;
  const test = (e: Expr): string => {
    const two = (sign: string, end = '', front = '') => { const x = e as { a: Expr; b: Expr }; return `${front}${text(x.a)}${end}${sign}${front}${text(x.b)}${end}`; };
    switch (e.op) {
      case 'i.eqz': return `${text(e.a)}===0`;
      case 'i.eq': case 'i.leq': return two('===');
      case 'i.ne': return two('!==');
      case 'i.lt_u': return two('<', '>>>0');
      case 'i.gt_u': return two('>', '>>>0');
      case 'i.ge_u': return two('>=', '>>>0');
      case 'i.le_s': case 'i.dle': return two('<=');
      case 'i.ge_s': return two('>=');
      case 'i.deq': return two('===', '', '+');
      case 'i.dne': return two('!==', '', '+');
      case 'i.dlt': return two('<');
      case 'i.dgt': return two('>');
      default: return '';
    }
  };
  const when = (e: Expr) => test(e) || text(e);
  function text(e: Expr): string {
    const is = test(e);
    if (is) return `(${is}?1:0)`;
    const t = (x: Expr | undefined) => text(x!);
    switch (e.op) {
      case 'i': return `(${e.n})`;
      case 'l': return `${e.n}n`;
      case 'd': { const x = real(e.lo, e.hi); return typeof x !== 'number' ? `odds[${odds.push(x) - 1}]` : Object.is(x, -0) ? '(-0)' : `(${x})`; }
      case 'get': return `l${e.local}`;
      case 'tee': return `(l${e.local}=${t(e.a)})`;
      case 'fuel': return 'fuel.value';
      case 'select': return quiet(e.a) && quiet(e.b) && quiet(e.c) ? `(${when(e.c)}?${t(e.a)}:${t(e.b)})` : `pick(${t(e.a)},${t(e.b)},${t(e.c)})`;
      case 'i.load': return `m.g4(${address(e.a, e.at)})`;
      case 'i.load8': return `m.g1(${address(e.a, e.at)})`;
      case 'd.load': return `m.g8(${address(e.a, e.at)})`;
      case 'l.load': return `m.gl(${address(e.a, e.at)})`;
      case 'l.load8': return `BigInt(m.g1(${address(e.a, e.at)}))`;
      case 'l.load32': return `BigInt(m.g4(${address(e.a, e.at)})>>>0)`;
      case 'i.add': return `(${t(e.a)}+${t(e.b)}|0)`;
      case 'i.sub': return `(${t(e.a)}-${t(e.b)}|0)`;
      case 'i.and': case 'l.and': return `(${t(e.a)}&${t(e.b)})`;
      case 'i.or': case 'l.or': return `(${t(e.a)}|${t(e.b)})`;
      case 'i.xor': return `(${t(e.a)}^${t(e.b)})`;
      case 'i.shl': return `(${t(e.a)}<<${t(e.b)})`;
      case 'i.wrap': return e.a.op === 'l.bits' ? `low(${t(e.a.a)})` : `wrap(${t(e.a)})`;
      case 'i.trunc_u': return `trunc32(${t(e.a)})`;
      case 'l.trunc_u': return `trunc64(${t(e.a)})`;
      case 'l.extend_u': return `BigInt(${t(e.a)}>>>0)`;
      case 'l.bits': return `bits(${t(e.a)})`;
      case 'l.add': return `cut(${t(e.a)}+${t(e.b)})`;
      case 'l.shl': return `cut(${t(e.a)}<<(${t(e.b)}&63n))`;
      case 'l.shr_u': return `(${t(e.a)}>>(${t(e.b)}&63n))`;
      case 'd.abs': return `abs(${t(e.a)})`;
      case 'd.convert_u': return `(${t(e.a)}>>>0)`;
      case 'd.bits': return e.a.op === 'l.load' ? `m.g8(${address(e.a.a, e.a.at)})` : `unbits(${t(e.a)})`;
      case 'd.add': return `(${t(e.a)}+${t(e.b)})`;
      case 'd.sub': return `(${t(e.a)}-${t(e.b)})`;
      case 'd.mul': return `(${t(e.a)}*${t(e.b)})`;
      case 'd.div': return `(${t(e.a)}/${t(e.b)})`;
      default: throw Error(e.op);
    }
  }
  const jump = (to: number) => `${loops.has(to) ? 'continue' : 'break'} b${to};`;
  function step(s: Step): string {
    switch (s.do) {
      case 'set': return `l${s.local}=${text(s.a)};`;
      case 'fuel': return `fuel.value=${text(s.a)};`;
      case 'eval': return `${text(s.a)};`;
      case 'i.store': return `m.s4(${address(s.a, s.at)},${text(s.b)});`;
      case 'i.store8': return `m.s1(${address(s.a, s.at)},${text(s.b)});`;
      case 'd.store': return `m.s8(${address(s.a, s.at)},${text(s.b)});`;
      case 'l.store': return s.b.op === 'l.extend_u' ? `m.pair(${address(s.a, s.at)},${text(s.b.a)},0);` : s.b.op === 'l.load' ? `m.copy(${address(s.a, s.at)},${address(s.b.a, s.b.at)});` : `m.sl(${address(s.a, s.at)},${text(s.b)});`;
      case 'fill': return `m.fill(${text(s.a)}>>>0,${text(s.b)},${text(s.c)}>>>0);`;
      case 'call': { const [x, y] = s.into, call = `calls[${s.func}](${s.args.map(text).join()});`; return (x === undefined ? '' : `l${x}=`) + call + (y === undefined ? '' : `l${y}=back.second;`); }
      case 'library': return `call(${[...s.args, s.place].map(text).join()});`;
      case 'trap': return 'trap();';
      case 'return': { const [a, b] = s.args.map(text); return !a ? 'return;' : b ? `{const x=${a};back.second=${b};return x;}` : `return ${a};`; }
      case 'jump': return jump(s.to);
      case 'jump_if': return `if(${when(s.a)})${jump(s.to)}`;
      case 'jump_table': return `switch(${text(s.a)}>>>0){${s.to.map((to, i) => (i === s.to.length - 1 ? 'default:' : `case ${i}:`) + jump(to)).join('')}}`;
      case 'block': return `b${s.id}:{`;
      case 'loop': loops.add(s.id); return `b${s.id}:for(;;){`;
      case 'if': return `b${s.id}:if(${when(s.a)}){`;
      case 'else': return '}else{';
      case 'end': return loops.has(s.id) ? 'break;}' : '}';
    }
  }
  const params = Array.from({ length: f.params }, (_, i) => `l${i}`), locals = f.locals.map((x, i) => `l${f.params + i}=${x === 0 ? '0' : '0n'}`);
  const body = f.steps.map(step).join('\n');
  const call = (x: number, y: number, z: number, f: number) => { help.library(library.get(f >>> 0))(x, y, z); memory.look(); };
  const names = { ...help, m: memory, fuel, calls, back, odds, call };
  return new Function(...Object.keys(names), `'use strict';return (${params})=>{${locals.length ? `let ${locals};` : ''}\n${body}}`)(...Object.values(names)) as Call;
}
