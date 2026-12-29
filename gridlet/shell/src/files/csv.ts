import type { Book, Cell, Column, Content, Sheet, Style, Value } from '../c1';
import { isCell } from '../excel/formula';
import { words } from './words';

/** How a text file is written. */
export interface Csv { separator: ',' | ';' | '\t' | '|'; decimal: '.' | ','; /** For dates with the year last. */ dates: 'dmy' | 'mdy'; /** The first row has the names of the columns. */ names: boolean }
export interface Found { csv: Csv; /** Something in the file that can be read two ways, with nothing to tell which. */ unsure: { date?: string; number?: string }; /** There are dates that `dates` decides about. */ dated: boolean }
export class Bad extends Error {}

const ROWS = 1048576, COLS = 16384, CELLS = 3e6, SAMPLE = 2e5, LOOKED = 5000;
const SEPARATORS = ['\t', ';', ',', '|'] as const;

export function decode(bytes: Uint8Array): string {
  const [a, b] = bytes, as = (label: string, fatal = false) => new TextDecoder(label, { fatal }).decode(bytes);
  if (a === 0xff && b === 0xfe) return as('utf-16le'); if (a === 0xfe && b === 0xff) return as('utf-16be');
  // Older programs write the alphabet of Western Europe, one byte a letter, which is hardly ever right UTF-8 by chance.
  try { return as('utf-8', true); } catch { return as('windows-1252'); }
}

/** The rows of a file, with quotes taken off. */
export function* split(text: string, separator: string): Generator<string[]> {
  let i = 0, row: string[] = []; const n = text.length;
  while (i < n) {
    let v = '', end = -1;
    if (text[i] === '"') for (let from = i + 1; ;) {
      const q = text.indexOf('"', from); if (q < 0) { v = ''; break; } // never closed, so it is only a letter
      if (text[q + 1] === '"') { v += text.slice(from, q + 1); from = q + 2; } else { v += text.slice(from, q); end = q + 1; break; }
    }
    const from = end < 0 ? i : end; let j = from, c = '';
    while (j < n && (c = text[j]!) !== separator && c !== '\n' && c !== '\r') j++;
    row.push(end < 0 ? text.slice(from, j) : v + text.slice(from, j));
    if (j >= n) { i = n; break; }
    if (c === separator) { i = j + 1; if (i >= n) row.push(''); continue; }
    i = c === '\r' && text[j + 1] === '\n' ? j + 2 : j + 1; yield row; row = [];
  }
  if (row.length) yield row;
}
/** Some programs begin with a line that names the separator. */
const told = (text: string) => { const m = /^sep=([,;\t|])\r?\n/i.exec(text); return m ? { separator: m[1] as Csv['separator'], from: m[0].length } : { from: 0 }; };
export const clean = (text: string) => text.replace(/^\ufeff/, '');
function first(text: string, separator: string, most: number) {
  const out: string[][] = [], from = told(text).from, part = text.slice(from, from + SAMPLE), cut = part.length === SAMPLE && from + SAMPLE < text.length;
  for (const r of split(part, separator)) { out.push(r); if (out.length > most) return out.slice(0, most); }
  if (cut && out.length > 1) out.pop(); // it was cut in the middle
  return out;
}

const MONEY = '[$€£¥]';
const DAY = /^(\d{1,4})([-/.])(\d{1,2})\2(\d{1,4})(?:[T ](\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d+)?)?(?: ?([ap])m)?)?$/i, TIME = /^(\d{1,2}):(\d\d)(?::(\d\d))?(?: ?([ap])m)?$/i;
const day = (y: number, m: number, d: number) => { const t = new Date(0); t.setUTCFullYear(y, m - 1, d); return y >= 1 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.getTime() / 864e5 + 25569 : null; };
const clock = (h?: string, m?: string, s = '0', half?: string) => {
  if (h === undefined) return 0;
  let hour = +h; if (half) { if (hour < 1 || hour > 12) return null; hour = hour % 12 + (/p/i.test(half) ? 12 : 0); }
  return hour < 24 && +m! < 60 && +s < 60 ? (hour * 3600 + +m! * 60 + +s) / 86400 : null;
};

/** What the text of a cell means. More careful than typing: codes, telephone numbers and versions stay as they are. */
export function reader({ decimal, dates }: Pick<Csv, 'decimal' | 'dates'>) {
  const mark = decimal === '.' ? '\\.' : ',', groups = decimal === '.' ? '[,\\u00a0\\u202f]' : '[.\\u00a0\\u202f ]';
  const NUMBER = new RegExp(`^(-?)(${MONEY}?) ?(-?)(\\d{1,3}(?:${groups}\\d{3})+|\\d*)(?:${mark}(\\d+))?(e[+-]?\\d+)?(?:[ \\u00a0]?(%|${MONEY}))?$`, 'i');
  const date = (s: string): number | null => {
    const t = TIME.exec(s); if (t) return clock(t[1], t[2], t[3], t[4]);
    const m = DAY.exec(s); if (!m) return null;
    const [, a, sep, b, c, h, min, sec, half] = m as unknown as string[], time = clock(h, min, sec, half); if (time === null) return null;
    let on: number | null = null;
    if (a!.length === 4) on = c!.length < 3 ? day(+a!, +b!, +c!) : null;
    // `1.2.03` may be a version and `12-01-03` a code, so a short year counts only where it is usual.
    else if (a!.length < 3 && (c!.length === 4 || c!.length === 2 && (sep === '/' || sep === '.' && decimal === ','))) {
      const y = c!.length === 4 ? +c! : +c! + (+c! < 30 ? 2000 : 1900); on = dates === 'dmy' ? day(y, +b!, +a!) : day(y, +a!, +b!);
    }
    return on === null ? null : on + time;
  };
  return (text: string): { content: Content; format?: string; places?: number } => {
    const s = text.trim(), as = (content: Content) => ({ content }); if (!s) return as({ t: 'blank' });
    const c = s.charCodeAt(0);
    if (c === 61) { const m = /^="((?:[^"]|"")*)"$/.exec(s); return as({ t: 'text', v: m ? m[1]!.replace(/""/g, '"') : text }); } // Excel's way to keep `="007"` as text
    if (c === 39 && /^'[=+\-@\t\r]/.test(s)) return as({ t: 'text', v: text.replace('\'', '') }); // put there to keep it from being a formula
    if (c > 57 && c < 127) { const b = /^(true|false)$/i.exec(s); return as(b ? { t: 'bool', v: b[1]!.length === 4 } : { t: 'text', v: text }); }
    const m = s.length < 400 ? NUMBER.exec(s) : null;
    if (m) {
      const [, minus, money, minus2, whole = '', part, power, after] = m, plain = whole.replace(/\D/g, ''), grouped = plain.length < whole.length;
      const fine = (plain || part) && !(minus && minus2) && !(money && after) && !(minus2 && !money)
        && !/^0\d/.test(plain) && !(grouped && plain[0] === '0') && !(part === undefined && plain.length > 15) && !(power && part === undefined && !/[+-]/.test(power)) && !(whole.includes(' ') && part === undefined)
        && !(grouped && new Set(whole.replace(/\d/g, '')).size > 1);
      if (fine) {
        const v = Number(`${plain || 0}.${part ?? 0}${after === '%' ? `e${+(power?.slice(1) ?? 0) - 2}` : power ?? ''}`), places = part?.length ?? 0;
        if (Number.isFinite(v)) {
          const zeros = places ? '.' + '0'.repeat(Math.min(places, 9)) : '', signed = v && (minus || minus2) ? -v : v;
          const format = after === '%' ? `0${zeros}%` : money ? `${money}#,##0${zeros}` : after ? `#,##0${zeros} ${after}` : undefined;
          return { content: { t: 'number', v: signed }, ...(format ? { format } : power ? {} : { places }) };
        }
      }
    }
    const on = c <= 57 ? date(s) : null; return as(on === null ? { t: 'text', v: text } : { t: 'date', v: on });
  };
}

/** Finds out how a file is written, from its first rows. What is `given` is taken as it is. */
export function detect(text: string, region: string, given: Partial<Csv> = {}): Found {
  let separator = given.separator ?? told(text).separator;
  if (!separator) {
    let best = 0;
    for (const s of SEPARATORS) {
      const sizes = new Map<number, number>(); let all = 0;
      for (const { length } of first(text, s, 200)) { all++; if (length > 1) sizes.set(length, (sizes.get(length) ?? 0) + 1); }
      const same = Math.max(0, ...sizes.values()) / (all || 1); if (same > best + (best >= .9 ? 1 : .1)) { best = same; separator = s; }
    }
    separator ??= ',';
  }
  const rows = first(text, separator, LOOKED), local = new Intl.NumberFormat(region).format(1.5)[1] === ',' ? ',' : '.';
  let comma = 0, point = 0, number: string | undefined, dayFirst = 0, monthFirst = 0, date: string | undefined, dated = false;
  for (const r of rows) for (const raw of r) {
    if (raw.length < 3 || raw.length > 40) continue;
    const s = raw.trim().replace(/^-?[$€£¥]? ?-?|[ \u00a0]?[%$€£¥]$/g, ''), c = s.charCodeAt(0); if ((c < 48 || c > 57) && c !== 44 && c !== 46) continue;
    let m = /^\d*(?:([.,\u00a0\u202f ])\d{3})*([.,])(\d+)$/.exec(s);
    if (m) {
      const marks = s.replace(/\d/g, ''), last = m[2]!, twoKinds = new Set(marks).size > 1;
      if (marks.length === 1 && m[3]!.length === 3 && /^[1-9]\d{0,2}[.,]/.test(s)) number ??= raw.trim();
      else { const isMark = twoKinds || marks.length === 1; if ((last === ',') === isMark) comma++; else point++; }
    } else if ((m = DAY.exec(s)) && m[1]!.length < 3 && m[4]!.length > 1) { dated = true; if (+m[1]! > 12) dayFirst++; else if (+m[3]! > 12) monthFirst++; else if (m[1] !== m[3]) date ??= s.split(/[T ]/)[0]; }
  }
  const csv: Csv = {
    separator, decimal: given.decimal ?? (comma > point ? ',' : point > comma ? '.' : separator === ',' ? '.' : local),
    dates: given.dates ?? (dayFirst > monthFirst ? 'dmy' : monthFirst > dayFirst ? 'mdy' : region === 'en-US' ? 'mdy' : 'dmy'), names: false,
  };
  csv.names = given.names ?? named(rows, reader(csv));
  return { csv, dated, unsure: { ...(date && dayFirst === monthFirst && !given.dates ? { date } : {}), ...(number && comma === point && !given.decimal ? { number } : {}) } };
}
/** Whether the first row looks like names: all different, all text, and not found again below themselves. */
function named([head, ...rest]: string[][], read: ReturnType<typeof reader>): boolean {
  if (!head || !rest.length) return false;
  const names = head.map(h => h.trim().toLowerCase()); while (names.length && !names.at(-1)) names.pop();
  if (!names.length || names.some(n => !n || n.length > 60) || new Set(names).size < names.length || head.some(h => h.trim() && read(h).content.t !== 'text')) return false;
  if (rest.some(r => names.some((n, c) => r[c]?.trim().toLowerCase() === n))) return false;
  return names.length > 1 || rest.some(r => !/text|blank/.test(read(r[0] ?? '').content.t));
}

const RESERVED = /^(and|or|not|is|if|then|else|otherwise|yes|no|true|false|blank|contains)$/i, COL = /^\$?[a-z]{1,3}$/i, ROW = /^\$?[1-9]\d*$/;
/** The rules of C1 section 7. A little too strict is fine, because then the row stays a row. */
export function goodName(n: string) {
  const [a, b, more] = n.split(':');
  return n.length > 0 && [...n].length <= 100 && !/[[\]"!'\r\n\u2028\u2029]/.test(n) && n.trim() === n && !/^\p{N}/u.test(n) && !/^\s|\s$|^\ufeff|\ufeff$|^\u0085|\u0085$/u.test(n) && !RESERVED.test(n) && !isCell(n) && !(b !== undefined && more === undefined && (COL.test(a!) && COL.test(b) || ROW.test(a!) && ROW.test(b)));
}
const tidy = (n: string) => n.replace(/[[\]"!'\s]+/g, ' ').trim();
/** Names for the columns, or null if some can't be one. */
function columnNames(head: string[]): (string | undefined)[] | null {
  const taken = new Set<string>(), out: (string | undefined)[] = [];
  for (const h of head) {
    const base = tidy(h); if (!base) { out.push(undefined); continue; }
    let n = base; for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base} (${i})`;
    if (!goodName(n)) return null; taken.add(n.toLowerCase()); out.push(n);
  }
  return out;
}
export const sheetName = (file: string) => tidy(file.replace(/\.(csv|tsv|txt|tab)$/i, '').replace(/[\\/:]/g, ' ')).slice(0, 100).trim() || 'Sheet1';

const breath = () => new Promise<void>(r => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); r(); }; port2.postMessage(0); });
export interface Table { names: (string | undefined)[]; rows: ReturnType<ReturnType<typeof reader>>[][] }
/** The first rows as they will be. */
export function peek(text: string, csv: Csv, most: number): Table {
  const read = reader(csv), rows = first(text, csv.separator, most + 1), names = csv.names ? rows.shift() ?? [] : [];
  return { names: columnNames(names) ?? names, rows: rows.slice(0, most).map(r => r.map(read)) };
}
/** The whole file as a book of one sheet. Lets the page breathe now and then. */
export async function toBook(text: string, csv: Csv, region: string, name = ''): Promise<{ book: Book; rows: number; cols: number; formulas: number; headingRow: boolean }> {
  const read = reader(csv), cells: Cell[] = [], places: number[] = [], body = text.slice(told(text).from); let row = 0, last = -1, cols = 0, formulas = 0, names: (string | undefined)[] | null = null, first = csv.names, seen = 0;
  for (const r of split(body, csv.separator)) {
    if (first) { first = false; names = columnNames(r); if (names) { cols = names.findLastIndex(n => n) + 1; continue; } }
    if (row >= ROWS || r.length > COLS && r.findLastIndex(v => v) >= COLS) throw new Bad(words.tooBig);
    for (let col = 0; col < r.length; col++) {
      const v = r[col]!; if (!v) continue;
      const { content, format, places: p } = read(v); if (content.t === 'blank') continue;
      if (content.t === 'text' && content.v[0] === '=' && v.trim()[0] === '=') formulas++;
      // One way for the whole column, if all its numbers are written with as many decimals.
      if (content.t === 'number' && !(row === 0 && csv.names)) places[col] = p === undefined || places[col] !== undefined && places[col] !== p ? -1 : p;
      cells.push({ row, col, content, ...(format ? { style: { format } } : {}) }); last = row; if (col >= cols) cols = col + 1;
    }
    row++;
    if (cells.length > CELLS) throw new Bad(words.tooBig);
    if (++seen % 20000 === 0) await breath();
  }
  if (last < 0 && !names?.some(n => n)) throw new Bad(words.nothing);
  const columns: Column[] = [];
  for (let id = 0; id < cols; id++) {
    const n = names?.[id], p = places[id] ?? 0, style: Style | undefined = p > 0 && p < 5 ? { format: '0.' + '0'.repeat(p) } : undefined;
    if (n || style) columns.push({ id, ...(n ? { name: n } : {}), ...(style ? { style } : {}) });
  }
  const headingRow = csv.names && !names, title = sheetName(name);
  const sheet: Sheet = { id: 's1', name: title, rowOrder: [{ from: 0, count: ROWS }], colOrder: [{ from: 0, count: COLS }], nextRow: ROWS, nextCol: COLS, headings: headingRow ? 1 : 0, frozenRows: 0, frozenCols: 0, columns, rows: [], hidden: [], cells, whens: [], buttons: [] };
  return { book: { gridlet: '0.1', name: name ? title : '', region, sheets: [sheet], names: [], looks: [], scripts: [] }, rows: last + 1 - +headingRow, cols, formulas, headingRow };
}

// ---- writing

const two = (n: number) => String(n).padStart(2, '0');
export function dateText(v: number) {
  const d = new Date(Math.round((v - 25569) * 86400) * 1000); if (Number.isNaN(d.getTime())) return String(v);
  const s = d.getUTCSeconds(), time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${s ? ':' + two(s) : ''}`; if (v >= 0 && v < 1) return time;
  const on = `${String(d.getUTCFullYear()).padStart(4, '0')}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`; return time === '00:00' ? on : `${on} ${time}`;
}
const PROBLEMS: Record<string, string> = { div0: '#DIV/0!', name: '#NAME?', function: '#NAME?', gone: '#REF!', none: '#N/A', number: '#NUM!', stale: '#N/A' };
const written = (v: Value): string => {
  switch (v.t) {
    case 'blank': case 'waiting': return '';
    case 'number': return String(v.v);
    case 'text': return v.v;
    case 'bool': return v.v ? 'TRUE' : 'FALSE';
    case 'date': return dateText(v.v);
    case 'problem': return PROBLEMS[v.code] ?? '#VALUE!';
    case 'list': return v.v.map(written).join(', ');
  }
};
/** Rows as CSV that reads the same anywhere: `,` between, `.` for decimals, dates as 2026-04-03. `risky` counts texts that another spreadsheet may run. */
export function write(names: string[] | null, rows: Value[][], safe = false): { text: string; risky: number } {
  let risky = 0;
  const field = (s: string, isText: boolean) => {
    if (isText && /^[=+\-@\t\r]/.test(s)) { risky++; if (safe) s = '\'' + s; }
    return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const line = (cells: string[]) => cells.length === 1 && !cells[0] ? '""' : cells.join(','), out = names ? [line(names.map(n => field(n, true)))] : [];
  for (const r of rows) out.push(line(r.map(v => field(written(v), v.t === 'text' || v.t === 'list'))));
  const text = out.map(l => l + '\r\n').join('');
  return { text: /[^\x00-\x7f]/.test(text) ? '\ufeff' + text : text, risky }; // without the mark, Excel reads other letters wrongly
}
