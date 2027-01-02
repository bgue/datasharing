// Makes package/: what developers download, as a folder, a .zip and an npm .tgz. Run build.mjs first, then: node pack.mjs
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = f => fileURLToPath(new URL(f, import.meta.url));
const VERSION = '0.1.0-rc.1';
export async function pack(to = here('package/')) {
  const out = to + 'gridlet/';
  for (const f of ['gridlet.js', 'gridlet-worker.js', 'gridlet_core.wasm', 'gridlet_scripts.wasm', 'gridlet_core.js', 'gridlet-fallback.js', 'gridlet-writer.js', 'gridlet-windows.js', 'gridlet-search.js', 'gridlet-files.js', 'gridlet-excel.js', 'gridlet-forms.js', 'gridlet-questions.js', 'gridlet-survey.js', 'gridlet-starters.js', 'gridlet-beside.js', 'gridlet-tiny.js']) await stat(here('dist/' + f)); // all of it, or nothing
  await rm(to, { recursive: true, force: true }); await mkdir(out, { recursive: true });
  await cp(here('dist/'), out + 'files', { recursive: true });
  await cp(here('../guide/'), out, { recursive: true });
  for (const f of ['LICENSE', 'THIRD-PARTY.txt']) await cp(here('../' + f), out + f);
  execFileSync(process.execPath, [here('node_modules/typescript/bin/tsc'), '-p', here('.'), '--noEmit', 'false', '--declaration', '--emitDeclarationOnly', '--rootDir', here('src'), '--outDir', out + 'types'], { stdio: 'inherit' });
  await writeFile(out + 'package.json', JSON.stringify({
    name: 'gridlet', version: VERSION, description: 'A small, fast spreadsheet for web pages', license: 'MIT', type: 'module',
    main: './files/gridlet.js', types: './types/index.d.ts', exports: { '.': { types: './types/index.d.ts', default: './files/gridlet.js' }, './files/*': './files/*' }, sideEffects: true,
    files: ['files', 'types', 'example', 'THIRD-PARTY.txt'],
  }, null, 2) + '\n');
  execFileSync('npm', ['pack', '--silent', '--pack-destination', to], { cwd: out, stdio: ['ignore', 'ignore', 'inherit'] });
  execFileSync('zip', ['-qr', `gridlet-${VERSION}.zip`, 'gridlet'], { cwd: to });
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { await pack(); for (const f of await readdir(here('package/'))) console.log('package/' + f); }
