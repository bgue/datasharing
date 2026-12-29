import { COLS, ROWS, letters } from '../bridge/places';

/** `NAME` to what it takes, from contracts/c4-functions.json. build.mjs puts it in. */
declare const FUNCTIONS: Record<string, string>;

const colOf = (s: string) => { const n = /^[A-Z]{1,3}$/i.test(s) ? [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) : 0; return n && n <= COLS ? n - 1 : -1; };
const rowOf = (s: string) => /^[1-9]\d{0,6}$/.test(s) && +s <= ROWS ? +s - 1 : -1;
export interface CellAt { row: number; col: number; fr: boolean; fc: boolean }
export function cellAt(s: string): CellAt | null {
  const m = /^(\$?)([A-Z]{1,3})(\$?)(\d+)$/i.exec(s), col = m ? colOf(m[2]!) : -1, row = m ? rowOf(m[4]!) : -1;
  return m && col >= 0 && row >= 0 ? { row, col, fc: !!m[1], fr: !!m[3] } : null;
}
export const isCell = (s: string) => !!cellAt(s);
const show = (c: CellAt) => (c.fc ? '$' : '') + letters(c.col) + (c.fr ? '$' : '') + (c.row + 1);

/** The formula as it reads `down` rows lower and `right` columns further, `$` parts staying. */
export function shift(text: string, down: number, right: number): string {
  return text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'!?|\[[^\]]*\]|[$\w.\\\u00a1-\uffff]+(?::[$\w.]+)?/g, (word, at: number) => {
    if (/^["'[]/.test(word)) return word;
    const after = text[at + word.length], parts = word.split(':'), end = (i: number) => i === parts.length - 1 && (after === '(' || after === '!');
    const line = (s: string, of: (s: string) => number, by: number, write: (n: number) => string) => { if (s[0] === '$') return s; const n = of(s) + by; return n < 0 ? null : write(n); };
    if (parts.length === 2 && !end(1)) {
      const [a, b] = parts.map(p => p.replace('$', '')) as [string, string];
      for (const [of, by, write] of [[colOf, right, letters], [rowOf, down, (n: number) => String(n + 1)]] as const) if (of(a) >= 0 && of(b) >= 0) {
        const both = parts.map(p => line(p, of, by, write)); return both.includes(null) ? '#REF!' : both.join(':');
      }
    }
    return parts.map((p, i) => {
      const c = end(i) ? null : cellAt(p); if (!c) return p;
      if (!c.fr) c.row += down; if (!c.fc) c.col += right;
      return c.row < 0 || c.col < 0 || c.row >= ROWS || c.col >= COLS ? '#REF!' : show(c);
    }).join(':');
  });
}

/** Excel's own spelling to the plain one: `_xlfn.XLOOKUP` is XLOOKUP. */
export const fromExcel = (text: string) => text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|_xlfn\.(?:_xlws\.)?|_xlws\.|@(?=[\w'[(])/gi, w => /^["']/.test(w) ? w : '').replace(/^\s*\+(?=.)/, '');
/** Whether it can't work here, seen without trying: a function we lack, or a way of writing we don't read. */
export function foreign(text: string): boolean {
  const bare = text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, m => m[0] === '\'' && m.includes('[') ? '[' : ' ');
  if (/[{}\[\]#]/.test(bare.replace(/#REF!/g, ''))) return true;
  for (const m of bare.matchAll(/([\w.\u00a1-\uffff]+)\s*\(/g)) if (!Object.hasOwn(FUNCTIONS, m[1]!.toUpperCase())) return true;
  return false;
}
/** Follows sheets that had to be given another name. */
export const moved = (text: string, names: Map<string, string>) => !names.size ? text : text.replace(/"(?:[^"]|"")*"|'((?:[^']|'')*)'(?=!)/g, (all, n?: string) => { const to = n && names.get(n.replace(/''/g, '\'').toLowerCase()); return to ? `'${to}'` : all; });
export const VOLATILE = /\b(NOW|TODAY|RAND|RANDBETWEEN)\s*\(/i;

// ---- from our language to Excel's

type Node =
  | { k: 'num' | 'str'; v: string } | { k: 'bool'; v: boolean } | { k: 'blank' | 'gone' }
  | { k: 'cell'; at: CellAt; on?: string } | { k: 'range'; a: CellAt; b: CellAt; on?: string } | { k: 'lines'; what: 'cols' | 'rows'; a: string; b: string; on?: string }
  | { k: 'name'; v: string; on?: string } | { k: 'call'; f: string; args: { how: string; x: Node | null }[] }
  | { k: 'un'; op: '-' | '%' | 'not'; x: Node } | { k: 'bin'; op: string; a: Node; b: Node } | { k: 'if'; x: Node[] };
class Cannot extends Error {}
const cannot = (): never => { throw new Cannot(); };

interface Token { k: 'str' | 'num' | 'word' | 'name' | 'sheet' | 'op'; v: string; /** There is a space before it. */ gap: boolean }
const LEX = /(\s*)(?:"((?:[^"]|"")*)"|“([^”]*)”|(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|(#REF!)|(\$?\p{L}[\p{L}\p{M}\d_]*(?:\$\d+)?|\$\d+)|\[([^\]]*)\]|'((?:[^']|'')*)'(?=!)|(<>|<=|>=|[-+*\/^&=<>%(),:.!]))/yiu;
function lex(text: string): Token[] {
  const out: Token[] = []; text = text.trimEnd(); LEX.lastIndex = 0;
  for (let at = 0; at < text.length;) {
    LEX.lastIndex = at; const m = LEX.exec(text); if (!m) return cannot(); at = LEX.lastIndex; const gap = !!m[1];
    const [k, v] = m[2] !== undefined ? ['str', m[2].replace(/""/g, '"')] : m[3] !== undefined ? ['str', m[3]] : m[4] ? ['num', m[4]] : m[5] ? ['op', m[5]] : m[6] ? ['word', m[6]] : m[7] !== undefined ? ['name', m[7]] : m[8] !== undefined ? ['sheet', m[8].replace(/''/g, '\'')] : ['op', m[9]!];
    out.push({ k: k as Token['k'], v: v!, gap });
  }
  return out;
}
function parse(text: string): Node {
  const t = lex(text); let i = 0, deep = 0;
  const op = (v: string) => t[i]?.k === 'op' && t[i]!.v === v && !!++i, word = (v: string) => t[i]?.k === 'word' && t[i]!.v.toLowerCase() === v && !!++i;
  const need = (ok: boolean) => ok || cannot(), at = (n: number, v: string) => t[n]?.k === 'op' && t[n]!.v === v;
  const chain = (next: () => Node, ops: string[], left: () => string | null = () => { const o = ops.find(o => at(i, o)); if (o) i++; return o ?? null; }) => () => { let a = next(), o; while ((o = left())) a = { k: 'bin', op: o, a, b: next() }; return a; };
  const expr = (): Node => { if (++deep > 64) cannot(); let a = choice(); while (word('otherwise')) a = { k: 'bin', op: 'otherwise', a, b: choice() }; deep--; return a; };
  /** `if (` is Excel's when a comma stands directly inside its brackets. */
  const excels = (n: number) => { if (!at(n, '(')) return false; let d = 0; for (; n < t.length; n++) { if (at(n, '(')) d++; else if (at(n, ')')) { if (!--d) return false; } else if (d === 1 && at(n, ',')) return true; } return false; };
  const choice = (): Node => {
    if (t[i]?.k === 'word' && t[i]!.v.toLowerCase() === 'if' && !excels(i + 1)) { i++; const a = expr(); need(word('then')); const b = expr(); need(word('else')); return { k: 'if', x: [a, b, choice()] }; }
    return or();
  };
  const unary = (): Node => { if (op('-')) return { k: 'un', op: '-', x: unary() }; if (op('+')) return unary(); let x = primary(); while (op('%')) x = { k: 'un', op: '%', x }; return x; };
  const sum = chain(chain(chain(unary, ['^']), ['*', '/']), ['+', '-']), joined = chain(sum, ['&']);
  const compare = (): Node => {
    const a = joined(); let o = ['=', '<>', '<=', '>=', '<', '>'].find(o => op(o));
    if (!o && word('is')) o = word('not') ? '<>' : '='; if (!o && word('contains')) o = 'contains';
    return o ? { k: 'bin', op: o, a, b: joined() } : a;
  };
  const not = (): Node => t[i]?.k === 'word' && t[i]!.v.toLowerCase() === 'not' && !at(i + 1, '(') ? (i++, { k: 'un', op: 'not', x: compare() }) : compare();
  const and = chain(not, [], () => word('and') ? 'and' : null), or = chain(and, [], () => word('or') ? 'or' : null);
  const args = () => {
    const out: { how: string; x: Node | null }[] = []; if (op(')')) return out;
    do {
      if (at(i, ',') || at(i, ')')) { out.push({ how: '', x: null }); continue; }
      const w = t[i]!, next = t[i + 1], intro = w.k === 'word' && /^(where|in|give)$/i.test(w.v) && next && (next.k !== 'op' || next.v === '(' && next.gap || next.v === '-') ? w.v.toLowerCase() : '';
      if (intro) i++; else if ((w.k === 'word' || w.k === 'name') && at(i + 1, ':') && !next!.gap && t[i + 2]?.gap) cannot();
      out.push({ how: intro, x: expr() });
    } while (op(',')); need(op(')')); return out;
  };
  const place = (on?: string): Node => {
    const w = t[i++]!, near = (n: number) => t[n] && !t[n]!.gap;
    const second = at(i, ':') && near(i) && near(i + 1) && (t[i + 1]!.k === 'word' || t[i + 1]!.k === 'num') ? t[i + 1]!.v : null;
    const from = on === undefined ? {} : { on };
    if (w.k !== 'name') {
      const a = cellAt(w.v);
      if (second !== null) {
        const b = cellAt(second), bare = [w.v, second].map(s => s.replace('$', '')) as [string, string]; i += 2;
        if (a && b) return { k: 'range', a, b, ...from };
        for (const [what, of] of [['cols', colOf], ['rows', rowOf]] as const) if (of(bare[0]) >= 0 && of(bare[1]) >= 0) return { k: 'lines', what, a: w.v, b: second, ...from };
        return cannot();
      }
      if (a) { if (at(i, '.')) cannot(); return { k: 'cell', at: a, ...from }; }
      if (w.k === 'num') return { k: 'num', v: String(Number(w.v)) };
    }
    if (on === undefined && (at(i, '!') || at(i, '.'))) { i++; if (!t[i] || t[i]!.k === 'op') cannot(); return place(w.v); }
    if (at(i, '.')) cannot();
    return { k: 'name', v: w.v, ...from };
  };
  const primary = (): Node => {
    const w = t[i]; if (!w) return cannot();
    if (op('(')) { const x = expr(); need(op(')')); return x; }
    if (op('#REF!')) return { k: 'gone' };
    if (w.k === 'str') { i++; return { k: 'str', v: w.v }; }
    if (w.k === 'sheet') { i++; need(op('!')); return place(w.v); }
    if (w.k === 'op') return cannot();
    const low = w.v.toLowerCase();
    if (w.k === 'word' && at(i + 1, '(')) { i += 2; return { k: 'call', f: low, args: args() }; }
    if (w.k === 'word' && /^(yes|true|no|false)$/.test(low)) { i++; return { k: 'bool', v: low === 'yes' || low === 'true' }; }
    if (w.k === 'word' && low === 'blank') { i++; return { k: 'blank' }; }
    if (w.k === 'word' && /^(and|or|not|is|if|then|else|otherwise|contains)$/.test(low)) return cannot();
    return place();
  };
  const x = expr(); need(i === t.length); return x;
}

export interface SheetFacts { name: string; /** Its name in the file. */ as: string; /** Column names in small letters. */ columns: Map<string, number>; /** The first data row and the last. */ first: number; last: number; /** How many rows lower everything is in the file. */ lower: number }
export interface Facts { sheets: SheetFacts[]; names: Map<string, string> }
const ALSO: Record<string, string> = { howmany: 'COUNTA', smallest: 'MIN', biggest: 'MAX', middle: 'MEDIAN', whole: 'INT', remainder: 'MOD', root: 'SQRT', length: 'LEN', first: 'LEFT', last: 'RIGHT', part: 'MID', swap: 'SUBSTITUTE', isproblem: 'ISERROR' };
const NEWER = new Set(['CONCAT', 'TEXTJOIN', 'IFS', 'SWITCH', 'XLOOKUP', 'DAYS', 'IFNA']), ANY_NUMBER = new Set(['SUM', 'AVERAGE', 'COUNT', 'COUNTA', 'MIN', 'MAX', 'MEDIAN', 'PRODUCT', 'STDEV']);
const PATTER = new Set(['RANDOM', 'UNIQUE', 'SORTED', 'SPLIT', 'ISDATE']);
/** Whether an input is a whole list, by its place. */
function listy(name: string, n: number): boolean {
  const all: string[] = []; let group: string[] = [];
  for (const m of FUNCTIONS[name]!.matchAll(/\(([^)]*)\)\.\.\.|([^;]+)/g)) if (m[1]) all.push(...group = m[1].split(';')); else { all.push(m[2]!); if (m[2]!.includes('...')) group = [m[2]!]; }
  const t = all[n] ?? group[(n - all.length) % (group.length || 1)] ?? ''; return /:\s*(list|table)/.test(t);
}
const quoted = (s: string) => `"${s.replace(/"/g, '""')}"`;
export const sheetRef = (s: string) => /^[\p{L}_][\p{L}\d_]*$/u.test(s) && !isCell(s) && !/^(r|c|rc|true|false)$/i.test(s) ? s : `'${s.replace(/'/g, '\'\'')}'`;

/** The formula in Excel's words, or null if Excel has none for it. */
export function toExcel(text: string, facts: Facts, sheet: number, row: number, col: number): string | null {
  const own = facts.sheets[sheet]!;
  const on = (name?: string) => name === undefined ? own : facts.sheets.find(s => s.name.toLowerCase() === name.toLowerCase()) ?? cannot();
  const before = (s: SheetFacts, forced = false) => s === own && !forced ? '' : sheetRef(s.as) + '!';
  const at = (c: CellAt, s: SheetFacts) => c.row + s.lower < ROWS ? show({ ...c, row: c.row + s.lower }) : cannot();
  const column = (n: Node & { k: 'name' }) => {
    if (n.on !== undefined) { const s = on(n.on), c = s.columns.get(n.v.toLowerCase()); return { s, c: c ?? cannot() }; }
    const c = own.columns.get(n.v.toLowerCase()); return c === undefined ? null : { s: own, c };
  };
  /** A whole column, without the formula's own cell. */
  const whole = ({ s, c }: { s: SheetFacts; c: number }, split: boolean) => {
    const l = letters(c), part = (a: number, b: number) => a > b ? [] : [`${before(s)}${l}$${a + 1 + s.lower}:${l}$${b + 1 + s.lower}`];
    if (s.last < s.first) return cannot();
    if (s !== own || c !== col || row < s.first || row > s.last) return part(s.first, s.last)[0]!;
    const parts = [...part(s.first, row - 1), ...part(row + 1, s.last)]; return parts.length === 1 || parts.length && split ? parts.join(',') : cannot();
  };
  let byRow = false; // a column stands for all its rows, inside SUMPRODUCT
  const LEVEL: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };
  const level = (n: Node): number => n.k === 'bin' ? LEVEL[n.op] ?? 9 : n.k === 'un' ? n.op === '%' ? 6 : n.op === '-' ? 7 : 9 : 9;
  const wrap = (n: Node, least: number) => { const s = put(n); return level(n) < least ? `(${s})` : s; };
  const flat = (n: Node, op: string): Node[] => n.k === 'bin' && n.op === op ? [...flat(n.a, op), n.b] : [n];
  const isColumn = (n: Node): n is Node & { k: 'name' } => n.k === 'name' && !!column(n);
  const hasColumn = (n: Node | null): boolean => !!n && (isColumn(n) || n.k === 'bin' && (hasColumn(n.a) || hasColumn(n.b)) || n.k === 'un' && hasColumn(n.x) || n.k === 'if' && n.x.some(hasColumn) || n.k === 'call' && n.args.some(a => hasColumn(a.x)));
  const put = (n: Node): string => {
    switch (n.k) {
      case 'num': return n.v; case 'str': return n.v.length > 255 ? cannot() : quoted(n.v); case 'bool': return n.v ? 'TRUE' : 'FALSE'; case 'blank': return cannot(); case 'gone': return '#REF!';
      case 'cell': { const s = on(n.on); return before(s) + at(n.at, s); }
      case 'range': { const s = on(n.on); return `${before(s)}${at(n.a, s)}:${at(n.b, s)}`; }
      case 'lines': {
        const s = on(n.on);
        if (n.what === 'cols') return before(s) + (s.lower ? `${n.a}$${s.lower + 1}:${n.b}$${ROWS}` : `${n.a}:${n.b}`).toUpperCase();
        return before(s) + [n.a, n.b].map(r => (r[0] === '$' ? '$' : '') + (+r.replace('$', '') + s.lower)).join(':');
      }
      case 'name': {
        const c = column(n);
        if (!c) return facts.names.get(n.v.toLowerCase()) ?? cannot();
        if (byRow) return c.c === col && c.s === own ? cannot() : whole(c, false);
        return c.s === own ? '$' + letters(c.c) + (row + 1 + own.lower) : cannot();
      }
      case 'if': return byRow ? cannot() : `IF(${n.x.map(put).join(',')})`;
      case 'un': return n.op === 'not' ? byRow ? cannot() : `NOT(${put(n.x)})` : n.op === '%' ? wrap(n.x, 6) + '%' : '-' + wrap(n.x, 7);
      case 'bin': {
        const { op, a, b } = n;
        if (op === 'and' || op === 'or' || op === 'otherwise' || op === 'contains') {
          if (byRow) cannot();
          if (op === 'otherwise') return `IFERROR(${put(a)},${put(b)})`;
          if (op === 'contains') return b.k === 'str' && b.v && (a.k === 'cell' || a.k === 'name') ? `ISNUMBER(SEARCH(${quoted(b.v.replace(/[~*?]/g, '~$&'))},${put(a)}))` : cannot();
          return `${op.toUpperCase()}(${flat(n, op).map(put).join(',')})`;
        }
        // People type yes and no as words, and ours takes them for what they mean.
        const [x, yes] = b.k === 'bool' ? [a, b.v] : a.k === 'bool' ? [b, a.v] : [null, false];
        if (x && (op === '=' || op === '<>')) { if (byRow) cannot(); const s = `OR(${wrap(x, 2)}=${yes ? 'TRUE' : 'FALSE'},${wrap(x, 2)}="${yes ? 'yes' : 'no'}")`; return op === '=' ? s : `NOT(${s})`; }
        return wrap(a, LEVEL[op]!) + op + wrap(b, LEVEL[op]! + 1);
      }
      case 'call': return call(n);
    }
  };
  /** `where` on one or more columns, each against something fixed, is SUMIFS. */
  const tests = (n: Node): string => flat(n, 'and').map(c => {
    if (c.k !== 'bin' || !LEVEL[c.op] || LEVEL[c.op] !== 1 || !isColumn(c.a) || c.b.k !== 'num' && c.b.k !== 'str') return cannot();
    if (c.b.k === 'str' && (/[*?~]/.test(c.b.v) || !c.b.v || /^[<>=]/.test(c.b.v))) return cannot();
    return `${whole(column(c.a)!, false)},${c.op === '=' ? put(c.b) : quoted(c.op + c.b.v)}`;
  }).join(',');
  const call = ({ f, args }: Node & { k: 'call' }): string => {
    let name = ALSO[f] ?? f.toUpperCase(); if (!Object.hasOwn(FUNCTIONS, name) || PATTER.has(name) || byRow) return cannot();
    const where = args.find(a => a.how === 'where')?.x, rest = args.filter(a => a.how !== 'where');
    if (where) {
      const x = rest[0]?.x; if (rest.length !== 1 || !x || !isColumn(x)) return cannot(); const list = whole(column(x)!, false);
      return name === 'SUM' ? `SUMIFS(${list},${tests(where)})` : name === 'AVERAGE' ? `AVERAGEIFS(${list},${tests(where)})` : name === 'COUNTA' ? `COUNTIFS(${list},"<>",${tests(where)})` : cannot();
    }
    if (name === 'SUM' && rest.length === 1 && rest[0]!.x && !isColumn(rest[0]!.x) && rest[0]!.x.k === 'bin' && hasColumn(rest[0]!.x)) { byRow = true; try { return `SUMPRODUCT(${put(rest[0]!.x)})`; } finally { byRow = false; } }
    const out = rest.map(({ x }, i) => {
      if (!x) return ''; if (!listy(name, i)) return put(x);
      return isColumn(x) ? whole(column(x)!, ANY_NUMBER.has(name)) : hasColumn(x) && x.k !== 'call' ? cannot() : put(x);
    });
    if (name === 'SEEK') name = 'XLOOKUP'; else if (name === 'POSITION') { name = 'MATCH'; out.push('0'); } else if (name === 'ITEM') name = 'INDEX';
    else if (name === 'JOIN') { name = 'TEXTJOIN'; out.splice(0, 2, out[1] ?? '", "', 'TRUE', out[0]!); }
    return `${NEWER.has(name) ? '_xlfn.' : ''}${name}(${out.join(',')})`;
  };
  try { const n = parse(text); return n.k === 'range' || n.k === 'lines' ? null : put(n); } catch (e) { if (e instanceof Cannot || e instanceof RangeError) return null; throw e; }
}
