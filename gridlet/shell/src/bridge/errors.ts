import type { Refusal } from '../c1';

/** Fixed: a host may test for these. The sentence beside them may change. */
export type ErrorCode = Refusal
  | 'bad_place' | 'bad_book' | 'no_key'
  | 'not_on' | 'bad_file'
  | 'needs_view'
  | 'no_files' | 'no_wasm' | 'bad_core'
  | 'crashed' | 'stopped' | 'cancelled' | 'destroyed';

export class GridletError extends Error {
  override name = 'GridletError';
  constructor(readonly code: ErrorCode, message: string, options?: ErrorOptions) { super(message, options); }
}
