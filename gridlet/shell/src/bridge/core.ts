import type { ErrorCode } from './errors';

/**
 * What the worker needs from a core. Bytes are UTF-8 JSON: a C1 `Message` in, a C1 `Answer` out.
 * Everything goes through `CoreOut`, at any time from the first `ask` on, so a core may answer late or send news.
 */
export interface Core {
  ask(message: Uint8Array): void;
  /** Does one slice of unfinished work; true if there is more. Called between messages. */
  more?(): boolean;
  /** How it runs. `wasm` if left out. */
  engine?: Engine;
}
/** `wasm`: WebAssembly. `js`: the same core translated to JavaScript, slower. */
export type Engine = 'wasm' | 'js';
export interface CoreOut {
  /** `view` is the buffer of C1 section 10, given with `say: 'view'`. Both are copied before this returns. */
  answer(answer: Uint8Array, view?: Uint8Array): void;
}
/** `url` is where gridlet_core.wasm is served. `only` asks for one way of running it. */
export type MakeCore = (out: CoreOut, url: string, only?: 'js') => Core | Promise<Core>;

/** Thrown by a `MakeCore` to say why there is no core. */
export class CoreMissing extends Error {
  constructor(readonly code: ErrorCode, message: string) { super(message); }
}
