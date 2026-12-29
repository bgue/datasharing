import { CoreMissing, type Core, type CoreOut, type MakeCore } from './core';
import { Refused, read, type Read } from './js-read';
import { Memory, functions } from './js-run';
import { loadWasmCore } from './wasm-core';
import { words } from './words';

/*
 * Gridlet without WebAssembly: for browsers and pages that forbid it. There is no second engine. gridlet_core.js is the
 * same compiled core, translated when it is built (build-core-js.mjs), and what the core compiles is translated here.
 */

/** `allowed`: WebAssembly works here. `forbidden`: it exists, but may not be used. `missing`: it doesn't exist. */
function state(): 'allowed' | 'forbidden' | 'missing' {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.Module !== 'function') return 'missing';
  try { new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))); return 'allowed'; }
  catch { return 'forbidden'; }
}

/** The compiled core, or the same in JavaScript if that is asked for or nothing else works. */
export const loadCore: MakeCore = async (out, url, only) => {
  const wasm = state();
  let why: unknown = new CoreMissing('no_wasm', words.noWasm);
  if (only !== 'js' && wasm === 'allowed') {
    // What a core says before it has started doesn't count, as another may follow.
    let started = false;
    try {
      const core = await loadWasmCore({ answer: (...a) => { if (started) out.answer(...a); } }, url);
      started = true;
      return Object.assign(core, { engine: 'wasm' as const });
    } catch (e) {
      if (e instanceof CoreMissing && e.code === 'no_files') throw e;
      why = e;
    }
  }
  // A policy that forbids WebAssembly forbids `new Function` too, and would report the attempt.
  try { return await loadJsCore(out, url.replace(/\.wasm(?=$|\?)/, '.js'), wasm !== 'forbidden'); }
  catch (e) { console.warn('Gridlet:', e); throw why; }
};

let known: boolean | null = null;
const canWrite = () => known ??= (() => { try { return new Function('return 1')() === 1; } catch { return false; } })();

/** `source`: whether trying `new Function` is all right. */
export async function loadJsCore(out: CoreOut, url: string, source = true, get: (url: string) => Promise<unknown> = url => import(url)): Promise<Core> {
  const core = await loadWasmCore(out, url, imitation(source ? canWrite : () => false), async () => ((await get(url)) as { default: ArrayBuffer }).default);
  return Object.assign(core, { engine: 'js' as const });
}

type Start = (imports: object) => object;
/** As much of `WebAssembly` as wasm-core.ts uses, so that both ways share that file. */
export function imitation(source: () => boolean): typeof WebAssembly {
  class CompileError extends Error {}
  class LinkError extends Error {}
  class Global { constructor(_: unknown, public value: number) {} }
  class Table {
    #list: unknown[] = [];
    get(i: number) { return this.#list[i] ?? null; }
    set(i: number, f: unknown) { this.#list[i] = f; }
  }
  class Module {
    readonly read: Read;
    constructor(bytes: Uint8Array) { try { this.read = read(bytes); } catch (e) { throw e instanceof Refused ? new CompileError(e.message) : e; } }
  }
  const memories = new WeakMap<object, Memory>();
  class Instance {
    readonly exports: Record<string, unknown> = {};
    constructor({ read }: Module, imports: Record<string, Record<string, unknown>>) {
      const given = ([from, name]: string[]) => imports[from!]?.[name!] as object | undefined;
      const from = given(read.memory) as { buffer: ArrayBuffer } | undefined, fuel = given(read.fuel) as Global | undefined, library = given(read.library) as Table | undefined;
      if (!from || read.fuel.length && !fuel || read.library.length && !library) throw new LinkError('an import is missing');
      const memory = memories.get(from) ?? new Memory(from);
      memories.set(from, memory);
      const calls = functions(read, { memory, fuel: fuel ?? { value: 0 }, library: library ?? new Table() }, source);
      for (const [name, i] of read.exports) this.exports[name] = (a: number, b: number) => { memory.look(); return calls[i]!(a | 0, b | 0) | 0; };
    }
  }
  return {
    CompileError, LinkError, Global, Table, Module, Instance,
    compile: async (start: unknown) => { if (typeof start !== 'function') throw new CompileError('not a core'); return start; },
    instantiate: async (start: Start, imports: { host: object }) => ({ exports: start(imports) }),
  } as unknown as typeof WebAssembly;
}
