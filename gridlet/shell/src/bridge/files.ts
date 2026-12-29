import { GridletError } from './errors';
import { words } from './words';

/** The part that opens and saves files. */
export type Files = typeof import('../files/index');
export async function loadFiles(files: string): Promise<Files> {
  const url = files + 'gridlet-files.js';
  try { return await import(/* @vite-ignore */ url) as Files; } catch (cause) { throw new GridletError('no_files', words.noFiles(url), { cause }); }
}
export const refuse = (code: GridletError['code'], message: string, cause?: unknown) => new GridletError(code, message, { cause });
