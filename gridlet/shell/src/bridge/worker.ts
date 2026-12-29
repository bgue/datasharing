import type { Answer, Message } from '../c1';
import { CoreMissing, type Core, type Engine, type MakeCore } from './core';
import type { ErrorCode } from './errors';

/** Page to worker. */
export type ToWorker =
  | { is: 'start'; core: string; only?: 'js' }
  | { is: 'ask'; message: Message }
  | { is: 'used'; buffer: ArrayBuffer };
/** Worker to page. `buffer` comes with a view, and may be longer than the view. */
export type FromWorker =
  | { is: 'ready'; engine: Engine }
  | { is: 'missing'; code: ErrorCode; message: string }
  | { is: 'answer'; answer: Answer; buffer?: ArrayBuffer }
  | { is: 'crashed'; message: string };

interface Port {
  postMessage(m: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}

/** Buffers sent back by the page, so that scrolling doesn't allocate one per frame. */
export class Pool {
  #free: ArrayBuffer[] = [];
  take(length: number): ArrayBuffer {
    const i = this.#free.findIndex(b => b.byteLength >= length);
    if (i >= 0) return this.#free.splice(i, 1)[0]!;
    this.#free.shift(); // too small for what is now on screen
    return new ArrayBuffer(Math.max(1 << 16, 2 ** Math.ceil(Math.log2(length))));
  }
  give(b: ArrayBuffer) { if (this.#free.length < 3) this.#free.push(b); }
}

/** The worker program: turns messages into bytes for the core, and its answers into messages. */
export function serve(make: MakeCore, port = self as unknown as Port) {
  const pool = new Pool(), encoder = new TextEncoder(), decoder = new TextDecoder();
  let core: Core | null = null, dead = false, turning = false;
  const turn = new MessageChannel(); // setTimeout would wait 4 ms between slices
  const guard = (f: () => void) => {
    if (dead) return;
    // After a panic the core's memory can't be trusted, so nothing more is asked of it. The page starts another.
    try { f(); } catch (e) { dead = true; port.postMessage({ is: 'crashed', message: String(e) }); }
  };
  const later = () => { if (core?.more && !turning) { turning = true; turn.port2.postMessage(0); } };
  turn.port1.onmessage = () => { turning = false; guard(() => { if (core!.more!()) later(); }); };

  const out = {
    answer(bytes: Uint8Array, view?: Uint8Array) {
      const answer = JSON.parse(decoder.decode(bytes)) as Answer;
      if (!view) return port.postMessage({ is: 'answer', answer });
      const buffer = pool.take(view.length);
      new Uint8Array(buffer).set(view);
      port.postMessage({ is: 'answer', answer, buffer }, [buffer]);
    },
  };
  port.onmessage = async ({ data }) => {
    if (data.is === 'used') return pool.give(data.buffer);
    if (data.is === 'ask') return guard(() => { core!.ask(encoder.encode(JSON.stringify(data.message))); later(); });
    try { core = await make(out, data.core, data.only); port.postMessage({ is: 'ready', engine: core.engine ?? 'wasm' }); }
    catch (e) {
      const known = e instanceof CoreMissing;
      port.postMessage({ is: 'missing', code: known ? e.code : 'bad_core', message: known ? e.message : String(e) });
    }
  };
}
