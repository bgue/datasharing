import { find, fromIso, iso, numeral, several } from './plain';
import type { Answered } from '../bridge/view';
import type { CellRef, Check, ColId, Content, Id, Listen, Op, Outline, OutlineSheet, Range, Request, Value } from '../c1';
import { readTabs } from '../edit/clipboard';
import { letters } from '../grid/address';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import type { Action } from '../menu/actions';
import { button } from '../script/parts';
import { checksWindow } from './checks';
import { Form } from './form';
import { css } from './look';
import { type Counts, type Entry, type Json, key, Outbox, type RowValues, safe, type Service } from './outbox';
import { queueWindow } from './queue';
import { sentence, words } from './words';

/** The file `gridlet-forms.js`: forms, checks and the outbox. Fetched only where the host switches them on. */
export interface FormOptions {
  /** Which of `services` its entries go to. Without one there is no Submit. */
  service?: string;
  /** Goes with every entry, so that a service can handle older forms. */
  version?: number;
  title?: string;
  /** Columns that the service fills in, by name. People see them once they hold something, and can't type there. */
  given?: string[];
  /** Show the form at the start. */
  open?: boolean;
  /** The sheet holds a single row, such as the details of one order: nothing to page through, and Done closes the form. */
  one?: boolean;
  /** People see only the form, never the sheet behind it. */
  only?: boolean;
  /** One blank form after another, for a tablet that people share. Nobody sees earlier entries or the sheet, the book isn't kept on the device, and an entry is forgotten once the service has accepted it. Needs `service`. */
  mode?: 'collect';
  /** With `mode: 'collect'`: a form that nobody has touched for this many minutes clears itself. 5 if left out; `false` for never. */
  clearAfter?: number | false;
  /** For how many seconds before that it asks whether someone is still there. 30 if left out, and never more than half the time. */
  clearWarning?: number;
}
export interface Host {
  home: string; user: string; services: Record<string, Service>;
  /** By sheet name. */
  forms: Record<string, FormOptions>;
  /** A check by a script goes ahead inside `still`. */
  ask(request: Request): Promise<Answered>;
  /** Nothing in the book moves while `f` runs. */
  still<T>(f: () => Promise<T>): Promise<T>;
  /** One step made of what `f` gives; nothing if that is null. */
  change(label: string, f: (book: Outline) => Promise<Op[] | null>, /** Left out: the service. */ by?: 'user' | 'api'): Promise<void>;
  /** Questions are switched on: rules about when to ask, and the part of the window where they are set. */
  questions?: () => Promise<typeof import('../questions/index')>;
  /** The book as it was before anyone filled in a form, history and all. The first call only remembers it. */
  fresh(): Promise<void>;
  editing(): boolean;
  counts(c: Counts): void;
  refuse(code: 'not_on' | 'bad_value' | 'bad_range' | 'unknown', message: string): Error;
}
export interface Field { col: number; label: string; checks: Check[]; /** A rule fills it. */ fixed: boolean; /** The service fills it. */ given?: boolean; /** What entries call it, if not by its label. */ name?: string; /** Questions are on, and this is what people see instead of the name. */ ask?: string; long?: boolean; help?: string; from?: string[] }
/** Something to fix before an entry can go. `row` counts from 0. */
export interface Fault { row: number; field?: string; message: string }
export type Submitted = { id: string; saved: boolean } | { problems: Fault[] };

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30), DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?)?$/;
export { fromIso, iso, numeral, several };
function toJson(v: Value): Json | undefined {
  switch (v.t) {
    case 'blank': return null;
    case 'date': return iso(v.v);
    case 'list': return v.v.map(x => toJson(x) ?? null);
    case 'problem': case 'waiting': return undefined;
    default: return v.v;
  }
}
/** The list that a column's values come from. */
export const listOf = (checks: Check[]) => checks.find((c): c is Check & { check: 'list' } => c.check === 'list');
/** Whether a service means this field. */
export const called = (f: Field, name = '') => same(f.label, name) || !!f.name && same(f.name, name);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const cell = (f: Field, v: Json, dated = f.checks.some(c => c.check === 'date')): Content => v === null ? { t: 'blank' } : typeof v === 'number' ? { t: 'number', v } : typeof v === 'boolean' ? { t: 'bool', v } : dated && typeof v === 'string' && DATE.test(v) ? { t: 'date', v: fromIso(v) } : { t: 'text', v: Array.isArray(v) ? v.join(', ') : String(v) };
/** For a row that won't stay. No two are the same, on any device, so a service never takes one for another. */
export const anyRow = () => { const [a, b] = crypto.getRandomValues(new Uint32Array(2)); return (a! & 0xfffff) * 2 ** 32 + b!; };

export class Kit {
  readonly outbox: Outbox;
  private g: Grid | null = null;
  private turn: (id: Id) => Promise<void> = async () => {};
  private form: Form | null = null;
  private out = button('out', '', () => { void this.queue(); });
  private book: Promise<string> | null = null;
  private counting = 0;
  left: Counts = { waiting: 0, attention: 0, signIn: false };
  /** What a script has submitted, until its changes are kept. */
  private held: Parameters<Outbox['add']>[0][] = [];
  private start: (script: Id, handler: string, at: CellRef, reply: string) => void = () => {};
  /** Redraws the window that lists the outbox, while it is open. */
  redraw: (() => void) | null = null;

  constructor(readonly host: Host) {
    for (const [name, s] of Object.entries(host.services)) if (!safe(s.url)) throw host.refuse('bad_value', words.badUrl(name));
    this.outbox = new Outbox({ services: host.services, home: host.home, user: host.user, write: e => this.write(e), replied: e => { void this.replied(e); }, changed: () => { void this.count(); } });
  }
  async destroy() { this.form?.close(); this.g = null; await this.outbox.close(); }

  // ---- in the sheet

  attach(g: Grid, turn: (id: Id) => Promise<void>, start: Kit['start']) {
    this.g = g; this.turn = turn; this.start = start;
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    this.out.hidden = true; g.line.el.insertBefore(this.out, g.line.el.querySelector('.do'));
    void this.count();
    const first = Object.entries(this.host.forms).find(([, f]) => f.open || f.only || f.mode);
    if (first) void this.open(first[0]).catch(e => g.notes.show((e as Error).message));
  }
  finish() { this.form?.finish(); }
  /** Something in the book changed, not necessarily by us. */
  changed() { this.form?.refresh(); }
  /** For the list behind Do…. `row` and `col` are where the person is. */
  actions(sheet: OutlineSheet, row: number, col: number, id: () => Promise<ColId>, before: () => Promise<unknown>): Action[] {
    const g = this.g!, name = sheet.columns.find(c => c.at === col)?.name ?? words.column(letters(col)).toLowerCase().replace(/\w+$/, l => l.toUpperCase());
    return [
      { label: words.fillIn, run: async () => { await before(); await this.open(sheet.name, row); } },
      { label: words.checkColumn(name), near: ['column'], run: async () => checksWindow(this, g, sheet, await id(), name) },
      ...Object.keys(this.host.services).length ? [{ label: words.outbox, run: () => this.queue(), safe: true }] : [],
    ];
  }
  /** Opens the form of a sheet, at a row or at a new one. */
  async open(name: string, row?: number, entry?: Entry) {
    const g = this.g; if (!g) return;
    const { outline } = await this.host.ask({ ask: 'outline' }), s = outline!.sheets.find(s => same(s.name, name));
    if (!s) throw this.host.refuse('unknown', `There is no sheet called "${name}".`);
    const { mode, service } = this.options(s.name);
    if (mode && !service) throw this.host.refuse('unknown', words.noTarget(s.name));
    for (const k of ['clearAfter', 'clearWarning'] as const) { const n: unknown = this.options(s.name)[k]; if (mode && n !== undefined && !(k === 'clearAfter' && n === false) && !(typeof n === 'number' && n > 0 && n <= 1440)) throw this.host.refuse('bad_value', words.badTime(k)); }
    if (mode && row !== undefined) throw this.host.refuse('bad_range', words.onlyNew(s.name));
    await this.turn(s.id); this.form?.close();
    this.form = new Form(this, g, s.id, this.options(s.name), () => { this.form = null; });
    if (mode) return this.form.go(null, entry);
    await this.form.go(this.options(s.name).one ? s.headings : row === undefined || row < s.headings || row >= s.dataRows ? null : row);
  }
  async openEntry(e: Entry) {
    if (e.collect) { await this.open(e.form, undefined, e); return true; }
    const { places } = await this.host.ask({ ask: 'find_rows', sheet: e.sheet, ids: e.rows }).catch(() => ({ places: undefined })), at = places?.[0] ?? -1;
    if (at < 0) return false;
    const { outline } = await this.host.ask({ ask: 'outline' }); await this.open(outline!.sheets.find(s => s.id === e.sheet)!.name, at); return true;
  }
  /** `over`: what it opens from, if not the grid. */
  queue(over?: HTMLElement) { return queueWindow(this, this.g!, over); }
  options(sheet: string): FormOptions { const o = Object.entries(this.host.forms).find(([n]) => same(n, sheet))?.[1] ?? {}; return o.mode ? { ...o, only: true, one: true } : o; }
  /** What an entry holds, as cells of a row. */
  async refill(e: Entry, sheet: Id, row: number) {
    const body = JSON.parse(e.body) as { rows: RowValues[] }, values = this.host.services[e.service]?.answers === 'plain' ? body as unknown as RowValues['values'] : body.rows[0]!.values, { fields } = await this.fields(sheet);
    await this.host.change(words.fillIn, async () => Object.entries(values).flatMap(([name, v]): Op[] => { const f = fields.find(f => called(f, name)); return f && !f.fixed ? [{ op: 'set', at: { sheet, row, col: f.col, rows: 1, cols: 1 }, cells: [[cell(f, v)]] }] : []; }), 'user');
  }
  /** Several changes at once are counted once. */
  private async count() {
    const n = ++this.counting; await Promise.resolve(); if (n !== this.counting) return;
    const c = await this.outbox.counts(); if (n !== this.counting) return;
    this.left = c; this.host.counts(c);
    this.out.hidden = !c.waiting && !c.attention; this.out.classList.toggle('bad', !!c.attention);
    this.out.textContent = c.attention ? words.toFix(c.attention) : words.toSend(c.waiting);
    this.form?.told(); this.redraw?.();
  }

  // ---- entries

  /** What a sheet asks for, a field for each column that has a name or a heading. */
  async fields(id: Id): Promise<{ outline: Outline; sheet: OutlineSheet; fields: Field[] }> {
    const outline = (await this.host.ask({ ask: 'outline' })).outline!, sheet = outline.sheets.find(s => s.id === id); if (!sheet) throw this.host.refuse('unknown', 'That sheet isn\'t there any more.');
    const cols = Math.max(sheet.usedCols, ...sheet.columns.filter(c => c.name || c.rule || c.checks).map(c => c.at + 1)), at = { sheet: id, row: sheet.headings - 1, col: 0, rows: 1, cols };
    const heads = sheet.headings && cols ? readTabs((await this.host.ask({ ask: 'text_of', at })).text ?? '')[0] ?? [] : [], all: (Field & { head: boolean })[] = [], used = new Set<string>();
    for (let col = 0; col < cols; col++) {
      const c = sheet.columns.find(c => c.at === col), head = c?.name ?? heads[col]?.trim(), label = head && !used.has(head.toLowerCase()) ? head : words.column(letters(col));
      const told = c?.checks?.find(c => c.check === 'question');
      used.add(label.toLowerCase()); all.push({ col, label, checks: c?.checks ?? [], ...(told?.name ? { name: told.name } : {}), fixed: !!c?.rule, head: !!head });
    }
    // Where some have a heading, the others are notes in the margin.
    const some = all.some(f => f.head), given = this.options(sheet.name).given ?? [];
    return { outline, sheet, fields: all.filter(f => !some || f.head || f.fixed || f.checks.length).map(({ head, ...f }) => ({ ...f, given: given.some(g => called(f, g)) })) };
  }
  /** What another column holds, once each. */
  async choices(outline: Outline, from: { sheet: Id; column: ColId }): Promise<string[] | undefined> {
    const s = outline.sheets.find(s => s.id === from.sheet), col = s?.columns.find(c => c.id === from.column)?.at, rows = s ? s.dataRows - s.headings : 0;
    if (!s || col === undefined || rows > 10_000) return undefined;
    if (rows < 1) return [];
    const { values } = await this.host.ask({ ask: 'read', at: { sheet: s.id, row: s.headings, col, rows, cols: 1 } });
    return [...new Set(values!.map(r => toJson(r[0]!)).filter(v => v !== null && v !== undefined && v !== '').map(String))];
  }
  say(c: Check, region: string) { return sentence(c, n => new Intl.NumberFormat(region, { maximumFractionDigits: 12 }).format(n), d => new Intl.DateTimeFormat(region, { timeZone: 'UTC' }).format(EPOCH + d * DAY)); }

  /** Checks rows and saves them in the outbox as one entry. `instead`: it takes the place of what someone else wrote. */
  submit(id: Id, row: number, count: number, instead = false, /** What the row is called, in a form that only collects. */ as?: number): Promise<Submitted> {
    return this.host.still(async () => {
      const r = await this.prepare(id, row, count, null, instead, as);
      return 'problems' in r ? r : { id: r.id, saved: await this.outbox.add(r) };
    });
  }
  /** A script's `submit` or, without a service, `check`: what is wrong, or nothing. Entries wait for `settle`. */
  async hold(at: Range, service?: string): Promise<string> {
    try {
      const r = await this.prepare(at.sheet, at.row, at.rows ?? 1, service ?? '', false);
      if (!('problems' in r)) { if (service !== undefined) this.held.push(r); return ''; }
      const p = r.problems[0]!, more = r.problems.length - 1;
      return words.wrongRow(p.row + 1, p.field, p.message) + (more ? ' ' + words.andMore(more) : '');
    } catch (e) { return (e as Error).message; }
  }
  /** The script is over. Its entries go to the outbox only if its changes were kept. */
  async settle(kept: boolean) { const all = this.held; this.held = []; if (kept) for (const e of all) await this.outbox.add(e); }
  private listens(outline: Outline, event: string): Listen[] { return (outline.listens ?? []).filter(l => l.handler.startsWith(event + ' ')); }
  private async replied(e: Entry) {
    const outline = (await this.host.ask({ ask: 'outline' }).catch(() => null))?.outline; if (!outline || !this.host.editing()) return;
    const heard = this.listens(outline, 'reply').filter(l => { const f = find(this.host.services, l.handler.slice(11).replace(/^\[|\]$/g, '')); return f?.name === e.service && f.path === (e.path ?? ''); }); if (!heard.length) return;
    const { places } = await this.host.ask({ ask: 'find_rows', sheet: e.sheet, ids: e.rows.slice(0, 1) }).catch(() => ({ places: undefined })), row = places?.[0] ?? -1; if (row < 0) return;
    for (const l of heard) this.start(l.script, l.handler, { sheet: e.sheet, row, col: 0 }, `{"data":${e.data ?? 'null'}}`);
  }
  /** Checks rows and makes the entry. `to`: a service, '' for none, or null for the one that the host gave the sheet. */
  private async prepare(id: Id, row: number, count: number, to: string | null, instead: boolean, as?: number): Promise<Parameters<Outbox['add']>[0] | { problems: Fault[] }> {
    const { host } = this, { outline, sheet, fields } = await this.fields(id), { service: own, version, mode } = this.options(sheet.name), name = to ?? own;
    if (name === undefined) throw host.refuse('unknown', words.noTarget(sheet.name));
    const target = name ? find(host.services, name) : null, flat = target?.service.answers === 'plain', service = target?.name ?? '', path = target?.path;
    if (name && !target) throw host.refuse('unknown', words.noService(name));
    if (flat && count > 1) throw host.refuse('bad_range', words.oneRow(name));
    const width = Math.max(1, ...fields.map(f => f.col + 1)), at = { sheet: id, row, col: 0, rows: count, cols: width };
    const [{ failed, rows, asked = [] }, { values }] = await Promise.all([host.ask({ ask: 'check', at }), host.ask({ ask: 'read', at })]), problems: Fault[] = [], out: RowValues[] = [];
    const ids = mode ? Array.from({ length: count }, () => as ?? anyRow()) : rows!.flatMap(r => Array.from({ length: r.count }, (_, i) => r.from + i)), label = (col: number) => fields.find(f => f.col === col)?.label;
    values!.forEach((line, i) => {
      // What isn't asked isn't sent, though the sheet keeps it.
      const r = row + i, given: Record<string, Json> = {}, asks = fields.filter(f => !asked.some(a => a.is === 'hidden' && a.row === r && a.col === f.col));
      if (asks.every(f => f.fixed || f.given || line[f.col]!.t === 'blank') && !failed!.some(f => f.row === r)) problems.push({ row: r, message: words.blankRow });
      for (const f of asks) { const v = line[f.col]!, list = listOf(f.checks), j = list?.many && v.t !== 'blank' ? several(v.t === 'text' ? v.v : String(toJson(v) ?? ''), list.values)?.map(t => numeral(t) ?? t) ?? toJson(v) : toJson(v); if (j === undefined) problems.push({ row: r, field: f.label, message: v.t === 'waiting' ? words.notReady : words.problem }); else if (!flat || !f.given && j !== null && j !== '') given[f.name ?? f.label] = j; }
      out.push({ id: `r${ids[i]}`, values: given });
    });
    for (const f of failed!) if (!problems.some(p => p.row === f.row && p.field === label(f.col))) problems.push({ row: f.row, ...(label(f.col) ? { field: label(f.col)! } : {}), message: this.say(f.check, outline.region) });
    // Scripts may know more. One row at a time, as they are written for one.
    for (const l of this.listens(outline, 'check')) for (let r = row; r < row + count; r++) {
      const { marks = [] } = await host.ask({ ask: 'run', script: l.script, handler: l.handler, at: { sheet: id, row: r, col: 0 } });
      for (const m of marks) { const field = m.col === undefined ? undefined : label(m.col); if (!problems.some(p => p.row === m.row && p.field === field)) problems.push({ row: m.row, ...(field === undefined ? {} : { field }), message: m.text }); }
    }
    if (problems.length) return { problems: problems.sort((a, b) => a.row - b.row) };
    const entry = { id: key(), savedAt: new Date().toISOString(), form: sheet.name, service, ...(path ? { path } : {}), ...(mode ? { collect: true } : {}), sheet: id, rows: ids };
    const body = JSON.stringify(flat ? out[0]!.values : { id: entry.id, book: await (this.book ??= this.outbox.named()), form: entry.form, ...(version === undefined ? {} : { formVersion: version }), savedAt: entry.savedAt, ...(instead ? { replace: true } : {}), rows: out });
    return { ...entry, body };
  }
  /** A service's answer, into the rows it is about. */
  async write(e: Entry, label = words.answer): Promise<boolean> {
    const { host } = this; if (!host.editing()) return false;
    try {
      await host.change(label, async book => {
        const sheet = book.sheets.find(s => s.id === e.sheet), reply = (e.reply ?? []).filter(r => /^r\d+$/.test(r.id) && e.rows.includes(+r.id.slice(1))); if (!sheet || !reply.length) return null;
        const { fields } = await this.fields(e.sheet), { places } = await host.ask({ ask: 'find_rows', sheet: e.sheet, ids: reply.map(r => +r.id.slice(1)) }), ops: Op[] = [];
        for (const [i, r] of reply.entries()) {
          const row = places![i]!; if (row < 0) continue; // deleted since
          for (const [name, v] of Object.entries(r.values)) {
            const f = fields.find(f => called(f, name)); if (!f || f.fixed) continue;
            const at = { sheet: e.sheet, row, col: f.col, rows: 1, cols: 1 };
            const dated = typeof v === 'string' && DATE.test(v) && (f.checks.some(c => c.check === 'date') || (await host.ask({ ask: 'read', at })).values![0]![0]!.t === 'date');
            ops.push({ op: 'set', at, cells: [[cell(f, v, dated)]] });
          }
        }
        return ops.length ? ops : null;
      });
      return true;
    } catch (x) {
      // A script has the sheet, or another tab does: later. Anything else would fail each time.
      const { code } = x as { code?: string }; if (['locked', 'read_only', 'crashed', 'destroyed'].includes(code ?? '')) return false;
      console.warn(`Gridlet: an answer from "${e.service}" couldn't be put in the sheet. ${(x as Error).message}`); return true;
    }
  }
}
export type { Counts, Entry, Service };
