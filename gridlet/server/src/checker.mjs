import { Worker } from 'node:worker_threads';
/** Asks the engine in its own thread, and ends that thread if it takes too long. */
export class Checker {
  #w = null; #n = 0; #waiting = new Map();
  constructor(engine, files, most = 5000, memory = 256) { this.memory = memory; this.engine = engine; this.files = files; this.most = most; }
  #start() {
    const w = this.#w = new Worker(this.engine, { workerData: { files: this.files.href }, resourceLimits: { maxOldGenerationSizeMb: this.memory } });
    w.on('message', ({ n, ...m }) => { const x = this.#waiting.get(n); if (!x) return; this.#waiting.delete(n); clearTimeout(x.timer); x.ok(m); this.#next(); });
    const over = () => { if (this.#w === w) this.#end('The engine stopped.'); }; w.on('error', over); w.on('exit', over);
  }
  /** Only the first can be to blame. The others are asked again. */
  #end(message) {
    const w = this.#w; this.#w = null; void w?.terminate(); const [first, ...rest] = this.#waiting.values(); this.#waiting.clear(); if (first) { clearTimeout(first.timer); first.ok({ bad: true, slow: true, message }); }
    for (const x of rest) this.#send(x);
  }
  #send(x) { if (!this.#w) this.#start(); const n = ++this.#n; this.#waiting.set(n, x); this.#w.postMessage({ n, ...x.ask }); if (this.#waiting.size === 1) this.#next(); }
  /** The clock runs only for the one being worked on. An answer that is here already, unread because this thread was busy, still counts. */
  #next() { const x = this.#waiting.values().next().value; if (x) x.timer = setTimeout(() => setImmediate(() => { if (this.#waiting.values().next().value === x) this.#end('This took too long to work out.'); }), this.most); }
  get busy() { return this.#waiting.size; }
  /** Gives `{ done }` or `{ bad, message }`. */
  ask(ask) { return new Promise(ok => this.#send({ ask, ok, timer: undefined })); }
  async close() { const w = this.#w; this.#w = null; for (const x of this.#waiting.values()) { clearTimeout(x.timer); x.ok({ message: 'closed' }); } this.#waiting.clear(); await w?.terminate(); }
}
