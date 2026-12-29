// Checks the grammar in docs/LANGUAGE.md section 5: a direct, by-hand transcription of it must accept every example in
// that document and a list of everyday Excel formulas, and refuse some broken ones. Run: node spikes/grammar-check.mjs
import { readFileSync } from 'node:fs';
const doc = readFileSync(new URL('../docs/LANGUAGE.md', import.meta.url), 'utf8');
const T = [
  ['ws', /[ \t]+|#(?!REF!)[^\n]*/y], ['nl', /\n/y], ['text', /"(?:""|[^"\n])*"/y],
  ['sheet', /(?:'(?:[^'\n]|'')+'|[\p{L}_][\p{L}\p{N}_]*)!/uy],
  ['cell', /\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\w(])/y], ['columns', /\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(])/y], ['rows', /\$?\d+:\$?\d+/y],
  ['number', /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y], ['name', /[\p{L}_][\p{L}\p{N}_]*/uy], ['quoted', /\[[^\]\n]+\]/y], ['op', /#REF!|<=|>=|<>|[-+*\/^&=<>%(),:.]/y],
];
function lex(s) {
  const out = []; let i = 0, line = 1;
  scan: while (i < s.length) {
    for (const [t, re] of T) { re.lastIndex = i; const m = re.exec(s); if (!m) continue; i = re.lastIndex; if (t === 'nl') { if (out.length && out.at(-1).t !== 'nl') out.push({ t, v: '\n', line }); line++; } else if (t !== 'ws') out.push({ t, v: t === 'name' ? m[0].toLowerCase() : m[0], line, spaced: /\s/.test(s[i] ?? ' ') }); continue scan; }
    throw new Error(`line ${line}: unexpected ${JSON.stringify(s[i])}`);
  }
  return out;
}
const RESERVED = new Set('and or not is if then else otherwise yes no true false blank contains'.split(' '));
class P {
  constructor(s) { this.k = lex(s); this.i = 0; }
  get x() { return this.k[this.i]; }
  w(v, d = 0) { const x = this.k[this.i + d]; return !!x && (x.t === 'name' || x.t === 'op') && x.v === v; }
  eat(...v) { if (v.every((y, d) => this.w(y, d))) { this.i += v.length; return true; } return false; }
  need(...v) { if (!this.eat(...v)) this.fail(v.join(' ')); }
  tok(t) { if (this.x?.t !== t) this.fail(t); return this.k[this.i++]; }
  nl() { if (!this.x) return; this.tok('nl'); }
  fail(want) { throw new Error(`line ${this.x?.line ?? 'end'}: wanted ${want}, found ${JSON.stringify(this.x?.v ?? 'the end')}`); }
  name() { if (this.x?.t === 'quoted' || (this.x?.t === 'name' && !RESERVED.has(this.x.v))) return this.k[this.i++]; this.fail('a name'); }
  // expressions
  expr() { if ((this.deep = (this.deep || 0) + 1) > 64) this.fail('fewer brackets'); this.expr1(); this.deep--; }
  expr1() { this.choice(); while (this.w('otherwise') && this.k[this.i + 1]?.t !== 'nl') { this.i++; this.choice(); } }
  excelIf() { let d = 0; for (let j = this.i + 1; j < this.k.length; j++) { const x = this.k[j]; if (x.t !== 'op') continue; if (x.v === '(') d++; if (x.v === ')' && !--d) return false; if (x.v === ',' && d === 1) return true; } return false; }
  choice() { if (this.w('if') && !(this.w('(', 1) && this.excelIf())) { this.i++; this.expr(); this.need('then'); this.expr(); this.need('else'); this.choice(); } else this.or(); }
  or() { this.and(); while (this.eat('or')) this.and(); }
  and() { this.not(); while (this.eat('and')) this.not(); }
  not() { if (this.w('not') && !this.w('(', 1)) this.i++; this.compare(); }
  compare() { this.joined(); if (this.eat('is')) { this.eat('not'); this.joined(); } else if (['=', '<>', '<=', '>=', '<', '>', 'contains'].some(o => this.eat(o))) this.joined(); }
  joined() { this.sum(); while (this.eat('&')) this.sum(); }
  sum() { this.product(); while (this.eat('+') || this.eat('-')) this.product(); }
  product() { this.power(); while (this.eat('*') || this.eat('/')) this.power(); }
  power() { this.unary(); while (this.eat('^')) this.unary(); }
  unary() { while (this.eat('-') || this.eat('+')); this.primary(); while (this.eat('%')); }
  primary() {
    const x = this.x; if (!x) this.fail('a value');
    if (x.t === 'number' || x.t === 'text') return void this.i++;
    if (this.eat('(')) { this.expr(); return this.need(')'); }
    if (this.w('if') && this.w('(', 1) && !this.excelIf()) this.fail('a value');
    if (x.t === 'name' && this.w('(', 1) && (!RESERVED.has(x.v) || ['if', 'and', 'or', 'not', 'true', 'false'].includes(x.v))) return this.call();
    if (['yes', 'no', 'true', 'false', 'blank'].includes(x.v) && x.t === 'name') return void this.i++;
    if (this.eat('#REF!')) return;
    this.place();
  }
  call() { this.i++; this.need('('); if (this.eat(')')) return; do this.argument(); while (this.eat(',')); this.need(')'); }
  argument() { if (this.w(',') || this.w(')')) return; const n = this.k[this.i + 1]; if (['where', 'in', 'give'].includes(this.x?.v) && !(n?.t === 'op' && n.v !== '(' && n.v !== '-')) this.i++; else if (this.w(':', 1) && n.spaced) { this.name(); this.i++; } this.expr(); }
  place() {
    const sheet = this.x?.t === 'sheet'; if (sheet) this.i++; const t = this.x?.t;
    if (t === 'cell') { this.i++; if (this.w(':') && this.k[this.i + 1]?.t === 'cell') { if (this.k[this.i - 1].spaced || this.x.spaced) this.fail('a range without spaces'); this.i += 2; } } else if (t === 'columns' || t === 'rows') this.i++; else this.name();
    const plain = !sheet && t === 'name' || t === 'quoted'; let first = true;
    while (this.w('.')) { if (this.k[this.i - 1].spaced || this.x.spaced) this.fail('no space beside a dot'); this.i++; if (first && plain && ['cell', 'columns', 'rows'].includes(this.x?.t)) { const c = this.k[this.i++]; if (c.t === 'cell' && this.w(':') && !c.spaced && !this.x.spaced && this.k[this.i + 1]?.t === 'cell') this.i += 2; } else if (this.x?.t === 'name' || this.x?.t === 'quoted') this.i++; else this.fail('a name'); first = false; }
  }
  // statements
  block(...ends) { while (!ends.some(e => this.w(e))) { if (!this.x) this.fail('end'); this.statement(); this.nl(); } }
  fields() { do { this.name(); this.need(':'); this.expr(); } while (this.eat(',')); }
  service() { if (this.x?.t === 'text') this.i++; else { this.name(); this.need('.'); this.name(); } }
  options() { for (;;) { if (this.eat('as')) { if (!(this.eat('long', 'text') || this.eat('yes', 'no') || ['text', 'number', 'date', 'several'].some(k => this.eat(k)))) this.fail('a kind'); } else if (this.eat('from') || this.eat('start') || this.eat('when')) this.expr(); else if (!this.eat('needed')) return; } }
  statement() {
    const c = this.x?.t === 'name' ? this.x.v : ''; this.i++;
    switch (c) {
      case 'set': this.place(); this.need('to'); return this.expr();
      case 'add': this.expr(); this.need('to'); return this.place();
      case 'remove': this.expr(); this.need('from'); return this.place();
      case 'if': for (;;) { this.expr(); this.need('then'); this.nl(); this.block('else', 'end'); if (this.eat('end')) return; this.need('else'); if (this.eat('if')) continue; this.nl(); this.block('end'); return this.need('end'); }
      case 'repeat': if (this.eat('for', 'each')) { this.name(); this.need('in'); this.expr(); } else if (this.eat('while')) this.expr(); else { this.expr(); this.need('times'); } this.nl(); this.block('end'); return this.need('end');
      case 'try': this.nl(); this.block('otherwise'); this.need('otherwise'); this.nl(); this.block('end'); return this.need('end');
      case 'stop': this.eat('repeating'); return; case 'undo': return; case 'give': return this.expr();
      case 'tell': this.expr(); this.eat('quietly'); return;
      case 'ask': this.expr(); this.options(); this.need('into'); return this.place();
      case 'open': this.name(); if (this.eat('with')) this.fields(); if (this.eat('into')) this.place(); return;
      case 'progress': this.expr(); this.need('of'); return this.expr();
      case 'wait': this.expr(); if (!this.eat('second')) this.need('seconds'); return;
      case 'insert': this.need('row'); this.need('in'); this.place(); if (this.eat('with')) this.fields(); return;
      case 'delete': case 'check': return this.place();
      case 'sort': this.place(); this.need('by'); this.place(); this.eat('down'); return;
      case 'go': this.need('to'); return this.place();
      case 'call': this.service(); if (this.eat('using')) this.tok('text'); if (this.eat('with')) this.fields(); if (this.eat('within')) { this.expr(); this.need('seconds'); } if (this.eat('into')) this.place(); return;
      case 'submit': this.expr(); this.need('to'); return this.service();
      case 'mark': this.place(); this.need('with'); return this.expr();
      case 'do': if (this.x?.t === 'text') this.i++; else this.call(); return;
      default: this.i--; this.fail('a statement');
    }
  }
  script() {
    if (this.x?.t === 'nl') this.i++;
    while (this.x) {
      if (this.eat('on')) { if (['click', 'change', 'select', 'check'].some(e => this.eat(e))) { this.need('of'); this.place(); } else if (this.eat('reply', 'from')) this.service(); else if (!['open', 'online', 'offline'].some(e => this.eat(e))) this.fail('an event'); this.nl(); this.block('end'); this.need('end'); }
      else if (this.eat('to')) { this.name(); this.need('('); if (!this.eat(')')) { do { this.name(); if (this.eat(':')) this.expr(); } while (this.eat(',')); this.need(')'); } this.nl(); this.block('end'); this.need('end'); }
      else if (this.eat('dialog')) { this.name(); this.nl(); while (!this.eat('end')) { if (this.eat('title')) this.expr(); else if (this.eat('text')) { this.expr(); if (this.eat('when')) this.expr(); } else if (this.eat('field')) { this.name(); this.expr(); this.options(); } else if (this.eat('buttons')) { do this.tok('text'); while (this.eat(',')); } else if (this.eat('on')) { if (!this.eat('check')) { this.need('change', 'of'); this.name(); } this.nl(); this.block('end'); this.need('end'); } else this.fail('part of a dialog'); this.nl(); } }
      else this.fail('on, to or dialog');
      this.nl();
    }
  }
  statements() { if (this.x?.t === 'nl') this.i++; while (this.x) { this.statement(); this.nl(); } }
  formula() { this.expr(); if (this.x) this.fail('the end'); }
}
let bad = 0; const tally = {};
const check = (kind, src, f, ok = true) => { let e; try { f(new P(src)); } catch (x) { e = x; } tally[kind] = (tally[kind] || 0) + 1; if (!!e === ok) { bad++; console.log(`WRONG (${kind}) ${src.trim().slice(0, 160)}\n   ${e?.message ?? 'was accepted'}`); } };
// 1. every example in the document
const fences = [...doc.matchAll(/```\n([\s\S]*?)```/g)].map(m => m[1]).filter(b => !b.startsWith('script  '));
for (const b of fences) if (b.startsWith('=')) for (const l of b.trim().split('\n')) check('document formulas', l.slice(1), p => p.formula()); else check('document scripts', b, p => (/^\s*(#.*\n)?\s*(on|to|dialog) /.test(b) ? p.script() : p.statements()));
for (const m of doc.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)) { const s = m[1]; if (/[…]/.test(s) || /\b[A-Z]\b.*\b(to|by|into|from)\b/.test(s)) continue; if (/^= ?\S/.test(s) && s.length > 2) check('document formulas', s.slice(1), p => p.formula()); else if (/^(set|tell|ask|call|progress|do|submit|open) .*["(.]/.test(s)) check('document statements', s, p => p.statements()); }
// 2. everyday Excel formulas (our own list; review round 3 adds 200 from real files)
const XL = `SUM(B2:B9)|SUM(A:A)|SUM(A:D)|SUM(1:3)|SUM($A$1:$B$10,D4)|AVERAGE(Sheet2!A1:A10)|'My Sheet'!B2*2|Orders!B2+Orders!C2|SUM('2026 plan'!B:B)|-2^2|2^-1|A1%|50%*B2|A1*(1+$B$1)|(A1+B1)/2|A1&" "&B1|"He said ""hi"""|IF(A1>10,"big","small")|IF(A1="","",A1*2)|IF(AND(A1>0,B1<5),1,0)|IF(OR(A1="x",A1="y"),TRUE,FALSE)|IF(NOT(ISBLANK(A1)),A1,0)|IF(A1,,2)|IFERROR(VLOOKUP(A2,Data!$A$2:$D$100,4,FALSE),"")|VLOOKUP(x,A:D,4,FALSE)|INDEX(B:B,MATCH(A1,A:A,0))|INDEX($A$1:$D$9,MATCH(F1,$A$1:$A$9,0),3)|XLOOKUP(A1,B:B,C:C,"none")|SUMIF(A:A,"paid",B:B)|SUMIF(A1:A9,">="&D1)|SUMIFS(C:C,A:A,"x",B:B,">5")|COUNTIF(A1:A9,"*pple*")|COUNTIFS(A:A,D1,B:B,"<>")|ROUND(A1/3,2)|ROUNDUP(A1,-2)|MOD(ROW(),2)=0|LEFT(A1,FIND(" ",A1)-1)|MID(A1,FIND("-",A1)+1,LEN(A1))|TRIM(UPPER(A1))|SUBSTITUTE(A1," ","")|TEXTJOIN(", ",TRUE,A1:A9)|TEXT(A1,"yyyy-mm-dd")|DATE(2026,1,31)|TODAY()-A1|YEAR(TODAY())-YEAR(A1)|DATE(YEAR(A1),MONTH(A1)+1,1)|MAX(A1:A9)-MIN(A1:A9)|A1<>B1|A1<=B1|(A1>0)*(B1>0)|LOG10(100)|TRUE|FALSE()|1.5e3+.5|IF(A1>0,IF(B1>0,"both","a"),IF(B1>0,"b","none"))|PMT(B1/12,B2*12,-B3)|CHOOSE(WEEKDAY(A1),"Sun","Mon","Tue")|IFS(A1>89,"A",A1>79,"B",TRUE,"C")|SWITCH(A1,1,"one",2,"two","other")|--(A1>3)|+A1|A1:B2.colour`.split('|');
for (const f of XL) check('Excel formulas', f, p => p.formula());
// 3. tricky plain ones
for (const f of ['if (a1 > 1) and (b1 > 2) then 1 else 2', 'if (a1 > 1) then sum(a1, b1) else 2', 'item * count + size', 'sum(price, where paid is no and (item is "Tea" or item is "Jam"))', 'price / quantity otherwise 0', 'record(name: "Ana", age: 9)', 'discount(20, 12, rate: 0.2)', 'not paid and price > 3', 'Orders.b2 + [unit price]', 'name is not blank', 'a or (b and c)', 'howmany(Orders.item) otherwise 0', 'Sheet1!price', '1+Sheet1!price', "'It''s'!A1", 'Café + 1', 'budget2026 * 2', 'if a then 1 else 1/0 otherwise 3', 'not (a) = b', 'LOG10(1) + 5e3']) check('plain formulas', f, p => p.formula());
// 4. must be refused
for (const f of ['', '1 +', 'sum(1', 'if a1 > 1 then 2', '1 2', 'then + 1', 'a1 b1', '"open', 'a1 : b2', 'A1: B2', '('.repeat(1e5)]) check('refused formulas', f, p => p.formula(), false);
for (const f of ['set 5 to 3', 'if a then\n tell "x"', 'try\n stop\nend', 'frobnicate x', 'tell "a" loudly', 'call orders into x']) check('refused statements', f, p => p.statements(), false);
console.log(tally, bad ? `${bad} WRONG` : 'all as expected'); process.exit(bad ? 1 : 0);
