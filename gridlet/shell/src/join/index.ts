import type { Beside } from '../beside/index';
import { type Answered, GridletError, type News, type RowFacts, type Shown, type Stage, type View } from '../bridge/index';
import type { Button, Outline, Range, Request } from '../c1';
import { letters, type Pos, rectName, toRange } from '../grid/address';
import { findPlace } from '../bridge/places';
import { Grid, type GridOptions } from '../grid/grid';
import { COLS, KIND, ROWS, type Layout, type News as Heard, type Port, type Result } from '../grid/port';
import { words } from '../grid/words';
import { Menu } from '../menu/menu';
import type { Kit } from '../forms/index';
import { Player } from '../script/player';

export interface ViewOptions extends Omit<GridOptions, 'onSelect'> { /** People may write scripts: Scripts… is in the list behind Do…. Running them from a button needs nothing. */ scripts?: boolean; /** Only this part, such as `A1:C8`, `Orders!A1:C8` or a name. */ show?: string }

/** The grid, as the bridge's view. It turns the bridge's `Stage` into the `Port` that the grid asks. */
export class GridView implements View {
  #stage!: Stage;
  #grid: Grid | null = null;
  #player: Player | null = null;
  #menu: Menu | null = null;
  #kit: Kit | null = null;
  #beside: Beside | 'coming' | null = null;
  #buttons: Button[] = [];
  #region = 'en-US';
  #hear: (news: Heard) => void = () => {};
  #layout!: Layout;
  /** The layout as last sent to the grid, to leave out news that isn't any. */
  #sent = '';
  #selected = '';
  #asking: Promise<void> | null = null;
  #again = false;
  /** The storage message the person has closed. */
  #hidden = '';
  /** The sheet to show next, and where people were on the others. */
  #next = '';
  #places = new Map<string, Pos>();
  #outline!: Outline;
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
      onUnfold: () => { this.#menu?.fold(false); },
      onSelect: areas => {
        this.#aside();
        const last = areas.at(-1)!, name = this.#layout.sheet + rectName(last);
        if (name !== this.#selected) { this.#selected = name; stage.select(toRange(this.#layout.sheet, last)); this.#player?.selected({ sheet: this.#layout.sheet, ...this.#grid!.sel.active }); }
      },
    });
    const kit = stage.forms?.();
    this.#player = new Player(this.#grid, {
      ...(kit ? { hold: (at: Range, service?: string) => kit.then(k => k.hold(at, service), e => (e as Error).message), settle: (kept: boolean) => { void this.#kit?.settle(kept); } } : {}),
      ask: port.ask, sheet: () => this.#layout.sheet, reach: stage.reach, windows: stage.windows, dialog: (d, acts) => stage.dialog?.(d, acts), go: at => { void this.#show(at); }, region: () => this.#region, ...(this.options.scripts && stage.writer ? { writer: stage.writer } : {}),
      scripts: () => stage.ask({ ask: 'save' }).then(({ book }) => ({ scripts: book!.scripts, buttons: book!.sheets.flatMap(s => s.buttons.map(b => b.label)) })),
    });
    this.#menu = new Menu(this.#grid, {
      outline: () => this.#facts(), ...(stage.beside ? { beside: true } : {}),
      buttons: () => this.#buttons.map(({ label }) => ({ label, run: () => { void this.#player!.run('', `click of [${label}]`, label); } })),
      ...(this.options.scripts && stage.writer ? { scripts: () => { void this.#player!.write(); }, dialog: () => { void this.#player!.build(); } } : {}),
    }, { ...(stage.search && !this.options.show ? { search: stage.search } : {}), starters: stage.starters, add: stage.addStarter, ...(stage.files ? { files: stage.files } : {}), ...(stage.forms ? { forms: (...a) => this.#kit?.actions(...a) ?? [] } : {}), region: () => this.#region, turn: id => this.#turn(id) });
    this.#tellMenu();
    this.#player.buttons(this.#buttons);
    this.#state();
    this.#player.hears(this.#outline.listens ?? []);
    if (stage.status().editing) this.#player.happened('open');
    this.#refresh(); // for whatever changed while the grid was being made
    // Not waited for: the sheet can be used meanwhile, and the bridge tells the host if it fails.
    kit?.then(kit => { if (!this.#gone && this.#grid) { this.#kit = kit; kit.attach(this.#grid, id => this.#turn(id), (script, handler, at, reply) => this.#player?.start({ script, handler, at, with: reply })); } }, () => {});
  }
  show(shown: Shown) {
    // The outline may be a moment behind what is on the screen.
    const { used } = this.#layout, { cols, kind } = shown;
    if (shown.sheet === this.#layout.sheet) for (let c = cols - 1; shown.col + c - shown.before >= used.cols && c >= shown.before; c--) {
      let i = c;
      while (i < kind.length && !kind[i]) i += cols;
      if (i < kind.length) used.cols = shown.col + c - shown.before + 1;
    }
    this.#hear({ news: 'view', view: shown });
  }
  tell(news: News) {
    switch (news.news) {
      case 'outline': this.#kit?.changed(); void this.#refresh(); return;
      case 'status': return this.#state();
      case 'pause': return this.#player?.pause(news.pause, news.wants);
      case 'restarted': return this.#hear({ news: 'note', message: news.message });
      case 'problem': return this.#hear({ news: 'note', message: news.message, stays: news.code === 'crashed' });
    }
  }
  /** What stands beside the sheet: fetched the first time there is any, and told of every change. */
  #aside() {
    const { beside: b } = this.#stage, grid = this.#grid; if (!b || !grid) return;
    if (this.#beside === 'coming') return; if (this.#beside) { void this.#beside.update(); return; }
    if (!this.#layout.columns.some(c => c.beside)) return;
    this.#beside = 'coming';
    b.load().then(({ Beside }) => { if (this.#gone) return; this.#beside = new Beside(grid); void this.#beside.update(); },
      e => { this.#beside = null; this.#hear({ news: 'note', message: (e as Error).message }); });
  }
  go(id: string) { return this.#turn(id); }
  point(at: Range) { return this.#show(at); }
  finish() { this.#grid?.editor.commit(); this.#kit?.finish(); }
  async run(go: () => Promise<Answered>, label: string) { return this.#player ? this.#player.host(go, label) : go(); }
  destroy() { this.#gone = true; if (this.#beside instanceof Object) this.#beside.destroy(); this.#beside = null; this.#kit = null; this.#player?.destroy(); this.#player = null; this.#grid?.destroy(); this.#grid = null; this.#hear = () => {}; }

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
    const outline = this.#outline = await this.#stage.outline(), now: Layout | undefined = this.#layout;
    const { show } = this.options; let part: Layout['part'], only = '';
    if (show) try {
      const p = findPlace(outline, show), { sheet, row, col, rows, cols } = p.is === 'cells' ? p.at : { sheet: p.sheet.id, row: 0, col: p.col, rows: null, cols: 1 };
      only = sheet; part = { top: row, left: col, bottom: row + (rows ?? ROWS) - 1, right: col + (cols ?? COLS) - 1 };
    } catch (e) { if (!now) throw e; part = now.part; only = now.sheet; } // its name has gone: it stays where it was
    const sheet = outline.sheets.find(s => s.id === only) ?? outline.sheets.find(s => s.id === this.#next) ?? outline.sheets.find(s => s.id === now?.sheet) ?? outline.sheets[0]!;
    this.#region = outline.region; this.#buttons = sheet.buttons;
    return layoutOf(sheet, await this.#totals(sheet), await this.#stage.rows(sheet.id), now?.sheet === sheet.id ? now.used.cols : 0, this.#stage.beside, part);
  }
  async #facts() {
    const { sheets, names } = await this.#stage.outline(), sheet = sheets.find(s => s.id === this.#layout.sheet)!;
    return { sheet, names, id: async (col: number) => {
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
    // As many decimals as the column shows.
    const places = (t: string) => { const i = t.lastIndexOf(mark); return i < 0 ? 0 : /^\d*/.exec(t.slice(i + 1))![0].length; };
    const fit = (sum: string, col: number) => {
      const cell = this.#grid?.rows.peek({ row: sheet.headings, col }), want = cell?.kind === KIND.number ? places(cell.text) : 0, has = places(sum);
      return /^-?[\d.,\s\u00a0\u202f'’]+$/.test(sum) && want > has ? sum + (has ? '' : mark) + '0'.repeat(want - has) : sum;
    };
    await Promise.all(sheet.columns.map(async c => {
      const inside = /^\s*=?\s*sum\(\s*(.*?)\s*\)\s*$/i.exec(c.total?.text ?? '')?.[1]?.toLowerCase(), l = letters(c.at).toLowerCase();
      if (inside !== `${l}:${l}` && (!c.name || inside !== c.name.toLowerCase() && inside !== `[${c.name.toLowerCase()}]`)) return;
      // The core's summary leaves hidden rows out, and `sum` in a cell doesn't, so then it is added up here.
      if (sheet.hidden.length) {
        const { values } = await this.#stage.ask({ ask: 'read', at: { sheet: sheet.id, row: 0, col: c.at, rows: null, cols: 1 } });
        let sum = 0, lost = 0;
        for (const [v] of values ?? []) if (v?.t === 'number') { const t = sum + v.v; lost += Math.abs(sum) >= Math.abs(v.v) ? sum - t + v.v : v.v - t + sum; sum = t; }
        out.set(c.at, fit(new Intl.NumberFormat(this.#region, { useGrouping: false, maximumSignificantDigits: 15 }).format(sum + lost), c.at)); return;
      }
      const { summary } = await this.#stage.ask({ ask: 'summary', at: [{ sheet: sheet.id, row: 0, col: c.at, rows: null, cols: 1 }] }).catch(() => ({ summary: undefined }));
      out.set(c.at, fit(summary?.sum ?? '0', c.at));
    }));
    return out;
  }
  #tellMenu() {
    const { sheets } = this.#outline, s = sheets.find(s => s.id === this.#layout.sheet)!, all = Math.max(0, s.dataRows - s.headings);
    this.#menu?.learn({ all: (this.#layout.part ? [s] : sheets).map(({ id, name }) => ({ id, name })), now: s.id }, all - s.hidden.reduce((n, h) => n + h.count, 0), all, !!s.find);
  }
  /** Shows another sheet, where it was left. */
  async #turn(id: string) {
    const grid = this.#grid; if (!grid || id === this.#layout.sheet) return;
    grid.editor.commit();
    this.#places.set(this.#layout.sheet, grid.sel.active);
    this.#next = id;
    await this.#refresh();
    if (this.#layout.sheet === id && this.#grid) { grid.go(this.#places.get(id) ?? { row: 0, col: 0 }); }
  }
  async #show({ sheet, row, col, rows, cols }: Range) {
    await this.#turn(sheet);
    const grid = this.#grid; if (!grid || this.#layout.sheet !== sheet) return;
    grid.sel.set({ top: row, left: col, bottom: row + (rows ?? ROWS) - 1, right: col + (cols ?? COLS) - 1 });
    grid.look({ row, col });
  }
  /** One question at a time: while it is out, only the last wish counts. */
  #refresh(): Promise<void> {
    if (!this.#grid) return Promise.resolve();
    this.#again = true;
    return this.#asking ??= (async () => {
      while (this.#again && !this.#gone) {
        this.#again = false;
        const layout = await this.#learn().catch(() => null); if (!layout || this.#gone) continue;
        if (this.#next === layout.sheet) this.#next = '';
        this.#player?.buttons(this.#buttons); this.#player?.hears(this.#outline.listens ?? []);
        const text = JSON.stringify(layout), other = text !== this.#sent;
        this.#layout = layout; this.#sent = text;
        this.#tellMenu();
        if (other) this.#hear({ news: 'layout', layout });
        this.#aside();
      }
    })().finally(() => { this.#asking = null; });
  }
  #state() {
    const { storage, editing, why, message } = this.#stage.status(), failing = storage !== 'kept' && storage !== 'off';
    if (!failing) this.#hidden = '';
    const banner = why === 'other_tab' ? { message, action: { label: words.takeOver, run: () => { this.#stage.takeOver().catch(e => this.#hear({ news: 'note', message: (e as Error).message })); } } }
      // A host that chose read-only says so itself, if it wants to.
      : editing && failing && this.#hidden !== storage ? { message, action: { label: this.#stage.files?.own ? words.saveCopy : words.hide, run: () => { this.#hidden = storage; this.#state(); this.#menu?.copy(); } } } : null;
    this.#hear({ news: 'state', editable: editing, banner });
  }
}

function layoutOf(s: Outline['sheets'][number], totals: Map<number, string>, { hidden, heights }: RowFacts, seen: number, beside: Stage['beside'], part: Layout['part']): Layout {
  const asked = beside?.columns?.map(n => n.toLowerCase());
  return {
    sheet: s.id, name: s.name, ...(s.locked ? { locked: true, ...(s.open ? { open: true } : {}) } : {}), hidden, rows: heights,
    ...(s.headings || s.frozenRows || s.frozenCols ? { pins: { rows: Math.max(s.headings, s.frozenRows), cols: s.frozenCols } } : {}), ...(s.headings ? { headings: s.headings } : {}),
    columns: s.columns.map(({ at, name, px, keep, beside: b }) => ({ col: at, name, px, ...(beside && (b && (!part || at >= part.left && at <= part.right) || asked?.includes(name?.toLowerCase() ?? '')) ? { beside: b ?? 'folded' } : {}), ...(keep ? { filtered: true } : {}), ...(totals.has(at) ? { total: { text: totals.get(at)!, kind: KIND.number } } : {}) })),
    used: { rows: s.dataRows, cols: Math.max(seen, s.usedCols, ...s.columns.map(c => c.at + 1)), more: true }, ...(part ? { part } : {}),
  };
}
