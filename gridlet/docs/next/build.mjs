// Puts the design page in out/. Run ../../shell/build.mjs first.
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const here = f => fileURLToPath(new URL(f, import.meta.url));
await rm(here('out'), { recursive: true, force: true });
for (const f of ['index.html', 'next.css', 'next.js']) await cp(here(f), here('out/' + f));
for (const f of ['gridlet.js', 'gridlet-worker.js', 'gridlet_core.js', 'gridlet_core.wasm', 'gridlet_scripts.wasm', 'gridlet-fallback.js', 'gridlet-search.js', 'gridlet-windows.js', 'gridlet-writer.js']) await cp(here('../../shell/dist/' + f), here('out/gridlet/' + f));
