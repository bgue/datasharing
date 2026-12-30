// Makes server/out/: a folder that runs as it is, with Node 22 or later. Run shell/build.mjs first.
import { appendFile, cp, mkdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const here = f => fileURLToPath(new URL(f, import.meta.url)), { build } = createRequire(here('../shell/package.json'))('esbuild');
export async function make(out = here('out/')) {
  await rm(out, { recursive: true, force: true }); await mkdir(out, { recursive: true });
  await build({ entryPoints: [here('src/engine.ts')], outfile: out + 'engine.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning' });
  // For --mail, and read only then.
  await build({ entryPoints: [createRequire(here('../shell/package.json')).resolve('nodemailer')], outfile: out + 'nodemailer.cjs', bundle: true, minify: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning', legalComments: 'none' });
  for (const f of ['main', 'server', 'store', 'checker', 'csv', 'google', 'passing']) await cp(here(`src/${f}.mjs`), `${out}${f}.mjs`);
  await cp(here('app/'), out + 'app', { recursive: true }); await cp(here('../shell/dist/'), out + 'files', { recursive: true }); await cp(here('README.md'), out + 'README.md');
  for (const f of ['LICENSE', 'THIRD-PARTY.txt']) await cp(here('../' + f), out + f);
  const line = '='.repeat(72); await appendFile(out + 'THIRD-PARTY.txt', `\n${line}\nnodemailer (MIT-0), in nodemailer.cjs\n${line}\n\n${await readFile(here('../shell/node_modules/nodemailer/LICENSE'), 'utf8')}`);
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await make());
