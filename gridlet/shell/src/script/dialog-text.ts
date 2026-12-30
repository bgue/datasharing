/*
 * A dialog as text in a script, and as something to click together. What the builder can't show stays exactly as it was
 * written, so that a script can go back and forth between the two.
 */
export type Kind = 'text' | 'long' | 'number' | 'date' | 'yesno' | 'one' | 'several';
export interface Asked { is: 'field'; name: string; label: string; kind: Kind; needed: boolean; /** For `one` and `several`. */ from: From; /** Options that the builder doesn't show, such as `when`. */ rest: string }
export type From = { is: 'list'; all: string[] } | { is: 'column'; sheet: string; column: string } | { is: 'other'; text: string };
export type Item = Asked | { is: 'says'; text: string } | { is: 'other'; text: string }
  /** Nothing to show: an empty line, a comment, the buttons. */
  | { is: 'hidden'; text: string };
/** `was` and `as`: how the lines stood in the script, and how the builder would write the same. */
interface Kept { was: string; as: string }
export type Line = Item & { kept?: Kept };
/** What happens with the answers: a new row, or thanks. */
export interface Then { button: string; press: string; row: { sheet: string; put: { column: string; field: string }[] } | null }
export interface Draft {
  name: string; title: string | null; lines: Line[]; /** The first and last line, as they are written. */ ends?: [string, string];
  /** Missing if the script does something of its own with the answers. */
  then?: Then;
}

const RESERVED = /^(and|or|not|is|if|then|else|otherwise|yes|no|true|false|blank|contains)$/i;
export const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;
/** A name as scripts write it: in brackets if it is more than a word, looks like a cell or means something else. */
export const named = (n: string) => /^\p{L}[\p{L}\p{N}_]*$/u.test(n) && !RESERVED.test(n) && !/^[a-z]{1,3}\d+$/i.test(n) ? n : `[${n}]`;
const isNumber = (s: string) => /^-?\d{1,15}(\.\d+)?$/.test(s);

// ---- writing

function field(f: Asked) {
  const { from } = f, chosen = f.kind === 'one' || f.kind === 'several';
  const source = from.is === 'list' ? `list(${from.all.map(s => isNumber(s) ? s : quote(s)).join(', ')})` : from.is === 'column' ? `${named(from.sheet)}.${named(from.column)}` : from.text;
  return ['field', named(f.name), quote(f.label), ...chosen ? ['from', source, ...f.kind === 'several' ? ['as several'] : []] : f.kind === 'text' ? [] : ['as', { long: 'long text', number: 'number', date: 'date', yesno: 'yes no' }[f.kind as 'long']], ...f.needed ? ['needed'] : [], ...f.rest ? [f.rest] : []].join(' ');
}
export const line = (l: Item) => l.is === 'field' ? `  ${field(l)}` : l.is === 'says' ? `  text ${quote(l.text)}` : l.text;
function block(d: Draft) {
  const [head, end] = d.ends ?? [`dialog [${d.name}]`, 'end'];
  return [head, ...d.title === null ? [] : [`  title ${quote(d.title)}`], ...d.lines.map(l => { const now = line(l); return l.kept?.as === now ? l.kept.was : now; }), end].join('\n');
}
function handler(d: Draft, t: Then) {
  const several = (f: string) => d.lines.some(l => l.is === 'field' && l.name === f && l.kind === 'several');
  const put = t.row?.put.map(p => `${named(p.column)}: ${several(p.field) ? `join(answer.${named(p.field)}, ", ")` : `answer.${named(p.field)}`}`);
  return [`on click of [${t.button}]`, `  open [${d.name}] into answer`, `  if answer.button is ${quote(t.press)} then`,
    ...put?.length ? [`    insert row in ${named(t.row!.sheet)} with ${put.join(', ')}`, '    tell "Added." quietly'] : ['    tell "Thank you." quietly'], '  end', 'end'].join('\n');
}
/** The whole script, or `source` with the dialog that begins on line `at` changed. */
export function write(d: Draft, source?: string, at = 0): string {
  if (source === undefined) return `${block(d)}\n\n${handler(d, d.then!)}\n`;
  const found = find(source, at)!, lines = source.split('\n');
  const after = lines.slice(found.end + 1).map(l => '\n' + l).join('');
  return [...lines.slice(0, found.start), block(d)].join('\n') + (d.then && found.then ? after.replace(found.then, () => handler(d, d.then!)) : after);
}

// ---- reading

/** The pieces of a line, each with the space before it: texts, bracketed names, whole (…) groups, words and marks. */
function pieces(s: string): string[] | null {
  const out: string[] = []; let depth = 0;
  for (const [p] of s.matchAll(/\s*(?:"(?:[^"]|"")*"|\[[^\]]*\]|[\p{L}\p{N}_.]+|[^])/gu)) {
    const t = p.trim();
    if (!depth && t === '#') return out; // the rest is a comment
    if (/^["\[]$/.test(t)) return null; // never closed
    if (depth) out[out.length - 1] += p; else if (p.trim()) out.push(p);
    if (t === '(') depth++; else if (t === ')' && --depth < 0) return null;
  }
  return depth ? null : out;
}
const literal = (s = '') => { const m = /^"((?:[^"]|"")*)"$/.exec(s.trim()); return m ? m[1]!.replaceAll('""', '"') : null; };
const nameIn = (s = '') => { const t = s.trim(); return t[0] === '[' ? t.slice(1, -1) : /^\p{L}[\p{L}\p{N}_]*$/u.test(t) ? t : null; };
/** The words that begin an option of a field. */
const OPTION = /^(as|from|start|needed|when)$/i;

function readFrom(text: string): From {
  const list = /^list\s*\(([^]*)\)$/i.exec(text), other: From = { is: 'other', text };
  if (list) {
    const parts = pieces(list[1]!); if (!parts) return other;
    const all: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const t = parts[i]!.trim(), sign = t === '-' ? '-' + (parts[++i] ?? '').trim() : t, v = literal(t) ?? (isNumber(sign) ? sign : null);
      // A text that looks like a number would come back as one.
      if (v === null || literal(t) !== null && isNumber(v) || (parts[++i] ?? ',').trim() !== ',') return other;
      all.push(v);
    }
    return { is: 'list', all };
  }
  const m = /^(\[[^\]]+\]|[\p{L}\p{N}_]+)\.(\[[^\]]+\]|[\p{L}\p{N}_]+)$/u.exec(text), sheet = nameIn(m?.[1]), column = nameIn(m?.[2]);
  return sheet && column ? { is: 'column', sheet, column } : other;
}
function readField(p: string[]): Asked | null {
  const name = nameIn(p[1]), label = literal(p[2]);
  if (!name || label === null || p[3] && !OPTION.test(p[3].trim())) return null;
  const f: Asked = { is: 'field', name, label, kind: 'text', needed: false, from: { is: 'list', all: [] }, rest: '' }, rest: string[] = [];
  let several = false, from: string | null = null, kind = '';
  for (let i = 3; i < p.length;) {
    let j = i + 1; while (j < p.length && !OPTION.test(p[j]!.trim())) j++;
    const word = p[i]!.trim().toLowerCase(), text = p.slice(i + 1, j).join('').trim();
    if (word === 'needed' && !text) f.needed = true;
    else if (word === 'as' && /^several$/i.test(text)) several = true;
    else if (word === 'as') kind = text.toLowerCase().replace(/\s+/g, ' ');
    else if (word === 'from') from = text;
    else rest.push(p.slice(i, j).join('').trim());
    i = j;
  }
  if (from !== null) { f.kind = several ? 'several' : 'one'; f.from = readFrom(from); if (kind) rest.unshift(`as ${kind}`); }
  else { const k = ({ '': 'text', text: 'text', 'long text': 'long', number: 'number', date: 'date', 'yes no': 'yesno' } as Record<string, Kind>)[kind]; if (!k || several) return null; f.kind = k; }
  f.rest = rest.join(' ');
  return f;
}
const first = (l: string) => (/^\s*(\p{L}+)/u.exec(l)?.[1] ?? '').toLowerCase();
/** The lines of the dialogs in a script. */
export const dialogsIn = (source: string) => source.split('\n').flatMap((l, i) => /^\s*dialog\s+(\[|\p{L})/iu.test(l) ? [i] : []);

interface Found { start: number; end: number; draft: Draft; /** The text of the handler that belongs to it, if the builder wrote it. */ then?: string }
/** The dialog that begins on this line, or null if the builder can't take it apart. */
export function find(source: string, start: number): Found | null {
  const all = source.split('\n'), name = nameIn(pieces(all[start] ?? '')?.slice(1).join(''));
  if (!name) return null;
  const d: Draft = { name, title: null, lines: [] };
  const add = (item: Item, was: string) => { d.lines.push({ ...item, kept: { was, as: line(item) } }); };
  let end = start + 1;
  for (; ; end++) {
    const l = all[end]; if (l === undefined) return null;
    const word = first(l), p = pieces(l);
    if (word === 'end') break;
    if (!p) return null;
    if (!p.length || word === 'buttons') { add({ is: 'hidden', text: l }, l); continue; }
    if (word === 'on') { // up to its own `end`
      const from = end; let depth = 1;
      while (depth) {
        const next = all[++end]; if (next === undefined) return null;
        const w = first(next); if (w === 'end') depth--; else if (/^(if|repeat|try)$/.test(w)) depth++; else if (/^(on|to|dialog)$/.test(w)) return null;
      }
      const text = all.slice(from, end + 1).join('\n'); add({ is: 'other', text }, text); continue;
    }
    if (word === 'title' && d.title === null && !d.lines.length && p.length === 2 && literal(p[1]) !== null && !/#/.test(l)) { d.title = literal(p[1]); continue; }
    const f = word === 'field' ? readField(p) : null, says = word === 'text' && p.length === 2 ? literal(p[1]) : null;
    add(f ?? (says !== null ? { is: 'says', text: says } : { is: 'other', text: l }), l);
  }
  d.ends = [all[start]!, all[end]!];
  const out: Found = { start, end, draft: d }, then = thenIn(all.slice(end + 1).join('\n'), d);
  if (then) { out.then = then.text; d.then = then.then; }
  return out;
}
/** What the builder once wrote below a dialog, if nobody has changed it. */
function thenIn(text: string, d: Draft): { text: string; then: Then } | null {
  for (const m of text.matchAll(/^on click of \[([^\]\n]+)\]\n  open \[([^\]\n]+)\] into answer\n  if answer\.button is ("(?:[^"\n]|"")*") then\n(?:    insert row in (.+) with (.+)\n)?.*\n  end\nend$/gm)) {
    if (m[2] !== d.name) continue;
    const then: Then = { button: m[1]!, press: literal(m[3])!, row: null };
    if (m[4]) {
      const put = [...m[5]!.matchAll(/(\[[^\]]+\]|[\p{L}\p{N}_]+): (?:join\()?answer\.(\[[^\]]+\]|[\p{L}\p{N}_]+)/gu)].map(x => ({ column: nameIn(x[1])!, field: nameIn(x[2])! }));
      then.row = { sheet: nameIn(m[4]) ?? '', put };
    }
    if (handler(d, then) === m[0]) return { text: m[0], then };
  }
  return null;
}

/** A short name for a question's answer: its last real word, such as `name` for "What is your name?". */
export function shortName(label: string, taken: string[]): string {
  const has = new Set(['button', 'dialog', ...taken.map(t => t.toLowerCase())]), words = label.toLowerCase().match(/\p{L}+/gu) ?? [];
  const free = (w: string) => { let n = w; for (let i = 2; has.has(n); i++) n = `${w}_${i}`; return n; };
  return free(words.filter(w => w.length > 2 && !RESERVED.test(w) && !/^(the|you|your|this|that|what|have|does|would|like|for)$/.test(w)).at(-1) ?? 'answer');
}
