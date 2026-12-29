import { CoreMissing, type MakeCore } from './core';
import { loadWasmCore } from './wasm-core';
import { words } from './words';

/** `allowed`: WebAssembly works here. `forbidden`: it exists, but may not be used. `missing`: it doesn't exist. */
function state(): 'allowed' | 'forbidden' | 'missing' {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.Module !== 'function') return 'missing';
  try { new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))); return 'allowed'; }
  catch { return 'forbidden'; }
}

/** The compiled core, or the same in JavaScript if that is asked for or nothing else works. */
export const loadCore: MakeCore = async (out, url, only, scripts) => {
  const wasm = state();
  let why: unknown = new CoreMissing('no_wasm', words.noWasm);
  if (only !== 'js' && wasm === 'allowed') {
    // What a core says before it has started doesn't count, as another may follow.
    let started = false;
    try {
      const core = await loadWasmCore({ answer: (...a) => { if (started) out.answer(...a); } }, url, scripts);
      started = true;
      return Object.assign(core, { engine: 'wasm' as const });
    } catch (e) {
      if (e instanceof CoreMissing && e.code === 'no_files') throw e;
      why = e;
    }
  }
  // A policy that forbids WebAssembly forbids `new Function` too, and would report the attempt.
  try {
    const { loadJsCore } = await import(/* @vite-ignore */ url.replace(/gridlet_core\.wasm/, 'gridlet-fallback.js')) as typeof import('./js-core');
    return await loadJsCore(out, url.replace(/\.wasm(?=$|\?)/, '.js'), wasm !== 'forbidden');
  }
  catch (e) { console.warn('Gridlet:', e); throw why; }
};
