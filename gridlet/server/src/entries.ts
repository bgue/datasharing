import type { Book, Cell, Check, Content, Op, OutlineSheet, Reply, Request, Run, Sheet, Source, Value } from '../../shell/src/c1';
import { type Core } from '../../shell/src/bridge/core';
import { loadWasmCore } from '../../shell/src/bridge/wasm-core';
import { called, cell, type Field, fieldsOf, listOf, say, toJson } from '../../shell/src/forms/fields';
import { type Json, numeral, several } from '../../shell/src/forms/plain';
import { words } from '../../shell/src/forms/words';

/** What the server does with the engine that also runs in the page: decides what of a book goes out with a form, and checks what comes in. */
export interface Problem { row: string; field?: string; message: string }
export interface RowIn { id: string; values: Record<string, Json> }
/** `photos`: the names of those that the rows speak of, and where. */
export type Checked = { problems: Problem[] } | { rows: RowIn[]; photos: { row: string; field: string; name: string }[] };
export class Bad extends Error {}

type Done = Extract<Reply, { say: 'done' }>;
const to = new TextEncoder(), from = new TextDecoder(), LONGEST = 10_000, ROWS = 1048576;

export class Engine {
  private n = 0; private core!: Core; private reply: Reply | null = null;
  static async start(get: (url: string) => Promise<ArrayBuffer>): Promise<Engine> {
    const e = new Engine();
    e.core = await loadWasmCore({ answer: a => { const { n, reply } = JSON.parse(from.decode(a)) as { n: number | null; reply: Reply }; if (n === e.n || reply.say === 'crashed') e.reply = reply; } }, 'gridlet_core.wasm', 'now', globalThis.WebAssembly, get);
    return e;
  }
  private ask = (request: Request): Done => {
    this.reply = null; this.n++; this.core.ask(to.encode(JSON.stringify({ n: this.n, request }))); while (this.core.more?.());
    const r = this.reply as Reply | null; if (r?.say === 'done') return r;
    throw new Bad(r?.say === 'refused' ? r.message : 'The engine gave no answer.');
  };
  private load(book: Book) { this.ask({ ask: 'load', book, journal: [], trusted: false, questions: true }); }

  /** The questions of a sheet, by what entries call them. Throws `Bad` if it can't be a form. */
  async questions(book: Book, id: string): Promise<string[]> {
    this.load(book); const sheet = this.ask({ ask: 'outline' }).outline!.sheets.find(s => s.id === id)!;
    const fields = await fieldsOf(sheet, this.ask), flat = (t: string) => t.trim().toLowerCase();
    // Entries go by name, so two of one name would become one.
    for (const [i, f] of fields.entries()) { const other = fields.find((g, j) => j !== i && (called(g, f.name) || flat(g.name ?? g.label) === flat(f.name ?? f.label))); if (other) throw new Bad(`"${f.label}" and "${other.label}" have the same name in entries. Give one of them another name.`); }
    return fields.map(f => f.name ?? f.label);
  }
  /** `now`: the clock on the wall where it was filled in, in days, for `today()`.
   * Works out and checks rows as the form did. Nothing in them is trusted: hidden answers are dropped, and what a rule fills is worked out again. */
  async check(book: Book, id: string, rows: RowIn[], now: number): Promise<Checked> {
    // The book is opened afresh each time, so nothing of one entry can reach the next.
    this.load(book);
    const outline = this.ask({ ask: 'outline' }).outline!, sheet = outline.sheets.find(s => s.id === id)!, fields = await fieldsOf(sheet, this.ask), problems: Problem[] = [], photos: { row: string; field: string; name: string }[] = [], ops: { row: number; f: Field; content: Content }[] = [];
    rows.forEach((r, i) => {
      for (const [name, v] of Object.entries(r.values)) {
        const f = fields.find(f => called(f, name));
        if (!f) problems.push({ row: r.id, field: name.slice(0, 200), message: 'This isn\'t a question in this form any more.' });
        else if (typeof v === 'string' && v.length > LONGEST || Array.isArray(v) && v.join().length > LONGEST) problems.push({ row: r.id, field: name, message: `This is too long. ${LONGEST.toLocaleString('en')} letters is the most.` });
        else if (!f.fixed && v !== null) ops.push({ row: sheet.headings + i, f, content: cell(f, v) });
      }
    });
    if (problems.length) return { problems };
    const width = Math.max(1, ...fields.map(f => f.col + 1)), at = { sheet: id, row: sheet.headings, col: 0, rows: rows.length, cols: width };
    if (ops.length) this.ask({ ask: 'apply', tx: { id: 'e', by: 'api', label: '', now, seed: 1, ops: ops.map(o => ({ op: 'set', at: { sheet: id, row: o.row, col: o.f.col, rows: 1, cols: 1 }, cells: [[o.content]] })) } });
    const { failed = [], asked = [] } = this.ask({ ask: 'check', at }), { values } = this.ask({ ask: 'read', at }), out: RowIn[] = [];
    rows.forEach((r, i) => {
      const row = sheet.headings + i, line = values![i]!, asks = fields.filter(f => !asked.some(a => a.is === 'hidden' && a.row === row && a.col === f.col)), kept: Record<string, Json> = Object.create(null), wrong = failed.filter(f => f.row === row);
      if (!wrong.length && asks.every(f => f.fixed || line[f.col]!.t === 'blank')) problems.push({ row: r.id, message: words.blankRow });
      for (const x of wrong) { const f = fields.find(f => f.col === x.col); problems.push({ row: r.id, ...(f ? { field: f.name ?? f.label } : {}), message: say(x.check, outline.region) }); }
      for (const f of asks) {
        const v = line[f.col]!, list = listOf(f.checks), j = toJson(v);
        if (j === undefined) { problems.push({ row: r.id, field: f.name ?? f.label, message: words.problem }); continue; }
        if (typeof j === 'string' && j && f.checks.some(c => c.check === 'photo')) photos.push({ row: r.id, field: f.name ?? f.label, name: j });
        kept[f.name ?? f.label] = list?.many && j !== null ? several(String(j), list.values)?.map(t => numeral(t) ?? t) ?? j : j;
      }
      out.push({ id: r.id, values: kept });
    });
    return problems.length ? { problems } : { rows: out, photos };
  }
  /** A book for people to read, as it is now: one sheet of it, or null for all. Goes through the engine, so nothing that it doesn't know goes out. */
  async copy(book: Book, name: string | null): Promise<{ book: Book; notes: string[] }> {
    valid(book); this.load(book); const notes: string[] = [], tell = (yes: boolean, note: string) => { if (yes) notes.push(note); };
    const whole = this.ask({ ask: 'save' }).book!, plain = (s: Sheet): Sheet => ({ ...s, buttons: [], columns: s.columns.map(c => ({ ...c, ...(c.checks ? { checks: c.checks.filter(k => k.check !== 'script') } : {}) })), cells: s.cells.map(({ last: _, ...c }) => c) });
    let sheets = whole.sheets, names = whole.names;
    if (name !== null) {
      const s = named(whole, name), others = whole.sheets.filter(o => o !== s), words = [...others.map(o => o.name), ...whole.names.filter(n => n.at.sheet !== s.id).map(n => n.name)].map(fold);
      const away = (x: unknown) => mentions(x, words), outline = this.ask({ ask: 'outline' }).outline!.sheets.find(o => o.id === s.id)!, height = Math.max(outline.dataRows, outline.usedRows), width = Math.max(1, outline.usedCols, ...s.columns.map(c => c.rule ? place(s.colOrder, c.id) + 1 : 0));
      const works = s.cells.some(c => c.content?.t === 'formula') || s.columns.some(c => c.rule), look = () => works ? this.grid(s.id, height, width) : []; let some = false, rules = false;
      const was = look(), cells = new Map(s.cells.map(c => [c.row * COLS + c.col, c])), done = new Set<number>(), rowIds = Array.from({ length: works ? height : 0 }, (_, i) => idAt(s.rowOrder, i)), colIds = Array.from({ length: width }, (_, i) => idAt(s.colOrder, i));
      const fix = (row: number, col: number) => { const at = rowIds[row]! * COLS + colIds[col]!, content = still(was[row]![col]!); some = true; done.add(row * COLS + col); cells.set(at, { ...(cells.get(at) ?? { row: rowIds[row]!, col: colIds[col]! }), content }); };
      // Whatever a text might mean by another sheet's name or a named place goes as what it came to.
      if (works) for (const c of s.cells) if (c.content?.t === 'formula' && away(c.content.src)) fix(place(s.rowOrder, c.row), place(s.colOrder, c.col));
      const columns = s.columns.map(c => {
        let { rule, total, checks, keep, ...rest } = c;
        if (away(rule)) { rule = undefined; some = true; const col = place(s.colOrder, c.id); for (let row = s.headings; row < outline.dataRows; row++) if (!cells.get(rowIds[row]! * COLS + c.id)?.content) fix(row, col); }
        if (away(total)) { total = undefined; rules = true; } if (away(keep)) { keep = undefined; rules = true; }
        const kept = checks?.filter(k => k.check !== 'from' && !('when' in k && away(k.when))); if (kept?.length !== checks?.length) rules = true;
        return { ...rest, ...(rule ? { rule } : {}), ...(total ? { total } : {}), ...(kept?.length ? { checks: kept } : {}), ...(keep ? { keep } : {}) };
      });
      const { find, ...bare } = s, seek = away(find) ? undefined : find; if (find && !seek) rules = true;
      const whens = s.whens.filter(w => !away(w.test)); if (whens.length < s.whens.length) rules = true;
      // The engine wants cells in the order of their places.
      const rows = new Map<number, number>(), at = (id: number) => { let p = rows.get(id); if (p === undefined) rows.set(id, p = place(s.rowOrder, id)); return p; };
      const now = () => { sheets = [{ ...bare, ...(seek ? { find: seek } : {}), columns, whens, cells: [...cells.values()].sort((a, b) => at(a.row) - at(b.row) || place(s.colOrder, a.col) - place(s.colOrder, b.col)) }]; }; names = names.filter(n => n.at.sheet === s.id); now();
      // Worked out again without the others, everything must come to the same. What doesn't goes as what it was.
      for (let turn = 0; works; turn++) {
        this.load({ ...whole, sheets: sheets.map(plain), names, scripts: [] }); const is = look(), off: [number, number][] = [];
        for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) if (!done.has(r * COLS + c) && !same(was[r]![c]!, is[r]![c]!)) off.push([r, c]);
        // First what a formula filled besides its own cell. That may put the others right, and then they stay formulas.
        const own = off.filter(([r, c]) => !cells.get(rowIds[r]! * COLS + colIds[c]!)?.content && !(r >= s.headings && columns.some(x => x.id === colIds[c] && x.rule)));
        for (const [r, c] of own.length ? own : off) fix(r, c); if (!off.length) break; if (turn > 20) throw new Bad(`"${s.name}" needs the other sheets too much to go without them. Share all of them.`); now();
      }
      tell(others.length > 0, others.length === 1 ? `"${others[0]!.name}" stays with you.` : `The other ${others.length} sheets stay with you.`); tell(some, 'What is worked out from them goes along as it is now, without its formula.'); tell(rules, 'Totals, checks, filters and colours that depend on them are left out.');
    }
    tell(sheets.some(s => s.hidden.length > 0), 'Some rows are hidden by a filter. Everyone can show them, so take out what isn\'t meant for others.');
    tell(whole.scripts.length > 0 || sheets.some(s => s.buttons.length > 0), 'Scripts and buttons are left out.');
    const out: Book = { gridlet: '0.1', name: name === null ? whole.name : sheets[0]!.name, region: whole.region, sheets: sheets.map(plain), names, looks: whole.looks, scripts: [] };
    return { book: this.clean(out), notes };
  }
  /** What its one sheet comes to, for apps: a list of values for each row that has any. Null if it reaches too far. Of the book that is open. */
  table(): Table | null {
    const { sheets: [s], names } = this.ask({ ask: 'outline' }).outline!, from = s!.headings, height = s!.usedRows, width = Math.max(1, s!.usedCols, ...s!.columns.filter(c => c.name || c.rule).map(c => c.at + 1));
    if (height * width > 3e6) return null;
    const all = this.grid(s!.id, height, width), heads = from ? all[from - 1] : undefined, taken = new Set<string>(), rows: Json[][] = [];
    const columns: Column[] = Array.from({ length: width }, (_, i) => {
      const own = s!.columns.find(c => c.at === i), head = heads?.[i], text = (own?.name ?? (head?.t === 'text' ? head.v : '')).trim() || letters(i); let name = text;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${text} ${n}`; taken.add(name.toLowerCase());
      return { name, kinds: [], problems: 0, checks: own?.checks ?? [] };
    });
    // What a rule works out for a row that is empty otherwise isn't a row, unless there are only rules.
    const ruled = new Set(s!.columns.filter(c => c.rule).map(c => c.at)); if (ruled.size >= width) ruled.clear();
    let end = from;
    for (let r = from; r < height; r++) {
      const line = all[r]!; if (line.every((v, i) => v.t === 'blank' || ruled.has(i))) continue; end = r + 1;
      rows.push(line.map((v, i) => {
        const c = columns[i]!, j = toJson(v); if (j === undefined) { c.problems++; return null; } if (j === null) return null;
        const t = v.t === 'bool' ? 'boolean' : v.t === 'date' ? 'date' : v.t === 'number' ? 'number' : 'text'; if (!c.kinds.includes(t)) c.kinds.push(t); return j;
      }));
    }
    // Small enough for a tiny grid, with a named cell that isn't worked out, and so can be filled in.
    const tiny = height <= 200 && width <= 30 && names.some(({ at }) => at.sheet === s!.id && at.rows === 1 && at.cols === 1 && !this.ask({ ask: 'source', at: { sheet: at.sheet, row: at.row, col: at.col } }).text?.startsWith('='));
    return { rows, used: { rows: height, cols: width }, end, sheet: s!, fields: columns.map((c, col) => ({ col, name: c.name, checks: c.checks, dated: c.checks.some(k => k.check === 'date') || c.kinds.length === 1 && c.kinds[0] === 'date', fixed: s!.columns.some(x => x.at === col && !!x.rule) })), about: { ...(tiny ? { tiny } : {}), rows: rows.length, examples: rows.slice(0, 2), columns: columns.map(({ name, kinds, problems, checks }, i) => {
      const fixed = s!.columns.some(c => c.at === i && !!c.rule), list = listOf(checks), number = checks.find(c => c.check === 'number');
      return { name, type: kinds.length > 1 ? 'mixed' : kinds[0] ?? 'empty', ...(kinds.length > 1 ? { kinds } : {}), ...(fixed ? { worked_out: true as const } : {}), ...(list ? { values: list.values.slice(0, 100) } : {}), ...(number?.min === undefined ? {} : { min: number.min }), ...(number?.max === undefined ? {} : { max: number.max }), ...(problems ? { problems } : {}) };
    }) } };
  }
  /** Puts rows below the last one, by the names that `table` gives, if all of them are good. The book is one that `copy` gave. */
  append(book: Book, rows: Record<string, Json>[], now: number): { problems: { row: number; field?: string; message: string }[] } | { book: Book; table: Table } {
    this.load(book); const t = this.table(); if (!t) throw new Bad('This sheet reaches too far to add to.'); const { sheet, end, fields } = t, problems: { row: number; field?: string; message: string }[] = [], ops: Op[] = [];
    if (end + rows.length > ROWS) throw new Bad('This sheet is full.');
    rows.forEach((r, i) => {
      let some = false;
      for (const [name, v] of Object.entries(r)) {
        if (v === null || v === '') continue; const f = fields.find(f => f.name === name) ?? fields.find(f => f.name.toLowerCase() === name.trim().toLowerCase()), wrong = (message: string) => { problems.push({ row: i, field: name.slice(0, 200), message }); };
        if (!f) wrong(`There is no column with this name. There are: ${fields.filter(f => !f.fixed).slice(0, 30).map(f => f.name.slice(0, 40)).join(', ')}.`); else if (f.fixed) wrong('The sheet works this out by itself. Leave it out.'); else if (f.checks.some(c => c.check === 'photo')) wrong('Photos can\'t be added this way.');
        else if (typeof v === 'string' && v.length > LONGEST || Array.isArray(v) && v.join().length > LONGEST) wrong(`This is too long. ${LONGEST.toLocaleString('en')} letters is the most.`);
        else { some = true; ops.push({ op: 'set', at: { sheet: sheet.id, row: end + i, col: f.col, rows: 1, cols: 1 }, cells: [[cell(f as unknown as Field, v, f.dated)]] }); }
      }
      if (!some && !problems.some(p => p.row === i)) problems.push({ row: i, message: words.blankRow });
    });
    if (problems.length) return { problems: problems.slice(0, 50) };
    this.ask({ ask: 'apply', tx: { id: 'a', by: 'api', label: '', now, seed: 1, ops } });
    const { failed = [] } = this.ask({ ask: 'check', at: { sheet: sheet.id, row: end, col: 0, rows: rows.length, cols: fields.length } }), region = this.ask({ ask: 'outline' }).outline!.region;
    if (failed.length) return { problems: failed.slice(0, 50).map(x => ({ row: x.row - end, field: fields[x.col]!.name, message: say(x.check, region) })) };
    const saved = this.ask({ ask: 'save' }).book!, table = this.table(); if (!table) throw new Bad('This sheet is full.');
    return { table, book: { ...saved, sheets: saved.sheets.map(s => ({ ...s, cells: s.cells.map(({ last: _, ...c }) => c) })) } };
  }
  /** What somebody filled in who may only change cells that aren't locked. Only that is taken from theirs, and the engine refuses the rest. */
  fill(old: Book, theirs: Book, now: number): Book {
    valid(theirs); const was = old.sheets[0]!, is = theirs.sheets[0]; if (theirs.sheets.length !== 1 || !is || JSON.stringify([was.rowOrder, was.colOrder]) !== JSON.stringify([is.rowOrder, is.colOrder])) throw new Bad('Only cells that aren\'t locked can be changed here.');
    const key = (c: Cell) => c.row * COLS + c.col, some = (c?: Cell) => c?.content && c.content.t !== 'blank' ? c.content : undefined, before = new Map(was.cells.map(c => [key(c), c])), after = new Map(is.cells.map(c => [key(c), c])), ops: Op[] = [];
    for (const k of new Set([...before.keys(), ...after.keys()])) {
      const a = some(before.get(k)), b = some(after.get(k)); if (JSON.stringify(a) === JSON.stringify(b)) continue; const row = place(was.rowOrder, Math.floor(k / COLS)), col = place(was.colOrder, k % COLS), at = { sheet: was.id, row, col, rows: 1, cols: 1 }; if (!(row >= 0 && col >= 0)) throw new Bad('That isn\'t a cell of this sheet.');
      ops.push(b ? { op: 'set', at, cells: [[b]] } : { op: 'clear', at, what: 'content' }); if (ops.length > 10_000) throw new Bad('Too much was changed at once.');
    }
    this.load({ ...old, sheets: [{ ...was, locked: true, style: { ...was.style, locked: was.style?.locked ?? false } }] }); if (ops.length) this.ask({ ask: 'apply', tx: { id: 'f', by: 'user', label: '', now, seed: 1, ops } });
    const { locked: _, style: __, ...sheet } = this.ask({ ask: 'save' }).book!.sheets[0]!; return { ...old, sheets: [{ ...sheet, ...(was.locked ? { locked: true } : {}), ...(was.style ? { style: was.style } : {}) }] };
  }
  /** Only what the engine knows, and only the looks in use. */
  clean(book: Book): Book {
    this.load(book); const b = this.ask({ ask: 'save' }).book!, used = new Set<string>(), find = (x: unknown) => { JSON.stringify(x, (k, v) => { if (k === 'look' && typeof v === 'string' && !used.has(fold(v))) { used.add(fold(v)); find(b.looks.find(l => fold(l.name) === fold(v))); } return v; }); };
    find(b.sheets); return { ...b, looks: b.looks.filter(l => used.has(fold(l.name))) };
  }
  private grid(sheet: string, rows: number, cols: number): Value[][] {
    if (rows * cols > 3e6) throw new Bad('This sheet is too big to go without the others. Share all of them.');
    const out: Value[][] = [], step = Math.max(1, Math.floor(50_000 / cols)); for (let row = 0; row < rows; row += step) for (const r of this.ask({ ask: 'read', at: { sheet, row, col: 0, rows: Math.min(step, rows - row), cols } }).values!) out.push(r); return out;
  }
}

interface Table { about: About; rows: Json[][]; used: { rows: number; cols: number }; sheet: OutlineSheet; /** Where the next row goes. */ end: number; fields: { col: number; name: string; checks: Check[]; dated: boolean; fixed: boolean }[] }
type Kind = 'empty' | 'text' | 'number' | 'boolean' | 'date' | 'mixed';
interface Column { name: string; kinds: Kind[]; problems: number; checks: Check[] }
/** What there is to know about a sheet's data without its rows. */
export interface About { tiny?: true; rows: number; examples: Json[][]; columns: { name: string; type: Kind; kinds?: Kind[]; worked_out?: true; values?: string[]; min?: number; max?: number; problems?: number }[] }
const letters = (n: number): string => (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + n % 26);
export interface Outgoing { book: Book; sheet: string; /** For the owner to read before anyone gets the link. */ notes: string[] }
const all = (n: number): Run[] => [{ from: 0, count: n }];
const place = (order: Run[], id: number) => { let at = 0; for (const r of order) { if (id >= r.from && id < r.from + r.count) return at + id - r.from; at += r.count; } return -1; };
const idAt = (order: Run[], at: number) => { for (const r of order) { if (at < r.count) return r.from + at; at -= r.count; } return -1; };
function valid(book: Book) { if (book?.gridlet !== '0.1' || !Array.isArray(book.sheets) || !book.sheets.every(s => s && typeof s.name === 'string' && [s.cells, s.columns, s.rowOrder, s.colOrder].every(Array.isArray))) throw new Bad('This isn\'t a file saved by Gridlet.'); }
const named = (book: Book, name: string) => { const s = book.sheets.find(s => s.name.toLowerCase() === name.toLowerCase()); if (!s) throw new Bad(`There is no sheet called "${name}" in it.`); return s; };
/** A book that holds the questions of one sheet and only what they need. The answers that are in the sheet already never go out. */
export function outgoing(book: Book, name: string): Outgoing {
  valid(book); const form = named(book, name);
  const notes: string[] = [], whole = new Set<Sheet>(), part = new Map<Sheet, Set<number>>(), others = book.sheets.filter(s => s !== form), names = Array.isArray(book.names) ? book.names : [];
  const heads = form.cells.filter(c => { const p = place(form.rowOrder, c.row); return p >= 0 && p < form.headings; });
  // Whatever a text might mean by a sheet's name or a named place, that sheet goes along whole, and its owner is told.
  const look = [form]; const mention = (texts: string[]) => { for (const s of others) if (!whole.has(s) && mentions(texts, [s.name, ...names.filter(n => n.at.sheet === s.id).map(n => n.name)].map(fold))) { whole.add(s); look.push(s); } };
  while (look.length) {
    const s = look.pop()!, texts: string[] = [], src = (x?: Source) => { if (x) texts.push(x.text); };
    for (const c of s.columns) { src(c.rule); if (s !== form) src(c.total); for (const k of c.checks ?? []) { if ('when' in k) src(k.when); if (k.check === 'from' && s === form) { const f = others.find(o => o.id === k.sheet); if (f) part.set(f, (part.get(f) ?? new Set()).add(k.column)); } } }
    for (const c of s === form ? heads : s.cells) if (c.content?.t === 'formula') src(c.content.src);
    mention(texts);
  }
  // Without what formulas came to: that may tell of answers that stay here.
  const bare = (s: Sheet, cells: Cell[], columns: Sheet['columns']): Sheet => ({ ...s, columns: columns.map(({ keep: _, ...c }) => c), cells: cells.map(({ last: _, ...c }) => c), rows: [], hidden: [], whens: [], buttons: [] });
  const sheets: Sheet[] = [{
    ...bare(form, heads.map(c => ({ ...c, row: place(form.rowOrder, c.row) })), form.columns.map(({ total: _, ...c }) => ({ ...c, ...(c.checks ? { checks: c.checks.filter(k => k.check !== 'script') } : {}) }))), rowOrder: all(ROWS), nextRow: ROWS,
  }];
  for (const s of others) if (whole.has(s)) { sheets.push(bare(s, s.cells, s.columns)); notes.push(`Anyone with the link can also read everything in "${s.name}", because the form works things out with it.`); }
    else if (part.has(s)) {
      const cols = part.get(s)!, title = (id: number) => s.columns.find(c => c.id === id)?.name ?? 'one column';
      sheets.push(bare(s, s.cells.filter(c => cols.has(c.col) && c.content?.t !== 'formula').concat(s.cells.filter(c => cols.has(c.col) && c.content?.t === 'formula').map(c => ({ ...c, content: still(c.last) }))), s.columns.filter(c => cols.has(c.id)).map(({ id, name, px }) => ({ id, ...(name === undefined ? {} : { name }), ...(px === undefined ? {} : { px }) }))));
      notes.push(`Anyone with the link can also read "${[...cols].map(title).join('", "')}" in "${s.name}", because the choices come from there.`);
    }
  if (form.columns.some(c => c.checks?.some(k => k.check === 'script'))) notes.push('Checks made by scripts are left out. The server can\'t repeat them.');
  else if (book.scripts?.length) notes.push('Scripts are left out.');
  const kept = new Set(sheets.map(s => s.id));
  return { sheet: form.id, notes, book: { gridlet: '0.1', name: form.name, region: String(book.region), sheets, names: names.filter(n => kept.has(n.at.sheet)), looks: Array.isArray(book.looks) ? book.looks : [], scripts: [] } };
}
const COLS = 16384, PROBLEMS: Record<string, string> = { div0: '#DIV/0!', name: '#NAME?', function: '#NAME?', gone: '#REF!', none: '#N/A', number: '#NUM!', stale: '#N/A' };
/** What a formula came to, as a value of its own. A problem goes as its sign, so that nobody takes it for nothing. */
function still(v: Value | undefined): Content { return !v || v.t === 'blank' || v.t === 'waiting' ? { t: 'blank' } : v.t === 'problem' ? { t: 'text', v: PROBLEMS[v.code] ?? '#VALUE!' } : v.t === 'list' ? still(v.v[0]) : v; }
const same = (a: Value, b: Value) => a.t === b.t && ('v' in a && a.t !== 'list' ? a.v === (b as typeof a).v : a.t === 'problem' ? a.code === (b as typeof a).code : JSON.stringify(a) === JSON.stringify(b));
/** For finding names however they are written: Greek has two small letters for one capital, and a quote in a quoted name is doubled. */
const fold = (t: string) => [...t.toUpperCase()].map(c => c.toLowerCase()).join('').replaceAll("''", "'");
/** Whether any text in it might mean one of these. */
const mentions = (x: unknown, words: string[]): boolean => typeof x === 'string' ? (t => words.some(w => t.includes(w)))(fold(x)) : !!x && typeof x === 'object' && Object.values(x).some(y => mentions(y, words));
