import { isCell } from '../excel/formula';

/*
 * Conditions in SurveyJS's language and in ours, by way of one tree. Only what means the same in both comes across;
 * anything else throws Cannot, and is told in the report.
 */
export type Node =
  | { k: 'text'; v: string } | { k: 'num'; v: number } | { k: 'yes'; v: boolean } | { k: 'name'; v: string } | { k: 'list'; v: Node[] }
  | { k: 'bin'; op: string; a: Node; b: Node } | { k: 'not' | 'minus' | 'empty'; x: Node } | { k: 'call'; f: string; args: Node[] };
/** What must be known of a question to write a condition about it. */
export interface Known { /** What it is called in the other language. */ to: string; /** Several may be chosen from these. */ many?: string[]; /** Numbers stay text there, as in a code. */ text?: boolean; yes?: boolean; date?: boolean }
export type Find = (name: string) => Known | null;
export class Cannot extends Error {}
export const cannot = (): never => { throw new Cannot(); };

const COMPARE = ['=', '<>', '<', '>', '<=', '>='], DEEP = 60, ISO = /^(\d{4})-(\d\d)-(\d\d)$/;
const bin = (op: string, a: Node, b: Node): Node => ({ k: 'bin', op, a, b }), text = (v: string): Node => ({ k: 'text', v }), call = (f: string, ...args: Node[]): Node => ({ k: 'call', f, args });
const negate = (x: Node): Node => x.k === 'not' ? x.x : { k: 'not', x };
const joined = (op: 'and' | 'or', all: Node[]) => all.reduce((a, b) => bin(op, a, b));

/** What both parsers share: tokens, and operators that go from left to right. */
type Token = { k: 'text' | 'num' | 'name' | 'word' | 'op' | 'end'; v: string };
class Reader {
  i = 0; deep = 0;
  constructor(readonly t: Token[]) { t.push({ k: 'end', v: '' }); }
  get now() { return this.t[this.i]!; }
  op(...v: string[]) { const t = this.now; if (t.k !== 'op' || !v.includes(t.v)) return ''; this.i++; return t.v; }
  word(...v: string[]) { const t = this.now, w = t.v.toLowerCase(); if (t.k !== 'word' || !v.includes(w)) return ''; this.i++; return w; }
  need(v: string) { if (!this.op(v)) cannot(); }
  chain(next: () => Node, op: () => string): Node { let a = next(), o; while ((o = op())) a = bin(o, a, next()); return a; }
  inside<T>(f: () => T): T { if (++this.deep > DEEP) cannot(); const r = f(); this.deep--; return r; }
  all(next: () => Node, close: string): Node[] { const out: Node[] = []; if (this.op(close)) return out; do out.push(next()); while (this.op(',')); this.need(close); return out; }
  done<T>(r: T): T { if (this.now.k !== 'end') cannot(); return r; }
}
function tokens(source: string, lex: RegExp, kinds: Token['k'][], clean: (k: Token['k'], v: string) => string): Token[] {
  const out: Token[] = []; source = source.trim();
  for (lex.lastIndex = 0; lex.lastIndex < source.length;) { const m = lex.exec(source); if (!m) return cannot(); const i = m.findIndex((g, i) => i > 0 && g !== undefined), k = kinds[i - 1]!; out.push({ k, v: clean(k, m[i]!) }); }
  return out;
}

// ---- SurveyJS's

const THEIRS = /\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|\{([^{}]+)\}|(\d+\.?\d*(?![\p{L}\d_])|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|(&&|\|\||<>|!=|==|<=|>=|[-+*\/%^=<>!(),[\]]))\s*/uy;
const SAME: Record<string, string> = { '==': '=', '!=': '<>', equal: '=', equals: '=', notequal: '<>', notequals: '<>', greater: '>', less: '<', greaterorequal: '>=', lessorequal: '<=', contain: 'contains', notcontain: 'notcontains' };
export function parseTheirs(source: string): Node {
  const r = new Reader(tokens(source, THEIRS, ['text', 'text', 'name', 'num', 'word', 'op'], (k, v) => k === 'text' ? v.replace(/\\(.)/g, '$1') : v.trim()));
  const or = (): Node => r.inside(() => r.chain(and, () => (r.op('||') || r.word('or')) && 'or')), and = () => r.chain(compare, () => (r.op('&&') || r.word('and')) && 'and');
  const compare = (): Node => {
    const a = sum(), o = r.op('=', '==', '<>', '!=', '<', '>', '<=', '>=') || r.word('equal', 'equals', 'notequal', 'notequals', 'greater', 'less', 'greaterorequal', 'lessorequal', 'contains', 'contain', 'notcontains', 'notcontain', 'anyof', 'allof', 'noneof'); if (!o) return a;
    const op = SAME[o] ?? o, b = sum(); return op === 'notcontains' ? negate(bin('contains', a, b)) : op === 'noneof' ? negate(bin('anyof', a, b)) : bin(op, a, b);
  };
  const sum = () => r.chain(product, () => r.op('+', '-')), product = () => r.chain(power, () => r.op('*', '/', '%')), power = () => r.chain(unary, () => r.op('^'));
  const unary = (): Node => {
    if (r.op('!')) return negate(r.inside(unary)); if (r.op('-')) return { k: 'minus', x: r.inside(unary) };
    const x = primary(); return r.word('empty') ? { k: 'empty', x } : r.word('notempty') ? negate({ k: 'empty', x }) : x;
  };
  const primary = (): Node => {
    if (r.op('(')) { const x = or(); r.need(')'); return x; }
    if (r.op('[')) return { k: 'list', v: r.all(or, ']') };
    const t = r.now; r.i++;
    if (t.k === 'text') return text(t.v); if (t.k === 'num') return { k: 'num', v: +t.v }; if (t.k === 'name') return { k: 'name', v: t.v }; if (t.k !== 'word') return cannot();
    if (r.op('(')) return { k: 'call', f: t.v.toLowerCase(), args: r.all(or, ')') };
    return /^(true|false)$/i.test(t.v) ? { k: 'yes', v: t.v.toLowerCase() === 'true' } : text(t.v);
  };
  return r.done(or());
}

/** Functions by their names there and here. Those with a fixed number of inputs say how many. */
const FUNCTIONS: [theirs: string, ours: string, inputs?: number][] = [['iif', 'if', 3], ['sum', 'sum'], ['min', 'smallest'], ['max', 'biggest'], ['avg', 'average'], ['round', 'round'], ['today', 'today', 0], ['currentdate', 'today', 0], ['year', 'year', 1], ['month', 'month', 1], ['day', 'day', 1]];
const constant = (n: Node) => n.k === 'text' || n.k === 'num' || n.k === 'yes';

/** Rewrites a tree of theirs into one that gives the same answers here. The difference is mostly in what isn't answered: there it is never less than 5, here it counts as 0. */
function toOurs(n: Node, find: Find, deep = 0): Node {
  if (deep > DEEP) return cannot();
  const go = (x: Node) => toOurs(x, find, deep + 1), known = (x: Node) => x.k === 'name' ? find(x.v) : null;
  /** A constant as it is kept in the column it is compared with. */
  const like = (x: Node, other: Node): Node => {
    const f = known(other); if (!constant(x)) return go(x);
    const v = (x as { v: unknown }).v, day = typeof v === 'string' ? ISO.exec(v) : null;
    if (day && (f?.date || other.k === 'call' && /^(today|currentdate)$/.test(other.f))) return call('date', ...day.slice(1).map((d): Node => ({ k: 'num', v: +d })));
    if (f?.yes) return /^(true|false)$/i.test(String(v)) ? { k: 'yes', v: String(v).toLowerCase() === 'true' } : cannot();
    if (f?.text) return text(String(v));
    return typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && String(+v) === v ? { k: 'num', v: +v } : x;
  };
  const isEmpty = (x: Node): Node => x.k === 'name' ? { k: 'empty', x: go(x) } : cannot();
  const has = (a: Node, b: Node): Node => {
    if (b.k === 'list') return b.v.length ? joined('and', b.v.map(x => has(a, x))) : cannot(); if (!constant(b)) return cannot();
    const f = known(a), v = String((b as { v: unknown }).v), name = go(a); if (!f?.many) return f?.yes || f?.date ? cannot() : bin('contains', name, text(v));
    const others = f.many.map(o => o.toLowerCase()).filter(o => o !== v.toLowerCase()), low = v.toLowerCase();
    if (!others.some(o => o.includes(low))) return bin('contains', name, text(v));
    // `Red` is also in `Dark Red`, so the commas are looked at too.
    return others.some(o => `, ${o}, `.includes(`, ${low}, `)) ? cannot() : bin('contains', bin('&', bin('&', text(', '), name), text(', ')), text(`, ${v}, `));
  };
  switch (n.k) {
    case 'name': { const f = find(n.v); return f ? { k: 'name', v: f.to } : cannot(); }
    case 'not': return negate(go(n.x)); case 'minus': return { k: 'minus', x: go(n.x) }; case 'empty': return isEmpty(n.x); case 'list': return cannot();
    case 'call': {
      const f = FUNCTIONS.find(f => f[0] === n.f); if (!f || f[2] !== undefined && f[2] !== n.args.length || n.args.some(a => known(a)?.many)) return cannot();
      return { k: 'call', f: f[1], args: n.args.map(go) };
    }
    case 'bin': {
      const { op, a, b } = n;
      if (op === 'and' || op === 'or') return bin(op, go(a), go(b));
      if (op === 'contains') return has(a, b);
      if (op === 'anyof' || op === 'allof') { if (b.k !== 'list' || !b.v.length || a.k !== 'name') return cannot(); const many = !!known(a)?.many; if (op === 'allof' && !many) return cannot(); return joined(op === 'anyof' ? 'or' : 'and', b.v.map(x => many ? has(a, x) : go(bin('=', a, x)))); }
      if (!COMPARE.includes(op)) { if (op === '%') return call('mod', go(a), go(b)); return bin(op === '+' && (a.k === 'text' || b.k === 'text' || a.k === 'bin' && toOurs(a, find, deep + 1).k === 'bin' && (toOurs(a, find, deep + 1) as { op: string }).op === '&') ? '&' : op, go(a), go(b)); }
      if (known(a)?.many || known(b)?.many || a.k === 'list' || b.k === 'list') return cannot();
      const both = bin(op, like(a, b), like(b, a)), names = [a, b].filter(x => x.k === 'name');
      if (op === '=' || op === '<>') {
        const c = (both as { a: Node; b: Node }), v = [c.a, c.b].find(constant) as { v: unknown } | undefined;
        if (names.length === 2) { const [x, y] = names.map(isEmpty) as [Node, Node]; return op === '=' ? bin('and', both, bin('=', x, y)) : bin('or', both, bin('<>', x, y)); }
        if (names.length !== 1 || !v || v.v) return both; // only 0, no and "" are the same as nothing
        if (v.v === '') return cannot();
        return op === '=' ? bin('and', negate(isEmpty(names[0]!)), both) : bin('or', isEmpty(names[0]!), both);
      }
      const c = both as { a: Node; b: Node }, holds = (x: number, y: number) => ({ '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y } as Record<string, boolean>)[op];
      if (names.length === 1 && (c.b.k === 'num' && !holds(0, c.b.v) || c.a.k === 'num' && !holds(c.a.v, 0))) return both;
      return joined('and', [...names.map(x => negate(isEmpty(x))), both]);
    }
    default: return n;
  }
}

const LEVEL: Record<string, number> = { or: 1, and: 2, '=': 4, '<>': 4, '<': 4, '>': 4, '<=': 4, '>=': 4, contains: 4, '&': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '^': 8 };
/** Writes a tree, with brackets only where they are needed. `leaf` writes everything but operators. */
function print(n: Node, leaf: (n: Exclude<Node, { k: 'bin' }>, go: (n: Node, least?: number) => string) => [string, number], word: (op: string) => string): string {
  const go = (n: Node, least = 0): string => {
    const [s, level] = n.k === 'bin' ? (() => { const l = LEVEL[n.op] ?? cannot(), more = +(l === 4); return [`${go(n.a, l + more)} ${word(n.op)} ${go(n.b, l + +(l > 2))}`, l] as const; })() : leaf(n, go);
    return level < least ? `(${s})` : s;
  };
  return go(n);
}
const quoted = (v: string) => `"${v.replace(/"/g, '""')}"`;
/** A name as it stands in a formula of ours. */
export const written = (n: string) => /^\p{L}[\p{L}\p{M}\d_]*$/u.test(n) && !isCell(n) && !/^(and|or|not|is|if|then|else|otherwise|yes|no|true|false|blank|contains|where|in|give)$/i.test(n) ? n : `[${n}]`;
const printOurs = (n: Node) => print(n, (n, go) => {
  switch (n.k) {
    case 'text': return [quoted(n.v), 10]; case 'num': return [String(n.v), n.v < 0 ? 9 : 10]; case 'yes': return [n.v ? 'yes' : 'no', 10]; case 'name': return [written(n.v), 10];
    case 'empty': return [`isblank(${go(n.x)})`, 10]; case 'minus': return [`-${go(n.x, 10)}`, 9]; case 'call': return [`${n.f}(${n.args.map(a => go(a)).join(', ')})`, 10];
    // `not (a) = b` would be something else, so what is in brackets is all of it.
    case 'not': return n.x.k === 'empty' ? [`not ${go(n.x)}`, 3] : [`not (${go(n.x)})`, 3]; default: return cannot();
  }
}, op => op === '=' ? 'is' : op === '<>' ? 'is not' : op);
export const ours = (source: string, find: Find) => printOurs(toOurs(parseTheirs(source), find));

// ---- ours

const OURS = /\s*(?:"((?:[^"]|"")*)"|\[([^\]]*)\]|(\d+\.?\d*(?:e[+-]?\d+)?(?![\p{L}_])|\.\d+)|([\p{L}_][\p{L}\p{M}\d_]*)|(<>|<=|>=|[-+*\/^&=<>%(),]))\s*/iuy;
export function parseOurs(source: string): Node {
  const r = new Reader(tokens(source, OURS, ['text', 'name', 'num', 'word', 'op'], (k, v) => k === 'text' ? v.replace(/""/g, '"') : v));
  const choice = (): Node => r.inside(() => {
    const at = r.i; if (r.word('if')) { if (r.now.v !== '(') return rest(); const n = r.i; try { const v = primaryAt(at); if (v) return v; } catch { /* brackets around the test */ } r.i = n; return rest(); }
    return or();
  }), rest = (): Node => { const a = or(); if (!r.word('then')) cannot(); const b = choice(); if (!r.word('else')) cannot(); return call('if', a, b, choice()); };
  const primaryAt = (at: number) => { r.i = at; const v = or(); return r.now.k === 'word' && r.now.v.toLowerCase() === 'then' ? null : v; };
  const or = () => r.chain(and, () => r.word('or')), and = () => r.chain(not, () => r.word('and'));
  const not = (): Node => r.now.v.toLowerCase() === 'not' && r.now.k === 'word' && r.t[r.i + 1]?.v !== '(' && ++r.i ? negate(compare()) : compare();
  const compare = (): Node => {
    const a = join(), o = r.op('=', '<>', '<', '>', '<=', '>=') || r.word('contains') || (r.word('is') ? r.word('not') ? '<>' : '=' : ''); if (!o) return a;
    const blank = (o === '=' || o === '<>') && r.word('blank'); if (blank) return o === '=' ? { k: 'empty', x: a } : negate({ k: 'empty', x: a });
    return bin(o, a, join());
  };
  const join = () => r.chain(sum, () => r.op('&')), sum = () => r.chain(product, () => r.op('+', '-')), product = () => r.chain(power, () => r.op('*', '/')), power = () => r.chain(unary, () => r.op('^'));
  const unary = (): Node => r.op('-') ? { k: 'minus', x: r.inside(unary) } : primary();
  const primary = (): Node => {
    if (r.op('(')) { const x = choice(); r.need(')'); return x; }
    const t = r.now; r.i++; if (t.k === 'text') return text(t.v); if (t.k === 'num') return { k: 'num', v: +t.v }; if (t.k === 'name') return { k: 'name', v: t.v }; if (t.k !== 'word') return cannot();
    const w = t.v.toLowerCase();
    if (r.op('(')) { const args = r.all(choice, ')'); return w === 'not' && args.length === 1 ? negate(args[0]!) : w === 'isblank' && args.length === 1 ? { k: 'empty', x: args[0]! } : (w === 'and' || w === 'or') && args.length ? joined(w, args) : { k: 'call', f: w, args }; }
    if (/^(yes|true|no|false)$/.test(w)) return { k: 'yes', v: w === 'yes' || w === 'true' };
    return isCell(t.v) || /^(blank|is|if|then|else|otherwise|contains|and|or|not)$/.test(w) ? cannot() : { k: 'name', v: t.v };
  };
  return r.done(choice());
}
const same = (a: Node, v: string) => a.k === 'text' && a.v === v;
const printTheirs = (n: Node, find: Find) => print(n, (n, go) => {
  switch (n.k) {
    case 'text': return [`'${n.v.replace(/[\\']/g, '\\$&')}'`, 10]; case 'num': return [String(n.v), n.v < 0 ? 9 : 10]; case 'yes': return [String(n.v), 10];
    case 'name': { const f = find(n.v); return f && !/[{}]/.test(f.to) ? [`{${f.to}}`, 10] : cannot(); }
    case 'empty': return n.x.k === 'name' ? [`${go(n.x)} empty`, 4] : cannot(); case 'minus': return [`-${go(n.x, 10)}`, 9];
    case 'not': return n.x.k === 'empty' && n.x.x.k === 'name' ? [`${go(n.x.x)} notempty`, 4] : n.x.k === 'bin' && n.x.op === 'contains' ? [`${go(n.x.a, 5)} notcontains ${go(n.x.b, 5)}`, 4] : [`!(${go(n.x)})`, 9];
    case 'call': {
      if (n.f === 'date' && n.args.length === 3) { const d = n.args.map(a => a.k === 'num' ? String(a.v).padStart(2, '0') : cannot()).join('-'); return ISO.test(d) ? [`'${d}'`, 10] : cannot(); }
      const f = FUNCTIONS.find(f => f[1] === n.f && (f[2] === undefined || f[2] === n.args.length)) ?? cannot(); return [`${f[0]}(${n.args.map(a => go(a)).join(', ')})`, 10];
    }
    default: return cannot();
  }
}, op => op === '&' ? '+' : op);
export function theirs(source: string, find: Find): string {
  // `", " & a & ", "` is how `ours` looks for one of several.
  const tidy = (n: Node): Node => {
    if (n.k === 'bin' && (n.op === 'and' || n.op === 'or')) {
      // There, comparing with nothing is never true, so what `ours` says about blanks isn't needed.
      const all: Node[] = [], flat = (x: Node) => { if (x.k === 'bin' && x.op === n.op) { flat(x.a); flat(x.b); } else all.push(x); }, or = n.op === 'or'; flat(n);
      const left = all.filter((x, i) => { const e = or ? x : x.k === 'not' ? x.x : null; if (e?.k !== 'empty' || e.x.k !== 'name') return true; const { v } = e.x; return !all.some((y, j) => j > i && y.k === 'bin' && (or ? y.op === '<>' : COMPARE.includes(y.op) && y.op !== '<>') && [y.a, y.b].some(z => z.k === 'name' && z.v === v)); });
      return joined(n.op, left.map(tidy));
    }
    if (n.k === 'bin') {
      const { a, b } = n; if (n.op === 'contains' && b.k === 'text' && /^, .*, $/s.test(b.v) && a.k === 'bin' && a.op === '&' && same(a.b, ', ') && a.a.k === 'bin' && a.a.op === '&' && same(a.a.a, ', ')) return bin('contains', a.a.b, text(b.v.slice(2, -2)));
      if (n.op === 'contains' && b.k !== 'text') return cannot();
      return bin(n.op, tidy(a), tidy(b));
    }
    if (n.k === 'call') return n.f === 'mod' && n.args.length === 2 ? bin('%', tidy(n.args[0]!), tidy(n.args[1]!)) : { ...n, args: n.args.map(tidy) };
    return 'x' in n ? { ...n, x: tidy(n.x) } : n;
  };
  return printTheirs(tidy(parseOurs(source)), find);
}
