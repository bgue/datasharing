// Serves the sample: node serve.mjs [port]. Gridlet must have been built (shell/build.mjs). Models in the browser also need `npm install` here.
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = f => fileURLToPath(new URL(f, import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
// WebLLM needs WebAssembly, and fetches models from Hugging Face and its own library from GitHub. Your own service may be anywhere.
export const POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; form-action 'none'; base-uri 'none'";
export async function serve(port = 0) {
  const server = http.createServer(async (q, a) => {
    const path = new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html');
    if (!/^\/(gridlet\/)?[\w-]+\.\w+$/.test(path)) return void a.writeHead(404).end();
    const file = path === '/web-llm.js' ? 'node_modules/@mlc-ai/web-llm/lib/index.js' : path.startsWith('/gridlet/') ? '../../shell/dist/' + path.slice(9) : 'app' + path;
    try { const data = await readFile(here(file)); a.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain', 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' }).end(data); }
    catch { a.writeHead(404).end(path === '/web-llm.js' ? 'Run npm install in samples/assistant first.' : ''); }
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
}
if (process.argv[1] === here('serve.mjs')) console.log(`Open ${(await serve(+(process.argv[2] ?? 8130))).url}/`);
