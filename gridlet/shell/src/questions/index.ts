import type { Check, ColId, OutlineSheet } from '../c1';
import type { Kit } from '../forms/index';
import { make } from '../grid/rows';

/** The file `gridlet-questions.js`: where people set when a column is asked for. Fetched only where the host switches questions on. */
export const words = {
  more: 'More about this question', from: 'One of a column in another sheet', column: 'Which column', text: 'What the form asks', help: 'Help under the question',
  show: 'Ask it only if', needed: 'It must be filled in if', change: 'It can be changed only if', like: (n: string) => `Such as ${n}`,
  hint: 'Write these like a formula. A name means that column in the same row. Leave one empty and it doesn\'t count.',
};
type When = 'show' | 'needed' | 'change';
const plain = /^[\p{L}_][\p{L}\p{N}_]*$/u;

/** The part of the checks window that is about questions. `kept`: what the column has of this. */
export async function part(kit: Kit, sheet: OutlineSheet, column: ColId, name: string, kept: Check[]) {
  const { outline } = await kit.host.ask({ ask: 'outline' }), find = <K extends Check['check']>(k: K) => kept.find(c => c.check === k) as Extract<Check, { check: K }> | undefined;
  const lists = outline!.sheets.filter(s => s.id !== sheet.id).flatMap(s => s.columns.filter(c => c.name).map(c => ({ s, c }))), was = find('from'), told = find('question');
  const pick = make('select', '', { 'aria-label': words.column }, ...lists.map(({ s, c }, i) => make('option', '', { value: String(i) }, `${s.name}: ${c.name}`)));
  if (was) pick.value = String(lists.findIndex(({ s, c }) => s.id === was.sheet && c.id === was.column));
  const field = (value: string, placeholder = '') => { const i = make('input', '', { type: 'text', autocomplete: 'off', ...(placeholder ? { placeholder } : {}) }); i.value = value; return i; }, label = (text: string, i: HTMLElement) => make('label', '', {}, text, i);
  const other = sheet.columns.find(c => c.name && c.id !== column)?.name ?? 'state', like = words.like(`${plain.test(other) ? other : `[${other}]`} is "yes"`);
  const when = (k: When) => { const i = field(find(k)?.when?.text ?? '', like); for (const [n, v] of [['spellcheck', 'false'], ['autocapitalize', 'off'], ['autocorrect', 'off']] as const) i.setAttribute(n, v); return i; };
  const text = field(told?.text ?? '', name), help = field(told?.help ?? ''), show = when('show'), need = when('needed'), change = when('change'), needed = label(words.needed, need);
  const el = make('details', '', {}, make('summary', '', {}, words.more), make('div', '', {}, label(words.text, text), label(words.help, help), label(words.show, show), needed, label(words.change, change), make('p', 'hint', {}, words.hint)));
  el.open = kept.some(c => c.check !== 'from');
  // Curly quotes come from tablets, and = from habit.
  const source = (i: HTMLInputElement) => i.value.trim().replace(/^=\s*/, '').replace(/[\u201c\u201d\u201e]/g, '"');
  return {
    el, needed, words, from: lists.length ? label(words.column, pick) : null,
    /** Where to go when the sheet refuses what was written. */
    first: () => el.open ? [show, need, change].find(i => i.value.trim()) : undefined,
    read(from: boolean, always: boolean): Check[] {
      const out: Check[] = [], list = lists[+pick.value], [t, h] = [text.value.trim(), help.value.trim()];
      if (from && list) out.push({ check: 'from', sheet: list.s.id, column: list.c.id });
      for (const [check, i] of [['show', show], ['needed', need], ['change', change]] as const) if (source(i) && !(check === 'needed' && always)) out.push({ check, when: { text: source(i), dialect: 'patter' } });
      if (t || h || told?.name || told?.long) out.push({ check: 'question', ...(told?.name ? { name: told.name } : {}), ...(told?.long ? { long: true } : {}), ...(t ? { text: t } : {}), ...(h ? { help: h } : {}) });
      return out;
    },
  };
}
