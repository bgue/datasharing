import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** Builds the demo in memory and serves it, so that nothing is written beside the source. */
export async function serve(port = 0) {
  const here = f => fileURLToPath(new URL(f, import.meta.url));
  const made = await build({ entryPoints: [here('main.ts')], bundle: true, write: false, format: 'esm', target: 'es2022' });
  const page = await readFile(here('index.html'), 'utf8');
  const hash = createHash('sha256').update(/<style>([^]*)<\/style>/.exec(page)[1]).digest('base64');
  // The grid may add no inline style or script of its own: hosts with a strict policy must be able to use it.
  // 'unsafe-eval' is for the pretend core's sums.
  const policy = `default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'sha256-${hash}'`;
  const server = createServer((q, a) => {
    const js = q.url.startsWith('/main.js');
    a.writeHead(200, { 'content-type': js ? 'text/javascript' : 'text/html', 'content-security-policy': policy });
    a.end(js ? made.outputFiles[0].contents : page);
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}
// Run `node test/grid-demo/build.mjs` and open the address. Add ?stall for the small sheet.
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await serve(+process.argv[2] || 8123)).url);
