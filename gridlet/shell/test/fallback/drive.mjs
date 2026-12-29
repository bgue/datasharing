// Drives one compiled core two ways, as WebAssembly and as JavaScript, through the loaders that ship.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = f => fileURLToPath(new URL(f, import.meta.url));
// From files rather than data: addresses, which make error messages of many megabytes.
const temporary = mkdtempSync(join(tmpdir(), 'gridlet-test-'));
process.on('exit', () => rmSync(temporary, { recursive: true, force: true }));
let files = 0;
const load = async js => { const f = join(temporary, `${++files}.mjs`); writeFileSync(f, js); return import(pathToFileURL(f).href); };
export const parts = await load((await build({
  stdin: { contents: "export { loadWasmCore } from './wasm-core'; export { loadJsCore, imitation } from './js-core'; export { read, Refused } from './js-read'; export { Memory, functions, Odd } from './js-run';", resolveDir: here('../../src/bridge'), loader: 'ts' },
  bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'warning',
})).outputFiles[0].contents);

const to = new TextEncoder(), from = new TextDecoder();
export const at = a => { const [, c, r] = /^([A-Z]+)(\d+)$/.exec(a); return { row: r - 1, col: [...c].reduce((n, x) => 26 * n + x.charCodeAt(0) - 64, 0) - 1 }; };
export const area = (a, b = a) => { const x = at(a), y = at(b); return { sheet: 's1', ...x, rows: y.row - x.row + 1, cols: y.col - x.col + 1 }; };
export const formula = text => ({ t: 'formula', src: { text, dialect: 'patter' } });
export const sheet = (more = {}) => ({
  id: 's1', name: 'Shop', rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 0,
  frozenRows: 0, frozenCols: 0, columns: [], rows: [], hidden: [], cells: [], whens: [], buttons: [], ...more,
});
export const book = (...sheets) => ({ gridlet: '0.1', name: 'Test', region: 'en-US', sheets: sheets.length ? sheets : [sheet()], names: [], looks: [], scripts: [] });

/** One book. Everything the core says is kept as text in `heard`, and what it shows as bytes, so that two can be compared to the bit. */
export class Driver {
  heard = []; #core; #n = 0; #answer; #tx = 0;
  static async open(make, b = book()) {
    const d = new Driver(), start = performance.now();
    d.#core = await make({ answer: (bytes, view) => { const a = JSON.parse(from.decode(bytes)); if (a.reply.say === 'crashed') throw Error(a.reply.message); d.heard.push(from.decode(bytes) + (view ? Buffer.from(view).toString('base64') : '')); if (a.n !== null) d.#answer = a.reply; } });
    d.start = performance.now() - start;
    d.ask({ ask: 'load', book: b, journal: [], trusted: true });
    return d;
  }
  say(request) {
    this.#answer = null;
    this.#core.ask(to.encode(JSON.stringify({ n: ++this.#n, request })));
    while (this.#core.more?.());
    if (!this.#answer) throw Error(`no answer to ${JSON.stringify(request).slice(0, 200)}`);
    return this.#answer;
  }
  ask(request) { const r = this.say(request); if (r.say !== 'done') throw Error(`${JSON.stringify(request).slice(0, 200)} gave ${JSON.stringify(r)}`); return r; }
  type(a, text) { return this.say({ ask: 'type', at: { sheet: 's1', ...at(a) }, text }); }
  apply(...ops) { return this.say({ ask: 'apply', tx: { id: `t${++this.#tx}`, by: 'user', label: 'Test', ops, now: 46385.5, seed: 5 } }); }
  read(a, b) { return this.ask({ ask: 'read', at: area(a, b) }).values; }
}
export const asWasm = bytes => { const url = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' })); return out => parts.loadWasmCore(out, url); };
/** `source`: whether `new Function` may be used. */
export const asJs = async (js, source) => { const made = await load(js); return out => parts.loadJsCore(out, 'gridlet_core.js', source, async () => made); };
