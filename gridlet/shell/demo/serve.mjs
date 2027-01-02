// Serves the demo pages. Run: node demo/serve.mjs [port]
// With GRIDLET_CORE=path to gridlet_core.wasm in the environment they use the real core, otherwise the pretend one in test/.
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { shipped, translated } from '../build-core-js.mjs';
import { scripts } from '../build.mjs';

const here = f => fileURLToPath(new URL(f, import.meta.url));
// As strict as a page can be and still use Gridlet: nothing inline, nothing from elsewhere, and no WebAssembly in the page.
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'";
const TYPES = { svg: 'image/svg+xml', html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json' };

/** `more` adds files by path. `service` answers whatever goes to /service/. */
export async function serve({ port = 0, core = process.env.GRIDLET_CORE, more = {}, connect = '', images = '', service } = {}) {
  const made = await scripts(), files = { ...more };
  for (const [name, bytes] of Object.entries(made)) files['/gridlet/' + name] = bytes;
  if (core) {
    const { whole, core: first, scripts: second } = await shipped(await readFile(core));
    files['/gridlet/gridlet_core.wasm'] = first; files['/gridlet/gridlet_scripts.wasm'] = second;
    files['/gridlet/gridlet_core.js'] = () => translated(whole); // made when a browser without WebAssembly asks for it
  }
  else files['/gridlet/gridlet-worker.js'] = (await build({ entryPoints: [here('../test/join/pretend-worker.ts')], bundle: true, format: 'esm', target: 'es2022', write: false })).outputFiles[0].contents;
  for (const f of ['index.html', 'page.css', 'page.js', 'scripts.js', 'host.html', 'host.css', 'host.js', 'quote.html', 'quote.css', 'quote.js', 'quote-scripts.js']) files['/' + f] = () => readFile(here(f));
  files['/'] = files['/index.html'];
  const server = http.createServer(async (q, a) => {
    const path = new URL(q.url, 'http://x').pathname, file = files[path];
    if (service && path.startsWith('/service/')) return service(q, a);
    if (!file) { a.writeHead(404); return a.end(); }
    const type = TYPES[path === '/' ? 'html' : path.split('.').at(-1)];
    // The worker's own answer carries no policy, because that is what decides whether it may use WebAssembly (SPEC 5.2).
    a.writeHead(200, { 'content-type': type, ...(type === TYPES.html ? { 'content-security-policy': POLICY + (connect && ` ${connect}`) + (images && `; img-src ${images}`) } : {}) });
    a.end(typeof file === 'function' ? await file() : file);
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await serve({ port: +(process.argv[2] ?? 8124) });
  console.log(`${url}/           the sheet by itself\n${url}/host.html  a sheet inside a page\n${url}/quote.html a quote: steps, history, a service and a script by an AI`);
}
