/*
 * Reads the small modules the core writes, for running them without WebAssembly. Only the instructions its generators use are
 * known (core/src/codegen/emit.rs, core/src/script/code.rs); any other makes the module `Refused`.
 *
 * WebAssembly works on a stack. Here each value becomes a tree of `Expr`, and what has an effect becomes a `Step`. Values
 * still on the stack when a step comes are put in extra locals first, so everything happens in the order it was written.
 */
export class Refused extends Error {}

/** WebAssembly's names, shortened. In front is what they give: `i` and `l` are integers of 32 and 64 bits, `d` is an f64. `i.dlt` compares two f64s. */
const PLAIN = {
  0x45: 'i.eqz', 0x46: 'i.eq', 0x47: 'i.ne', 0x49: 'i.lt_u', 0x4b: 'i.gt_u', 0x4c: 'i.le_s', 0x4e: 'i.ge_s', 0x4f: 'i.ge_u', 0x51: 'i.leq',
  0x61: 'i.deq', 0x62: 'i.dne', 0x63: 'i.dlt', 0x64: 'i.dgt', 0x65: 'i.dle', 0x6a: 'i.add', 0x6b: 'i.sub', 0x71: 'i.and', 0x72: 'i.or', 0x73: 'i.xor', 0x74: 'i.shl',
  0x7c: 'l.add', 0x83: 'l.and', 0x84: 'l.or', 0x86: 'l.shl', 0x88: 'l.shr_u', 0x99: 'd.abs', 0xa0: 'd.add', 0xa1: 'd.sub', 0xa2: 'd.mul', 0xa3: 'd.div',
  0xa7: 'i.wrap', 0xad: 'l.extend_u', 0xb8: 'd.convert_u', 0xbd: 'l.bits', 0xbf: 'd.bits',
} as const;
const SATURATING = { 3: 'i.trunc_u', 7: 'l.trunc_u' } as const;
const ONE = new Set<string>(['i.eqz', 'd.abs', 'i.wrap', 'l.extend_u', 'd.convert_u', 'l.bits', 'd.bits', 'i.trunc_u', 'l.trunc_u']);
const LOADS = { 0x28: 'i.load', 0x29: 'l.load', 0x2b: 'd.load', 0x2d: 'i.load8', 0x31: 'l.load8', 0x35: 'l.load32' } as const;
const STORES = { 0x36: 'i.store', 0x37: 'l.store', 0x39: 'd.store', 0x3a: 'i.store8' } as const;
type Of<T> = T[keyof T];

/** An i64 is a `bigint` from 0 up. `at` is what a load adds to its address. */
export type Expr =
  | { op: 'i'; n: number } | { op: 'l'; n: bigint } | { op: 'd'; lo: number; hi: number }
  | { op: 'get'; local: number } | { op: 'tee'; local: number; a: Expr } | { op: 'fuel' }
  | { op: 'select'; a: Expr; b: Expr; c: Expr }
  | { op: Of<typeof LOADS>; a: Expr; at: number }
  | { op: Of<typeof PLAIN> | Of<typeof SATURATING>; a: Expr; b?: Expr };
/** `to` is the number of the `block`, `loop` or `if` that a jump leaves, or begins again if it is a loop. */
export type Step =
  | { do: 'set'; local: number; a: Expr } | { do: 'fuel'; a: Expr } | { do: 'eval'; a: Expr }
  | { do: Of<typeof STORES>; a: Expr; b: Expr; at: number } | { do: 'fill'; a: Expr; b: Expr; c: Expr }
  | { do: 'call'; func: number; args: Expr[]; into: number[] } | { do: 'library'; args: Expr[]; place: Expr }
  | { do: 'trap' } | { do: 'return'; args: Expr[] }
  | { do: 'jump'; to: number } | { do: 'jump_if'; a: Expr; to: number } | { do: 'jump_table'; a: Expr; to: number[] }
  | { do: 'block' | 'loop'; id: number } | { do: 'if'; id: number; a: Expr } | { do: 'else'; id: number } | { do: 'end'; id: number };
/** `locals` are what the ones after the parameters start as. */
export interface Func { params: number; results: number; locals: (0 | 0n)[]; steps: Step[]; /** Blocks inside each other, at most. */ depth: number }
export interface Read { memory: string[]; fuel: string[]; library: string[]; funcs: Func[]; exports: Map<string, number> }

const I32 = 0x7f, I64 = 0x7e, F64 = 0x7c, FUNC = 0x60, FUNCREF = 0x70, EMPTY = 0x40;
interface Type { params: number[]; results: number[] }

export function read(bytes: Uint8Array): Read {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  const no = (what: string): never => { throw new Refused(`${what} at ${p}`); };
  const byte = () => p < bytes.length ? bytes[p++]! : no('the end');
  const u32 = () => { let n = 0, by = 0, b; do { b = byte(); n += (b & 127) * 2 ** by; by += 7; } while (b & 128 && by < 35); return b & 128 || n > 0xffffffff ? no('a number') : n; };
  const signed = (most: number) => { let n = 0n, by = 0n, b; do { b = byte(); n |= BigInt(b & 127) << by; by += 7n; } while (b & 128 && by < most); return b & 128 ? no('a number') : BigInt.asIntN(Number(by), n); };
  const many = <T>(f: () => T): T[] => { const n = u32(), out: T[] = []; for (let i = 0; i < n; i++) out.push(f()); return out; };
  const name = () => { const n = u32(); p += n; if (p > bytes.length) no('a name'); return new TextDecoder().decode(bytes.subarray(p - n, p)); };
  const value = () => { const t = byte(); return t === I32 || t === I64 || t === F64 ? t : no('a type'); };

  if (bytes.length < 8 || view.getUint32(0, true) !== 0x6d736100 || view.getUint32(4, true) !== 1) { p = 0; no('a header'); }
  let types: Type[] = [], sorts: number[] = [];
  const out: Read = { memory: [], fuel: [], library: [], funcs: [], exports: new Map() };
  const typeOf = (i: number) => types[i] ?? no('a type');

  function func(type: Type): Func {
    const end = u32() + p, kinds = [...type.params];
    many(() => { const n = u32(), t = value(); if (n > 50_000) no('locals'); for (let i = 0; i < n; i++) kinds.push(t); });
    const steps: Step[] = [], own = kinds.length;
    let stack: Expr[] = [], most = 1;
    /** `floor`: what was on the stack before. `into`: the local for an `if`'s value. The first is the function itself. */
    const open: { id: number; is: 'func' | 'block' | 'loop' | 'if' | 'else'; floor: number; into: number }[] = [{ id: 0, is: 'func', floor: 0, into: -1 }];
    let ids = 0, dead = 0; // `dead`: 1 after a jump, more inside blocks that begin there

    const pop = (): Expr => stack.length > open.at(-1)!.floor ? stack.pop()! : no('an empty stack');
    const pops = (n: number) => { const all: Expr[] = []; while (n--) all.unshift(pop()); return all; };
    const local = (i = u32()) => i < kinds.length ? i : no('a local');
    const fresh = (t: number) => kinds.push(t) - 1;
    const kind = (e: Expr): number => e.op === 'get' || e.op === 'tee' ? kinds[e.local]! : e.op === 'fuel' ? I32 : e.op === 'select' ? kind(e.a)
      : e.op[0] === 'i' ? I32 : e.op[0] === 'l' ? I64 : F64;
    /** Everything still on the stack moves to locals, unless it can't change: constants, and locals made here, which are set once. */
    const settle = () => { stack = stack.map(a => { if (a.op === 'i' || a.op === 'l' || a.op === 'd' || a.op === 'get' && a.local >= own) return a; const l = fresh(kind(a)); steps.push({ do: 'set', local: l, a }); return { op: 'get', local: l }; }); };
    const step = (s: Step) => { settle(); steps.push(s); };
    const stop = (s: Step) => { step(s); stack.length = open.at(-1)!.floor; dead = 1; };
    const target = (d = u32()) => { const o = open.at(-1 - d); return o && o.is !== 'func' ? o.id : no('a jump'); };
    const begin = (is: 'block' | 'loop' | 'if', into: number, a?: Expr) => {
      const id = ++ids;
      step(is === 'if' ? { do: 'if', id, a: a! } : { do: is, id });
      open.push({ id, is, floor: stack.length, into });
      most = Math.max(most, open.length);
    };
    const finish = (o = open.at(-1)!) => { // the value of a branch of an `if`
      if (dead) return;
      if (o.into >= 0) { const a = pop(); step({ do: 'set', local: o.into, a }); }
      if (stack.length !== o.floor) no('values left');
    };

    while (open.length) {
      const op = byte();
      // First what follows the instruction, as unreachable code must be passed over too.
      if (dead && op !== 0x05 && op !== 0x0b) { skip(op); continue; }
      switch (op) {
        case 0x00: stop({ do: 'trap' }); break;
        case 0x02: case 0x03: if (byte() !== EMPTY) no('a block with a value'); begin(op === 0x02 ? 'block' : 'loop', -1); break;
        case 0x04: { const t = byte(); if (t !== EMPTY && t !== I32 && t !== F64) no('a block type'); const a = pop(); begin('if', t === EMPTY ? -1 : fresh(t), a); break; }
        case 0x05: {
          if (dead > 1) break;
          const o = open.at(-1)!;
          if (o.is !== 'if') no('else');
          finish(); dead = 0; o.is = 'else';
          steps.push({ do: 'else', id: o.id });
          break;
        }
        case 0x0b: {
          if (dead > 1) { dead--; break; }
          const o = open.at(-1)!;
          if (o.is === 'func') { if (!dead) step({ do: 'return', args: pops(type.results.length) }); if (stack.length) no('values left'); open.pop(); break; }
          finish(); dead = 0; open.pop();
          if (o.is === 'if' && o.into >= 0) no('an if without else');
          steps.push({ do: 'end', id: o.id });
          if (o.into >= 0) stack.push({ op: 'get', local: o.into });
          break;
        }
        case 0x0c: stop({ do: 'jump', to: target() }); break;
        case 0x0d: { const to = target(), a = pop(); step({ do: 'jump_if', a, to }); break; }
        case 0x0e: { const to = many(() => target()); to.push(target()); const a = pop(); stop({ do: 'jump_table', a, to }); break; }
        case 0x0f: { const args = pops(type.results.length); stop({ do: 'return', args }); break; }
        case 0x10: {
          const f = u32(), t = typeOf(sorts[f] ?? no('a function')), args = pops(t.params.length), into = t.results.map(fresh);
          step({ do: 'call', func: f, args, into });
          for (const l of into) stack.push({ op: 'get', local: l });
          break;
        }
        case 0x11: {
          const t = typeOf(u32()), table = u32();
          if (table || !out.library.length || t.params.join() !== [I32, I32, I32].join() || t.results.length) no('an indirect call');
          const place = pop(), args = pops(3);
          step({ do: 'library', args, place });
          break;
        }
        case 0x1a: { const a = pop(); if (!still(a)) step({ do: 'eval', a }); break; }
        case 0x1b: { const [a, b, c] = pops(3) as [Expr, Expr, Expr]; stack.push({ op: 'select', a, b, c }); break; }
        case 0x20: stack.push({ op: 'get', local: local() }); break;
        case 0x21: { const l = local(), a = pop(); step({ do: 'set', local: l, a }); break; }
        case 0x22: { const l = local(); stack.push({ op: 'tee', local: l, a: pop() }); break; }
        case 0x23: if (u32()) no('a global'); stack.push({ op: 'fuel' }); break;
        case 0x24: { if (u32()) no('a global'); const a = pop(); step({ do: 'fuel', a }); break; }
        case 0x41: stack.push({ op: 'i', n: Number(signed(35)) | 0 }); break;
        case 0x42: stack.push({ op: 'l', n: BigInt.asUintN(64, signed(70)) }); break;
        case 0x44: if (p + 8 > bytes.length) no('the end'); stack.push({ op: 'd', lo: view.getInt32(p, true), hi: view.getInt32(p + 4, true) }); p += 8; break;
        case 0xfc: {
          const more = u32();
          if (more === 11) { if (byte()) no('a memory'); const [a, b, c] = pops(3) as [Expr, Expr, Expr]; step({ do: 'fill', a, b, c }); break; }
          stack.push({ op: SATURATING[more as 3] ?? no(`instruction fc ${more}`), a: pop() });
          break;
        }
        default: {
          if (op in LOADS) { stack.push({ op: LOADS[op as 0x28], at: offset(), a: pop() }); break; }
          if (op in STORES) { const at = offset(), [a, b] = pops(2) as [Expr, Expr]; step({ do: STORES[op as 0x36], a, b, at }); break; }
          const is = PLAIN[op as 0x45] ?? no(`instruction ${op.toString(16)}`);
          if (ONE.has(is)) stack.push({ op: is, a: pop() }); else { const [a, b] = pops(2) as [Expr, Expr]; stack.push({ op: is, a, b }); }
        }
      }
    }
    if (p !== end) no('the end of a function');
    return { params: type.params.length, results: type.results.length, locals: kinds.slice(type.params.length).map(t => t === I64 ? 0n : 0), steps, depth: most };

    function offset() { if (u32() > 3) no('an alignment'); return u32(); }
    function skip(op: number) {
      if (op === 0x02 || op === 0x03 || op === 0x04) { byte(); dead++; }
      else if (op === 0x0c || op === 0x0d || op === 0x10 || op >= 0x20 && op <= 0x24) u32();
      else if (op === 0x0e) { many(u32); u32(); }
      else if (op === 0x11 || op in LOADS || op in STORES) { u32(); u32(); }
      else if (op === 0x41) signed(35); else if (op === 0x42) signed(70); else if (op === 0x44) p += 8;
      else if (op === 0xfc) { const more = u32(); if (more === 11) byte(); else if (!(more in SATURATING)) no(`instruction fc ${more}`); }
      else if (!(op in PLAIN || op === 0x00 || op === 0x0f || op === 0x1a || op === 0x1b)) no(`instruction ${op.toString(16)}`);
    }
  }

  while (p < bytes.length) {
    const id = byte(), size = u32(), end = p + size;
    if (end > bytes.length) no('a section');
    switch (id) {
      case 0: p = end; break; // names and notes
      case 1: types = many(() => { if (byte() !== FUNC) no('a type'); return { params: many(value), results: many(value) }; }); break;
      case 2: many(() => {
        const from = [name(), name()], limits = () => { const f = byte(); if (f > 1) no('limits'); u32(); if (f) u32(); };
        switch (byte()) {
          case 1: if (byte() !== FUNCREF || out.library.length) no('a table'); limits(); out.library = from; break;
          case 2: if (out.memory.length) no('a memory'); limits(); out.memory = from; break;
          case 3: if (byte() !== I32 || byte() !== 1 || out.fuel.length) no('a global'); out.fuel = from; break;
          default: no('an import');
        }
      }); break;
      case 3: sorts = many(u32); break;
      case 7: many(() => { const n = name(); if (byte()) no('an export'); out.exports.set(n, u32()); }); break;
      case 10: { let i = 0; many(() => { out.funcs.push(func(typeOf(sorts[i++] ?? no('a function')))); }); break; }
      default: no(`section ${id}`);
    }
    if (p !== end) no('the end of a section');
  }
  if (out.funcs.length !== sorts.length) no('functions');
  // What the core calls takes two addresses or numbers and gives one (C3 section 5).
  for (const i of out.exports.values()) { const t = types[sorts[i]!]; if (t?.params.join() !== [I32, I32].join() || t.results.join() !== String(I32)) no('an export'); }
  return out;
}

/** Whether leaving it out changes nothing. */
const still = (e: Expr): boolean => e.op === 'get' || e.op === 'fuel' || e.op === 'i' || e.op === 'l' || e.op === 'd';
