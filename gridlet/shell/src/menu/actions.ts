import type { ColId, NamedRange, Op, OutlineSheet } from '../c1';
import { cellName, letters, type Pos, type Rect, rectName, toRange, toRef, wholeCols, wholeRows } from '../grid/address';
import type { Grid } from '../grid/grid';
import { COLS, FLAG, KIND, ROWS } from '../grid/port';
import { readTabs } from '../edit/clipboard';
import { showAll } from './filter';
import { words } from './words';

/** What was pressed. */
export type Place = 'cell' | 'column' | 'row' | 'all';
export interface Action { label: string; run: () => unknown; key?: string; /** Where it is among the few in the small menu. */ near?: Place[]; /** Also when nothing may be changed. */ safe?: boolean; /** What it is listed under. */ group?: Group }
const GROUPS = ['top', 'column', 'row', 'cells', 'sheet', 'look', 'files', 'scripts'] as const;
export type Group = typeof GROUPS[number];

export interface Around {
  outline(): Promise<{ sheet: OutlineSheet; names: NamedRange[]; /** The id of the column at a position. */ id(col: number): Promise<ColId> }>;
  /** Columns can be shown beside the sheet. */
  beside?: boolean;
  scripts?: () => void;
  dialog?: () => void;
  buttons(): { label: string; run: () => void }[];
  style(): void;
  name(col: number, was: string): void;
  nameCell(at: Rect, was: string): void;
  filter(sheet: OutlineSheet, col: number, id: ColId): void;
  /** Opens the window for searching, if there is one. */
  search?: (sheet: OutlineSheet) => void;
  /** What can be done with the sheet, and the other sheets to go to. */
  sheets(): Action[];
  others(): Action[];
  files(): Action[];
  forms?(sheet: OutlineSheet, row: number, col: number, id: () => Promise<ColId>, before: () => Promise<unknown>): Action[];
}
const MAC = /Mac|iP(hone|ad)/.test(navigator.platform), ctrl = (k: string) => MAC ? `⌘${k}` : `Ctrl ${k}`;
const AT_ONCE = 5000; // rows looked through at a time

export function placeOf(g: Grid): Place {
  const r = g.sel.last;
  return wholeCols(r) ? wholeRows(r) ? 'all' : 'column' : wholeRows(r) ? 'row' : 'cell';
}

/** Everything that can be done now, the likeliest first. */
export async function actions(g: Grid, around: Around): Promise<Action[]> {
  const { sheet: s, id, names } = await around.outline(), { sel, port } = g, { sheet } = g.scene.layout, r = sel.last, at = sel.active, col = at.col, place = placeOf(g), one = sel.single;
  const facts = s.columns.find(c => c.at === col), named = facts?.name, name = named ? `"${named}"` : words.column(letters(col));
  const undo = { label: words.undo, run: () => { void g.send({ ask: 'undo' }); } };
  const seen = g.rows.peek(at), out: Action[] = [], { part } = g.scene.layout;
  /** Where only a part is shown, what would reach beyond it is left out. */
  let hush = false;
  /** What was added since the last call goes under this. */
  const under = (group: Group) => { for (const a of out) a.group ??= group; };
  const act = (label: string, run: () => unknown, near: Place[] = [], key?: string, safe = false) => { if (!hush) out.push({ label, run, near, ...(key ? { key } : {}), ...(safe ? { safe } : {}) }); };
  const change = (label: string, ...ops: Op[]) => g.apply(label, ops);

  if (!g.scene.locked) act(words.style, () => around.style(), ['cell', 'column', 'row', 'all']);
  under('cells');
  hush = !!part;
  if (one && place !== 'row' && place !== 'all' && r.left === r.right) {
    // The first cell with something in it below the first row says what kind of column it is.
    let text = false;
    for (let row = Math.max(1, s.headings); row < Math.min(s.dataRows, 60); row++) { const c = g.rows.peek({ row, col }); if (c && c.kind !== KIND.blank) { text = c.kind === KIND.text; break; } }
    const first = topIsHeadings(g, s);
    const sort = async (down: boolean) => {
      const by = [{ column: await id(col), down }];
      if (first && (await change(words.labels.headings, { op: 'headings', sheet, rows: 1 }))?.say === 'refused') return;
      if ((await g.send({ ask: 'sort_by', sheet, by })).say === 'done') g.notes.show(first ? words.keptTop : words.sorted, { label: words.undo, run: async () => { await g.send({ ask: 'undo' }); if (first) await g.send({ ask: 'undo' }); } });
    };
    act((text ? words.aToZ : words.smallest)(name), () => sort(false), ['cell', 'column']);
    act((text ? words.zToA : words.biggest)(name), () => sort(true), ['column']);
    act(words.filter(name), async () => around.filter(s, col, await id(col)), ['column'], undefined, true);
    const total = (src: string | null) => async () => {
      const r = await change(words.labels.total, { op: 'total', sheet, column: await id(col), src: src === null ? null : { text: src, dialect: 'patter' } });
      if (src !== null && r?.say === 'done') g.notes.show(words.totalled, undo);
    };
    if (facts?.total) act(words.noTotal(name), total(null), ['column']); else act(words.addUp(name), total(`sum(${letters(col)}:${letters(col)})`), ['column', ...(text ? [] : ['cell' as const])]);
    act((named ? words.rename : words.name)(name), () => around.name(col, named ?? ''), ['column']);
    if (named) act(words.unname(name), async () => change(words.labels.name, { op: 'name', target: { target: 'column', sheet, column: await id(col) }, to: null }));
  }
  under('column'); hush = false;
  const end = Math.min(s.dataRows - 1, part?.bottom ?? ROWS);
  if (!sel.many && seen && seen.flags & FLAG.formula && at.row < end) act(words.down, async () => {
    const from = toRef(sheet, at);
    await g.send({ ask: 'type_all', at: g.scene.shown.blocks({ top: at.row + 1, bottom: end, left: col, right: col }).map(b => toRange(sheet, b)), from, text: await port.source(from) });
  }, ['cell']);
  if (one && place === 'cell' && at.row >= s.headings) {
    const was = names.find(({ at: a }) => a.sheet === sheet && a.row === r.top && a.col === r.left && a.rows === r.bottom - r.top + 1 && a.cols === r.right - r.left + 1)?.name ?? '';
    act(was ? words.renameCell(was, sel.many) : words.nameCell(sel.many), () => around.nameCell(r, was));
    if (was) act(words.unname(`"${was}"`), () => change(words.labels.name, { op: 'name', target: { target: 'range', name: was }, to: null }));
  }
  const shut = g.shut(at);
  act((shut ? words.unlock : words.lock)(!sel.many), async () => { const r = await change(words.labels.lock, ...g.ranges().map((at): Op => ({ op: 'style', at, style: { locked: !shut } }))); if (r?.say === 'done') g.notes.show(shut ? words.unlocked : words.locked, undo); });
  if (one && place === 'cell' && sel.many) act(words.fillRest, () => {
    // What is there at the start is the pattern: `1, 2` goes on with 3. With no blanks after it, the first row or column is.
    const { rows } = g, tall = r.bottom > r.top, end = tall ? r.bottom : r.right, begin = tall ? r.top : r.left;
    const blank = (i: number) => { for (let j = tall ? r.left : r.top; j <= (tall ? r.right : r.bottom); j++) { const c = rows.peek(tall ? { row: i, col: j } : { row: j, col: i }); if (c && c.kind !== KIND.blank) return false; } return true; };
    let last = begin; while (last < end && !blank(last + 1)) last++;
    if (last === end) last = begin;
    return g.send({ ask: 'fill', from: toRange(sheet, tall ? { ...r, bottom: last } : { ...r, right: last }), to: toRange(sheet, r) });
  }, ['cell']);
  under('cells');
  hush = !!part;
  const added = (axis: 'row' | 'column', where: number, count: number): Op => ({ op: 'insert', sheet, axis, at: where, count, ids: [{ from: axis === 'row' ? s.nextRow : s.nextCol, count }] });
  const gone = (axis: 'row' | 'column', where: number, count: number): Op => ({ ...added(axis, where, count), op: 'delete' } as Op);
  if (one && (place === 'cell' || place === 'row')) {
    const n = r.bottom - r.top + 1;
    act(words.above(n), () => change(words.labels.rows, added('row', r.top, n)), ['cell', 'row']);
    if (r.bottom + 1 < ROWS) act(words.below(n), () => change(words.labels.rows, added('row', r.bottom + 1, n)), ['row']);
    act(words.removeRows(n), () => change(words.labels.removeRows, gone('row', r.top, n)), ['cell', 'row']);
  }
  under('row');
  if (one && (place === 'cell' || place === 'column')) {
    const n = r.right - r.left + 1;
    act(words.left(n), () => change(words.labels.columns, added('column', r.left, n)), ['column']);
    if (r.right + 1 < COLS) act(words.right(n), () => change(words.labels.columns, added('column', r.right + 1, n)));
    act(words.removeColumns(n, name), () => change(words.labels.removeColumns, gone('column', r.left, n)), ['column']);
    if (around.beside && n <= 100) {
      const all = g.scene.layout.columns.filter(c => c.beside && c.col >= r.left && c.col <= r.right).length === n;
      act((all ? words.notBeside : words.beside)(n, name), () => change(words.labels.beside, { op: 'beside', sheet, at: r.left, count: n, how: all ? null : 'folded' }));
    }
    const px = g.rows.fitting(col);
    if (px) act(words.fit, () => change(words.labels.width, { op: 'size', sheet, axis: 'column', at: col, count: 1, px: g.plain(px) }));
  }
  under('column');
  const top = async () => { if (topIsHeadings(g, s) && !g.fixed) await change(words.labels.headings, { op: 'headings', sheet, rows: 1 }); };
  if (around.search) act(words.searchRows, async () => { await top(); around.search!((await around.outline()).sheet); }, ['all'], undefined, true);
  under('top');
  if (s.headings || topIsWords(g, s)) act(s.headings ? words.noHeadings : words.headings, () => change(words.labels.headings, { op: 'headings', sheet, rows: s.headings ? 0 : 1 }));
  // Up to where they are. More than a screenful would leave no room for the others.
  if (one) {
    const pin = (rows: number, cols: number) => change(words.labels.pin, { op: 'freeze', sheet, rows, cols });
    if (place !== 'column' && place !== 'all' && r.bottom < 20 && r.bottom + 1 !== Math.max(s.frozenRows, s.headings)) act(words.pinRows(r.bottom + 1), () => pin(r.bottom + 1, s.frozenCols), ['row']);
    if (place !== 'row' && place !== 'all' && r.right < 20 && r.right + 1 !== s.frozenCols) act(words.pinColumns(letters(r.right)), () => pin(s.frozenRows, r.right + 1), ['column']);
    if (s.frozenRows || s.frozenCols) act(words.unpin, () => pin(0, 0), ['row', 'column']);
  }
  under('sheet');
  hush = false;
  act(words.clear, () => g.keys.clear(), ['row', 'column', 'all'], MAC ? '⌫' : 'Delete');
  act(words.cut, () => g.clip.copy(true), [], ctrl('X'));
  out.push({ label: words.copy, run: () => g.clip.copy(false), key: ctrl('C'), safe: true });
  act(words.paste, () => g.clip.paste(), [], ctrl('V'));
  under('cells');
  act(words.undo, () => g.send({ ask: 'undo' }), [], ctrl('Z')); act(words.redo, () => g.send({ ask: 'redo' }), [], ctrl('Y'));
  const larger = g.grow(1), smaller = g.grow(-1);
  if (larger) out.push({ label: words.larger, run: larger, safe: true });
  if (smaller) out.push({ label: words.smaller, run: smaller, safe: true });
  under('top');
  out.push({ label: words.several, run: () => g.selectSeveral(), safe: true });
  under('cells');
  if (!part && (s.find || s.columns.some(c => c.keep))) act(words.showAll, () => showAll(g, s), [], undefined, true);
  under('top');
  out.push(...around.others().map(a => ({ ...a, safe: true })), ...around.sheets());
  under('sheet');
  for (const b of around.buttons()) act(words.run(b.label), b.run);
  under('scripts');
  // A form needs to know which row is the headings.
  if (!part) out.push(...around.forms?.(s, at.row, col, () => id(col), top) ?? []);
  under('sheet'); out.push(...around.files()); under('files');
  if (around.scripts) act(words.scripts, around.scripts);
  if (around.dialog) act(words.dialog, around.dialog);
  under('scripts');
  const { el } = g.line;
  out.push({ label: el.hidden ? words.showLine : words.hideLine, safe: true, run: () => { el.hidden = !el.hidden; if (el.hidden) g.notes.show(words.hidden, { label: words.undo, run: () => { el.hidden = false; } }); } });
  if (!part) for (const on of [true, false]) if (g.scene.layout.columns.some(c => c.beside === (on ? 'open' : 'folded'))) act(on ? words.fold : words.unfold, () => fold(g, on));
  const { addresses, titles } = g.scene;
  out.push({ label: addresses ? words.hideAddresses : words.showAddresses, safe: true, run: () => g.put({ addresses: !addresses }) });
  if (s.columns.some(c => c.name)) out.push({ label: titles ? words.hideTitles : words.showTitles, safe: true, run: () => g.put({ titles: !titles }) });
  under('look');
  return g.fixed ? out.filter(a => a.safe) : out;
}

/** Folds away what stands beside the sheet, or opens it in the grid too. */
export function fold(g: Grid, on: boolean) {
  const { sheet, columns } = g.scene.layout;
  return g.apply(words.labels.beside, columns.filter(c => c.beside).map(c => ({ op: 'beside', sheet, at: c.col, count: 1, how: on ? 'folded' : 'open' })));
}
/** The actions under small titles, for the long list. */
export function grouped(all: Action[], g: Grid): [string, Action[]][] {
  const w = words.groups, { col, row } = g.sel.active, title: Record<Group, string> = { ...w, top: '', column: w.column(g.scene.layout.columns.find(c => c.col === col)?.name, letters(col)), row: w.row(row + 1) };
  return GROUPS.map((k): [string, Action[]] => [title[k], all.filter(a => (a.group ?? 'sheet') === k)]).filter(([, l]) => l.length);
}
/** Whether row 1 could be titles: there is something in it, and no numbers. */
function topIsWords(g: Grid, s: OutlineSheet): boolean {
  let some = false;
  for (let col = 0; col < Math.min(s.usedCols, 50); col++) { const c = g.rows.peek({ row: 0, col }); if (c && c.kind !== KIND.blank) { if (c.kind !== KIND.text) return false; some = true; } }
  return some;
}
/** Whether row 1 holds only words, above a column that holds something else. */
function topIsHeadings(g: Grid, s: OutlineSheet): boolean {
  if (s.headings || s.dataRows < 2) return false;
  let other = false;
  for (let col = 0; col < Math.min(s.usedCols, 50); col++) {
    const top = g.rows.peek({ row: 0, col }), next = g.rows.peek({ row: 1, col });
    if (top && top.kind !== KIND.blank && top.kind !== KIND.text) return false;
    if (top?.kind === KIND.text && next && next.kind !== KIND.blank && next.kind !== KIND.text) other = true;
  }
  return other;
}

/** What is typed in the search box may also be a place to go to, or something to look for. */
export function elsewhere(g: Grid, typed: string): Action[] {
  const text = typed.trim(), out: Action[] = [];
  if (!text) return out;
  const m = /^\$?([a-z]{1,3})\$?([1-9]\d{0,6})$/i.exec(text);
  if (m) {
    const p: Pos = { row: Number(m[2]) - 1, col: [...m[1]!.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 };
    if (g.sel.inside(p)) out.push({ label: words.goTo(cellName(p)), run: () => g.go(p), safe: true });
  }
  out.push({ label: words.search(text), run: () => find(g, text), safe: true });
  return out;
}
/** The next cell that shows the text, after the active one, and round again from the top. */
async function find(g: Grid, text: string) {
  const { shown, layout: { sheet, used } } = g.scene, want = text.toLowerCase(), from = g.sel.active;
  const last = shown.place(used.rows), start = Math.min(shown.place(from.row), Math.max(0, last - 1));
  const look = async (a: number, b: number, good: (p: Pos) => boolean): Promise<Pos | null> => {
    for (let top = a; top < b; top += AT_ONCE) {
      const bottom = Math.min(b, top + AT_ONCE), area: Rect = { top: shown.row(top), bottom: shown.row(bottom - 1), left: 0, right: Math.max(0, used.cols - 1) };
      const lines = readTabs(await g.port.textOf(toRange(sheet, area)));
      for (let i = 0; i < lines.length; i++) for (let col = 0; col < lines[i]!.length; col++) if (lines[i]![col]!.toLowerCase().includes(want)) { const p = { row: shown.row(top + i), col }; if (good(p) && g.sel.inside(p)) return p; }
    }
    return null;
  };
  try {
    const p = await look(start, last, p => p.row > from.row || p.col > from.col) ?? await look(0, Math.min(last, start + 1), () => true);
    if (p) g.go(p); else g.notes.show(words.notFound(text));
  } catch { g.notes.show(words.notFound(text)); }
}
export const area = (g: Grid) => rectName(g.sel.last);
