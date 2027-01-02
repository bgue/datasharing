import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';

export interface Action { label: string; run: () => void }

/** One message at a time at the foot of the sheet, sometimes with one thing to do about it. It waits until the person goes on: some read slowly. */
export class Notes {
  readonly el = make('div', 'note', { role: 'status', part: 'note' });
  private kind: '' | 'note' | 'fixed' | 'problem' = '';
  private young = false;
  constructor(private g: Grid) {
    this.el.hidden = true;
    this.el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.hide(); g.focus(); } });
  }
  /** `fixed` keeps it until its action is used. */
  show(text: string, action?: Action, fixed = false) {
    this.put(text, action, fixed ? 'fixed' : 'note');
    // Enter commits and then moves. The note about the commit must outlive that move.
    this.young = true; setTimeout(() => { this.young = false; });
  }
  /** The sentence of the active cell's problem, for as long as it is the active cell. */
  problem(sentence: string) { if (this.kind === '' || this.kind === 'problem') this.put(sentence, undefined, 'problem'); }
  noProblem() { if (this.kind === 'problem') this.hide(); }
  /** The person has moved on. */
  leave() { if (this.kind !== 'fixed' && !this.young) this.hide(); }
  hide() { this.kind = ''; this.el.hidden = true; }

  private put(text: string, action: Action | undefined, kind: Notes['kind']) {
    this.kind = kind;
    this.el.replaceChildren(make('span', '', {}, text));
    if (action) {
      const b = make('button', '', { type: 'button', part: 'button' }, action.label);
      b.addEventListener('click', () => { this.hide(); action.run(); this.g.focus(); });
      this.el.append(b);
    }
    this.el.hidden = false;
  }
}
