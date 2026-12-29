import { type Answered, GridletError, type News, type RowFacts, type Shown, type Stage, type View } from '../bridge/index';
import type { Button, Outline, Request } from '../c1';
import { letters, rectName, toRange } from '../grid/address';
import { Grid, type GridOptions } from '../grid/grid';
import { COLS, KIND, type Layout, type News as Heard, type Port, type Result } from '../grid/port';
import { words } from '../grid/words';
import { Menu } from '../menu/menu';
import { Player } from '../script/player';

export interface ViewOptions extends Omit<GridOptions, 'onSelect'> { /** People may write scripts: Scripts… is in the list behind Do…. Running them from a button needs nothing. */ scripts?: boolean }

/** The grid, as the bridge's view. It turns the bridge's `Stage` into the `Port` that the grid asks. */
export class GridView implements View {
  #stage!: Stage;
  #grid: Grid | null = null;
  #player: Player | null = null;
  #menu: Menu | null = null;
  #buttons: Button[] = [];
  #region = 'en-US';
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

  constructor(private options: ViewOptions = {}) {}

  async mount(root: ShadowRoot, stage: Stage) {
    this.#stage = stage;
    this.#layout = await this.#learn();
    if (this.#gone) return;
    this.#sent = JSON.stringify(this.#layout);
    const port = this.#port();
    this.#grid = new Grid(root.host as HTMLElement, port, {
      onDo: () => { void this.#menu?.everything(); }, onMenu: ({ x, y }) => { void this.#menu?.near(x, y); }, ...this.options,
      onSelect: areas => {
        const last = areas.at(-1)!, name = this.#layout.sheet + rectName(last);
        if (name !== this.#selected) { this.#selected = name; stage.select(toRange(this.#layout.sheet, last)); }
      },
    });
    this.#player = new Player(this.#grid, {
      ask: port.ask, sheet: () => this.#layout.sheet, region: () => this.#region, write: !!this.options.scripts,
      scripts: () => stage.ask({ ask: 'save' }).then(({ book }) => ({ scripts: book!.scripts, buttons: book!.sheets.flatMap(s => s.buttons.map(b => b.label)) })),
    });
    const { writer } = this.#player;
    this.#menu = new Menu(this.#grid, {
      outline: () => this.#facts(),
      buttons: () => this.#buttons.map(({ label }) => ({ label, run: () => { void this.#player!.run('', `click of [${label}]`, label); } })),
      ...(writer ? { scripts: () => { void writer.open(); } } : {}),
    });
    this.#player.buttons(this.#buttons);
    this.#state();
    this.#refresh(); // for whatever changed while the grid was being made
  }
  show(shown: Shown) {
    // The outline may be a moment behind what is on the screen.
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
      case 'pause': return this.#player?.pause(news.pause, news.wants);
      case 'restarted': return this.#hear({ news: 'note', message: news.message });
      case 'problem': return this.#hear({ news: 'note', message: news.message, stays: news.code === 'crashed' });
    }
  }
  finish() { this.#grid?.editor.commit(); }
  destroy() { this.#gone = true; this.#player?.destroy(); this.#player = null; this.#grid?.destroy(); this.#grid = null; this.#hear = () => {}; }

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
    this.#region = outline.region; this.#buttons = sheet.buttons;
    return layoutOf(sheet, await this.#totals(sheet), await this.#stage.rows(sheet.id), now?.sheet === sheet.id ? now.used.cols : 0);
  }
  async #facts() {
    const sheet = (await this.#stage.outline()).sheets.find(s => s.id === this.#layout.sheet)!;
    return { sheet, id: async (col: number) => {
      const known = sheet.columns.find(c => c.at === col); if (known) return known.id;
      if (sheet.nextCol === COLS) return col; // no column has come or gone, so each still has the number it began with
      let at = col;
      for (const r of (await this.#stage.ask({ ask: 'save' })).book!.sheets.find(s => s.id === sheet.id)!.colOrder) { if (at < r.count) return r.from + at; at -= r.count; }
      return col;
    } };
  }
  /** C1 can't say yet what a total comes to, so only the kind that the menu makes is shown: a sum of its own column. */
  async #totals(sheet: Outline['sheets'][number]) {
    const out = new Map<number, string>(), mark = new Intl.NumberFormat(this.#region).format(1.5)[1]!;
    await Promise.all(sheet.columns.map(async c => {
      const inside = /^\s*=?\s*sum\(\s*(.*?)\s*\)\s*$/i.exec(c.total?.text ?? '')?.[1]?.toLowerCase(), l = letters(c.at).toLowerCase();
      if (inside !== `${l}:${l}` && (!c.name || inside !== c.name.toLowerCase() && inside !== `[${c.name.toLowerCase()}]`)) return;
      const { summary } = await this.#stage.ask({ ask: 'summary', at: [{ sheet: sheet.id, row: 0, col: c.at, rows: null, cols: 1 }] }).catch(() => ({ summary: undefined }));
      let sum = summary?.sum ?? '0';
      // As many decimals as the column shows.
      const places = (t: string) => { const i = t.lastIndexOf(mark); return i < 0 ? 0 : /^\d*/.exec(t.slice(i + 1))![0].length; };
      const cell = this.#grid?.rows.peek({ row: sheet.headings, col: c.at }), want = cell?.kind === KIND.number ? places(cell.text) : 0, has = places(sum);
      if (/^-?[\d.,\s\u00a0\u202f'’]+$/.test(sum) && want > has) sum += (has ? '' : mark) + '0'.repeat(want - has);
      out.set(c.at, sum);
    }));
    return out;
  }
  /** One question at a time: while it is out, only the last wish counts. */
  #refresh() {
    if (!this.#grid) return;
    if (this.#busy) { this.#again = true; return; }
    this.#busy = true; this.#again = false;
    this.#learn().then(layout => {
      this.#player?.buttons(this.#buttons);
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

function layoutOf(s: Outline['sheets'][number], totals: Map<number, string>, { hidden, heights }: RowFacts, seen: number): Layout {
  return {
    sheet: s.id, name: s.name, hidden, rows: heights,
    columns: s.columns.map(({ at, name, px }) => ({ col: at, name, px, ...(totals.has(at) ? { total: { text: totals.get(at)!, kind: KIND.number } } : {}) })),
    used: { rows: s.dataRows, cols: Math.max(seen, s.usedCols, ...s.columns.map(c => c.at + 1)), more: true },
  };
}
