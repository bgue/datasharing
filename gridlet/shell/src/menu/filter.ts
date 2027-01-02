import type { Condition, Content, Op, OutlineSheet, Value } from '../c1';
import { letters } from '../grid/address';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { button, cross } from '../script/parts';
import { words } from './words';

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30), MOST = 300; // values to tick
type How = 'one_of' | 'more' | 'less' | 'contains' | 'blank' | 'not_blank';
const contentOf = (v: Value): Content | null => v.t === 'blank' || v.t === 'number' || v.t === 'text' || v.t === 'bool' || v.t === 'date' ? v : null;

/** A strip under the line while rows are hidden: how many can be seen, and the way back. */
export class Strip {
  readonly el = make('div', 'strip', { role: 'status' });
  private text = make('span');
  private change = button('', words.changeSearch, () => this.edit?.());
  constructor(g: Grid, clear: () => void, again: () => void, private edit?: () => void) {
    this.el.hidden = true;
    this.el.append(this.text, button('', words.showAll, () => { clear(); g.focus(); }), button('', words.filterAgain, () => { again(); g.focus(); }), this.change);
    g.app.insertBefore(this.el, g.middle);
  }
  show(seen: number, all: number, searched: boolean) { this.el.hidden = seen === all && !searched; this.change.hidden = !searched || !this.edit; const t = words.rowsShown(seen, all); if (this.text.textContent !== t) this.text.textContent = t; }
}
export async function showAll(g: Grid, s: OutlineSheet) {
  const kept = s.columns.filter(c => c.keep);
  if (!g.editor.box.readOnly) return g.apply(words.labels.showAll, [...(s.find ? [{ op: 'find', sheet: s.id, src: null, hidden: [] } satisfies Op] : []), ...kept.map(c => ({ op: 'filter', sheet: s.id, column: c.id, keep: null, hidden: [] } satisfies Op))]);
  // Where nothing may be changed, this may all the same.
  if (s.find) await g.send({ ask: 'find_by', sheet: s.id, src: null }); for (const c of kept) await g.send({ ask: 'filter_by', sheet: s.id, column: c.id, keep: null });
}
/** The core works out every column's condition together, so asking for one again brings them all up to date. */
export function filterAgain(g: Grid, s: OutlineSheet) { const c = s.columns.find(c => c.keep); if (s.find) void g.send({ ask: 'find_by', sheet: s.id, src: s.find }); else if (c) void g.send({ ask: 'filter_by', sheet: s.id, column: c.id, keep: c.keep! }); }

export async function filterWindow(g: Grid, dialog: HTMLDialogElement, region: string, s: OutlineSheet, col: number, id: number) {
  const facts = s.columns.find(c => c.at === col), name = facts?.name ?? words.column(letters(col)), keep = facts?.keep;
  const read = s.dataRows > s.headings ? await g.port.ask({ ask: 'read', at: { sheet: s.id, row: s.headings, col, rows: s.dataRows - s.headings, cols: 1 } }) : null;
  if (read?.say === 'refused') return g.notes.show(read.message);
  const found = new Map<string, Content>();
  for (const [v] of read?.values ?? []) { const c = contentOf(v!); if (c) found.set(JSON.stringify(c), c); }
  const rank = { number: 0, date: 1, text: 2, bool: 3, blank: 4, formula: 5 }, order = new Intl.Collator(region, { numeric: true });
  const values = [...found.values()].sort((a, b) => rank[a.t] - rank[b.t] || ('v' in a && 'v' in b ? typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : order.compare(String(a.v), String(b.v)) : 0));
  const dates = values[0]?.t === 'date', number = new Intl.NumberFormat(region, { maximumFractionDigits: 12 }), date = new Intl.DateTimeFormat(region, { timeZone: 'UTC' });
  const say = (c: Content) => c.t === 'number' ? number.format(c.v) : c.t === 'date' ? date.format(EPOCH + c.v * DAY) : c.t === 'bool' ? c.v ? words.yes : words.no : c.t === 'text' ? c.v : words.blanks;

  const how = make('select', '', { 'aria-label': words.filterHow, part: 'field' }), kinds: How[] = ['one_of', 'more', 'less', 'contains', 'blank', 'not_blank'];
  how.append(...kinds.map(k => make('option', '', { value: k }, words.how[k])));
  if (keep && kinds.includes(keep.is as How)) how.value = keep.is;
  const old = keep?.is === 'one_of' ? new Set(keep.values.map(v => JSON.stringify(v))) : null;
  const ticks = values.slice(0, MOST).map(c => { const tick = make('input', '', { type: 'checkbox' }); tick.checked = old ? old.has(JSON.stringify(c)) : true; return { c, tick }; });
  const all = make('input', '', { type: 'checkbox' }), sum = () => { const n = ticks.filter(t => t.tick.checked).length; all.checked = n === ticks.length; all.indeterminate = n > 0 && n < ticks.length; };
  all.addEventListener('change', () => { for (const t of ticks) t.tick.checked = all.checked; });
  const list = make('div', 'many ticks', { role: 'group', 'aria-label': words.how.one_of }, make('label', '', {}, all, words.everything), ...ticks.map(({ c, tick }) => make('label', '', {}, tick, say(c))));
  list.addEventListener('change', sum); sum();
  const field = make('input', '', { 'aria-label': words.filterValue, part: 'field', autocomplete: 'off', enterkeyhint: 'done' }), wrong = make('p', 'wrong', { role: 'alert' }), many = make('p', 'hint', {}, words.tooMany(MOST));
  if (keep && 'than' in keep && 'v' in keep.than) field.value = keep.than.t === 'date' ? new Date(EPOCH + keep.than.v * DAY).toISOString().slice(0, 10) : keep.than.t === 'number' ? number.format(keep.than.v) : String(keep.than.v);
  if (keep?.is === 'contains') field.value = keep.text;
  const draw = () => {
    const k = how.value as How; wrong.hidden = true;
    list.hidden = k !== 'one_of'; many.hidden = list.hidden || values.length <= MOST; field.hidden = !['more', 'less', 'contains'].includes(k);
    field.type = dates && k !== 'contains' ? 'date' : 'text'; field.inputMode = k === 'contains' ? 'text' : 'decimal';
  };
  how.addEventListener('change', () => { draw(); if (!field.hidden) field.focus(); }); field.addEventListener('input', () => { wrong.hidden = true; });
  draw();
  const condition = (): Condition | null | string => {
    const k = how.value as How, text = field.value.trim();
    if (k === 'one_of') {
      const on = ticks.filter(t => t.tick.checked);
      if (on.length === ticks.length) return null;
      return on.length ? { is: k, values: on.map(t => t.c) } : words.tickOne;
    }
    if (k === 'blank' || k === 'not_blank') return { is: k };
    if (!text) return words.fillIn;
    if (k === 'contains') return { is: k, text };
    if (field.type === 'date') return { is: k, than: { t: 'date', v: (Date.parse(text) - EPOCH) / DAY } };
    const mark = new Intl.NumberFormat(region).format(1.5)[1]!, plain = text.split(mark).map(p => p.replace(/[\s.,'’$€£¥]/g, '')).join('.');
    return /^-?(\d+\.?\d*|\.\d+)$/.test(plain) ? { is: k, than: { t: 'number', v: Number(plain) } } : words.notNumber;
  };
  const close = () => { dialog.close(); g.focus(); };
  const send = async (keep: Condition | null) => {
    const r = await g.port.ask({ ask: 'filter_by', sheet: s.id, column: id, keep });
    if (r.say === 'refused') { wrong.textContent = r.message; wrong.hidden = false; } else close();
  };
  const form = make('form', 'ask', { novalidate: '' }, make('header', '', {}, make('h2', '', {}, words.filterTitle(name)), cross(words.close, close)), how, field, list, many, wrong,
    make('div', 'foot', {}, ...(keep ? [button('quiet', words.noFilter, () => { void send(null); })] : []), make('button', 'key', { type: 'submit', part: 'button' }, words.ok)));
  form.addEventListener('submit', e => { e.preventDefault(); const c = condition(); if (typeof c === 'string') { wrong.textContent = c; wrong.hidden = false; (field.hidden ? how : field).focus(); } else if (!c && !keep) close(); else void send(c); });
  dialog.replaceChildren(form); dialog.setAttribute('aria-label', words.filterTitle(name)); dialog.showModal(); how.focus();
}
