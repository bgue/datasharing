import { GridletError } from './errors';
import { createGridlet, managed, type Gridlet, type Options, type Starting } from './gridlet';

/**
 * `<grid-let asset-base="/gridlet/" keep="shopping" region="de-DE" row-key="id" show="A1:C8" read-only scripts professional no-line no-titles no-addresses no-search text-size="large" extensions="files excel forms">`. Everything else goes in
 * `options`, set before the element is put in the page. Sends `ready` and, if it can't start, `problem` with a `GridletError` in `detail`.
 */
export class GridLetElement extends HTMLElement {
  // Only declared: a field would overwrite what was set before the element was defined.
  declare options?: Options;
  #starting: Starting | null = null;
  /** The grid, or null while the element isn't in a page. */
  get gridlet(): Promise<Gridlet> | null { return this.#starting; }

  connectedCallback() {
    if (managed.has(this) || this.#starting) return;
    const text = (name: string) => this.getAttribute(name) ?? undefined;
    const given: Options = { assetBase: text('asset-base'), keep: text('keep'), region: text('region'), rowKey: text('row-key'), show: text('show') };
    if (this.hasAttribute('text-size')) given.textSize = text('text-size') as Options['textSize'];
    if (this.hasAttribute('read-only')) given.readOnly = true;
    const more = this.getAttribute('extensions')?.split(/\s+/) ?? [];
    if (more.length) given.extensions = (['files', 'excel', 'forms', 'questions', 'survey', 'starters'] as const).filter(e => more.includes(e));
    if (this.hasAttribute('scripts')) given.scripts = true;
    if (this.hasAttribute('professional')) given.style = 'professional';
    for (const k of ['line', 'titles', 'addresses', 'search'] as const) if (this.hasAttribute('no-' + k)) given[k] = false;
    for (const k of Object.keys(given) as (keyof Options)[]) if (given[k] === undefined) delete given[k];
    const starting = this.#starting = createGridlet(this, { ...given, ...this.options });
    starting.then(
      detail => this.dispatchEvent(new CustomEvent('ready', { detail })),
      (detail: unknown) => { if (!(detail instanceof GridletError && detail.code === 'destroyed')) this.dispatchEvent(new CustomEvent('problem', { detail })); });
  }
  disconnectedCallback() {
    // Moving an element in the page disconnects and connects it at once. Only a real removal ends the grid.
    queueMicrotask(() => {
      if (this.isConnected || !this.#starting) return;
      void this.#starting.destroy();
      this.#starting = null;
    });
  }
}
/** Importing the package does this once. */
export function defineElement() { if (!customElements.get('grid-let')) customElements.define('grid-let', GridLetElement); }
