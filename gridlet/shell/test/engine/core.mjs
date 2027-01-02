// The real core, built for the browser and loaded by the loader that ships. Also used by hand: node test/engine/core.mjs builds it.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { shipped } from '../../build-core-js.mjs';

const here = f => fileURLToPath(new URL(f, import.meta.url));
/**
 * The loader needs the core's table of functions, and to add to it. And Rust's own library is built along, without the
 * sentences it has for when the core crashes: a tenth of the download. A crash then only says where. The core's own tests
 * are built the usual way and say all. Both are unfinished parts of Rust, which is why the version is fixed and why it has
 * to be told that we know (RUSTC_BOOTSTRAP). Needs `rustup component add rust-src`.
 */
const FLAGS = '-C link-arg=--export-table -C link-arg=--growable-table -Zunstable-options -Cpanic=immediate-abort';
export function buildCore() {
  execFileSync('cargo', ['build', '-j2', '--release', '--quiet', '--target', 'wasm32-unknown-unknown', '-Zbuild-std=std,panic_abort'], { cwd: here('../../../core'), stdio: 'inherit', env: { ...process.env, RUSTC_BOOTSTRAP: '1', RUSTFLAGS: FLAGS } });
  return here('../../../core/target/wasm32-unknown-unknown/release/gridlet_core.wasm');
}
// In two parts, as it ships. A test that never uses scripts can see that the second was never fetched.
const { core: bytes, scripts } = await shipped(readFileSync(process.env.GRIDLET_CORE ?? buildCore()));
const url = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
export const fetched = { scripts: 0 };
globalThis.XMLHttpRequest = class { status = 200; open() {} send() { fetched.scripts++; this.response = scripts; } };

const bundled = await build({
  stdin: { contents: "export { loadWasmCore } from './wasm-core'; export { Shown, Flag } from './shown';", resolveDir: here('../../src/bridge'), loader: 'ts' },
  bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'warning',
});
const { loadWasmCore, Shown, Flag } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
export { Flag };

const to = new TextEncoder(), from = new TextDecoder();
/** `B3` to row 2, column 1. */
export const at = a => { const [, c, r] = /^([A-Z]+)(\d+)$/.exec(a); return { row: r - 1, col: [...c].reduce((n, x) => 26 * n + x.charCodeAt(0) - 64, 0) - 1 }; };
export const cell = (a, sheet = 's1') => ({ sheet, ...at(a) });
export const area = (a, b = a, sheet = 's1') => { const x = at(a), y = at(b); return { sheet, ...x, rows: y.row - x.row + 1, cols: y.col - x.col + 1 }; };
export const formula = text => ({ t: 'formula', src: { text, dialect: 'patter' } });
export const sheet = (more = {}) => ({
  id: 's1', name: 'Shop', rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: 16384 }], nextRow: 1048576, nextCol: 16384, headings: 0,
  frozenRows: 0, frozenCols: 0, columns: [], rows: [], hidden: [], cells: [], whens: [], buttons: [], ...more,
});
export const book = (...sheets) => ({ gridlet: '0.1', name: 'Test', region: 'en-US', sheets: sheets.length ? sheets : [sheet()], names: [], looks: [], scripts: [] });

export class Core {
  #n = 0; #core; #tx = 0;
  /** What came without being an answer, in order. */
  news = []; view = null; slices = 0; longest = 0;
  static async open(b = book(), more = {}) {
    const c = new Core();
    c.#core = await loadWasmCore({ answer: (a, view) => c.#hear(JSON.parse(from.decode(a)), view?.slice().buffer) }, url);
    c.ask({ ask: 'load', book: b, journal: [], trusted: true, ...more });
    return c;
  }
  #waiting = new Map();
  #hear({ n, reply }, buffer) {
    if (reply.say === 'crashed') throw Error(reply.message);
    if (n !== null) { if (this.#waiting.get(n) !== null) throw Error(`two answers to ${n}`); this.#waiting.set(n, reply); this.news.push(n); return; }
    if (reply.say === 'view') this.view = new Shown(reply, buffer);
    this.news.push(reply);
  }
  /** Sends a request without working on it further, and gives a function that gives its answer, or null. */
  send(request) {
    const n = ++this.#n;
    this.#waiting.set(n, null);
    const message = to.encode(JSON.stringify({ n, request })), begun = performance.now();
    this.#core.ask(message);
    this.longest = Math.max(this.longest, performance.now() - begun);
    return () => this.#waiting.get(n);
  }
  more() { const begun = performance.now(), more = this.#core.more(); this.slices++; this.longest = Math.max(this.longest, performance.now() - begun); return more; }
  /** The answer, whatever it is. */
  say(request) {
    const answer = this.send(request);
    while (this.more());
    if (!answer()) throw Error(`no answer to ${JSON.stringify(request).slice(0, 200)}`);
    return answer();
  }
  ask(request) {
    const r = this.say(request);
    if (r.say !== 'done') throw Error(`${JSON.stringify(request).slice(0, 300)} gave ${JSON.stringify(r)}`);
    return r;
  }
  type(a, text, sheet) { return this.ask({ ask: 'type', at: cell(a, sheet), text }); }
  tx(ops) { return { id: `t${++this.#tx}`, by: 'user', label: 'Test', ops, now: 46385.5, seed: 5 }; }
  apply(...ops) { return this.ask({ ask: 'apply', tx: this.tx(ops) }); }
  read(a, b, sheet) { return this.ask({ ask: 'read', at: area(a, b, sheet) }).values; }
  value(a, sheet) { return this.read(a, a, sheet)[0][0]; }
  /** What a cell holds, in short. */
  show(a, sheet) { return short(this.value(a, sheet)); }
  save() { return this.ask({ ask: 'save' }).book; }
}
export const short = v => v.t === 'blank' ? '' : v.t === 'problem' ? `!${v.code}${v.parts ? ' ' + v.parts[0] : ''}` : v.t === 'list' ? v.v.map(short) : v.v;
