// Dialogs as text and as something to click together: what is read is written back the same, and what is written the core understands.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as demo from '../demo/scripts.js';
import { book, Core, sheet } from './engine/core.mjs';

const made = await build({ entryPoints: [fileURLToPath(new URL('../src/script/dialog-text.ts', import.meta.url))], bundle: true, write: false, format: 'esm', target: 'es2022' });
const { dialogsIn, find, write, shortName, named } = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
const names = ['item', 'price', 'Unit price', 'day', 'b2'].map((name, id) => ({ id, name }));
const core = await Core.open(book(sheet({ columns: names }), sheet({ id: 's2', name: "Kim's [no]".replace(/[[\]]/g, ''), columns: names })));
let n = 0;
/** What the core finds wrong with a script. */
const mistakes = source => { const id = `x${n++}`; core.apply({ op: 'script', id, source }); const r = core.say({ ask: 'run', script: id, handler: '' }); core.apply({ op: 'script', id, source: null }); return r.say === 'refused' ? r.message : ''; };
const ask = (name, label, kind, more = {}) => ({ is: 'field', name, label, kind, needed: false, from: { is: 'list', all: [] }, rest: '', ...more });
const plain = d => JSON.parse(JSON.stringify(d, (k, v) => k === 'kept' || k === 'ends' ? undefined : v));

test('what the builder writes, the core understands, and it is read back as it was', () => {
  for (const s of ['Shop', 'Kim\'s no']) {
    const lines = [ask('item', 'What is "it"? # not a comment', 'text', { needed: true }), ask('story', 'Tell', 'long'), ask('Unit price', 'How [much]?', 'number'), ask('day', 'When?', 'date'), ask('ok', 'Sure?', 'yesno'),
      { is: 'says', text: 'Say "hi", (then go' }, { is: 'hidden', text: '  buttons "Add", "Cancel"' }, ask('size', 'Size', 'one', { from: { is: 'list', all: ['1', '-2.5', 'big, "red"', 'x)'] } }), ask('b2', 'Which?', 'several', { needed: true, from: { is: 'column', sheet: s, column: 'Unit price' } })];
    const row = { sheet: s, put: [{ column: 'item', field: 'item' }, { column: 'Unit price', field: 'Unit price' }, { column: 'b2', field: 'b2' }] };
    for (const r of [row, null]) {
      const d = { name: 'New: order', title: 'A "new" order', lines , then: { button: 'New: order', press: 'Add', row: r } }, text = write(d);
      assert.equal(mistakes(text), '', text); assert.deepEqual(plain(find(text, 0).draft), d); assert.deepEqual(write(find(text, 0).draft, text, 0), text);
    }
  }
});

test('what people write is kept to the letter, except what is changed', () => {
  const source = demo.NEW, [at] = dialogsIn(source), { draft: d } = find(source, at);
  assert.equal(write(d, source, at), source);
  assert.deepEqual(d.lines.map(l => l.is), ['field', 'field', 'field', 'field', 'field', 'other', 'hidden', 'hidden', 'other']); assert.equal(d.then, undefined);
  assert.deepEqual([d.lines[4].kind, d.lines[4].from.all, d.lines[4].rest, d.lines[1].rest], ['one', ['10%', '20%', '50%'], 'when dialog.special', 'start 1.50']);
  d.lines[1].label = 'Cost?'; d.lines[4].from.all.push('75%'); d.lines.splice(3, 0, ask('new', 'New?', 'yesno'));
  const now = write(d, source, at), gone = source.split('\n').filter(l => !now.split('\n').includes(l)); assert.equal(gone.length, 2);
  assert.match(now, /  field price "Cost\?" as number needed start 1\.50\n/); assert.match(now, /from list\("10%", "20%", "50%", "75%"\) needed when dialog\.special\n/); assert.match(now, /  field new "New\?" as yes no\n  field special/); assert.match(now, /\n  on check\n    if dialog\.price > 20 then\n/);
  // Comments, odd spaces and capitals stay with their lines.
  const odd = '# first\nto f(a)\n  give a\nend\nDialog  [D]   # why\n\n   FIELD a   "A"   As  Number   # how many\n  # alone\n  text f(1) & "x"\n on change of a\n  repeat 2 times\n   if dialog.a = 1 then\n   else if dialog.a = 2 then\n   end\n  end\n end\nEND\n\non open\nend';
  const [o] = dialogsIn(odd), f = find(odd, o); assert.equal(o, 4); assert.equal(mistakes(odd), '');
  assert.equal(write(f.draft, odd, o), odd); f.draft.lines.find(l => l.name === 'a').needed = true;
  assert.match(write(f.draft, odd, o), /\n  field a "A" as number needed\n  # alone\n  text f\(1\)/);
});

test('what it can\'t take apart it leaves alone, and a changed ending counts as somebody\'s own', () => {
  for (const s of ['dialog [D]\n  field a "A"', 'dialog [D]\n  field a "A\nend', 'dialog\nend', 'dialog [D]\n  on check\n  on open\nend']) assert.equal(find(s, 0), null, s);
  for (const l of ['field a "A" & 1', 'field a "A" as several', 'field a "A" as colour', 'field "A"', 'text 5', 'title 5', 'nonsense']) { const s = `dialog [D]\n  ${l}\nend`, f = find(s, 0); assert.equal(f.draft.lines[0]?.is, 'other', l); assert.equal(write(f.draft, s, 0), s); }
  assert.equal(find('dialog [D]\n  field a "A" from list("1")\nend', 0).draft.lines[0].from.is, 'other');
  const d = { name: 'D', title: 'D', lines: [ask('a', 'A', 'text')], then: { button: 'D', press: 'OK', row: null } }, text = write(d);
  assert.ok(find(text, 0).draft.then); assert.equal(find(text.replace('Thank you.', 'Thanks!'), 0).draft.then, undefined);
});

test('names for answers', () => {
  const taken = []; for (const [label, want] of [['What is your name?', 'name'], ['How many?', 'many'], ['Name', 'name_2'], ['?', 'answer'], ['Press the button', 'button_2'], ['Wie heißt du', 'heißt'], ['¿Cuál es tu país?', 'país'], ['yes or no', 'answer_2']]) { const n = shortName(label, taken); taken.push(n); assert.equal(n, want); }
  assert.deepEqual(['price', 'Unit price', 'b2', 'budget2026', 'if', '2nd'].map(named), ['price', '[Unit price]', '[b2]', 'budget2026', '[if]', '[2nd]']);
});
