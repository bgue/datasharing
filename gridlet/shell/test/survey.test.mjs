// Forms as SurveyJS writes them, held against SurveyJS itself: its rules must show, need and allow the same as ours, for any answers.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Model } from 'survey-core';
import { Core } from './engine/core.mjs';

const made = await build({ stdin: { contents: "export * from './index'; export { pattern } from './read'; export { isSurvey } from './is'; export * from './formula'; export { several, fromIso } from '../forms/plain';", resolveDir: fileURLToPath(new URL('../src/survey', import.meta.url)), loader: 'ts' }, bundle: true, write: false, format: 'esm', target: 'es2022' });
const F = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
const read = (survey, region = 'en-US', name = '') => { const r = F.read(survey, region, name); return { ...r, columns: r.book.sheets[0].columns }; };
const host = { at: (b, s, axis, id) => id, read: async () => [] }, write = async (book, h = host) => F.write(h, book, book.sheets[0]);
const checks = (c, kind) => (c.checks ?? []).find(x => x.check === kind), one = (q, region) => read({ elements: [{ name: 'x', ...q }] }, region);
let seed = 1; const random = n => { seed = seed * 48271 % 2147483647; return seed % n; }, pick = l => l[random(l.length)];

const QUESTIONS = [
  { type: 'text', name: 'word' }, { type: 'comment', name: 'story' }, { type: 'text', name: 'q1', inputType: 'number' }, { type: 'text', name: 'first-day', inputType: 'date' }, { type: 'boolean', name: 'sure' },
  { type: 'dropdown', name: 'colour', choices: ['Red', 'Dark Red', { value: 'b', text: 'Blue' }] }, { type: 'radiogroup', name: 'score', choices: [0, 1, 2, 3, 10] }, { type: 'checkbox', name: 'toppings', choices: ['Ham', 'Hamburger', 'Egg', 'Salt, fine'] }, { type: 'rating', name: 'stars' }, { type: 'checkbox', name: 'sizes', choices: [1, 2, 12] },
];
const ANSWERS = { word: ['red', 'Tea', 'a red one'], story: ['Tea', '12', 'x\ny'], q1: [0, 1, 3, -2, 12.5], 'first-day': ['2026-01-05', '2027-06-30'], sure: [true, false], colour: ['Red', 'Dark Red', 'b'], score: [0, 1, 2, 10], toppings: [['Ham'], ['Hamburger', 'Egg'], ['Ham', 'Salt, fine'], ['Egg']], stars: [1, 3, 5], sizes: [[1], [2, 12], [12]] };
const VALUES = { word: ["'red'", "'TEA'"], story: ["'tea'", '12'], q1: ['0', '1', '3', "'3'", '-2'], 'first-day': ["'2026-01-05'", "'2026-12-01'"], sure: ['true', 'false', "'true'"], colour: ["'Red'", "'b'", 'Red'], score: ['0', '2', "'10'"], stars: ['3', '5'] };
function condition(deep = 2) {
  if (deep && random(5) < 3) { const [a, b] = [condition(deep - 1), condition(deep - 1)]; return pick([`${a} and ${b}`, `(${a}) or (${b})`, `(${a} || ${b})`, `!(${a})`, `${a} && !(${b})`]); }
  const n = pick(Object.keys(ANSWERS)), v = () => pick(VALUES[n]);
  if (random(5) === 0) return `{${n}} ${pick(['empty', 'notempty'])}`;
  if (n === 'toppings') return pick(["{toppings} contains 'Ham'", "{toppings} contains 'egg'", "{toppings} notcontains 'Ham'", "{toppings} anyof ['Ham', 'Salt, fine']", "{toppings} allof ['Hamburger', 'Egg']"]); if (n === 'sizes') return pick(['{sizes} contains 2', '{sizes} anyof [1, 12]', '{sizes} notcontains 12']);
  if (n === 'word' && random(3) === 0) return `{word} contains '${pick(['red', 'one'])}'`;
  if (n === 'colour' && random(3) === 0) return `{colour} anyof ['Red', 'b']`;
  if (n === 'q1' && random(3) === 0) return pick(['{q1} + 1 > 2', '{q1} * 2 >= {score}', '{q1} > {stars}', '{stars} <> {score}', "iif({stars} > 2, 'a', 'b') = 'a'"]);
  return `{${n}} ${pick(['sure', 'word', 'story', 'colour'].includes(n) ? ['=', '<>', '==', '!='] : ['=', '<>', '<', '>', '<=', '>=', 'greater', 'less'])} ${v()}`;
}
const content = (columns, name, v) => {
  const c = columns.find(c => c.name === name || checks(c, 'question')?.name === name), t = typeof v;
  return Array.isArray(v) ? { t: 'text', v: v.join(', ') } : t === 'number' ? { t: 'number', v } : t === 'boolean' ? { t: 'bool', v } : checks(c, 'date') ? { t: 'date', v: F.fromIso(v) } : { t: 'text', v };
};
test('rules give what SurveyJS gives, whatever is answered', async () => {
  const rules = Array.from({ length: 150 }, () => condition()), survey = { elements: [...QUESTIONS, ...rules.map((visibleIf, i) => ({ type: 'text', name: `r_${i}`, visibleIf }))] };
  const { book, columns, report } = read(survey), missing = report.left.filter(l => /^The rule/.test(l)); assert.ok(missing.length < 6, missing.join('\n')); assert.equal(columns[2].name, 'q_1');
  const rows = Array.from({ length: 80 }, () => Object.fromEntries(Object.entries(ANSWERS).filter(() => random(3)).map(([n, l]) => [n, pick(l)]))), at = n => columns.findIndex(c => c.name === n || checks(c, 'question')?.name === n);
  book.sheets[0].cells = rows.flatMap((r, row) => Object.entries(r).map(([n, v]) => ({ row, col: at(n), content: content(columns, n, v) })));
  const core = await Core.open(book, { questions: true }), { asked = [], failed } = core.ask({ ask: 'check', at: { sheet: 's1', row: 0, col: 0, rows: rows.length, cols: columns.length } }), wrong = [];
  assert.deepEqual(failed, []);
  const theirs = new Model(survey), qs = rules.map((_, i) => theirs.getQuestionByName(`r_${i}`));
  rows.forEach((data, row) => { theirs.data = data; rules.forEach((r, i) => { if (!checks(columns[QUESTIONS.length + i], 'show')) return; const a = qs[i].isVisible, b = !asked.some(x => x.row === row && x.col === QUESTIONS.length + i && x.is === 'hidden'); if (a !== b) wrong.push(`${r}\n   as ${checks(columns[QUESTIONS.length + i], 'show').when.text}\n   for ${JSON.stringify(data)}: theirs ${a}, ours ${b}`); }); });
  assert.equal(wrong.length, 0, `${wrong.length} of ${rows.length * rules.length}\n${wrong.slice(0, 8).join('\n')}`);
});
test('needed, and only for reading, by the same rules', async () => {
  const rules = Array.from({ length: 60 }, () => condition(1)), survey = { elements: [...QUESTIONS, ...rules.map((r, i) => ({ type: 'text', name: `r_${i}`, [i % 2 ? 'requiredIf' : 'enableIf']: r }))] }, { book, columns } = read(survey), first = QUESTIONS.length;
  const rows = Array.from({ length: 40 }, () => Object.fromEntries(Object.entries(ANSWERS).filter(() => random(3)).map(([n, l]) => [n, pick(l)])));
  book.sheets[0].cells = rows.flatMap((r, row) => Object.entries(r).map(([n, v]) => ({ row, col: columns.findIndex(c => c.name === n || checks(c, 'question')?.name === n), content: content(columns, n, v) })));
  const { asked } = (await Core.open(book, { questions: true })).ask({ ask: 'check', at: { sheet: 's1', row: 0, col: 0, rows: rows.length, cols: columns.length } }), theirs = new Model(survey);
  rows.forEach((data, row) => { theirs.data = data; rules.forEach((r, i) => { const q = theirs.getQuestionByName(`r_${i}`), is = asked.find(a => a.row === row && a.col === first + i)?.is; assert.equal(is, (i % 2 ? q.isRequired && 'needed' : q.isReadOnly && 'fixed') || undefined, `${r} for ${JSON.stringify(data)}`); }); });
});
test('each kind of question, and what is told of the rest', () => {
  const list = (q, region) => { const { columns } = one(q, region); return checks(columns[0], 'list'); };
  assert.deepEqual(list({ type: 'radiogroup', choices: ['a', { value: 2, text: 'Two' }, { value: 'c' }, 'A', null, ''], showNoneItem: true, showOtherItem: true, otherText: 'Else' }), { check: 'list', values: ['a', '2', 'c', 'none', 'other'], texts: ['a', 'Two', 'c', 'None', 'Else'] });
  assert.deepEqual(list({ type: 'tagbox', choices: ['a', 'b'] }), { check: 'list', values: ['a', 'b'], many: true }); assert.deepEqual(list({ type: 'dropdown', choicesMin: 2, choicesMax: 8, choicesStep: 3 }).values, ['2', '5', '8']);
  assert.deepEqual(list({ type: 'boolean', labelTrue: { default: 'Sure', de: 'Klar' } }, 'de-AT').texts, ['Klar', 'No']); assert.deepEqual(list({ type: 'boolean', valueTrue: 'on', valueFalse: 'off' }).values, ['on', 'off']);
  assert.deepEqual(list({ type: 'rating', rateMax: 3, minRateDescription: 'Bad', maxRateDescription: 'Good' }), { check: 'list', values: ['1', '2', '3'], texts: ['1: Bad', '2', '3: Good'] }); assert.equal(list({ type: 'rating', rateCount: 10 }).values.length, 10);
  assert.deepEqual(one({ type: 'text', inputType: 'date', min: '2026-01-01', isRequired: true, title: 'When?', description: 'Any day' }).columns[0].checks, [{ check: 'question', text: 'When?', help: 'Any day' }, { check: 'needed' }, { check: 'date', min: 46023 }]);
  assert.deepEqual(one({ type: 'comment', readOnly: true, maxLength: 20 }).columns[0].checks, [{ check: 'question', long: true }, { check: 'change', when: { text: 'no', dialect: 'patter' } }, { check: 'pattern', regex: '(?s:.{0,20})' }]);
  const { columns, report, book } = read({ title: { default: 'My: form!' }, showProgressBar: 'top', cookieName: 'x', triggers: [{}], pages: [{ name: 'a', title: 'First', elements: [{ type: 'panel', name: 'p', visibleIf: '{q1} > 2', elements: [{ type: 'text', name: 'in', visibleIf: '{q1} < 9 and {q2.x} = 1' }, { type: 'matrix', name: 'grid' }] }, { type: 'text', name: 'q1', colCount: 2, inputType: 'number' }] }, { elements: [{ type: 'text', name: '2 much' }, { type: 'text', name: 'other', valueName: 'q1' }, { type: 'expression', name: 'sum', expression: '{q1} * 2' }, { type: 'text', name: 'Is', defaultValue: 'x' }] }] });
  assert.deepEqual(columns.map(c => c.name), ['in', 'q_1', 'q_2 much', 'sum', 'Is_']); assert.equal(checks(columns[0], 'show').when.text, 'q_1 > 2'); assert.equal(columns[3].rule.text, 'q_1 * 2'); assert.equal(book.name, 'My: form!'); assert.equal(book.sheets[0].name, 'My form');
  assert.deepEqual(report.changed.slice(0, 2), ['Its 2 pages are one page here.', '"q1" is the column "q_1". Entries still call it "q1".']); const left = report.left.join('\n');
  for (const says of ['Questions of the kind matrix: "grid".', 'share one answer with another: "other"', 'The rule visibleIf of "in", so it always applies: {q1} < 9 and {q2.x} = 1', 'The setting defaultValue of "Is".', 'Headings of pages and panels: "First".', 'Settings of the whole form: cookieName, triggers.', 'Settings about looks: showProgressBar, colCount.']) assert.ok(left.includes(says), `${says}\n${left}`);
});
test('patterns say yes and no as they do in SurveyJS', async () => {
  const all = [['^\\d{4}$', '1234', '12345', '12\n34'], ['\\d', 'a1b', 'ab'], ['a|b', 'xax', 'c'], ['^a|b$', 'ax', 'xb', 'xa'], ['[a-c[]', '[', 'd'], ['[&~]{2}', '&~', '&'], ['a\\/b', 'a/b', 'ab'], ['^\\w+\\-\\w+$', 'a-b', 'ab'], ['^$', 'x'], ['^(a|b)$', 'a', 'ab'], ['^[|]$', '|', 'x']], columns = [], cells = [];
  all.forEach(([regex, ...texts], i) => { columns.push({ ...one({ type: 'text', validators: [{ type: 'regex', regex }] }).columns[0], id: i, name: `c_${i}` }); texts.forEach((v, row) => cells.push({ row, col: i, content: { t: 'text', v } })); });
  const { book } = one({ type: 'text' }); Object.assign(book.sheets[0], { columns, cells }); const { failed } = (await Core.open(book)).ask({ ask: 'check', at: { sheet: 's1', row: 0, col: 0, rows: 4, cols: all.length } });
  all.forEach(([regex, ...texts], i) => texts.forEach((v, row) => assert.equal(!failed.some(f => f.row === row && f.col === i), new RegExp(regex).test(v), `${regex} on ${v}`)));
  for (const bad of ['(?=a)b', '(a)\\1', 'a{2', '(']) assert.equal(F.pattern(bad), null, bad);
});
test('saving a form and opening it again changes nothing, and SurveyJS takes it', async () => {
  const survey = { title: 'All', elements: [...QUESTIONS, { type: 'text', name: 'code', title: 'Your "code"', description: 'Four digits', isRequired: true, validators: [{ type: 'regex', regex: '^\\d{4}$' }] }, { type: 'text', name: 'mail', validators: [{ type: 'email' }] }, { type: 'text', name: 'n', inputType: 'number', min: 1, max: 9, validators: [{ type: 'regex', regex: '^-?\\d+$' }] }, { type: 'text', name: 'len', validators: [{ type: 'text', minLength: 2, maxLength: 5 }], readOnly: true },
    { type: 'expression', name: 'sum', expression: "iif({q1} > 2, {q1} + 1, 0) + ' it\\'s'" }, ...Array.from({ length: 80 }, (_, i) => ({ type: 'text', name: `r_${i}`, visibleIf: condition(), requiredIf: condition(1) }))] };
  const a = read(survey), w = await write(a.book), b = read(w.survey); assert.deepEqual(b.columns, a.columns); assert.deepEqual(w.report.left, []); assert.equal(w.survey.title, 'All');
  const m = new Model(w.survey); assert.equal(m.jsonErrors ?? null, null); assert.equal(m.getAllQuestions().length, survey.elements.length); assert.equal(m.getQuestionByName('toppings').getType(), 'checkbox'); assert.deepEqual(m.getQuestionByName('colour').choices.map(c => c.text), ['Red', 'Dark Red', 'Blue']);
});
test('a sheet of ours becomes a form, and what can\'t is told', async () => {
  const src = text => ({ text, dialect: 'patter' }), { book } = one({ type: 'text' });
  book.sheets[0].columns = [{ id: 0, name: 'item', checks: [{ check: 'needed' }, { check: 'from', sheet: 's2', column: 0 }] }, { id: 1, name: 'price', rule: src('sum(price)*[tax rate].x') }, { id: 2, name: 'tax rate', checks: [{ check: 'show', when: src('item is not blank and not (item contains "tea" or price > 2)') }, { check: 'change', when: src('user() is "x"') }, { check: 'date', min: 46023 }] }, { id: 3 }, { id: 4, name: 'total', rule: src('if price > 1 then price else 0') }, { id: 5, name: 'ok', checks: [{ check: 'script', event: 'x' }] }];
  book.sheets.push({ ...book.sheets[0], id: 's2', name: 'Items', columns: [{ id: 0, name: 'name' }] });
  const { survey, report } = await write(book, { ...host, read: async () => [[{ t: 'text', v: 'Tea' }], [{ t: 'blank' }], [{ t: 'number', v: 3 }], [{ t: 'text', v: 'Tea' }]] });
  assert.deepEqual(survey.pages[0].elements, [{ type: 'dropdown', name: 'item', isRequired: true, choices: ['Tea', 3] }, { type: 'text', name: 'tax rate', visibleIf: "{item} notempty and !({item} contains 'tea' or {price} > 2)", inputType: 'date', min: '2026-01-01' }, { type: 'expression', name: 'total', expression: 'iif({price} > 1, {price}, 0)' }, { type: 'text', name: 'ok' }]);
  assert.deepEqual(report, { summary: 'It holds 4 questions, without the answers in the sheet.', changed: ['The choices are those in the other sheet right now: "item".'], left: ['The rule enableIf of "tax rate", so it always applies: user() is "x"', 'Columns that are worked out: "price".', 'Checks made by a script: "ok".', '1 other sheet.'] });
});
test('files that are damaged or hostile give a form or a sentence, never a crash', async () => {
  const junk = () => pick([null, 0, -1, 1e999, '', 'x', '{a}', '{', "'", [], {}, [[]], [null], { value: {} }, true, { default: 5 }, '__proto__', 'constructor', '('.repeat(500), '{a} = '.repeat(300), '!'.repeat(9000), ['a', { value: 'b', text: {} }], 'a\u2028b']);
  const keys = 'type name title description valueName isRequired requiredIf visible visibleIf enableIf readOnly validators inputType min max maxLength choices choicesMin choicesMax choicesStep rateMin rateMax rateStep rateValues labelTrue valueTrue expression elements'.split(' '), types = ['text', 'comment', 'dropdown', 'checkbox', 'boolean', 'rating', 'expression', 'panel', 'constructor'];
  let opened = 0; for (let i = 0; i < 1500; i++) {
    const element = () => { const e = { type: pick(types), name: pick(['a', 'b', 'q1', 'x y', '__proto__', '[x]']) }; for (let k = random(6); k--;) e[pick(keys)] = junk(); return e; }, survey = { title: junk(), elements: [{ type: 'text', name: 'a' }, element(), element(), junk()], pages: pick([undefined, junk(), [junk(), { elements: [element()] }]]) };
    try { const { book } = read(survey); opened++; JSON.stringify((await write(book)).survey); if (i % 10 === 0) { const c = await Core.open(book, { questions: true }); c.ask({ ask: 'check', at: { sheet: 's1', row: 0, col: 0, rows: 2, cols: 9 } }); assert.deepEqual(c.ask({ ask: 'save' }).book.sheets[0].columns.map(c => c.name), book.sheets[0].columns.map(c => c.name)); } } catch (e) { if (!(e instanceof F.TooMany)) { e.message += '\n' + JSON.stringify(survey).slice(0, 500); throw e; } }
  }
  assert.ok(opened > 1000); assert.throws(() => read({ elements: [{ type: 'matrix', name: 'x' }, { type: 'file', name: 'y' }] }), /, only matrix, file\./);
  assert.ok(F.isSurvey({ pages: [{ elements: [] }] })); for (const no of [null, [], { gridlet: '0.1', elements: [{ type: 'text' }] }, { pages: 3 }, { elements: ['x'] }]) assert.ok(!F.isSurvey(no));
});

test('a question for a picture is one for a photo, both ways', async () => {
  const r = one({ type: 'file', acceptedTypes: 'image/*', isRequired: true }); assert.deepEqual(r.columns[0].checks, [{ check: 'photo' }, { check: 'needed' }]); const { survey } = await write(r.book), [q] = survey.elements ?? survey.pages[0].elements; assert.deepEqual([q.type, q.acceptedTypes, q.isRequired], ['file', 'image/*', true]);
  assert.match(read({ elements: [{ type: 'file', name: 'cv' }, { type: 'text', name: 'x' }] }).report.left.join(' '), /file/);
});
