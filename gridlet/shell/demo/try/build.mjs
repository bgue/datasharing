// Makes demo/try/out/: the try-out as a folder that works from any address. Run build.mjs first.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const here = f => fileURLToPath(new URL(f, import.meta.url)), out = here('out/');
await rm(out, { recursive: true, force: true }); await mkdir(out, { recursive: true });
for (const f of ['index.html', 'try.js']) await cp(here(f), out + f);
await cp(here('../../dist/'), out, { recursive: true });
await writeFile(out + 'order.html', (await readFile(here('../host.html'), 'utf8')).replaceAll('href="host.html"', 'href="#"'));
await cp(here('../scripts.js'), out + 'scripts.js');
for (const f of ['host.css', 'quote.css', 'quote-scripts.js']) await cp(here('../' + f), out + f);
await writeFile(out + 'quote.html', (await readFile(here('../quote.html'), 'utf8')).replaceAll('href="quote.html"', 'href="#"'));
await writeFile(out + 'quote.js', (await readFile(here('../quote.js'), 'utf8')).replaceAll("'/gridlet/", "'./"));
await writeFile(out + 'host.js', (await readFile(here('../host.js'), 'utf8')).replaceAll("'/gridlet/", "'./"));
