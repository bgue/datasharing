import type { Book, Cell, Column, Content, NamedRange, Range, Row, Sheet, Style } from '../c1';
import { cellAt, foreign, fromExcel, isCell, moved, shift, VOLATILE } from './formula';
import { looks } from './look';
import { words } from './words';
import { attr, cellText, on, plain, tags } from './xml';
import { Refused, Unzip } from './zip';

export type Known = number | string | boolean | { error: string } | null;
export interface Stuck { sheet: string; row: number; col: number; /** What Excel had. */ text: string; /** What stands there now. */ v: Content }
export interface Aside { name: string; at: string; sheet?: string }
export interface Opened { book: Book; /** What the file says each formula came to, by sheet and `row * 16384 + col`. */ answers: Map<number, { text: string; v: Known }>[]; today: boolean; changed: string[]; left: string[]; stuck: Stuck[]; /** Names that only Excel can use. */ names: Aside[]; blind: number; filled: number; formulas: number }

const CELLS = 3e6, COLS = 16384;
const NAME = /^(?!\p{N})(?!\s)[^[\]"!'\r\n\u2028\u2029]{1,100}(?<!\s)$/u, TAKEN = /^(and|or|not|is|if|then|else|otherwise|yes|no|true|false|blank|contains)$/i;
export const toContent = (v: Known): Content => v === null ? { t: 'blank' } : typeof v === 'number' ? { t: 'number', v } : typeof v === 'boolean' ? { t: 'bool', v } : { t: 'text', v: typeof v === 'string' ? v : v.error };

export async function read(bytes: Uint8Array, name: string, region: string): Promise<Opened> {
  const zip = new Unzip(bytes), changed: string[] = [], left: string[] = [];
  const links = async (of: string) => {
    const dir = of.includes('/') ? of.slice(0, of.lastIndexOf('/') + 1) : '', out = new Map<string, { type: string; path: string }>(), xml = await zip.text(`${dir}_rels/${of.slice(dir.length)}.rels`);
    if (xml) for (const t of tags(xml)) if (!t.end && t.name === 'Relationship' && attr(t, 'TargetMode') !== 'External') {
      const to = attr(t, 'Target') ?? '', path: string[] = []; for (const p of (to[0] === '/' ? to : dir + to).split('/')) if (p === '..') path.pop(); else if (p && p !== '.') path.push(p);
      out.set(attr(t, 'Id') ?? '', { type: (attr(t, 'Type') ?? '').split('/').at(-1)!, path: path.join('/') });
    }
    return out;
  };
  const main = [...(await links('')).values()].find(l => l.type === 'officeDocument')?.path ?? 'xl/workbook.xml', top = await zip.text(main); if (!top) throw new Refused(words.notExcel);
  const parts = await links(main), of = async (type: string) => { const l = [...parts.values()].find(l => l.type === type); return l ? zip.text(l.path) : null; };

  let since1904 = false, hiddenSheets = false; const wanted: { name: string; path: string }[] = [], defined: { name: string; at: string; sheet?: string; hidden: boolean }[] = [];
  for (const t of tags(top)) if (!t.end) {
    if (t.name === 'workbookPr') since1904 = on(t, 'date1904');
    else if (t.name === 'sheet') { const l = parts.get(attr(t, 'id') ?? ''); if (l?.type === 'worksheet') { wanted.push({ name: attr(t, 'name') ?? '', path: l.path }); if (attr(t, 'state')?.match(/idden/)) hiddenSheets = true; } }
    else if (t.name === 'definedName') defined.push({ name: attr(t, 'name') ?? '', at: plain(t.text), sheet: attr(t, 'localSheetId'), hidden: on(t, 'hidden') });
  }
  if (!wanted.length) throw new Refused(words.notExcel);

  const shared: string[] = [], strings = await of('sharedStrings');
  if (strings) { let now = '', quiet = false; for (const t of tags(strings)) if (t.name === 'si') { if (!t.end) now = ''; if (t.end || t.empty) shared.push(now); } else if (t.name === 'rPh') quiet = !t.end && !t.empty; else if (t.name === 't' && !t.end && !quiet) now += cellText(t.text); }
  const look = looks(await of('styles') ?? '<styleSheet/>', await of('theme'), region), day = (n: number) => since1904 ? n + 1462 : n >= 1 && n < 60 ? n + 1 : n;

  const book: Book = { gridlet: '0.1', name: name.replace(/\.xls[xm]$/i, '').slice(0, 100), region, sheets: [], names: [], looks: [], scripts: [] };
  const out: Opened = { book, answers: [], today: false, changed, left, stuck: [], names: [], blind: 0, filled: 0, formulas: 0 };
  const names: string[] = [], other = new Map<string, string>(), odd = new Set<string>(); let merged = 0, arrays = 0, hidden = false, rules = false, checks = false, styled = 0;
  for (const w of wanted) {
    let n = w.name.replace(/[[\]"!'\r\n]/g, ' ').trim().slice(0, 100) || 'Sheet'; const base = n; for (let i = 2; names.some(o => o.toLowerCase() === n.toLowerCase()); i++) n = `${base} ${i}`;
    names.push(n); if (n !== w.name) other.set(w.name.toLowerCase(), n), changed.push(words.renamed(w.name, n));
  }
  for (const [i, { path }] of wanted.entries()) {
    const xml = await zip.text(path); if (!xml) throw new Refused(words.damaged);
    const id = `s${i + 1}`, cells: Cell[] = [], columns = new Map<number, Column>(), rows: Row[] = [], answers = new Map<number, { text: string; v: Known }>(), masters = new Map<string, { text: string; row: number; col: number }>();
    const sheet: Sheet = { id, name: names[i]!, rowOrder: [{ from: 0, count: 1048576 }], colOrder: [{ from: 0, count: COLS }], nextRow: 1048576, nextCol: COLS, headings: 0, frozenRows: 0, frozenCols: 0, columns: [], rows, hidden: [], cells, whens: [], buttons: [] };
    book.sheets.push(sheet); out.answers.push(answers);
    // In Excel a cell's look is whole; in ours it is added to its column's. So a column's look counts only where its cells agree with it.
    const lines: { from: number; to: number; style: number }[] = [], uses: Map<number, number> = new Map(), low: { row: number; col: number; s: number }[] = [];
    let row = -1, col = -1, style = 0, type = 'n', value: string | null = null, words_ = '', formula: string | null = null, array = false, inside = '', filter = false;
    const finish = () => {
      if (row < 0 || col < 0 || row >= 1048576 || col >= COLS) return;
      const l = look.at(style); let v: Known = null;
      if (type === 'inlineStr') v = words_; else if (value !== null) {
        if (type === 's') v = shared[Number(value)] ?? ''; else if (type === 'str') v = cellText(value); else if (type === 'b') v = value.trim() === '1' || value.trim() === 'true'; else if (type === 'e') v = { error: plain(value.trim()) };
        else if (type === 'd') { const ms = Date.parse(value.trim().replace(/Z?$/, value.includes('T') ? 'Z' : '')); v = Number.isNaN(ms) ? value : ms / 864e5 + 25569; } else { const n = Number(value); v = value.trim() && Number.isFinite(n) ? n : null; }
      }
      const when = typeof v === 'number' && type !== 'd' && l.date ? day(v) : v, dated = typeof v === 'number' && (l.date || type === 'd');
      let content: Content | undefined = v === null ? undefined : dated ? { t: 'date', v: when as number } : toContent(v), s: Style = l.style;
      if (formula !== null) {
        const text = moved(fromExcel(formula), other);
        out.formulas++;
        if (VOLATILE.test(text)) out.today = true;
        if (text.length > 8192 || foreign(text)) { if (content) out.stuck.push({ sheet: id, row, col, text, v: content }); else { out.blind++; content = { t: 'text', v: '=' + text }; out.stuck.push({ sheet: id, row, col, text, v: content }); } }
        else { content = { t: 'formula', src: { text, dialect: 'excel' } }; answers.set(row * COLS + col, { text, v: dated ? when : v }); if (l.date && l.short && !s.format) s = { ...s, format: look.short }; }
      } else if (array) arrays++;
      if (content?.t === 'text' && content.v === '') content = undefined;
      if (l.odd && content && content.t !== 'text') odd.add(l.odd);
      if (content) out.filled++;
      const some = Object.keys(s).length > 0; if (some && !content && ++styled > 200000) return;
      if (cells.length >= CELLS) throw new Refused(words.tooBig);
      if (content || some) cells.push({ row, col, ...(content ? { content } : {}), ...(some ? { style: s } : {}) });
      uses.set(col, uses.has(col) && uses.get(col) !== style ? -1 : style); if (content && !some) low.push({ row, col, s: style });
    };
    const arrayed: { a: { row: number; col: number }; b: { row: number; col: number } }[] = [];
    for (const t of tags(xml)) {
      const n = t.name;
      if (n === 'c') {
        if (!t.end) { const r = attr(t, 'r'), p = r ? cellAt(r) : null; if (p) { row = p.row; col = p.col; } else col++; style = Number(attr(t, 's') ?? 0); type = attr(t, 't') ?? 'n'; value = formula = null; words_ = ''; array = arrayed.length > 0 && arrayed.some(({ a, b }) => row >= a.row && row <= b.row && col >= a.col && col <= b.col); }
        if (t.end || t.empty) finish();
      } else if (t.end) { if (n === inside) inside = ''; }
      else if (n === 'v') value = t.text;
      else if (n === 't') { if (!inside) words_ += cellText(t.text); }
      else if (n === 'f') {
        const kind = attr(t, 't'), text = plain(t.text), si = attr(t, 'si') ?? '', ref = attr(t, 'ref')?.split(':').map(cellAt);
        if (kind === 'shared') { if (text) { masters.set(si, { text, row, col }); formula = text; } else { const m = masters.get(si); if (m) formula = shift(m.text, row - m.row, col - m.col); } }
        else if (kind === 'array') { if (ref?.[1] && ref[0] && (ref[0].row !== ref[1].row || ref[0].col !== ref[1].col)) { arrayed.push({ a: ref[0], b: ref[1] }); array = true; } else formula = text || null; }
        else if (kind === 'dataTable') array = true; else formula = text || null;
      } else if (n === 'row') {
        const r = attr(t, 'r'); row = r ? Number(r) - 1 : row + 1; col = -1;
        const ht = on(t, 'customHeight') ? Number(attr(t, 'ht')) : 0; if (on(t, 'hidden')) hidden = true;
        if (ht > 0 && row >= 0 && row < 1048576) rows.push({ id: row, px: Math.max(4, Math.min(2000, Math.round(ht / .75))) });
      } else if (n === 'col') {
        const from = Number(attr(t, 'min')) - 1, to = Math.min(COLS, Number(attr(t, 'max'))) - 1, width = Number(attr(t, 'width') ?? 0); if (on(t, 'hidden')) hidden = true;
        // A width for hundreds of columns is one for the empty part of the sheet.
        if (from >= 0 && to - from < 500) { lines.push({ from, to, style: Number(attr(t, 'style') ?? 0) }); for (let c = from; c <= to; c++) if (width && !on(t, 'hidden')) columns.set(c, { id: c, px: Math.max(4, Math.min(2000, Math.round(width * 7))) }); }
      } else if (n === 'pane') { if (/^frozen/.test(attr(t, 'state') ?? '')) { sheet.frozenRows = Math.min(100, Math.floor(Number(attr(t, 'ySplit') ?? 0))); sheet.frozenCols = Math.min(100, Math.floor(Number(attr(t, 'xSplit') ?? 0))); } }
      else if (n === 'mergeCell') merged++; else if (n === 'conditionalFormatting') rules = true; else if (n === 'dataValidation') checks = true;
      else if (n === 'autoFilter') filter = /^\$?[A-Z]+\$?1:/i.test(attr(t, 'ref') ?? ''); else if (n === 'rPh' && !t.empty) inside = n;
    }
    for (const { from, to, style: s } of lines) { const l = look.at(s).style; if (Object.keys(l).length) for (let c = from; c <= to; c++) if (!uses.has(c) || uses.get(c) === s) columns.set(c, { ...columns.get(c) ?? { id: c }, style: l }); }
    if (sheet.frozenRows === 1 || filter && !sheet.frozenRows) sheet.headings = 1;
    let ordered = true; for (let c = 1; c < cells.length && ordered; c++) ordered = cells[c - 1]!.row < cells[c]!.row || cells[c - 1]!.row === cells[c]!.row && cells[c - 1]!.col < cells[c]!.col;
    if (!ordered) { const one = new Map(cells.map(c => [c.row * COLS + c.col, c])); cells.length = 0; for (const k of [...one.keys()].sort((a, b) => a - b)) cells.push(one.get(k)!); }
    const tall = new Map(rows.map(r => [r.id, r])); rows.length = 0; rows.push(...[...tall.values()].sort((a, b) => a.id - b.id));
    sheet.columns = [...columns.values()].sort((a, b) => a.id - b.id);
  }

  let lost = 0; const taken = new Set(names.map(n => n.toLowerCase()));
  for (const d of defined) {
    if (d.hidden || /^_xlnm\./i.test(d.name)) continue;
    const at = place(d.at, wanted.map(w => w.name)), low = d.name.toLowerCase();
    if (!at || d.sheet !== undefined || !NAME.test(d.name) || /[.\\?]/.test(d.name) || TAKEN.test(d.name) || isCell(d.name) || taken.has(low)) { lost++; out.names.push({ name: d.name, at: moved(d.at, other), ...(d.sheet === undefined ? {} : { sheet: d.sheet }) }); continue; }
    taken.add(low); book.names.push({ name: d.name, at } satisfies NamedRange);
  }
  book.names.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);

  if (hidden) changed.push(words.hiddenRows); if (hiddenSheets) changed.push(words.hiddenSheets); if (merged) changed.push(words.merged(merged)); if (arrays) changed.push(words.arrays(arrays)); if (odd.size) changed.push(words.formats(odd.size));
  if (lost) left.push(words.names(lost));
  const files = zip.names(), has = (r: RegExp) => files.some(f => r.test(f)), l = words.left;
  for (const [what, is] of [[l.charts, has(/^xl\/(charts|media|drawings\/drawing)/)], [l.pivots, has(/^xl\/pivottables/)], [l.macros, has(/vbaproject\.bin$/)], [l.rules, rules], [l.checks, checks], [l.notes, has(/^xl\/(comments|threadedcomments)/)]] as const) if (is) left.push(words.leftOut(what));
  return out;
}

function place(text: string, sheets: string[]): Range | null {
  const m = /^=?(?:'((?:[^']|'')+)'|([^'!]+))!([^!]+)$/.exec(text); if (!m) return null;
  const name = (m[1]?.replace(/''/g, '\'') ?? m[2]!).toLowerCase(), i = sheets.findIndex(s => s.toLowerCase() === name), sheet = `s${i + 1}`; if (i < 0) return null;
  const ends = m[3]!.split(':'), a = cellAt(ends[0]!), b = cellAt(ends[1] ?? ends[0]!); if (ends.length > 2) return null;
  if (a && b) return { sheet, row: Math.min(a.row, b.row), col: Math.min(a.col, b.col), rows: Math.abs(a.row - b.row) + 1, cols: Math.abs(a.col - b.col) + 1 };
  const [x, y] = [cellAt(ends[0]! + '1'), cellAt((ends[1] ?? '') + '1')];
  return x && y && !/\d/.test(m[3]!) ? { sheet, row: 0, col: Math.min(x.col, y.col), rows: null, cols: Math.abs(x.col - y.col) + 1 } : null;
}
