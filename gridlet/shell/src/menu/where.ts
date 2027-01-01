// A search as lines that people can fill in, and as the formula that it is. This only reads what it could have written itself.
export type How = 'is' | 'is_not' | 'has' | 'has_not' | 'more' | 'less' | 'least' | 'most' | 'blank' | 'not_blank';
/** `of`: the column as a formula writes it. `value`: as in a formula, such as `"tea"`, `5`, `yes` or `date(2026, 3, 4)`. */
export interface Line { of: string; how: How; value: string }
export interface Group { all: boolean; list: (Line | Group)[] }

const SIGN: Partial<Record<How, string>> = { is: 'is', is_not: 'is not', more: '>', less: '<', least: '>=', most: '<=' };
/** Whether a blank would be let through, as 0 or no. (`x is blank` is no help: it is yes for 0 too, as in Excel.) */
const guarded = (how: How, value: string) => how === 'less' || how === 'most' || value === 'no' && how === 'is' || /^-?[\d.]+$/.test(value) && (how === 'is' ? +value === 0 : how === 'more' ? +value < 0 : how === 'least' && +value <= 0);
const line = ({ of, how, value }: Line) => how === 'blank' ? `isblank(${of})` : how === 'not_blank' ? `not isblank(${of})` : how === 'has' ? `${of} contains ${value}` : how === 'has_not' ? `not ${of} contains ${value}`
  // A blank counts as 0 in a comparison, and nobody who looks for less than 5 means those.
  : `${of} ${SIGN[how]} ${value}${guarded(how, value) ? ` and not isblank(${of})` : ''}`;
export function write(g: Group, outer = true): string {
  const parts = g.list.map(x => 'list' in x ? write(x, false) : line(x)).filter(Boolean), one = parts.length === 1, text = parts.join(g.all ? ' and ' : ' or ');
  return outer || one || !parts.length ? text : `(${text})`;
}
export const quoted = (t: string) => `"${t.replaceAll('"', '""')}"`;
/** What a field holds for a value, and what kind it is. */
export function told(value: string): { kind: 'text' | 'number' | 'date' | 'bool'; text: string } {
  if (value[0] === '"') return { kind: 'text', text: value.slice(1, -1).replaceAll('""', '"') };
  const d = /^date\((\d+), (\d+), (\d+)\)$/.exec(value);
  return d ? { kind: 'date', text: `${d[1]!.padStart(4, '0')}-${d[2]!.padStart(2, '0')}-${d[3]!.padStart(2, '0')}` } : /^(yes|no)$/.test(value) ? { kind: 'bool', text: value } : { kind: 'number', text: value };
}

/** Null for a formula that lines can't show. */
export function read(text: string): Group | null {
  const all = text.trim().replace(/^=/, '').match(/"(?:[^"]|"")*"|\[[^\]]*\]|\d+(?:\.\d+)?|[$\p{L}_][$\p{L}\p{N}_.]*|<>|<=|>=|\S/gu) ?? []; let i = 0, deep = 0;
  const no = () => { throw 0; }, low = () => all[i]?.toLowerCase(), is = (w: string) => low() === w && !!++i, need = (w: string) => is(w) || no();
  const value = (): string => {
    const t = all[i++] ?? no(), l = t.toLowerCase(); if (t[0] === '"' && t.length > 1) return t; if (/^(yes|true)$/.test(l)) return 'yes'; if (/^(no|false)$/.test(l)) return 'no';
    if (l === 'date') { need('('); const d = [0, 1, 2].map(k => { if (k) need(','); const n = all[i++] ?? ''; return /^\d+$/.test(n) ? n : no(); }); need(')'); return `date(${d.join(', ')})`; }
    const minus = t === '-', n = minus ? all[i++] ?? '' : t; return /^\d/.test(n) ? (minus ? '-' : '') + n : no();
  };
  const column = (): string => { const t = all[i++] ?? no(); return /^[[$\p{L}_]/u.test(t) && !/^(not|and|or|is|if|then|else|yes|no|true|false|blank|contains)$/i.test(t) && all[i] !== '(' ? t : no(); };
  const one = (): Line | Group => {
    if (is('(')) { if (++deep > 8) no(); const g = either(); need(')'); deep--; return g; }
    const not = is('not'); if (low() === 'isblank' && all[i + 1] === '(') { i += 2; const of = column(); need(')'); return { of, how: not ? 'not_blank' : 'blank', value: '' }; }
    const of = column();
    if (is('contains')) return { of, how: not ? 'has_not' : 'has', value: value() }; if (not) no();
    if (is('is') || low() === '=' || low() === '<>') { const other = is('<>') || !is('=') && is('not'); return { of, how: other ? 'is_not' : 'is', value: value() }; }
    const how = ({ '>': 'more', '<': 'less', '>=': 'least', '<=': 'most' } as const)[all[i++] as '>'] ?? no(); return { of, how, value: value() };
  };
  const both = (): Line | Group => {
    const list: (Line | Group)[] = [];
    do {
      const x = one(), last = list.at(-1);
      // What `line` adds goes with the line before it.
      if (!('list' in x) && x.how === 'not_blank' && last && !('list' in last) && last.of === x.of && guarded(last.how, last.value)) continue; list.push(x);
    } while (is('and'));
    return list.length === 1 ? list[0]! : { all: true, list };
  };
  const either = (): Group => { const list = [both()]; while (is('or')) list.push(both()); const [x] = list; return list.length > 1 ? { all: false, list } : 'list' in x! ? x : { all: true, list }; };
  try { const g = either(); return i === all.length ? g : null; } catch (e) { if (e === 0) return null; throw e; }
}
