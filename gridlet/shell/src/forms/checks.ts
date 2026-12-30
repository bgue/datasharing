import type { Check, ColId, OutlineSheet } from '../c1';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { box, button, cross } from '../script/parts';
import { fromIso, iso, type Kit } from './index';
import { words } from './words';

const KINDS = ['any', 'number', 'date', 'list', 'photo'] as const, MORE = ['from', 'show', 'change', 'question'];
/** What may go in a column. */
export async function checksWindow(kit: Kit, g: Grid, sheet: OutlineSheet, column: ColId, name: string) {
  const w = words.checks, now = sheet.columns.find(c => c.id === column)?.checks ?? [], others = now.filter(c => c.check === 'pattern' || c.check === 'script');
  // Kept as they are where questions are off.
  const kept = now.filter(c => MORE.includes(c.check) || c.check === 'needed' && c.when), more = await (await kit.host.questions?.())?.part(kit, sheet, column, name, kept);
  const find = <K extends Check['check']>(k: K) => now.find(c => c.check === k) as Extract<Check, { check: K }> | undefined, number = find('number'), date = find('date'), list = find('list');
  const close = () => { dialog.close(); dialog.remove(); g.focus(); }, dialog = box(g.app, 'checks', close); dialog.setAttribute('aria-label', w.title(name));
  const tick = make('input', '', { type: 'checkbox' }), kind = make('select', '', { 'aria-label': w.kind }, ...KINDS.map(k => make('option', '', { value: k }, w[k]))), whole = make('input', '', { type: 'checkbox' }), many = make('input', '', { type: 'checkbox' }), items = make('textarea', '', { rows: '5' }), wrong = make('p', 'wrong', { role: 'alert' });
  const plain = (n?: number) => n === undefined ? '' : String(n), pair = (type: string, a: string, b: string) => { const [from, to] = [a, b].map(v => { const i = make('input', '', { type, ...(type === 'text' ? { inputmode: 'decimal' } : {}), autocomplete: 'off' }); i.value = v; return i; }) as [HTMLInputElement, HTMLInputElement]; return { from, to, el: make('div', 'pair', {}, make('label', '', {}, w.from, from), make('label', '', {}, w.to, to)) }; };
  const day = (n?: number) => n === undefined ? '' : iso(Math.floor(n)), numbers = pair('text', plain(number?.min), plain(number?.max)), dates = pair('date', day(date?.min), day(date?.max));
  tick.checked = now.some(c => c.check === 'needed' && !c.when); kind.value = number ? 'number' : date ? 'date' : list ? 'list' : find('photo') ? 'photo' : 'any'; whole.checked = !!number?.whole; many.checked = !!list?.many; items.value = list?.values.join('\n') ?? ''; wrong.hidden = true;
  if (more?.from) { kind.append(make('option', '', { value: 'from' }, more.words.from)); if (kept.some(c => c.check === 'from')) kind.value = 'from'; }
  const wholes = make('label', 'tick', {}, whole, w.whole), severals = make('label', 'tick', {}, many, w.many), lines = make('label', '', {}, w.items, items);
  const draw = () => { numbers.el.hidden = wholes.hidden = kind.value !== 'number'; dates.el.hidden = kind.value !== 'date'; severals.hidden = lines.hidden = kind.value !== 'list'; if (more) { if (more.from) more.from.hidden = kind.value !== 'from'; more.needed.hidden = tick.checked; } wrong.hidden = true; };
  kind.addEventListener('change', draw); tick.addEventListener('change', draw); dialog.addEventListener('input', () => { wrong.hidden = true; }); draw();
  const form = make('form', 'ask', { novalidate: '' }, make('header', '', {}, make('h2', '', {}, w.title(name)), cross(words.close, close)), make('label', 'tick', {}, tick, w.needed), make('label', '', {}, w.kind, kind), numbers.el, wholes, dates.el, lines, severals, ...more?.from ? [more.from] : [], ...more ? [more.el] : [],
    ...others.length ? [make('p', 'hint', {}, w.more)] : [], wrong, make('div', 'foot', {}, make('button', 'key', { type: 'submit', part: 'button' }, w.ok)));
  const no = (text: string, at: HTMLElement) => { wrong.textContent = text; wrong.hidden = false; at.focus(); };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const out: Check[] = tick.checked ? [{ check: 'needed' }] : [];
    if (kind.value === 'number' || kind.value === 'date') {
      const { from, to } = kind.value === 'number' ? numbers : dates, read = (i: HTMLInputElement) => !i.value.trim() ? undefined : kind.value === 'date' ? fromIso(i.value) : Number(i.value.trim().replace(',', '.')), min = read(from), max = read(to);
      if (Number.isNaN(min)) return no(w.badNumber, from); if (Number.isNaN(max)) return no(w.badNumber, to); if (min !== undefined && max !== undefined && min > max) return no(w.badOrder, from);
      const ends = { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) }; out.push(kind.value === 'number' ? { check: 'number', ...ends, ...(whole.checked ? { whole: true } : {}) } : { check: 'date', ...ends });
    } else if (kind.value === 'list') { const values = [...new Set(items.value.split('\n').map(l => l.trim()).filter(Boolean))]; if (!values.length) return no(w.noItems, items); // What people see of each stays with it.
      const texts = list?.texts && values.map(v => list.texts![list.values.indexOf(v)] ?? v); out.push({ check: 'list', values, ...(texts ? { texts } : {}), ...(many.checked ? { many: true } : {}) }); }
    else if (kind.value === 'photo') out.push({ check: 'photo' });
    const r = await g.attempt(words.checkLabel, [{ op: 'check', sheet: sheet.id, column, checks: [...out, ...others, ...more ? more.read(kind.value === 'from', tick.checked) : kept] }]);
    if (r.say === 'done') close(); else no(r.message, more?.first() ?? kind);
  });
  dialog.append(form); dialog.showModal(); tick.focus();
}
