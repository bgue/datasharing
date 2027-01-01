// The file `gridlet-search.js`: the window where a search is put together from lines and groups. Fetched when it is first opened.
import type { OutlineSheet } from '../c1';
import { columnWord } from '../edit/formula';
import { letters } from '../grid/address';
import type { Grid } from '../grid/grid';
import { KIND } from '../grid/port';
import { make } from '../grid/rows';
import { button, cross } from '../script/parts';
import { type Group, type How, type Line, quoted, read, told, write } from './where';

export const words = {
  andWhere: 'and where', orWhere: 'or where', title: 'Search this sheet', close: 'Close', show: 'Show the rows where', all: 'all of these are true', any: 'any of these is true', column: 'Column', how: 'How', value: 'Value', line: 'Add a line', group: 'Add a group', inGroup: 'Group', removeLine: 'Remove this line', removeGroup: 'Remove this group',
  letter: (l: string) => `Column ${l}`, formula: 'As a formula', own: 'This formula is your own. It can\'t be shown as lines.', lines: 'Start again with lines', clear: 'Show all rows', search: 'Search', fill: 'Fill this in first.', number: 'That needs a number, such as 10.', nothing: 'Nothing on this sheet to search yet.',
  hows: { is: 'is', is_not: 'is not', has: 'has this in it', has_not: 'doesn\'t have this in it', more: 'is more than', less: 'is less than', least: 'is at least', most: 'is at most', blank: 'is blank', not_blank: 'is not blank' } satisfies Record<How, string>,
  dates: { more: 'is after', less: 'is before', least: 'is on or after', most: 'is on or before' } as Partial<Record<How, string>>, yes: 'TRUE', no: 'FALSE', // as the sheet shows them
};
type Kind = 'text' | 'number' | 'date' | 'bool';
interface Column { word: string; label: string; kind: Kind }
/** A group on the screen. `read` gives what it says, or null where something is missing. */
interface Shown { el: HTMLElement; read(mark: boolean): Line | Group | null }
const LOOK = 200, DEEP = 4;

export async function searchWindow(g: Grid, dialog: HTMLDialogElement, region: string, s: OutlineSheet, send: (text: string | null) => Promise<string>) {
  const first = s.headings, wide = Math.min(300, s.usedCols), rows = s.dataRows - first, close = () => { dialog.close(); g.focus(); };
  const seen = wide && rows > 0 ? await g.port.ask({ ask: 'read', at: { sheet: s.id, row: 0, col: 0, rows: first + Math.min(rows, LOOK), cols: wide } }) : null, values = seen?.say === 'done' ? seen.values ?? [] : [];
  const columns: Column[] = Array.from({ length: values.length ? wide : 0 }, (_, c): Column | null => {
    const top = first ? values[0]![c]! : null, name = s.columns.find(x => x.at === c)?.name, body = values.slice(first).map(r => r[c]!).filter(v => v.t !== 'blank'), label = name ?? (top?.t === 'text' ? top.v : ''); if (!label && !body.length) return null;
    // What most of them are: a stray "n/a" doesn't make prices into words.
    const one = (['number', 'date', 'bool'] as const).find(k => body.filter(v => v.t === k).length * 2 > body.length); return { word: name ? columnWord(name, c) : letters(c) + (first + 1), label: label || words.letter(letters(c)), kind: one ?? 'text' };
  }).filter(c => c !== null);
  const find = (word: string) => columns.find(c => c.word.toLowerCase() === word.replaceAll('$', '').toLowerCase() || c.word.toLowerCase() === `[${word.toLowerCase()}]`);
  const mark = new Intl.NumberFormat(region).format(1.5)[1]!, wrong = make('p', 'wrong', { role: 'alert' }), text = make('textarea', '', { 'aria-label': words.formula, part: 'field', rows: '2', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' }), lines = make('div', 'where'), more = make('details', 'formula', {}, make('summary', '', {}, words.formula), text); wrong.hidden = true;
  let top: Shown | null = null, typed = false; // typed: the formula is the person's own, and goes as it is
  const say = (t: string, el?: HTMLElement) => { wrong.textContent = t; wrong.hidden = !t; for (const x of lines.querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid'); if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); } };
  const changed = () => { say(''); typed = false; const now = top?.read(false); text.value = now ? write(now as Group) : ''; };
  const choose = (label: string, list: [string, string][], now: string) => { const e = make('select', '', { 'aria-label': label, part: 'field' }); e.append(...list.map(([value, t]) => make('option', '', { value }, t))); e.value = now; return e; };

  const row = (from: Line | null, gone: (x: Shown) => void): Shown => {
    let col = from && find(from.of) || columns[Math.min(Math.max(0, g.sel.active.col), columns.length - 1)]!, how: How = from?.how ?? (col.kind === 'text' ? 'has' : 'is'), field: HTMLInputElement | HTMLSelectElement;
    const which = choose(words.column, columns.map(c => [c.word, c.label]), col.word), hows = make('span'), place = make('span'), el = make('div', 'rule', { role: 'group' }, which, hows, place, button('x', '', () => { gone(me); changed(); }, { 'aria-label': words.removeLine, title: words.removeLine })); el.lastElementChild!.append(...cross('', () => {}).childNodes);
    const fill = (held: string) => {
      const list = (['is', 'is_not', ...(col.kind === 'text' ? ['has', 'has_not'] : []), ...(col.kind === 'bool' || col.kind === 'text' ? [] : ['more', 'less', 'least', 'most']), 'blank', 'not_blank'] as How[]); if (!list.includes(how)) how = list[0]!;
      const h = choose(words.how, list.map(k => [k, col.kind === 'date' && words.dates[k] || words.hows[k]]), how); h.addEventListener('change', () => { const had = field.value; how = h.value as How; shape(had); changed(); }); hows.replaceChildren(h); shape(held);
    };
    const shape = (held: string) => {
      const none = how === 'blank' || how === 'not_blank'; field = col.kind === 'bool' ? choose(words.value, [['yes', words.yes], ['no', words.no]], held === 'no' ? 'no' : 'yes') : make('input', '', { 'aria-label': words.value, part: 'field', type: col.kind === 'date' ? 'date' : 'text', autocomplete: 'off', enterkeyhint: 'search', ...(col.kind === 'number' ? { inputmode: 'decimal' } : {}) });
      if (col.kind !== 'bool') field.value = held; field.hidden = none; field.addEventListener('input', changed); place.replaceChildren(field);
    };
    which.addEventListener('change', () => { const was = col.kind; col = find(which.value)!; fill(was === col.kind ? field.value : ''); changed(); });
    const v = from?.value ? told(from.value) : null; fill(!v || v.kind !== col.kind && col.kind !== 'text' ? '' : v.kind === 'number' ? v.text.replace('.', mark) : v.text);
    const value = (loud: boolean): string | null => {
      const t = field.value.trim(); if (!t) { if (loud) say(words.fill, field); return null; } if (col.kind === 'bool') return t; if (col.kind === 'date') { const [y, m, d] = t.split('-').map(Number); return `date(${y}, ${m}, ${d})`; } if (col.kind === 'text') return quoted(field.value.trim());
      const plain = t.split(mark).map(p => p.replace(/[\s.,'’$€£¥]/g, '')).join('.'); if (/^-?(\d+\.?\d*|\.\d+)$/.test(plain)) return String(Number(plain)).replace(/^(-?)(\d)(?:\.(\d+))?e\+?(\d+)$/, () => BigInt(Math.round(Number(plain))).toString()); if (loud) say(words.number, field); return null;
    };
    const me: Shown = { el, read: loud => { if (how === 'blank' || how === 'not_blank') return { of: col.word, how, value: '' }; const v = value(loud); return v === null ? null : { of: col.word, how, value: v }; } }; return me;
  };
  const group = (from: Group, deep: number, gone?: (x: Shown) => void): Shown => {
    const list: Shown[] = [], say = make('span', '', {}, words.show), all = choose(words.show, [['all', words.all], ['any', words.any]], from.all ? 'all' : 'any'), body = make('div', 'rules'), drop = (x: Shown) => { list.splice(list.indexOf(x), 1); x.el.remove(); join(); if (!list.length && gone) gone(me); else (body.querySelector<HTMLElement>('select') ?? add).focus(); };
    const put = (x: Shown, focus: boolean) => { list.push(x); body.append(x.el); join(); if (focus) { x.el.querySelector<HTMLElement>(matchMedia('(pointer: coarse)').matches ? 'select' : '.rule input:not([hidden]),.rule select')?.focus(); changed(); } };
    const add = button('quiet', `+ ${words.line}`, () => put(row(null, drop), true)), inner = button('quiet', `+ ${words.group}`, () => put(group({ all: !(all.value === 'all'), list: [{ of: '', how: 'is', value: '' }] }, deep + 1, drop), true)); all.addEventListener('change', () => { join(); changed(); });
    /** What stands before each group says how it goes with the lines above it. */
    const join = () => { for (const e of body.querySelectorAll(':scope>.inner>.which>span')) e.textContent = e.closest('.inner') === body.firstElementChild ? words.show : all.value === 'all' ? words.andWhere : words.orWhere; };
    const el = make('div', deep ? 'inner' : 'outer', { role: 'group', 'aria-label': deep ? words.inGroup : words.title }, make('div', 'which', {}, say, all, ...(gone ? [button('x', '', () => { gone(me); changed(); }, { 'aria-label': words.removeGroup, title: words.removeGroup })] : [])), body, make('div', 'adds', {}, add, ...(deep < DEEP ? [inner] : [])));
    if (gone) el.querySelector('.which .x')!.append(...cross('', () => {}).childNodes);
    const me: Shown = { el, read: loud => { const out: (Line | Group)[] = []; for (const x of list) { const r = x.read(loud); if (r) out.push(r); else if (loud) return null; } return out.length || loud ? { all: all.value === 'all', list: out } : null; } };
    for (const x of from.list) put('list' in x ? group(x, deep + 1, drop) : row(x.of ? x : null, drop), false); return me;
  };
  /** Lines for a formula, if they can show it. */
  const draw = (now: Group | null) => {
    const fits = (x: Group): boolean => x.list.every(y => 'list' in y ? fits(y) : !!find(y.of) && ['blank', 'not_blank'].includes(y.how) || !('list' in y) && !!find(y.of) && ((k, v) => k === v || k === 'text' && v === 'text')(find(y.of)!.kind, told(y.value).kind));
    top = now && fits(now) ? group(now, 0) : null;
    lines.replaceChildren(top ? top.el : make('p', 'hint', {}, words.own), ...(top ? [] : [button('quiet', words.lines, () => { draw({ all: true, list: [{ of: '', how: 'is', value: '' }] }); changed(); })]));
  };
  const blank = (): Group => ({ all: true, list: [{ of: '', how: 'is', value: '' }] });
  if (!columns.length) { g.notes.show(words.nothing); return; }
  const was = s.find?.text ?? '', old = was ? read(was) : null; fitted: { const here = blank(); if (!was) { top = group(here, 0); lines.append(top.el); break fitted; } draw(old); more.open = !top; } text.value = was;
  text.addEventListener('input', () => { say(''); typed = true; draw(text.value.trim() ? read(text.value) : blank()); });
  const form = make('form', 'ask search', { novalidate: '' }, make('header', '', {}, make('h2', '', {}, words.title), cross(words.close, close)), lines, more, wrong,
    make('div', 'foot', {}, ...(was ? [button('quiet', words.clear, () => { void send(null).then(no => no ? say(no) : close()); })] : []), make('button', 'key', { type: 'submit', part: 'button' }, words.search)));
  form.addEventListener('submit', async e => {
    e.preventDefault(); say(''); let t = text.value.trim();
    if (top && !(typed && t)) { const now = top.read(true); if (!now) return; t = write(now as Group); }
    const no = t || was ? await send(t || null) : ''; if (no) { say(no); if (!top) text.focus(); } else close();
  });
  dialog.replaceChildren(form); dialog.setAttribute('aria-label', words.title); dialog.showModal();
  if (!matchMedia('(pointer: coarse)').matches) form.querySelector<HTMLElement>('.rule input:not([hidden])')?.focus(); else form.querySelector<HTMLElement>('h2')!.focus();
}
