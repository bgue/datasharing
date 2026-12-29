import type { Answer, Message } from '../c1';
import { GridletError } from './errors';
import type { Engine, Scripts } from './core';
import type { FromWorker, ToWorker } from './worker';
import { words } from './words';

/** The page's end of one worker. It is used once: after a crash, make another. */
export class Link {
  onanswer: (answer: Answer, buffer?: ArrayBuffer) => void = () => {};
  oncrash: (message: string) => void = () => {};
  readonly ready: Promise<void>;
  /** Known once `ready`. */
  engine: Engine = 'wasm';
  #worker: Worker;
  #over = false;

  constructor(files: string, only?: 'js', scripts?: Scripts) {
    const url = files + 'gridlet-worker.js';
    let up = false, ok!: () => void, no!: (e: Error) => void;
    this.ready = new Promise((a, b) => { ok = a; no = b; });
    this.ready.catch(() => {});
    try { this.#worker = new Worker(url, { type: 'module', name: 'gridlet' }); }
    catch (e) { throw new GridletError('no_files', words.noFiles(url), { cause: e }); } // another site
    this.#worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      switch (data.is) {
        case 'ready': up = true; this.engine = data.engine; return ok();
        case 'missing': no(new GridletError(data.code, data.message)); return this.kill();
        case 'crashed': return this.die(data.message);
        case 'answer':
          if (data.answer.reply.say === 'crashed') return this.die(data.answer.reply.message);
          return this.onanswer(data.answer, data.buffer);
      }
    };
    this.#worker.onerror = e => {
      e.preventDefault?.();
      if (up) return this.die(e.message || 'error');
      no(new GridletError('no_files', words.noFiles(url)));
      this.kill();
    };
    this.#stopWaiting = () => no(new GridletError('crashed', words.gone));
    this.#post({ is: 'start', core: files + 'gridlet_core.wasm', ...(only ? { only } : {}), ...(scripts ? { scripts } : {}) });
  }
  #stopWaiting: () => void;
  #post(m: ToWorker, transfer: Transferable[] = []) { if (!this.#over) this.#worker.postMessage(m, transfer); }
  send(message: Message) { this.#post({ is: 'ask', message }); }
  used(buffer: ArrayBuffer) { this.#post({ is: 'used', buffer }, [buffer]); }
  /** Ends the worker and reports it as a crash. */
  die(message: string) { if (!this.#over) { this.kill(); this.oncrash(message); } }
  /** Ends the worker quietly. Nothing it had already sent is delivered afterwards. */
  kill() {
    if (this.#over) return;
    this.#over = true;
    this.#worker.onmessage = this.#worker.onerror = null;
    this.#worker.terminate();
    this.#stopWaiting();
  }
}
