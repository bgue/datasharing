import type { Book, Cell, Content, Reply, Request, Run, Sheet, Source, Value } from '../../shell/src/c1';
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
      const s = named(whole, name), others = whole.sheets.filter(o => o !== s), words = [...others.map(o => o.name), ...whole.names.filter(n => n.at.sheet !== s.id).map(n => n.name)].map(w => w.toLowerCase());
      // Whatever a text might mean by another sheet's name or a named place goes as what it came to.
      const away = (t?: string) => !!t && words.some(w => t.toLowerCase().includes(w)), outline = this.ask({ ask: 'outline' }).outline!.sheets.find(o => o.id === s.id)!, still = (v: Value): Content => v.t === 'text' || v.t === 'number' || v.t === 'date' || v.t === 'bool' ? v : { t: 'blank' };
      const value = (row: number, col: number, rows = 1) => this.ask({ ask: 'read', at: { sheet: s.id, row, col, rows, cols: 1 } }).values!.map(r => still(r[0]!)); let some = false, rules = false;
      const cells = s.cells.map(c => { if (c.content?.t !== 'formula' || !away(c.content.src.text)) return c; some = true; return { ...c, content: value(place(s.rowOrder, c.row), place(s.colOrder, c.col))[0]! }; });
      const columns = s.columns.map(c => {
        let { rule, total, checks, ...rest } = c;
        if (away(rule?.text) && outline.dataRows > s.headings) { some = true; const col = place(s.colOrder, c.id); value(s.headings, col, outline.dataRows - s.headings).forEach((content, i) => { const row = idAt(s.rowOrder, s.headings + i), had = cells.find(x => x.row === row && x.col === c.id); if (had) had.content ??= content; else cells.push({ row, col: c.id, content }); }); }
        if (away(rule?.text)) { rule = undefined; some = true; } if (away(total?.text)) { total = undefined; rules = true; }
        const kept = checks?.filter(k => k.check !== 'from' && !('when' in k && away(k.when?.text))); if (kept?.length !== checks?.length) rules = true;
        return { ...rest, ...(rule ? { rule } : {}), ...(total ? { total } : {}), ...(kept?.length ? { checks: kept } : {}) };
      });
      const whens = s.whens.filter(w => !away(JSON.stringify(w.test))); if (whens.length < s.whens.length) rules = true;
      // The engine wants cells in the order of their places.
      const rank = new Map<number, number>(); const at = (id: number) => { let p = rank.get(id); if (p === undefined) rank.set(id, p = place(s.rowOrder, id)); return p; };
      sheets = [{ ...s, columns, whens, cells: cells.sort((a, b) => at(a.row) - at(b.row) || place(s.colOrder, a.col) - place(s.colOrder, b.col)) }]; names = names.filter(n => n.at.sheet === s.id);
      tell(others.length > 0, others.length === 1 ? `"${others[0]!.name}" stays with you.` : `The other ${others.length} sheets stay with you.`); tell(some, 'What is worked out from them goes along as it is now, without its formula.'); tell(rules, 'Totals, checks and colours that depend on them are left out.');
    }
    tell(sheets.some(s => s.hidden.length > 0), 'Some rows are hidden by a filter. Everyone can show them, so take out what isn\'t meant for others.');
    tell(whole.scripts.length > 0 || sheets.some(s => s.buttons.length > 0), 'Scripts and buttons are left out.');
    const out: Book = { gridlet: '0.1', name: name === null ? whole.name : sheets[0]!.name, region: whole.region, sheets: sheets.map(plain), names, looks: whole.looks, scripts: [] };
    this.load(out); return { book: this.ask({ ask: 'save' }).book!, notes };
  }
}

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
  const look = [form]; const mention = (texts: string[]) => { for (const t of texts.map(t => t.toLowerCase())) for (const s of others) if (!whole.has(s) && (t.includes(s.name.toLowerCase()) || names.some(n => n.at.sheet === s.id && t.includes(n.name.toLowerCase())))) { whole.add(s); look.push(s); } };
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
      sheets.push(bare(s, s.cells.filter(c => cols.has(c.col) && c.content?.t !== 'formula').concat(s.cells.filter(c => cols.has(c.col) && c.content?.t === 'formula').map(c => ({ ...c, content: still(c) }))), s.columns.filter(c => cols.has(c.id)).map(({ id, name, px }) => ({ id, ...(name === undefined ? {} : { name }), ...(px === undefined ? {} : { px }) }))));
      notes.push(`Anyone with the link can also read "${[...cols].map(title).join('", "')}" in "${s.name}", because the choices come from there.`);
    }
  if (form.columns.some(c => c.checks?.some(k => k.check === 'script'))) notes.push('Checks made by scripts are left out. The server can\'t repeat them.');
  else if (book.scripts?.length) notes.push('Scripts are left out.');
  const kept = new Set(sheets.map(s => s.id));
  return { sheet: form.id, notes, book: { gridlet: '0.1', name: form.name, region: String(book.region), sheets, names: names.filter(n => kept.has(n.at.sheet)), looks: Array.isArray(book.looks) ? book.looks : [], scripts: [] } };
}
/** What a formula came to, as a value of its own. */
function still(c: Cell): Content { const v = c.last; return v && (v.t === 'text' || v.t === 'number' || v.t === 'date' || v.t === 'bool') ? v : { t: 'blank' }; }
