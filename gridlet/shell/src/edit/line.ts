import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { words } from '../grid/words';

/** The one line above the grid: where you are, what's in it, and what the selection adds up to. */
export class Line {
  readonly input = make('textarea', 'fx', { 'aria-label': words.line, rows: '1', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', part: 'field' });
  private at = make('span', 'at');
  private sums = make('span', 'sum');
  readonly el = make('div', 'line', { part: 'line' }, this.at, this.input, this.sums);
  constructor(g: Grid) {
    this.sums.hidden = true;
    if (g.options.onDo) {
      const b = make('button', 'do', { type: 'button', part: 'button' }, words.do);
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
