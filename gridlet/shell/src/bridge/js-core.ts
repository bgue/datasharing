import type { Core, CoreOut } from './core';
import { Refused, read, type Read } from './js-read';
import { Memory, functions } from './js-run';
import { loadWasmCore } from './wasm-core';

/*
 * Gridlet without WebAssembly: for browsers and pages that forbid it. There is no second engine. gridlet_core.js is the
 * same compiled core, translated when it is built (build-core-js.mjs), and what the core compiles is translated here.
 * This is gridlet-fallback.js, which load.ts fetches only there.
 */

let known: boolean | null = null;
const canWrite = () => known ??= (() => { try { return new Function('return 1')() === 1; } catch { return false; } })();

/** `source`: whether trying `new Function` is all right. */
export async function loadJsCore(out: CoreOut, url: string, source = true, get: (url: string) => Promise<unknown> = url => import(url)): Promise<Core> {
  const core = await loadWasmCore(out, url, undefined, imitation(source ? canWrite : () => false), async () => ((await get(url)) as { default: ArrayBuffer }).default);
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
