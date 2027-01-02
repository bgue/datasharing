/** The file `gridlet-starters.js`: ready-made sheets. Fetched when somebody first wants one. */
import type { Book, Content, Op } from '../c1';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { button, cross } from '../script/parts';
import { Day, type Starter, STARTERS } from './list';

export const words = { title: 'Ready-made sheets', hint: 'It comes with a few rows to show how it works. Yours stay as they are.', home: 'At home', work: 'At work', close: 'Close' };
/** What there is, for a page that shows its own choice. */
export const starters = STARTERS.map(({ id, name, about, for: where }) => ({ id, name, about, for: where }));

/** The changes that put one into a book: on its only sheet if that is empty, else on a new one. `today`: as the sheet counts days. */
export function plan(book: Book, id: string, today: number): { label: string; sheet: string; name: string; ops: Op[] } | null {
  const s: Starter | undefined = STARTERS.find(x => x.id === id); if (!s) return null;
  const only = book.sheets[0]!, empty = book.sheets.length === 1 && !only.cells.length && !only.buttons.length && !only.locked && only.columns.every(c => !c.name && !c.rule);
  const names = new Set(book.sheets.map(x => x.name.toLowerCase())), labels = new Set(book.sheets.flatMap(x => x.buttons.map(b => b.label.toLowerCase()))), ids = new Set([...book.sheets.flatMap(x => [x.id, ...x.buttons.map(b => b.id), ...x.whens.map(w => w.id)]), ...book.scripts.map(x => x.id)]);
  // A second one has a number, in its buttons too: a button runs every script that hears its name.
  let n = 1; const nth = (t: string) => n > 1 ? `${t} ${n}` : t; while (names.has(nth(s.name).toLowerCase()) || s.buttons.some(b => labels.has(nth(b.label).toLowerCase()))) n++;
  let m = 1; while ([...ids].some(x => x.startsWith(`${id}-${m}-`))) m++;
  const key = (t: string | number) => `${id}-${m}-${t}`, name = nth(s.name), sheet = empty ? only.id : key('sheet'), S = /^\p{L}+$/u.test(name) ? name : `[${name}]`, src = (text: string) => ({ text, dialect: 'patter' as const });
  const content = (v: Starter['rows'][number][number]): Content => v === null ? { t: 'blank' } : v instanceof Day ? { t: 'date', v: today + v.from } : typeof v === 'number' ? { t: 'number', v } : { t: 'text', v };
  const ops: Op[] = [empty ? { op: 'name', target: { target: 'sheet', sheet }, to: name } : { op: 'sheet', do: 'add', id: sheet, name, to: book.sheets.length }];
  s.columns.forEach((c, column) => { ops.push({ op: 'name', target: { target: 'column', sheet, column }, to: c.name }); if (c.px) ops.push({ op: 'size', sheet, axis: 'column', at: column, count: 1, px: c.px }); if (c.style) ops.push({ op: 'style', at: { sheet, row: 0, col: column, rows: null, cols: 1 }, style: c.style }); if (c.checks) ops.push({ op: 'check', sheet, column, checks: c.checks }); });
  s.columns.forEach((c, column) => { if (c.rule) ops.push({ op: 'rule', sheet, column, src: src(c.rule) }); });
  s.columns.forEach((c, column) => { if (c.beside) ops.push({ op: 'beside', sheet, at: column, count: 1, how: 'folded' }); });
  s.columns.forEach((c, column) => { if (c.total) ops.push({ op: 'total', sheet, column, src: src(c.total) }); });
  const wide = Math.max(...s.rows.map(r => r.length)); ops.push({ op: 'set', at: { sheet, row: 0, col: 0, rows: s.rows.length, cols: wide }, cells: s.rows.map(r => r.map(content)) });
  s.whens?.forEach((w, i) => ops.push({ op: 'when', id: key(`when${i}`), at: { sheet, row: 0, col: w.from, rows: null, cols: w.cols }, test: w.test, style: w.style }));
  s.buttons.forEach((b, i) => ops.push({ op: 'button', sheet, id: key(i), label: nth(b.label) }, { op: 'script', id: key(i), source: b.script(S).replaceAll(`on click of [${b.label}]`, `on click of [${nth(b.label)}]`) + '\n' }));
  return { label: name, sheet, name, ops };
}

const css = `
.start .tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.start h3{margin:0;font-size:var(--small);font-weight:600;color:var(--soft)}
.start .tile{display:grid;gap:3px;align-content:start;padding:12px 14px;border:1px solid var(--lines);border-radius:var(--round);background:none;text-align:left;cursor:pointer}
.start .tile:is(:hover,:focus-visible){border-color:var(--ink)}
.start .tile b{font-weight:600}.start .tile span{color:var(--soft);font-size:var(--small);line-height:1.35}
.start .hint{margin:0}
`;
const styled = new WeakSet<ShadowRoot>();
/** Where people choose one. `add` gives what went wrong, if anything. */
export function startersWindow(g: Grid, box: HTMLDialogElement, add: (id: string) => Promise<unknown>) {
  if (!styled.has(g.root)) { styled.add(g.root); try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); } }
  const close = () => { box.close(); g.focus(); }, pick = (id: string) => { close(); void add(id).catch(e => g.notes.show((e as Error).message)); };
  const group = (where: 'home' | 'work') => [make('h3', '', {}, words[where]), make('div', 'tiles', {}, ...STARTERS.filter(s => s.for === where).map(s => { const b = button('tile', '', () => pick(s.id)); b.append(make('b', '', {}, s.name), make('span', '', {}, s.about)); return b; }))];
  const title = make('h2', '', { tabindex: '-1' }, words.title);
  box.replaceChildren(make('div', 'ask start', {}, make('header', '', {}, title, cross(words.close, close)), make('p', 'hint', {}, words.hint), ...group('home'), ...group('work')));
  box.setAttribute('aria-label', words.title); box.showModal(); title.focus();
}
