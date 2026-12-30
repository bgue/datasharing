// What the test page runs: the package as it ships, and ways to do what a test can't do from outside.
const workers = [], Real = Worker, ends = Real.prototype.terminate;
let live = 0;
globalThis.Worker = class extends Real { constructor(u, o) { super(u, o); workers.push(this); live++; } set onmessage(f) { super.onmessage = e => { if (T.late) setTimeout(() => f(e), T.late); else f(e); }; } terminate() { if (!this.over) { this.over = true; live--; } ends.call(this); } };
const { createGridlet, GridView } = await import('/gridlet/gridlet.js');

globalThis.T = {
  createGridlet, live: () => live, /** Answers of the core come this many ms later. */ late: 0,
  /** Makes a sheet in a new box. `stage` is what the view was given: what people can do and a host can't yet is asked there. */
  async make(options = {}, id = 'a') {
    const el = document.createElement('div'); el.id = id; document.body.append(el);
    let stage;
    const view = () => { const v = new GridView(), mount = v.mount.bind(v); v.mount = (r, s) => { stage = s; return mount(r, s); }; return v; };
    const g = await createGridlet(el, { assetBase: '/gridlet/', view, ...options });
    return Object.assign(T, { g, stage, el });
  },
  /** Ends every live worker with no warning, as when a tablet runs out of memory. */
  kill() { let n = 0; for (const w of [...workers]) if (!w.over) { const f = w.onerror; w.terminate(); n++; f?.call(w, new ErrorEvent('error', { message: 'killed' })); } return n; },
  code: p => p.then(() => 'fine', e => e.code ?? String(e)),
};
