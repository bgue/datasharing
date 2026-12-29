import type { Answered } from '../bridge/view';
import type { Check, ColId, Content, Id, Op, Outline, OutlineSheet, Request, Value } from '../c1';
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
  /** People see only the form, never the sheet behind it. */
  only?: boolean;
}
export interface Host {
  home: string; user: string; services: Record<string, Service>;
  /** By sheet name. */
  forms: Record<string, FormOptions>;
  ask(request: Request): Promise<Answered>;
  /** Nothing in the book moves while `f` runs. */
  still<T>(f: () => Promise<T>): Promise<T>;
  /** One step made of what `f` gives; nothing if that is null. */
  change(label: string, f: (book: Outline) => Promise<Op[] | null>): Promise<void>;
  editing(): boolean;
  counts(c: Counts): void;
  refuse(code: 'not_on' | 'bad_value' | 'bad_range' | 'unknown', message: string): Error;
}
export interface Field { col: number; label: string; checks: Check[]; /** A rule fills it. */ fixed: boolean; /** The service fills it. */ given?: boolean }
/** Something to fix before an entry can go. `row` counts from 0. */
export interface Fault { row: number; field?: string; message: string }
export type Submitted = { id: string; saved: boolean } | { problems: Fault[] };

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30), DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?)?$/;
/** Dates as services see them: the clock on the wall, with no time zone. */
export const iso = (days: number) => { const t = new Date(EPOCH + Math.round(days * DAY)).toISOString(); return days % 1 ? t.slice(0, 19) : t.slice(0, 10); };
export const fromIso = (t: string) => (Date.parse(t.length > 10 ? t + 'Z' : t) - EPOCH) / DAY;
function toJson(v: Value): Json | undefined {
  switch (v.t) {
    case 'blank': return null;
    case 'date': return iso(v.v);
    case 'list': return v.v.map(x => toJson(x) ?? null);
    case 'problem': case 'waiting': return undefined;
    default: return v.v;
  }
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export class Kit {
  readonly outbox: Outbox;
  private g: Grid | null = null;
  private turn: (id: Id) => Promise<void> = async () => {};
  private form: Form | null = null;
  private out = button('out', '', () => { void this.queue(); });
  private book: Promise<string> | null = null;
  private counting = 0;
  /** Redraws the window that lists the outbox, while it is open. */
  redraw: (() => void) | null = null;

  constructor(readonly host: Host) {
    for (const [name, s] of Object.entries(host.services)) if (!safe(s.url)) throw host.refuse('bad_value', words.badUrl(name));
    this.outbox = new Outbox({ services: host.services, home: host.home, user: host.user, write: e => this.write(e), changed: () => { void this.count(); } });
  }
  async destroy() { this.form?.close(); this.g = null; await this.outbox.close(); }

  // ---- in the sheet

  attach(g: Grid, turn: (id: Id) => Promise<void>) {
    this.g = g; this.turn = turn;
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    this.out.hidden = true; g.line.el.insertBefore(this.out, g.line.el.querySelector('.do'));
    void this.count();
    const first = Object.entries(this.host.forms).find(([, f]) => f.open || f.only);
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
  async open(name: string, row?: number) {
    const g = this.g; if (!g) return;
    const { outline } = await this.host.ask({ ask: 'outline' }), s = outline!.sheets.find(s => same(s.name, name));
    if (!s) throw this.host.refuse('unknown', `There is no sheet called "${name}".`);
    await this.turn(s.id); this.form?.close();
    this.form = new Form(this, g, s.id, this.options(s.name), () => { this.form = null; });
    await this.form.go(row === undefined || row < s.headings || row >= s.dataRows ? null : row);
  }
  async openEntry(e: Entry) {
    const { places } = await this.host.ask({ ask: 'find_rows', sheet: e.sheet, ids: e.rows }).catch(() => ({ places: undefined })), at = places?.[0] ?? -1;
    if (at < 0) return false;
    const { outline } = await this.host.ask({ ask: 'outline' }); await this.open(outline!.sheets.find(s => s.id === e.sheet)!.name, at); return true;
  }
  private queue() { return queueWindow(this, this.g!); }
  options(sheet: string): FormOptions { return Object.entries(this.host.forms).find(([n]) => same(n, sheet))?.[1] ?? {}; }
  /** Several changes at once are counted once. */
  private async count() {
    const n = ++this.counting; await Promise.resolve(); if (n !== this.counting) return;
    const c = await this.outbox.counts(); if (n !== this.counting) return;
    this.host.counts(c);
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
      used.add(label.toLowerCase()); all.push({ col, label, checks: c?.checks ?? [], fixed: !!c?.rule, head: !!head });
    }
    // Where some have a heading, the others are notes in the margin.
    const some = all.some(f => f.head), given = this.options(sheet.name).given ?? [];
    return { outline, sheet, fields: all.filter(f => !some || f.head || f.fixed || f.checks.length).map(({ head, ...f }) => ({ ...f, given: given.some(g => same(g, f.label)) })) };
  }
  say(c: Check, region: string) { return sentence(c, n => new Intl.NumberFormat(region, { maximumFractionDigits: 12 }).format(n), d => new Intl.DateTimeFormat(region, { timeZone: 'UTC' }).format(EPOCH + d * DAY)); }

  /** Checks rows and saves them in the outbox as one entry. `instead`: it takes the place of what someone else wrote. */
  submit(id: Id, row: number, count: number, instead = false): Promise<Submitted> {
    return this.host.still(async () => {
      const { host } = this, { outline, sheet, fields } = await this.fields(id), { service, version } = this.options(sheet.name);
      if (!service) throw host.refuse('unknown', words.noTarget(sheet.name));
      if (!host.services[service]) throw host.refuse('unknown', words.noService(service));
      const width = Math.max(1, ...fields.map(f => f.col + 1)), at = { sheet: id, row, col: 0, rows: count, cols: width };
      const [{ failed, rows }, { values }] = await Promise.all([host.ask({ ask: 'check', at }), host.ask({ ask: 'read', at })]), problems: Fault[] = [], out: RowValues[] = [];
      const ids = rows!.flatMap(r => Array.from({ length: r.count }, (_, i) => r.from + i)), label = (col: number) => fields.find(f => f.col === col)?.label;
      values!.forEach((line, i) => {
        const r = row + i, given: Record<string, Json> = {};
        if (fields.every(f => f.fixed || f.given || line[f.col]!.t === 'blank') && !failed!.some(f => f.row === r)) problems.push({ row: r, message: words.blankRow });
        for (const f of fields) { const v = line[f.col]!, j = toJson(v); if (j === undefined) problems.push({ row: r, field: f.label, message: v.t === 'waiting' ? words.notReady : words.problem }); else given[f.label] = j; }
        out.push({ id: `r${ids[i]}`, values: given });
      });
      for (const f of failed!) if (!problems.some(p => p.row === f.row && p.field === label(f.col))) problems.push({ row: f.row, ...(label(f.col) ? { field: label(f.col)! } : {}), message: this.say(f.check, outline.region) });
      if (problems.length) return { problems };
      const entry = { id: key(), savedAt: new Date().toISOString(), form: sheet.name, service, sheet: id, rows: ids };
      const body = JSON.stringify({ id: entry.id, book: await (this.book ??= this.outbox.named()), form: entry.form, ...(version === undefined ? {} : { formVersion: version }), savedAt: entry.savedAt, ...(instead ? { replace: true } : {}), rows: out });
      return { id: entry.id, saved: await this.outbox.add({ ...entry, body }) };
    });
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
            const f = fields.find(f => same(f.label, name)); if (!f || f.fixed) continue;
            const at = { sheet: e.sheet, row, col: f.col, rows: 1, cols: 1 };
            const dated = typeof v === 'string' && DATE.test(v) && (f.checks.some(c => c.check === 'date') || (await host.ask({ ask: 'read', at })).values![0]![0]!.t === 'date');
            const cell: Content = v === null ? { t: 'blank' } : typeof v === 'number' ? { t: 'number', v } : typeof v === 'boolean' ? { t: 'bool', v } : dated ? { t: 'date', v: fromIso(v as string) } : { t: 'text', v: String(v) };
            ops.push({ op: 'set', at, cells: [[cell]] });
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
