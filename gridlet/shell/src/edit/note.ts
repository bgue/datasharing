import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';

export interface Action { label: string; run: () => void }
const STAYS = 12000; // ms; longer while the pointer or focus is on it

/** One message at a time at the foot of the sheet, sometimes with one thing to do about it. */
export class Notes {
  readonly el = make('div', 'note', { role: 'status', part: 'note' });
  private kind: '' | 'note' | 'fixed' | 'problem' = '';
  private timer = 0;
  private young = false;
  constructor(private g: Grid) {
    this.el.hidden = true;
    const held = () => clearTimeout(this.timer), again = () => this.wait();
    for (const e of ['pointerenter', 'focusin']) this.el.addEventListener(e, held);
    for (const e of ['pointerleave', 'focusout']) this.el.addEventListener(e, again);
    this.el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.hide(); g.focus(); } });
  }
  /** `fixed` keeps it until its action is used. */
  show(text: string, action?: Action, fixed = false) {
    this.put(text, action, fixed ? 'fixed' : 'note');
    // Enter commits and then moves. The note about the commit must outlive that move.
    this.young = true; setTimeout(() => { this.young = false; });
    this.wait();
  }
  /** The sentence of the active cell's problem, for as long as it is the active cell. */
  problem(sentence: string) { if (this.kind === '' || this.kind === 'problem') this.put(sentence, undefined, 'problem'); }
  noProblem() { if (this.kind === 'problem') this.hide(); }
  /** The person has moved on. */
  leave() { if (this.kind !== 'fixed' && !this.young) this.hide(); }
  hide() { clearTimeout(this.timer); this.kind = ''; this.el.hidden = true; }

  private wait() { clearTimeout(this.timer); if (this.kind === 'note') this.timer = window.setTimeout(() => this.hide(), STAYS); }
  private put(text: string, action: Action | undefined, kind: Notes['kind']) {
    clearTimeout(this.timer); this.kind = kind;
    this.el.replaceChildren(make('span', '', {}, text));
    if (action) {
      const b = make('button', '', { type: 'button', part: 'button' }, action.label);
      b.addEventListener('click', () => { this.hide(); action.run(); this.g.focus(); });
      this.el.append(b);
    }
    this.el.hidden = false;
  }
}
