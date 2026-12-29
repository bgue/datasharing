import type { Host, Kit } from '../forms/index';
import { part } from './parts';

/** Fetches the forms and the outbox. */
export async function loadForms(files: string, host: Host): Promise<Kit> {
  return new (await part<typeof import('../forms/index')>(files, 'gridlet-forms.js')).Kit(host);
}
/** For a book that isn't kept: nobody will ask for its answers again. */
export const passing = () => '~' + [...crypto.getRandomValues(new Uint32Array(3))].map(n => n.toString(36)).join('');
