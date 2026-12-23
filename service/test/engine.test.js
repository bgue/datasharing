import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../public/engine.js';

const run = csv => {
  const rows = E.parseCSV(csv), g = E.guessColumns(rows);
  return E.analyze(rows, { ...g, order: E.guessDateOrder(rows.slice(g.headerRow + 1).map(r => r[g.map.date])).order });
};
const H = 'Date,Vendor,Invoice No,Amount\n';

test('csv: quotes, newlines in cells, semicolons, BOM', () => {
  assert.deepEqual(E.parseCSV('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n'), [['a', 'b'], ['x, "y"', '1\n2']]);
  assert.deepEqual(E.parseCSV('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]);
});
test('amount formats', () => {
  for (const [s, n] of [['$1,234.56', 123456], ['(12.00)', -1200], ['-$5', -500], ['1.234,56 €', 123456], ['1,234', 123400], ['12,5', 1250], ['1.234.567', 123456700], ['50.00-', -5000], ['1 234.50', 123450], ['', null], ['n/a', null]])
    assert.equal(E.parseAmount(s), n, s);
});
test('dates and day/month order', () => {
  assert.equal(E.parseDate('2026-02-30'), null);
  assert.equal(E.parseDate('03/04/2026', 'dmy'), E.parseDate('2026-04-03'));
  assert.equal(E.parseDate('3 Apr 2026'), E.parseDate('Apr 3, 2026'));
  assert.equal(E.guessDateOrder(['03/04/2026', '25/04/2026']).order, 'dmy');
  assert.equal(E.guessDateOrder(['03/04/2026']).certain, false);
});
test('finds header below report title rows', () => {
  const g = E.guessColumns(E.parseCSV('Acme Ltd\nBills paid 2026\n\nDate,Num,Vendor,Amount\n1/2/2026,5,X,3'));
  assert.equal(g.headerRow, 3);
  assert.deepEqual(g.map, { invoice: 1, date: 0, amount: 3, vendor: 2 });
});
test('sample ledger: exactly the planted duplicates', () => {
  const r = run(readFileSync(new URL('../public/sample.csv', import.meta.url), 'utf8'));
  assert.deepEqual(r.findings.map(f => [f.level, f.atRisk]), [['strong', 348250], ['strong', 275000], ['likely', 191840], ['likely', 123600], ['review', 45000]]);
  assert.equal(r.resolved, 1);
});
test('no false alarm on recurring or consecutive invoices', () => {
  assert.equal(run(H + '1/1/2026,Orchard,1041,385\n2/1/2026,Orchard,1042,385\n3/1/2026,Orchard,1043,385').findings.length, 0);
  assert.equal(run(H + '1/1/2026,Rent Co,ACCT9,900\n2/1/2026,Rent Co,ACCT9,900\n3/1/2026,Rent Co,ACCT9,900').findings.length, 0);
  assert.equal(run(H + '1/1/2026,Alpha,N/A,50\n1/2/2026,Beta,N/A,50').findings.length, 0);
});
test('three payments of one invoice count two as at risk; one credit removes one', () => {
  const three = H + '1/1/2026,A1 Parts,77812,100\n1/5/2026,A1 Parts,77812,100\n1/9/2026,A1 Parts,77812,100\n';
  assert.equal(run(three).findings[0].atRisk, 20000);
  assert.equal(run(three + '1/20/2026,A1 Parts,77812,-100\n').findings[0].atRisk, 10000);
});
test('bank-style exports with negative payments', () => {
  assert.equal(run(H + '1/1/2026,Zed,55512,-40\n1/9/2026,Zed,55512,-40\n1/9/2026,Yak,1,-3').findings[0].atRisk, 4000);
});
test('export neutralises spreadsheet formulas', () => {
  const r = run(H + '1/1/2026,=cmd(),55512,40\n1/9/2026,=cmd(),55512,40');
  assert.match(E.toCSV(r.findings), /"'=cmd\(\)"/);
});
test('50,000 rows finish quickly', () => {
  let s = H;
  for (let i = 0; i < 50000; i++) s += `1/${1 + i % 28}/2026,Vendor ${i % 300},X${100000 + i},${i % 40 + 1}.00\n`;
  const t = Date.now(); run(s);
  assert.ok(Date.now() - t < 8000, `${Date.now() - t}ms`);
});
