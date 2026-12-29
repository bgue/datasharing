import { GridletError } from './errors';
import { words } from './words';

/** Fetches one of the files that not everybody needs. A failed one is asked for again next time. */
export async function part<T>(files: string, name: string): Promise<T> {
  const url = files + name;
  // Browsers remember that an address failed, so the next try has another.
  try { return await import(/* @vite-ignore */ failed.has(url) ? `${url}?${failed.get(url)}` : url) as T; }
  catch (cause) { failed.set(url, (failed.get(url) ?? 0) + 1); throw new GridletError('no_files', words.noFiles(url), { cause }); }
}
const failed = new Map<string, number>();
