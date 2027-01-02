// What the test page runs: the real package, with a view that only remembers.
import { createGridlet, GridletError, type Options, type Shown, type Stage, type View } from '../../src/bridge/index';

const workers: Worker[] = [], Real = Worker;
let spawned = 0;
/** What becomes of the next workers: `true` ends one as soon as it is ready, while it reads the book. `'lost'` is one whose file can't be had. */
let doomed: (boolean | 'lost')[] = [];
globalThis.Worker = class extends Real { constructor(u: string | URL, o?: WorkerOptions) { super(u, o); workers.push(this); spawned++; const fate = doomed.shift(); if (fate === 'lost') setTimeout(() => end(this)); else if (fate) this.addEventListener('message', () => setTimeout(() => end(this)), { once: true }); } };

const end = (w: Worker) => { const f = w.onerror; w.terminate(); (f as ((e: Event) => void) | null)?.call(w, new ErrorEvent('error', { message: 'killed' })); };

class Notes implements View {
  stage!: Stage; texts: string[] = []; views = 0; buffers = new Set<ArrayBuffer>(); last: object = {}; news: unknown[] = []; ended = 0;
  mount(root: ShadowRoot, stage: Stage) { this.stage = stage; root.append(document.createElement('p')); }
  show(v: Shown) {
    this.views++;
    this.texts = Array.from({ length: v.rows * v.cols }, (_, i) => v.text(i));
    this.last = { row: v.row, rowAt: [...v.rowAt], rowId: [...v.rowId], kind: [...v.kind], flags: [...v.flags], bold: [...v.style].map(s => !!v.styles[s]!.bold) };
  }
  tell(n: unknown) { this.news.push(n); }
  destroy() { this.ended++; }
}
const T = {
  createGridlet, GridletError, Notes,
  make(o: Options = {}, tune = {}) { const el = document.createElement('div'); document.body.append(el); return createGridlet(el, { assetBase: '/files/', ...o }, tune); },
  code: (p: Promise<unknown>) => p.then(() => 'fine', (e: GridletError) => e.code ?? String(e)),
  workers: () => spawned,
  /** Ends every live worker with no warning, as when a tablet runs out of memory. */
  kill() { for (const w of workers.splice(0)) end(w); },
  doom(next: (boolean | 'lost')[]) { doomed = next; },
  sleep: (ms: number) => new Promise(r => setTimeout(r, ms)),
};
export type T = typeof T;
Object.assign(globalThis, { T });
