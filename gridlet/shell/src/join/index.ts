import { type Answered, GridletError, type News, type RowFacts, type Shown, type Stage, type View } from '../bridge/index';
import type { Outline, Request } from '../c1';
import { rectName, toRange } from '../grid/address';
import { Grid, type GridOptions } from '../grid/grid';
import type { Layout, News as Heard, Port, Result } from '../grid/port';
import { words } from '../grid/words';

/** The grid, as the bridge's view. It turns the bridge's `Stage` into the `Port` that the grid asks. */
export class GridView implements View {
  #stage!: Stage;
  #grid: Grid | null = null;
  #hear: (news: Heard) => void = () => {};
  #layout!: Layout;
  /** The layout as last sent to the grid, to leave out news that isn't any. */
  #sent = '';
  #selected = '';
  #busy = false;
  #again = false;
  /** The storage message the person has closed. */
  #hidden = '';
  #gone = false;

  constructor(private options: Omit<GridOptions, 'onSelect'> = {}) {}

  async mount(root: ShadowRoot, stage: Stage) {
    this.#stage = stage;
    this.#layout = await this.#learn();
    if (this.#gone) return;
    this.#sent = JSON.stringify(this.#layout);
    this.#grid = new Grid(root.host as HTMLElement, this.#port(), {
      ...this.options,
      onSelect: areas => {
        const last = areas.at(-1)!, name = this.#layout.sheet + rectName(last);
        if (name !== this.#selected) { this.#selected = name; stage.select(toRange(this.#layout.sheet, last)); }
      },
    });
    this.#state();
    this.#refresh(); // for whatever changed while the grid was being made
  }
  show(shown: Shown) {
    // The outline doesn't say how far right the data goes. What has been seen is a start; `more` says that it is only that.
    const { used } = this.#layout, { cols, kind } = shown;
    if (shown.sheet === this.#layout.sheet) for (let c = cols - 1; shown.col + c >= used.cols && c >= 0; c--) {
      let i = c;
      while (i < kind.length && !kind[i]) i += cols;
      if (i < kind.length) used.cols = shown.col + c + 1;
    }
    this.#hear({ news: 'view', view: shown });
  }
  tell(news: News) {
    switch (news.news) {
      case 'outline': return this.#refresh();
      case 'status': return this.#state();
      case 'restarted': return this.#hear({ news: 'note', message: news.message });
      case 'problem': return this.#hear({ news: 'note', message: news.message, stays: news.code === 'crashed' });
    }
  }
  finish() { this.#grid?.editor.commit(); }
  destroy() { this.#gone = true; this.#grid?.destroy(); this.#grid = null; this.#hear = () => {}; }

  // ---- what the grid asks

  #port(): Port {
    const stage = this.#stage;
    /** A closed grid has nobody left to tell, so its questions are never answered. */
    const ask = (r: Request) => stage.ask(r).catch((e: unknown) => {
      if (e instanceof GridletError && e.code === 'destroyed') return new Promise<never>(() => {});
      throw e;
    });
    const answer = (r: Request): Promise<Result> => ask(r).then(
      ({ saved, ...done }: Answered): Result => ({ say: 'done', ...done }),
      (e: unknown): Result => ({ say: 'refused', why: e instanceof GridletError ? e.code : 'crashed', message: e instanceof Error ? e.message : String(e) }));
    return {
      layout: () => this.#layout,
      ask: answer,
      listen: hear => { this.#hear = hear; return () => { this.#hear = () => {}; }; },
      source: at => ask({ ask: 'source', at }).then(r => r.text ?? '', () => ''),
      summary: at => ask({ ask: 'summary', at }).then(({ summary: s }) => s?.sum === undefined ? null : { sum: s.sum, average: s.average ?? '', count: s.count.toLocaleString() }, () => null),
      edge: (from, down, right) => ask({ ask: 'edge', from, down, right }).then(r => r.cell ?? from, () => from),
      textOf: at => ask({ ask: 'text_of', at }).then(r => r.text ?? ''), // may reject, so that a failed copy isn't taken for an empty one
      paste: (at, cells) => answer({ ask: 'paste', at, cells }),
    };
  }

  // ---- what the grid is told

  async #learn(): Promise<Layout> {
    const outline = await this.#stage.outline(), now: Layout | undefined = this.#layout;
    const sheet = outline.sheets.find(s => s.id === now?.sheet) ?? outline.sheets[0]!;
    return layoutOf(sheet, await this.#stage.rows(sheet.id), now?.sheet === sheet.id ? now.used.cols : 0);
  }
  /** One question at a time: while it is out, only the last wish counts. */
  #refresh() {
    if (!this.#grid) return;
    if (this.#busy) { this.#again = true; return; }
    this.#busy = true; this.#again = false;
    this.#learn().then(layout => {
      const text = JSON.stringify(layout);
      if (text === this.#sent || this.#gone) return;
      this.#layout = layout; this.#sent = text;
      this.#hear({ news: 'layout', layout });
    }, () => {}).finally(() => { this.#busy = false; if (this.#again) this.#refresh(); });
  }
  #state() {
    const { storage, editing, why, message } = this.#stage.status(), failing = storage !== 'kept' && storage !== 'off';
    if (!failing) this.#hidden = '';
    const banner = why === 'other_tab' ? { message, action: { label: words.takeOver, run: () => { this.#stage.takeOver().catch(e => this.#hear({ news: 'note', message: (e as Error).message })); } } }
      // A host that chose read-only says so itself, if it wants to.
      : editing && failing && this.#hidden !== storage ? { message, action: { label: words.hide, run: () => { this.#hidden = storage; this.#state(); } } } : null;
    this.#hear({ news: 'state', editable: editing, banner });
  }
}

function layoutOf(s: Outline['sheets'][number], { hidden, heights }: RowFacts, seen: number): Layout {
  return {
    sheet: s.id, name: s.name, hidden, rows: heights,
    // C1 has no request for what a total comes to, so there is no total row yet.
    columns: s.columns.map(({ at, name, px }) => ({ col: at, name, px })),
    used: { rows: s.dataRows, cols: Math.max(seen, ...s.columns.map(c => c.at + 1)), more: true },
  };
}
