import { GridletError } from './errors';
import { part } from './parts';

/** The part that opens and saves files. */
export type Files = typeof import('../files/index');
export const loadFiles = (files: string) => part<Files>(files, 'gridlet-files.js');
export const refuse = (code: GridletError['code'], message: string, cause?: unknown) => new GridletError(code, message, { cause });
