// Makes dist/: what a host puts on its own site. Run: node build.mjs [GRIDLET_CORE=path to gridlet_core.wasm in the environment]
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { build } from 'esbuild';
import { shipped, translated } from './build-core-js.mjs';

const here = f => fileURLToPath(new URL(f, import.meta.url));

/** The page script, the worker and the extensions, minified, by name. */
export async function scripts() {
  const { functions } = JSON.parse(await readFile(here('../contracts/c4-functions.json'), 'utf8'));
  const made = await build({
    entryPoints: { gridlet: here('src/index.ts'), 'gridlet-worker': here('src/bridge/worker-main.ts'), 'gridlet-fallback': here('src/bridge/js-core.ts'), 'gridlet-windows': here('src/script/windows.ts'), 'gridlet-writer': here('src/script/writer.ts'), 'gridlet-search': here('src/menu/search.ts'), 'gridlet-excel': here('src/excel/worker.ts'), 'gridlet-files': here('src/files/index.ts'), 'gridlet-forms': here('src/forms/index.ts'), 'gridlet-questions': here('src/questions/index.ts'), 'gridlet-survey': here('src/survey/index.ts'), 'gridlet-starters': here('src/starters/index.ts'), 'gridlet-beside': here('src/beside/index.ts'), 'gridlet-tiny': here('src/tiny/index.ts') }, outdir: here('dist'),
    define: { FUNCTIONS: JSON.stringify(Object.fromEntries(functions.map(f => [f.name, f.takes ?? '']))) },
    bundle: true, minify: true, write: false, format: 'esm', target: 'es2022', legalComments: 'none', logLevel: 'warning',
  });
  return Object.fromEntries(made.outputFiles.map(f => [f.path.split(/[\\/]/).at(-1), Buffer.from(f.contents)]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = here('dist/'), files = await scripts();
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) await writeFile(dist + name, bytes);
  for (const f of ['LICENSE', 'THIRD-PARTY.txt']) await copyFile(here('../' + f), dist + f);
  const given = process.env.GRIDLET_CORE, core = given ?? here('../core/target/wasm32-unknown-unknown/release/gridlet_core.wasm');
  // A core that was named must be there; the usual one may not have been built yet.
  if (given || await stat(core).catch(() => null)) {
    const { whole, core: first, scripts: second } = await shipped(await readFile(core));
    files['gridlet_core.wasm'] = first; files['gridlet_scripts.wasm'] = second;
    for (const f of ['gridlet_core.wasm', 'gridlet_scripts.wasm']) await writeFile(dist + f, files[f]);
    // Downloaded only where WebAssembly can't be used. A new core takes about a minute to translate.
    files['gridlet_core.js'] = Buffer.from(await translated(whole));
    await writeFile(dist + 'gridlet_core.js', files['gridlet_core.js']);
  }
  const kb = n => (n / 1024).toFixed(1).padStart(8) + ' KB';
  console.log('dist/'.padEnd(22) + '        raw     brotli');
  for (const [name, bytes] of Object.entries(files)) console.log(name.padEnd(20) + kb(bytes.length) + kb(brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }).length));
  if (!files['gridlet_core.wasm']) console.log(`gridlet_core.wasm   not built yet: put it in ${dist}, or name it in GRIDLET_CORE`);
}
