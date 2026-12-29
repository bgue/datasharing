import type { Host, Kit } from '../forms/index';
import { GridletError } from './errors';
import { words } from './words';

/** Fetches the forms and the outbox. */
export async function loadForms(files: string, host: Host): Promise<Kit> {
  const url = files + 'gridlet-forms.js'; let made: typeof import('../forms/index');
  try { made = await import(/* @vite-ignore */ url) as typeof made; } catch (cause) { throw new GridletError('no_files', words.noFiles(url), { cause }); }
  return new made.Kit(host);
}
/** For a book that isn't kept: nobody will ask for its answers again. */
export const passing = () => '~' + [...crypto.getRandomValues(new Uint32Array(3))].map(n => n.toString(36)).join('');
