// Puts the front page in out/, as one folder for any web address. Run ../shell/build.mjs first.
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const here = f => fileURLToPath(new URL(f, import.meta.url));
await rm(here('out'), { recursive: true, force: true });
for (const f of ['index.html', 'site.css', 'site.js', 'icon.svg', 'paint.json']) await cp(here(f), here('out/' + f));
await cp(here('../shell/dist'), here('out/gridlet'), { recursive: true });
