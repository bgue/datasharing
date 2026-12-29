import { CoreMissing, type Core, type CoreOut, type Scripts } from './core';
import { localDays, newSeed } from './values';
import { words } from './words';

/*
 * The loader for gridlet_core.wasm. C3 fixes what compiled modules import (g.memory, g.fuel, g.lib) but not how the core
 * and this file talk. That part is provisional, and is all here:
 *
 * The core exports
 *   memory, __indirect_function_table (link with --export-table --growable-table)
 *   gridlet_alloc(length) -> address      room for a message; the core frees it itself inside gridlet_ask
 *   gridlet_ask(address, length)
 *   gridlet_more() -> i32                 optional: one slice of work, 1 if there is more
 *   gridlet_start()                       optional: called once, before the first message
 * The core imports, from "host"
 *   answer(address, length, view, viewLength)      view is 0 if there is none
 *   compile(address, length, count) -> i32         table index of k0; the others follow it. -1 if it isn't a valid module
 *   release(index, count)                          the kernels are no longer used
 *   library(place, index)                          puts the core's own function at table `index` at `place` in g.lib
 *   fuel() -> i32, set_fuel(i32)                   g.fuel, which Rust can't share as a global
 *   now() -> f64, seed() -> i32                    for transactions the core makes; C1 section 2
 *   rest()                                         only in what ships: brings the part that only scripts need, before it returns
 *
 * What ships is cut in two by split-core.mjs. gridlet_scripts.wasm is told to be there by a global of the core, whose name is
 * different for every build, so that files of two builds never mix.
 */
const LIBRARY = 1024; // C4 functions first, then C3's helpers from 512
interface Exports {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
  gridlet_alloc(length: number): number;
  gridlet_ask(address: number, length: number): void;
  gridlet_more?(): number;
  gridlet_start?(): void;
}

async function download(url: string): Promise<ArrayBuffer> {
  const got = await fetch(url);
  if (!got.ok) throw Error(String(got.status));
  return got.arrayBuffer(); // not compileStreaming: many hosts serve .wasm with the wrong type
}

/** While the core is at work it can't wait for a promise. This is a worker, so nobody sees it wait. */
function downloadNow(url: string): ArrayBuffer {
  const got = new XMLHttpRequest(); got.open('GET', url, false); got.responseType = 'arraybuffer'; got.send();
  if (got.status !== 200) throw Error(String(got.status));
  return got.response as ArrayBuffer;
}

/** `scripts`: whether their part is needed at once, or is likely to be. js-core.ts gives its own `WebAssembly` and `get`. */
export async function loadWasmCore(out: CoreOut, url: string, scripts?: Scripts, WebAssembly = globalThis.WebAssembly, get = download, rest = url.replace('gridlet_core', 'gridlet_scripts')): Promise<Core> {
  let bytes: ArrayBuffer;
  const missing = (what: string) => () => { throw new CoreMissing('no_files', words.noFiles(what)); }, second = scripts === 'now' ? get(rest) : null; second?.catch(() => {});
  bytes = await get(url).catch(missing(url));

  const fuel = new WebAssembly.Global({ value: 'i32', mutable: true }, 0);
  const lib = new WebAssembly.Table({ element: 'anyfunc', initial: LIBRARY });
  let core!: Exports;
  // Made afresh each time: the memory may have grown, which empties older arrays.
  const at = (address: number, length: number) => new Uint8Array(core.memory.buffer, address >>> 0, length >>> 0);
  const free = new Map<number, number[]>(); // released places in the table, by how many
  const join = (b: ArrayBuffer) => { if (!joined) { new WebAssembly.Instance(new WebAssembly.Module(b), { core: core as unknown as WebAssembly.ModuleImports, host }); joined = true; } };
  let joined = false;
  const host = {
    rest() { try { join(downloadNow(rest)); } catch { missing(rest)(); } },
    answer: (a: number, n: number, view: number, viewLength: number) => out.answer(at(a, n), view ? at(view, viewLength) : undefined),
    compile(a: number, n: number, count: number) {
      const table = core.__indirect_function_table;
      let k: WebAssembly.Exports;
      try {
        // Synchronous on purpose: `ask` is, and this is a worker.
        const module = new WebAssembly.Module(at(a, n).slice());
        k = new WebAssembly.Instance(module, { g: { memory: core.memory, fuel, lib } }).exports;
      } catch (e) {
        if (e instanceof WebAssembly.CompileError || e instanceof WebAssembly.LinkError) return -1;
        throw e;
      }
      for (let i = 0; i < count; i++) if (typeof k[`k${i}`] !== 'function') return -1;
      const first = free.get(count)?.pop() ?? table.grow(count);
      for (let i = 0; i < count; i++) table.set(first + i, k[`k${i}`]);
      return first;
    },
    release(first: number, count: number) {
      for (let i = 0; i < count; i++) core.__indirect_function_table.set(first + i, null);
      (free.get(count) ?? free.set(count, []).get(count)!).push(first);
    },
    library: (place: number, index: number) => lib.set(place, core.__indirect_function_table.get(index)),
    fuel: () => fuel.value as number,
    set_fuel: (n: number) => { fuel.value = n; },
    now: () => localDays(new Date()),
    seed: () => newSeed() | 0,
  };

  let module: WebAssembly.Module;
  try { module = await WebAssembly.compile(bytes); } catch (e) {
    // Both a policy and a broken file give a CompileError. The smallest valid module tells them apart.
    const allowed = await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => true, () => false);
    throw allowed ? new CoreMissing('bad_core', words.badCore) : new CoreMissing('no_wasm', words.noWasm);
  }
  try { core = (await WebAssembly.instantiate(module, { host })).exports as unknown as Exports; }
  catch { throw new CoreMissing('bad_core', words.badCore); }
  if (!core.memory || !core.__indirect_function_table || !core.gridlet_alloc || !core.gridlet_ask) throw new CoreMissing('bad_core', words.badCore);
  // The core from cargo, and the one in JavaScript, are in one piece.
  if (!Object.keys(core).some(k => /^v\d/.test(k))) joined = true;
  if (second) { const b = joined ? null : await second.catch(missing(rest)); if (b) try { join(b); } catch { throw new CoreMissing('bad_core', words.badCore); } }
  let coming: Promise<void> | null = null;
  const fetchScripts = () => joined ? null : coming ??= get(rest).then(join).catch(missing(rest)).finally(() => { coming = null; });
  // If this fails, it is tried again when there is a script.
  if (scripts) fetchScripts()?.catch(() => {});
  core.gridlet_start?.();

  return {
    scripts: fetchScripts,
    ask(message) {
      const a = core.gridlet_alloc(message.length);
      at(a, message.length).set(message);
      core.gridlet_ask(a, message.length);
    },
    ...(core.gridlet_more ? { more: () => core.gridlet_more!() !== 0 } : {}),
  };
}
