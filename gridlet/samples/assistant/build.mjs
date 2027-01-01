// Puts the sample in out/, as one folder to host anywhere: node build.mjs. Gridlet must have been built.
import { cp, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const here = f => fileURLToPath(new URL(f, import.meta.url));
await rm(here('out'), { recursive: true, force: true }); await cp(here('app'), here('out'), { recursive: true }); await cp(here('../../shell/dist'), here('out/gridlet'), { recursive: true }); await rm(here('out/blank.html'));
await cp(here('node_modules/@mlc-ai/web-llm/lib/index.js'), here('out/web-llm.js')).catch(() => console.log('Without models in the browser: run npm install first for those.'));
console.log((await readdir(here('out'))).join(' '));
