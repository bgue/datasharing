/**
 * Keeps a form as it is while something in it is being pressed. Pressing a button first ends typing in a field, and what
 * follows from that could move or replace the button under the finger, and then the browser gives no click.
 */
export class Still {
  #pressed = false;
  #later: (() => void) | null = null;
  constructor(el: HTMLElement) {
    let timer = 0;
    const end = (wait: number) => { clearTimeout(timer); timer = window.setTimeout(() => { this.#pressed = false; const f = this.#later; this.#later = null; f?.(); }, wait); };
    el.addEventListener('pointerdown', () => {
      clearTimeout(timer); this.#pressed = true;
      const up = () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); end(100); }; // the click may come a little after
      addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    });
    el.addEventListener('click', () => { if (this.#pressed) end(0); }, true);
  }
  /** Whether `f` must wait. It is then called afterwards, unless another took its place. */
  busy(f: () => void) { if (this.#pressed) this.#later = f; return this.#pressed; }
  forget() { this.#later = null; }
}
