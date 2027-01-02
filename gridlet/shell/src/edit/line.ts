import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { words } from '../grid/words';

/** The one line above the grid: where you are, what's in it, and what the selection adds up to. */
export class Line {
  readonly input = make('textarea', 'fx', { 'aria-label': words.line, rows: '1', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', part: 'field' });
  private at = make('span', 'at');
  private sums = make('span', 'sum');
  /** In words, and always there: being able to go back is what makes people dare. */
  readonly undo = make('button', 'undo', { type: 'button', part: 'button undo' }, words.undo);
  readonly el = make('div', 'line', { part: 'line' }, this.at, this.input, this.sums);
  constructor(g: Grid) {
    this.sums.hidden = true;
    this.undo.addEventListener('click', () => { g.editor.commit(); g.send({ ask: 'undo' }); });
    this.el.append(this.undo);
    if (g.options.onDo) {
      const b = make('button', 'do', { type: 'button', part: 'button' }, g.options.style === 'professional' ? words.actions : words.do);
      b.addEventListener('click', () => { g.editor.commit(); g.options.onDo!(); });
      this.el.append(b);
    }
  }
  address(text: string) { if (this.at.textContent !== text) this.at.textContent = this.at.title = text; }
  content(text: string) { if (this.input.value !== text) this.input.value = text; }
  sum(s: { sum: string; average: string; count: string } | null) {
    this.sums.hidden = !s; this.el.classList.toggle('summing', !!s);
    if (s) this.sums.replaceChildren(...([[words.sum, s.sum], [words.average, s.average], [words.count, s.count]] as const).map(([k, v]) => make('span', '', {}, `${k} ${v}`)));
  }
}
