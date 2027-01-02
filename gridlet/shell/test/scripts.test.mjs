// Scripts in the real product: buttons, questions, Stop, mistakes and the editor, on the real core in a real browser.
// GRIDLET_CORE=path uses a core that is built already, else it is built first. SCRIPT_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore, Core, book, formula, sheet } from './engine/core.mjs';
import { launch, patient } from './browser.mjs';

let browser, site;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body><input id=before>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({
    core: process.env.GRIDLET_CORE ?? buildCore(), service: (q, a) => { a.writeHead(302, { Location: 'https://other.example/' }); a.end(); }, connect: 'https://shop.example https://out.example https://api.example', more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:420px}' },
  }))]);
});
after(async () => { await browser?.close(); site?.close(); });

const DEVICES = { desktop: { viewport: { width: 1100, height: 760 } }, tablet: { viewport: { width: 820, height: 1100 }, hasTouch: true, isMobile: true }, phone: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } };
async function open(t, path = '/test.html', device = 'desktop', ignore = /^$/) {
  const ctx = await browser.newContext(DEVICES[device]), p = await ctx.newPage(), errors = []; p.traces = [];
  p.setDefaultTimeout(patient(8000)); p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (/^Gridlet script error/.test(m.text())) p.traces.push(m.text()); else if ((m.type() === 'error' || m.type() === 'warning') && !ignore.test(m.text())) errors.push(m.text()); });
  await p.goto(site.url + path);
  if (path === '/test.html') await p.waitForFunction(() => !!globalThis.T);
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  return p;
}
const shot = async (p, name) => { if (process.env.SCRIPT_SHOTS) await p.screenshot({ path: `${process.env.SCRIPT_SHOTS}/${name}.png` }); };
const until = async (f, want, what = '') => {
  let got; const stop = Date.now() + patient(6000);
  for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
};
const click = (label, lines) => `on click of [${label}]\n${lines}\nend\n`;
/** A sheet with prices, a rule and a sum, and one button and script for each of `scripts`. */
async function stall(p, scripts, options = {}) {
  const cells = [], n = v => ({ t: 'number', v }), t = v => ({ t: 'text', v });
  [['Tea', 2, 3], ['Milk', 1, 4], ['Jam', 5, 2]].forEach((r, i) => cells.push({ row: i, col: 0, content: t(r[0]) }, { row: i, col: 1, content: n(r[1]) }, { row: i, col: 2, content: n(r[2]) }));
  cells.push({ row: 0, col: 4, content: formula('SUM(total)') }, { row: 1, col: 4, content: formula('E1 * 2') });
  const columns = [{ id: 0, name: 'item' }, { id: 1, name: 'price' }, { id: 2, name: 'many' }, { id: 3, name: 'total', rule: { text: 'price * many', dialect: 'patter' } }];
  const names = Object.keys(scripts), b = book(sheet({ columns, cells, buttons: names.map((label, i) => ({ id: `b${i}`, label })) }));
  b.scripts = names.map((label, i) => ({ id: `s${i}`, source: click(label, scripts[label]) }));
  await p.evaluate(([book, options]) => T.make({ book, ...options }), [b, options]);
  const root = p.locator('#a'), button = name => root.getByRole('button', { name, exact: true });
  const all = () => p.evaluate(() => T.g.read('a1:e3'));
  return { root, button, all, dialog: root.getByRole('dialog'), note: root.locator('.note'), stop: root.locator('.key.stop'), prices: want => until(async () => (await all()).map(r => r[1]), want, 'prices:'), cell: (r, c) => root.locator(`:is(.pins,.body) [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`) };
}
/** Do…, then Scripts…. */
const scripts = async button => { await button('Do…').click(); await button('Scripts…').click(); };
const START = [['Tea', 2, 3, 6, 20], ['Milk', 1, 4, 4, 40], ['Jam', 5, 2, 10, null]];

test('a button runs its script, as one step to undo, and it is all there after a reload', async t => {
  const p = await open(t), double = { Double: 'repeat for each row in Shop\nset row.price to row.price * 2\nend\ntell "Doubled" quietly' };
  let s = await stall(p, double, { keep: 'one' });
  await p.evaluate(() => { globalThis.heard = []; T.g.on('change', e => heard.push([e.by, e.label, e.cells.length])); });
  await s.button('Double').click(); await s.prices([4, 2, 10]);
  assert.deepEqual(await s.all(), [['Tea', 4, 3, 12, 40], ['Milk', 2, 4, 8, 80], ['Jam', 10, 2, 20, null]]);
  await until(() => s.note.textContent(), 'Doubled');
  await until(() => p.evaluate(() => heard), [['script', 'Double', 8]]);
  assert.equal(await s.stop.count(), 0, 'no Stop for something quick');
  await p.reload(); await p.waitForFunction(() => !!globalThis.T);
  s = await stall(p, double, { keep: 'one' }); await s.prices([4, 2, 10]);
  await s.cell(0, 0).click(); await p.keyboard.press('Control+z'); await s.prices([2, 1, 5]); assert.deepEqual(await s.all(), START);
});

test('asking: each kind of question, by keyboard, with the focus going in and back', async t => {
  const p = await open(t);
  const s = await stall(p, { Ask: [
    'ask "How much?" as number start 1.5 into a', 'ask "Name?" into b', 'ask "Sure?" as yes no into c', 'ask "When?" as date into d',
    'ask "Which?" from Shop.item into f', 'ask "Which ones?" from Shop.item as several into g', 'ask "Many?" from list(1, 2, 3, 4, 5, 6, 7) into h', 'ask "Closed?" as long text into i',
    'tell "Got " & a & b', 'set a1 to a', 'set a2 to b', 'set a3 to c', 'set b1 to d', 'set b2 to f', 'set b3 to counta(g)', 'set c1 to h', 'set c2 to isblank(i)'].join('\n') });
  const { dialog } = s, focus = () => p.evaluate(() => { const e = T.el.querySelector('grid-let').shadowRoot.activeElement; return `${e?.localName} ${e?.value ?? ''}${e?.textContent ?? ''}`; });
  const asks = want => until(() => dialog.locator('h2').textContent().catch(() => ''), want);
  await s.button('Ask').focus(); await p.keyboard.press('Enter');
  await asks('How much?'); assert.equal(await focus(), 'input 1.5'); assert.equal(await dialog.getAttribute('aria-labelledby'), 'question');
  await p.keyboard.type('lots'); await p.keyboard.press('Enter');
  await dialog.getByRole('alert').waitFor(); assert.ok((await dialog.getByRole('alert').textContent()).length > 5); await asks('How much?'); await shot(p, 'wrong-answer');
  await p.keyboard.type('2.5'); await p.keyboard.press('Enter');
  await asks('Name?'); await p.keyboard.type('Ana'); await p.keyboard.press('Enter');
  await asks('Sure?'); assert.equal(await focus(), 'button Yes'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter');
  await asks('When?'); await dialog.locator('input').fill('2026-12-29'); await p.keyboard.press('Enter');
  await asks('Which?'); await dialog.getByRole('button', { name: 'Milk' }).click();
  await asks('Which ones?'); await dialog.getByLabel('Tea').check(); await dialog.getByLabel('Jam').check(); await dialog.getByRole('button', { name: 'OK' }).click();
  await asks('Many?'); assert.equal(await dialog.locator('.many button').count(), 7); await dialog.getByRole('button', { name: '6' }).click();
  await asks('Closed?'); await p.keyboard.press('Escape');
  await asks('Got 2.5Ana'); assert.equal(await focus(), 'button OK'); await p.waitForTimeout(1200); await p.keyboard.press('Enter'); // by now Stop has taken the button's place
  await until(() => dialog.count(), 0); await until(focus, 'button Ask', 'back to the button:');
  const a = await p.evaluate(() => T.g.read('a1:c3'));
  assert.deepEqual([a[0][0], a[1][0], a[2][0], a[1][1], a[2][1], a[0][2], a[1][2]], [2.5, 'Ana', false, 'Milk', 2, 6, true]);
  assert.match(JSON.stringify(a[0][1]), /2026-12-29/);
});

test('Stop: during a loop without end, during a wait, and behind a question', async t => {
  const p = await open(t);
  const s = await stall(p, { Loop: 'set e1 to 5\nrepeat while true\nset b1 to b1 + 1\nend', Wait: 'set b2 to 99\nwait 60 seconds', Again: 'repeat while true\nset b3 to 0\ntell "Again"\nend' });
  await s.button('Loop').click(); await s.stop.waitFor(); await until(async () => +(await s.cell(0, 1).textContent()) > 100, true, 'progress shows:'); await shot(p, 'running');
  // Scrolling and reading still work.
  assert.ok(await p.evaluate(() => T.stage.ask({ ask: 'read', at: { sheet: 's1', row: 0, col: 1, rows: 1, cols: 1 } }).then(r => r.values[0][0].v)) > 100);
  await s.stop.click(); await until(() => s.note.textContent(), 'Stopped. Everything is as it was before.'); assert.deepEqual(await s.all(), START);
  assert.equal(await p.evaluate(() => T.live()), 1, 'the same worker goes on');
  await s.button('Wait').click(); await s.stop.waitFor(); await s.stop.click(); await s.button('Wait').waitFor(); assert.deepEqual(await s.all(), START);
  await s.button('Again').click(); const way = s.dialog.getByRole('button', { name: 'Stop the script' });
  await way.waitFor(); await s.dialog.getByRole('button', { name: 'OK' }).click(); await way.click();
  await until(() => s.dialog.count(), 0); await s.button('Again').waitFor(); assert.deepEqual(await s.all(), START);
  // Formulas live on.
  await p.evaluate(() => T.g.set('b1', 10)); assert.equal(await p.evaluate(() => T.g.get('e1')), 44);
});

test('a script that fails says where, and everything is as it was', async t => {
  const p = await open(t), s = await stall(p, { Break: 'set e1 to 1\nset d2 to 7\nset a1 to ""\nset b1 to 1 / 0\nset c1 to b1 + "x"' });
  const r = s.button('Break'); await r.click();
  await until(async () => /^"Break" stopped at line \d\. .+ Nothing was changed\.Hide$/.test(await s.note.textContent()), true, await s.note.textContent());
  assert.deepEqual(await s.all(), START); await shot(p, 'failed');
  await p.evaluate(() => T.g.set('b3', 6)); assert.deepEqual((await s.all()).map(r => r[4]), [22, 44, null]);
});

test('typing while a script waits is refused in words, and a host waits its turn', async t => {
  const p = await open(t), s = await stall(p, { Slow: 'wait 2 seconds\nset b1 to b1 + 1\nask "Now?" into x' });
  await s.button('Slow').click(); await s.cell(2, 0).click(); await p.keyboard.type('mine'); await p.keyboard.press('Enter');
  await until(async () => (await s.note.textContent()).startsWith("A script is using this sheet. Wait until it's done, or press Stop."), true); await shot(p, 'in-use');
  await until(() => s.cell(2, 0).textContent(), 'Jam');
  await p.evaluate(() => { globalThis.set = T.g.set('b1', 50); });
  await s.dialog.waitFor(); await p.keyboard.type('yes'); await p.keyboard.press('Enter');
  await p.evaluate(() => globalThis.set); await s.prices([50, 1, 5]);
});

test('the worker dies while a question is open: the question goes, the changes too, and nothing runs twice', async t => {
  const p = await open(t), s = await stall(p, { Go: 'set b1 to 77\nask "Well?" into x\nset b2 to 78' }, { keep: 'dies' });
  await p.evaluate(() => T.g.set('c3', 9));
  await s.button('Go').click(); await s.dialog.waitFor(); assert.ok(await p.evaluate(() => T.kill()));
  await until(() => s.dialog.count(), 0); await s.prices([2, 1, 5]); assert.equal(await p.evaluate(() => T.g.get('c3')), 9);
  await s.button('Go').click(); await s.dialog.waitFor(); await p.keyboard.press('Escape'); await s.prices([77, 78, 5]);
  // Taking the sheet away while it asks doesn't keep the page waiting.
  await s.button('Go').click(); await s.dialog.waitFor(); const begun = Date.now(); await p.evaluate(() => T.g.destroy()); assert.ok(Date.now() - begun < 2000);
});

test('a failing script leaves a trace in the console that a tool can read', async t => {
  const p = await open(t), s = await stall(p, {});
  await p.evaluate(() => T.g.apply({ label: 'x', ops: [{ op: 'button', sheet: 's1', id: 'q', label: 'Bad' }, { op: 'script', id: 'half', source: 'to share(n)\n  give 10 / n\nend\n\non click of [Bad]\n  set b1 to 99\n  set b2 to share(0)\nend' }] }));
  await s.button('Bad').click(); await until(() => p.traces.length, 1); const text = p.traces[0], data = JSON.parse(text.split('\n').at(-1));
  if (process.env.SCRIPT_SHOTS) console.log(text);
  assert.match(text, /^> +2 \|   give 10 \/ n$/m); assert.deepEqual([data.gridlet, data.script, data.handler, data.errors.length, data.errors[0].line, data.errors[0].function, data.errors[0].source], ['script_error', 'half', 'click of [Bad]', 1, 2, 'share', 'give 10 / n']);
  await s.prices([2, 1, 5]);
});

test('the editor: write, see mistakes at their line, run, add a button, undo, delete', async t => {
  const p = await open(t, '/test.html'), s = await stall(p, { One: 'set b1 to 3' }, { scripts: true });
  await scripts(s.button); const { dialog } = s, area = dialog.getByRole('textbox', { name: 'The script' });
  await until(() => area.inputValue(), 'on click of [One]\nset b1 to 3\nend\n');
  await dialog.getByRole('button', { name: '+ New script' }).click(); assert.match(await area.inputValue(), /My button/);
  await area.press('ControlOrMeta+a'); await p.keyboard.type('on click of [Two]'); await p.keyboard.press('Enter'); await p.keyboard.type('sett b2 to 4'); await p.keyboard.press('Enter'); await p.keyboard.type('set b3 to\nend');
  await dialog.getByRole('button', { name: 'Run' }).click();
  await until(() => dialog.locator('.say').textContent(), '2 things to fix'); await until(async () => (await dialog.locator('.oops').textContent()).startsWith('Line 2: I don\'t know the word "sett".'), true);
  assert.deepEqual(await dialog.locator('.side .bad').allTextContents(), ['2', '3']); await shot(p, 'mistakes');
  await dialog.getByRole('button', { name: 'Next' }).click(); await until(async () => (await dialog.locator('.oops').textContent()).slice(0, 7), 'Line 3:');
  await area.fill('on click of [Two]\n  set b2 to 4\nend'); await dialog.getByRole('button', { name: /Put a "Two" button/ }).click();
  await until(() => dialog.locator('.say').textContent(), 'The "Two" button is above the sheet now.');
  await dialog.getByRole('button', { name: 'Run', exact: true }).click(); await until(() => dialog.count(), 0); await s.prices([2, 4, 5]);
  await s.cell(0, 0).click(); await p.keyboard.press('Control+z'); await s.prices([2, 1, 5]);
  await s.button('Two').click(); await s.prices([2, 4, 5]);
  // A failure leads back to its line.
  await scripts(s.button); await dialog.locator('nav').getByRole('button', { name: 'Two' }).click(); await area.fill('on click of [Two]\nset b2 to 1 / 0\nset b3 to b2 + 1\nend'); await p.keyboard.press('Escape'); await until(() => dialog.count(), 0);
  await s.button('Two').click(); await s.button('Show me').click(); await dialog.locator('.oops').waitFor(); await until(() => dialog.locator('.side .bad').count(), 1);
  await dialog.getByRole('button', { name: 'Delete' }).click(); await until(() => dialog.count(), 0);
  assert.equal(await p.evaluate(() => T.g.save().then(b => b.scripts.length)), 1);
  await s.button('Undo').last().click(); await until(() => p.evaluate(() => T.g.save().then(b => b.scripts.length)), 2);
  // Even when nothing can be saved, there is a way out.
  await p.evaluate(() => T.g.apply({ label: 'x', ops: [{ op: 'script', id: 's0', source: 'on click of [One]\nwait 60 seconds\nend' }] })); await s.button('One').click(); await s.stop.waitFor();
  await scripts(s.button); await area.fill('on open\nend'); await p.keyboard.press('Escape'); await until(async () => /or press Stop\. Close again/.test(await dialog.locator('.say').textContent()), true);
  await p.keyboard.press('Escape'); await until(() => dialog.count(), 0); await s.stop.click(); await s.button('One').waitFor();
  // Without the option there is no way in.
  await p.evaluate(() => T.make({}, 'b')); const b = p.locator('#b'); await b.getByRole('button', { name: 'Do…' }).click(); await b.getByRole('button', { name: 'Add up column A' }).waitFor(); assert.equal(await b.getByRole('button', { name: 'Scripts…' }).count(), 0);
});

for (const device of ['desktop', 'phone']) test(`a dialog is put together, tried, and changed, on a ${device}`, async t => {
  const p = await open(t, '/test.html', device), s = await stall(p, {}, { scripts: true }), { dialog } = s, press = name => dialog.getByRole('button', { name, exact: true }).click(), folds = dialog.locator('.fold b'), said = dialog.locator('.say');
  const field = name => dialog.getByLabel(name, { exact: true }), rows = () => p.evaluate(() => T.g.read('a4:d5')), source = () => p.evaluate(() => T.g.save().then(b => b.scripts.map(s => s.source))), fold = name => dialog.locator('.fold', { hasText: name }).click();
  await s.button('Do…').click(); await press('Add a dialog…'); await dialog.getByText('What it asks').waitFor();
  // A question for every column, except the one that works itself out.
  assert.deepEqual(await folds.allTextContents(), ['Item', 'Price', 'Many']); assert.deepEqual(await dialog.locator('.fold span').allTextContents(), ['A few words', 'A number', 'A number']); assert.equal(await field('What is it for?').inputValue(), 'Add to Shop'); await shot(p, `build-${device}`);
  await field('What is it for?').fill('New [thing]'); await press('Done'); await until(() => said.textContent(), "This name can't have [ or ] in it."); await field('What is it for?').fill('New thing'); assert.equal(await said.textContent(), '');
  await fold('Item'); await field('Question').fill('What is it called?'); await field('Must be answered').check(); await until(() => folds.first().textContent(), 'What is it called?');
  await press('+ Question'); await press('Done'); await until(() => said.textContent(), 'Write the question first.'); await field('Question').fill('What colour?'); await field('Kind of answer').selectOption('one'); await press('Done'); await until(() => said.textContent(), 'Write at least one choice.');
  await field('The choices, one on each line').fill('Red\n\nBlue "sky"\nRed'); assert.equal(await field('The answer goes in').inputValue(), ''); await shot(p, `build-choices-${device}`);
  await press('Move up'); await press('Move up'); assert.deepEqual(await folds.allTextContents(), ['What is it called?', 'What colour?', 'Price', 'Many']); assert.equal(await dialog.locator('.fold span').nth(1).textContent(), 'Choose one, not kept'); assert.equal(await dialog.getByRole('button', { name: 'Move up' }).evaluate(b => b.getRootNode().activeElement === b), true);
  await fold('Many'); await field('The answer goes in').selectOption('price'); await press('Done'); await until(() => said.textContent(), 'Two questions go in the same column.'); await field('The answer goes in').selectOption('many');
  await press('+ Text'); await field('Text').fill('Nearly there.'); await press('Done'); await until(() => dialog.count(), 0); await until(() => s.note.locator('span').allTextContents(), ['"New thing" is above the sheet now.']).catch(async e => { e.message += ` ${await s.root.evaluate(r => JSON.stringify([...r.querySelector('grid-let').shadowRoot.querySelectorAll('.note, dialog')].map(x => x.outerHTML.slice(0, 600))))}`; throw e; });
  const [first] = await source(); assert.match(first, /^dialog \[New thing\]\n  title "New thing"\n  field item "What is it called\?" needed\n  field colour "What colour\?" from list\("Red", "Blue ""sky"""\)\n/); assert.match(first, /insert row in Shop with item: answer\.item, price: answer\.price, many: answer\.many\n/);
  // It works, and is one step to undo.
  await s.button('Try it').click(); await dialog.getByLabel(/What is it called/).fill('Rice'); await dialog.getByLabel('Blue "sky"').check(); await dialog.getByLabel('Price').fill('2'); await dialog.getByLabel('Many').fill('6'); await shot(p, `built-${device}`); await press('Add'); await until(rows, [['Rice', 2, 6, 12], [null, null, null, null]]);
  await p.evaluate(() => T.g.undo()); await until(rows, [[null, null, null, null], [null, null, null, null]]); await p.evaluate(() => T.g.undo()); await until(() => s.button('New thing').count(), 0); assert.deepEqual(await source(), []); await p.evaluate(() => T.g.redo()); await s.button('New thing').waitFor();
  // From the script and back. What was written there by hand stays.
  await scripts(s.button); const area = dialog.getByRole('textbox', { name: 'The script' }); await until(async () => (await area.inputValue()).startsWith('dialog [New thing]'), true);
  await area.fill(first.replace('  buttons', '  text "Costs " & dialog.price * dialog.many # live\n  buttons').replace('Red', 'Green')); await press('Change the dialog'); await dialog.getByText('What it asks').waitFor();
  assert.deepEqual(await folds.allTextContents(), ['What is it called?', 'What colour?', 'Price', 'Many', 'Nearly there.', 'text "Costs " & dialog.price * dialog.many # live']); assert.equal(await field('When it is filled in').inputValue(), 'Shop');
  await dialog.getByRole('button', { name: 'Many A number' }).click(); await press('Remove'); await field('At its top').fill('Something new'); await p.keyboard.press('Escape'); await until(() => said.textContent(), 'Close again to leave without saving.'); await press('Show the script'); await until(async () => /title "Something new"/.test(await area.inputValue()), true);
  const now = await area.inputValue(); assert.match(now, /price: answer\.price\n/); assert.match(now, /\n  text "Costs " & dialog\.price \* dialog\.many # live\n  buttons "Add", "Cancel"\nend\n/);
  // Now that line asks for something that has gone, which is said at the line.
  await press('Run'); await until(async () => /many/.test(await dialog.locator('.oops').textContent()), true); await press('Close');
});

test('a dialog that only says thank you, and one that only the script can change', async t => {
  const p = await open(t), s = await stall(p, { One: 'set b1 to 3' }, { scripts: true }), { dialog } = s, press = name => dialog.getByRole('button', { name, exact: true }).click(), field = name => dialog.getByLabel(name, { exact: true });
  await s.button('Do…').click(); await press('Add a dialog…'); await field('When it is filled in').selectOption(''); await field('What is it for?').fill('One'); for (let i = 0; i < 3; i++) { await dialog.locator('.fold').first().click(); await press('Remove'); }
  await press('Done'); await until(() => dialog.locator('.say').textContent(), 'Add a question first.'); await press('+ Question'); await field('Question').fill('What is your name?'); assert.equal(await field('The answer goes in').count(), 0); await press('Done');
  await s.button('One 2').click(); await dialog.getByLabel('What is your name?').fill('Ann'); await press('OK'); await until(() => s.note.textContent(), 'Thank you.');
  await scripts(s.button); assert.equal(await dialog.getByRole('button', { name: 'Change the dialog' }).count(), 0); await dialog.locator('nav').getByRole('button', { name: 'One 2' }).click(); const area = dialog.getByRole('textbox', { name: 'The script' });
  await area.fill((await area.inputValue()).replace('"What is your name?"', '(\n"x")')); await press('Change the dialog'); await until(async () => (await dialog.locator('.say').textContent()) !== '', true); assert.ok(await area.isVisible());
});

for (const device of Object.keys(DEVICES)) test(`the lemonade stand on a ${device}`, async t => {
  const p = await open(t, '/', device), root = p.locator('grid-let'), button = name => root.getByRole('button', { name, exact: true }), dialog = root.getByRole('dialog');
  const cell = (r, c) => root.locator(`:is(.pins,.body) [aria-rowindex="${r + 2}"] > [aria-colindex="${c + 2}"]`);
  await button('Change prices').waitFor(); await until(() => cell(0, 3).textContent(), '18.00'); await shot(p, `${device}-stand`);
  const inside = async l => { const b = await l.boundingBox(), v = p.viewportSize(); assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + 1 && b.y + b.height <= v.height + 1, JSON.stringify(b)); if (device !== 'desktop') assert.ok(b.height >= 43.5, `${b.height} is small for a finger`); };
  for (const name of ['Change prices', 'Big order', 'Do…']) await inside(button(name));
  await button('Change prices').click(); await dialog.waitFor(); await inside(dialog.getByRole('button', { name: 'OK' })); await shot(p, `${device}-ask`);
  await dialog.getByRole('button', { name: 'OK' }).click(); await until(() => cell(0, 1).textContent(), '1.75'); await until(() => cell(0, 3).textContent(), '21.00');
  await until(() => root.locator('.note').textContent(), 'Everything now costs 0.25 more.');
  await button('Big order').click(); await dialog.getByRole('button', { name: 'Cookies' }).waitFor(); await shot(p, `${device}-choose`);
  await dialog.getByRole('button', { name: 'Cookies' }).click(); await dialog.getByText('How many?').waitFor(); await dialog.getByRole('button', { name: 'OK' }).click();
  await until(() => dialog.locator('h2').textContent(), '12 Cookies cost 10.80.'); await shot(p, `${device}-tell`); await dialog.getByRole('button', { name: 'OK' }).click(); await until(() => dialog.count(), 0);
  await scripts(button); await dialog.locator('nav button').first().waitFor(); await inside(dialog.getByRole('button', { name: 'Run', exact: true })); await shot(p, `${device}-editor`);
});

test('speed', async () => {
  const rows = 10_000, cells = [{ row: 0, col: 4, content: formula('SUM(total)') }], n = v => ({ t: 'number', v });
  for (let r = 1; r <= rows; r++) cells.push({ row: r, col: 0, content: n(r) }, { row: r, col: 1, content: n(2) });
  const c = await Core.open(book(sheet({ headings: 1, columns: [{ id: 0, name: 'price' }, { id: 1, name: 'many' }, { id: 2, name: 'total', rule: { text: 'price * many', dialect: 'patter' } }], cells })));
  const run = (what, lines) => {
    c.apply({ op: 'script', id: 'x', source: `on open\n${lines}\nend` });
    let best = Infinity;
    for (let i = 0; i < 5; i++) { const t = performance.now(); c.ask({ ask: 'run', script: 'x', handler: 'open' }); best = Math.min(best, performance.now() - t); }
    console.log(`${what}: ${best.toFixed(1)} ms`);
    return best;
  };
  assert.ok(run('1,000,000 turns that count', 'set n to 0\nrepeat 1000000 times\nset n to n + 1\nend\nset g1 to n') < 500);
  assert.ok(run('10,000 cell writes that a rule and its sum depend on', 'repeat for each row in Shop\nset row.price to row.price + 1\nend') < 1000);
  assert.ok(run('the same, reading the rule back each time', 'repeat for each row in Shop\nset row.price to row.price + 1\nset x to row.total\nend') < 2000);
  assert.equal(c.show('E1'), 2 * (rows * (rows + 1) / 2 + 10 * rows));
});

/** Answers for https://shop.example and others, and what was asked. */
async function web(p, answer) {
  const asked = [];
  await p.route(/^https:\/\/[a-z.]*example\//, async route => {
    const r = route.request(), headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    asked.push({ method: r.method(), url: r.url(), body: r.postData(), key: r.headers()['idempotency-key'], token: r.headers()['x-token'] });
    const a = await answer(r.url(), asked.length); if (a) await route.fulfill({ status: 200, ...a, headers: { ...headers, ...a.headers } }).catch(() => {});
  });
  return asked;
}
const SHOP = { shop: { url: 'https://shop.example/api/', credentials: 'omit' } };

test('call: what is sent, what comes back, and no sheet change is lost or kept by mistake', async t => {
  const p = await open(t, undefined, undefined, /Failed to load resource/);
  const asked = await web(p, url => url.includes('/price') ? { json: { price: 7.5, items: [{ n: 1 }, { n: 2 }], message: 'Fresh' } } : url.includes('/text') ? { body: 'just words' } : url.includes('/none') ? { status: 404, json: { message: 'No such thing.' } } : { status: 500, body: 'oops' });
  const s = await stall(p, {
    Price: 'call shop.price with item: a1, when: date(2027, 1, 5), much: b1 / 4, sure: yes, none: blank into answer\nset b1 to answer.data.price\nset n to 0\nrepeat for each x in answer.data.items\nadd x.n to n\nend\ntell answer.ok & answer.status & answer.message & n',
    Find: 'call shop.text using "get" with q: "a&b", tags: list(1, 2), gone: blank into a\ntell a.data & a.ok',
    None: 'call shop.none into a\ntell a.ok & a.status & a.message',
    Broken: 'call shop.broken into a\ntell a.ok & a.status & a.message',
    Moved: 'call here.moved into a\ntell a.ok & a.status & a.message',
    Nobody: 'call bank.money into a\ntell a.message',
    Fails: 'set b2 to 100\ncall shop.price into a\nset b3 to 1 / 0',
  }, { services: { ...SHOP, here: { url: '/service/' } } });
  const says = async (name, want) => { await s.button(name).click(); await until(() => s.dialog.locator('h2').textContent().catch(() => ''), want, name); await p.keyboard.press('Enter'); await s.button(name).waitFor(); };
  await says('Price', 'TRUE200Fresh3'); await s.prices([7.5, 1, 5]);
  const first = asked.shift(); assert.match(first.key, /^[0-9a-f]{32}$/); assert.deepEqual([first.method, first.url, JSON.parse(first.body)], ['POST', 'https://shop.example/api/price', { item: 'Tea', when: '2027-01-05', much: .5, sure: true, none: null }]);
  await says('Find', 'just wordsTRUE'); assert.deepEqual(asked.shift(), { method: 'GET', url: 'https://shop.example/api/text?q=a%26b&tags=1&tags=2', body: null, key: undefined, token: undefined });
  await says('None', 'FALSE404No such thing.'); await says('Broken', 'FALSE500shop.broken said no (500).');
  await says('Moved', "FALSE0here.moved sent this somewhere else, which isn't allowed."); assert.ok(!asked.some(a => a.url.includes('other')));
  await says('Nobody', 'There is no service called bank.money here.');
  await s.button('Fails').click(); await until(() => s.note.textContent().then(t => t.includes('line 4')), true); await s.prices([7.5, 1, 5]);
});

test('call: no connection, too slow, Stop, and a service of the host\'s own', async t => {
  const p = await open(t, undefined, undefined, /Failed to load resource/);
  const asked = await web(p, () => null);
  await p.evaluate(services => { globalThis.sent = []; globalThis.shops = { ...services, own: { url: 'https://own.example/x', headers: async () => ({ 'X-Token': 'secret' }), send: async ({ signal, ...r }) => { sent.push(r); return { status: 201, body: '[1,2]' }; } }, out: { url: 'https://out.example', headers: () => { throw Error('signed out'); } } }; const make = T.make; T.make = o => make({ ...o, services: shops }); }, SHOP);
  const s = await stall(p, { Slow: 'call shop.slow within 0.3 seconds into a\ntell a.message', Long: 'set b1 to 50\ncall shop.long into a\ntell "never"', Own: 'call own using "PUT" with a: 1 into a\ntell sum(a.data) & a.status', Out: 'call out into a\ntell a.message' });
  const says = async (name, want) => { await s.button(name).click(); await until(() => s.dialog.locator('h2').textContent().catch(() => ''), want, name); await p.keyboard.press('Enter'); await s.button(name).waitFor(); };
  await says('Slow', 'shop.slow took too long to answer.');
  await says('Own', '3201'); const [r] = await p.evaluate(() => sent); assert.deepEqual([r.method, r.body, r.headers['X-Token'], r.headers['Idempotency-Key'] === r.id], ['PUT', '{"a":1}', 'secret', true]);
  await says('Out', 'You need to sign in first.');
  await s.button('Long').click(); await s.stop.waitFor(); await s.stop.click(); await s.button('Long').waitFor(); assert.deepEqual(await s.all(), START); assert.equal(await s.dialog.count(), 0);
  const n = asked.length; await p.context().setOffline(true); await says('Slow', "You're offline."); assert.equal(asked.length, n);
});

test('call: another site only if the host or the person says so', async t => {
  const p = await open(t); const asked = await web(p, () => ({ json: 5 }));
  const lines = { Rate: 'call "https://api.example/rate" using "GET" into a\ntell a.ok & a.data & a.message', Plain: 'call "http://api.example/" into a\ntell a.message', Trick: 'call "https://api.example@evil.example/" into a\ntell a.message' };
  let s; const says = async (name, want) => { await s.button(name).click(); await until(() => s.dialog.locator('h2').textContent().catch(() => ''), want, name); };
  const over = async name => { await p.keyboard.press('Enter'); await s.button(name).waitFor(); };
  s = await stall(p, lines); await says('Rate', 'FALSEScripts here may not use api.example.'); await over('Rate');
  await p.evaluate(() => { T.g.destroy(); T.el.remove(); }); s = await stall(p, lines, { sites: ['https://api.example'] });
  await says('Rate', 'TRUE5'); await over('Rate'); await says('Plain', 'A web address has to begin with https://.'); await over('Plain'); await says('Trick', 'A web address has to begin with https://.'); await over('Trick');
  await p.evaluate(() => { T.g.destroy(); T.el.remove(); }); s = await stall(p, lines, { sites: 'ask' }); const n = asked.length;
  const q = 'This script wants to use https://api.example. It can send what is in this sheet there. Is that all right?';
  await says('Rate', q); await shot(p, 'site'); await s.dialog.getByRole('button', { name: 'No' }).click(); await until(() => s.dialog.locator('h2').textContent(), 'FALSEScripts here may not use api.example.'); assert.equal(asked.length, n); await over('Rate');
  await says('Rate', q); await p.keyboard.press('Escape'); await until(() => s.dialog.locator('h2').textContent(), 'FALSEScripts here may not use api.example.'); await over('Rate');
  await says('Rate', q); await s.dialog.getByRole('button', { name: 'Yes' }).click(); await until(() => s.dialog.locator('h2').textContent(), 'TRUE5'); await over('Rate');
  await says('Rate', 'TRUE5'); await over('Rate');
});

test('go to and progress; rows added, sorted and deleted are one step to undo', async t => {
  const p = await open(t); const s = await stall(p, {
    Go: 'go to b2:c3', Column: 'go to Shop.many', Rows: 'repeat for each row in Shop\nif row.price < 2 then\ndelete row\nend\nend\ninsert row in Shop with item: "Rice", price: 3, many: 1\nsort Shop by price down\nset a1 to a1 & "!"',
    Far: 'set n to 0\nrepeat 40 times\nadd 1 to n\nprogress n of 40\nwait 0.05 seconds\nend',
  });
  await p.evaluate(() => { T.g.on('select', r => { globalThis.at = r; }); });
  await s.button('Go').click(); await until(() => p.evaluate(() => globalThis.at), { sheet: 's1', row: 1, col: 1, rows: 2, cols: 2 }, 'go:');
  await s.button('Column').click(); await until(() => p.evaluate(() => globalThis.at?.rows), null);
  await s.button('Far').click(); await until(async () => /^Far: \d+ of 40$/.test(await s.root.locator('.busy').textContent().catch(() => '')), true); await shot(p, 'progress'); await s.button('Far').waitFor();
  await s.button('Rows').click(); await until(async () => (await s.all()).map(r => r.slice(0, 4)), [['Jam!', 5, 2, 10], ['Rice', 3, 1, 3], ['Tea', 2, 3, 6]]);
  await s.cell(0, 0).click(); await p.keyboard.press('Control+z'); await s.prices([2, 1, 5]); assert.deepEqual(await s.all(), START);
});

test('scripts that start by themselves: open, change, undo, and typing on meanwhile', async t => {
  const p = await open(t);
  await p.evaluate(() => { const make = T.make; T.make = o => { o.book.scripts.push({ id: 'auto', source: `on open\ntell "Hello" quietly\nend\non offline\nset e3 to "off"\nend\non change of price\nif row.price > 100 then\ntell "Too much for " & row.item & "."\nundo\nend\nset row.many to row.price * 2\nend` }); return make(o); }; });
  const s = await stall(p, { Nothing: 'set e1 to 1' });
  await until(() => s.note.textContent().catch(() => ''), 'Hello');
  const many = want => until(async () => (await s.all()).map(r => r[2]), want, 'many:');
  // Quickly, one after another: every one is kept, and each starts the script.
  await s.cell(0, 1).click(); await p.keyboard.type('7'); await p.keyboard.press('Enter'); await p.keyboard.type('8'); await p.keyboard.press('Enter'); await p.keyboard.type('9'); await p.keyboard.press('Enter');
  await s.prices([7, 8, 9]); await many([14, 16, 18]);
  // Half typed, the next cell stays as it is.
  await s.cell(0, 1).click(); await p.keyboard.type('5'); await p.keyboard.press('Enter'); await p.keyboard.type('12'); await many([10, 16, 18]); await p.keyboard.type('3'); await p.keyboard.press('Escape'); await s.prices([5, 8, 9]);
  await s.cell(1, 1).click(); await p.keyboard.type('123'); await p.keyboard.press('Enter');
  await until(() => s.dialog.locator('h2').textContent().catch(() => ''), 'Too much for Milk.'); await p.keyboard.press('Enter');
  await s.prices([5, 8, 9]); await many([10, 16, 18]); await until(() => s.dialog.count(), 0);
  await p.context().setOffline(true); await until(async () => (await s.all())[2][4], 'off'); await p.context().setOffline(false);
  await s.button('Nothing').click(); await until(async () => (await s.all())[0][4], 1);
});

const FORM = `dialog [New order]
  title "New order"
  field name "Who is it for?" needed
  field item "What would they like?" from Shop.item
  field quantity "How many?" as number start 1
  field when "When?" as date
  field gift "Is it a present?" as yes no
  field message "Message on the card" as long text when dialog.gift
  field extras "Anything with it?" from list("Straw", "Ice", "Lid") as several
  field place "Where to?" from list("Home", "School", "Park", "Beach", "Shop", "Zoo") needed
  text "Cost: " & 2 * dialog.quantity
  buttons "Add order", "Cancel"
  on check
    if dialog.quantity > 100 then
      mark dialog.quantity with "The most we can send is 100."
    end
  end
  on change of item
    set dialog.quantity to 5
  end
end
`;
const withForm = (p, lines) => p.evaluate(source => T.g.apply({ label: 'x', ops: [{ op: 'button', sheet: 's1', id: 'q', label: 'Order' }, { op: 'script', id: 'form', source }] }), FORM + click('Order', lines ?? 'open [New order] with name: "Ann" into a\nset a1 to a.button & "/" & a.name & "/" & a.item & "/" & a.message & "/" & a.place\nset b1 to a.quantity\nset c1 to a.when\nset a2 to howmany(a.extras)'));

for (const device of Object.keys(DEVICES)) test(`a dialog of one's own on a ${device}`, async t => {
  const p = await open(t, '/test.html', device), s = await stall(p, {}); await withForm(p); const { dialog } = s;
  const field = name => dialog.getByLabel(name), live = () => dialog.locator('.text').textContent(), press = name => dialog.getByRole('button', { name, exact: true }).click();
  const focus = () => p.evaluate(() => T.el.querySelector('grid-let').shadowRoot.activeElement?.id ?? '');
  await s.button('Order').click(); await dialog.waitFor();
  assert.equal(await dialog.locator('h2').textContent(), 'New order'); assert.equal(await field(/^Who/).inputValue(), 'Ann'); assert.equal(await live(), 'Cost: 2');
  if (device === 'desktop') assert.equal(await focus(), await field(/^Who/).getAttribute('id'));
  assert.equal(await field(/^Message/).count(), 0);
  await shot(p, `${device}-dialog`);
  // Live, without the caret going anywhere.
  await field(/^How/).fill(''); await field(/^How/).pressSequentially('12', { delay: 30 }); await until(live, 'Cost: 24'); assert.equal(await field(/^How/).inputValue(), '12');
  await field('Milk').check(); await until(live, 'Cost: 10', 'on change of item:'); assert.equal(await field(/^How/).inputValue(), '5');
  await field(/^Is it/).check(); await field(/^Message/).waitFor(); await field(/^Message/).fill('Hi\nyou');
  await field(/^When/).fill('2027-01-05'); await field('Ice').check(); await field('Lid').check();
  // The first button looks at everything, and goes to the first thing that is wrong.
  await field(/^Who/).fill(' '); await field(/^How/).fill('lots'); await press('Add order');
  await until(() => dialog.locator('.entry .wrong:not([hidden])').count(), 3); await until(focus, await field(/^Who/).getAttribute('id')); await shot(p, `${device}-dialog-wrong`);
  assert.equal(await field(/^Who/).getAttribute('aria-invalid'), 'true'); assert.equal(await field(/^How/).inputValue(), 'lots', 'what was typed stays');
  await field(/^Who/).fill('Bo'); await until(() => dialog.locator('.entry .wrong:not([hidden])').count(), 2);
  await field(/^Where/).selectOption('Beach'); await field(/^How/).fill('101'); await field(/^How/).press('Enter');
  await until(() => dialog.locator('.entry .wrong:not([hidden])').allTextContents(), ['The most we can send is 100.']);
  await field(/^How/).fill('100'); await press('Add order');
  await until(() => dialog.count(), 0); await s.button('Order').waitFor();
  const a = await s.all(); assert.deepEqual([a[0][0], a[0][1], a[1][0]], ['Add order/Bo/Milk/Hi\nyou/Beach', 100, 2]); assert.match(JSON.stringify(a[0][2]), /2027-01-05/);
  // The other ways out ask for nothing.
  await s.button('Order').click(); await field(/^How/).fill('x'); await press('Cancel'); await until(async () => (await s.all())[0][0], 'Cancel/Ann////'.slice(0, 13));
  await s.button('Order').click(); await dialog.waitFor(); await p.keyboard.press('Escape'); await until(() => dialog.count(), 0); await until(async () => (await s.all())[0][0], '/Ann///');
  // Stop is there too.
  await s.button('Order').click(); await dialog.getByRole('button', { name: 'Stop the script' }).click(); await until(() => dialog.count(), 0);
});

test('questions and other dialogs on top of a dialog, and pressing before the script is ready', async t => {
  const p = await open(t), s = await stall(p, {}), { dialog } = s;
  await p.evaluate(source => T.g.apply({ label: 'x', ops: [{ op: 'button', sheet: 's1', id: 'q', label: 'Go' }, { op: 'script', id: 'form', source }] }), `dialog inner
  field b "B"
end
dialog outer
  field a "A"
  field c "C"
  on change of a
    ask "Really?" as yes no into x
    wait 0.3 seconds
    open inner with b: dialog.a into y
    set dialog.c to y.b & x
  end
end
on click of [Go]
  open outer into z
  set a1 to z.a & z.c & z.button
end`);
  await s.button('Go').click(); await dialog.getByLabel('A', { exact: true }).fill('one'); await p.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Yes' }).click(); await dialog.getByLabel('B', { exact: true }).waitFor(); assert.equal(await dialog.getByLabel('B', { exact: true }).inputValue(), 'one');
  await dialog.getByLabel('B', { exact: true }).fill('two'); await p.keyboard.press('Enter');
  await dialog.getByLabel('C', { exact: true }).waitFor(); assert.match(await dialog.getByLabel('C', { exact: true }).inputValue(), /^two/); assert.equal(await dialog.getByLabel('A', { exact: true }).inputValue(), 'one');
  await p.keyboard.press('Enter'); await until(() => dialog.count(), 0); await until(async () => /^onetwo.*OK$/.test((await s.all())[0][0]), true);
});

test('a host shows a dialog in its own way', async t => {
  const p = await open(t), s = await stall(p, {}); await withForm(p);
  await p.evaluate(() => { globalThis.seen = []; T.g.on('dialog', d => { seen.push(d); globalThis.acts = d.take(x => { seen.push(x); }); }); });
  await s.button('Order').click(); const last = () => p.evaluate(() => { const d = seen.at(-1); return d && { title: d.title, marks: d.marks.map(m => m.field), parts: d.parts.map(x => x.text ?? `${x.field}=${JSON.stringify(x.value)}`), choices: d.parts[1].choices }; });
  await until(last, { title: 'New order', marks: [], parts: ['name="Ann"', 'item=null', 'quantity=1', 'when=null', 'gift=false', 'extras=[]', 'place=null', 'Cost: 2'], choices: ['Tea', 'Milk', 'Jam'] });
  assert.equal(await s.dialog.count(), 0);
  await p.evaluate(() => acts.change('item', { name: 'Cy', item: 2, quantity: 3 }));
  await until(last, { title: 'New order', marks: [], parts: ['name="Cy"', 'item=2', 'quantity=5', 'when=null', 'gift=false', 'extras=[]', 'place=null', 'Cost: 10'], choices: ['Tea', 'Milk', 'Jam'] });
  await p.evaluate(() => acts.press(0, {})); await until(async () => (await last()).marks, ['place']);
  await p.evaluate(() => acts.press(0, { place: 5, quantity: '7' })); await until(last, null); await until(async () => (await s.all())[0].slice(0, 2), ['Add order/Cy/Jam//Zoo', 7]);
});
test('the host runs a few lines once: one undo, questions as usual, and nothing changed when it goes wrong', async t => {
  const p = await open(t); const s = await stall(p, {}), run = (x, o) => p.evaluate(([x, o]) => T.g.run(x, o).then(r => ({ ...r, tx: !!r.tx }), e => `${e.code}: ${e.message}`), [x, o]), prices = () => p.evaluate(() => T.g.read('b1:b3').then(r => r.flat())), scripts = () => p.evaluate(() => T.g.save().then(b => b.scripts.length));
  const each = 'repeat for each row in Sheet1\n  set row.price to row.price * 2\nend', name = await p.evaluate(() => T.g.save().then(b => b.sheets[0].name)); const all = each.replace('Sheet1', name);
  assert.equal((await run(all)).tx, true); assert.deepEqual(await prices(), [4, 2, 10]); assert.equal(await scripts(), 0); await p.evaluate(() => T.g.undo()); assert.deepEqual(await prices(), [2, 1, 5]);
  assert.match(await run('set b1 to 9\nset b2 to worth'), /^bad_value: Line 2: .*worth/); assert.match(await run(`set b1 to 9\nset b2 to 1 / 0`), /^bad_value: Line 2: /); assert.deepEqual(await prices(), [2, 1, 5]);
  const asked = run('ask "How much?" as number into n\nset b1 to n'); await s.dialog.getByText('How much?').waitFor(); await p.keyboard.type('7'); await p.keyboard.press('Enter'); assert.equal((await asked).tx, true); assert.deepEqual(await prices(), [7, 1, 5]);
  assert.match(await run('set b1 to 1', { sheet: 'Nowhere' }), /^unknown: /);
});
test('with nothing on the screen a script may tell, but not ask, call, send or wait; and a book that isn\'t trusted stays so', async t => {
  const p = await open(t); const got = await p.evaluate(async () => {
    const g = await T.createGridlet(document.createElement('div'), { assetBase: '/gridlet/', view: null, trusted: false, book: [{ item: 'Tea', price: 2 }], services: { shop: { url: 'https://shop.example' } } }), run = x => g.run(x).then(r => [!!r.tx, r.said], e => e.code);
    const all = await Promise.all([run('tell "a"\ntell "b" quietly\nset b1 to 3'), run('ask "x" into y'), run('call shop.x into y'), run('set b1 to 8\nwait 1 seconds'), run('tell Sheet1.price & ""').then(x => x), g.get('b1')]); await g.destroy(); return all;
  });
  assert.deepEqual(got.slice(0, 4), [[true, ['a', 'b']], 'needs_view', 'needs_view', 'needs_view']); assert.equal(await p.evaluate(async () => { const g = await T.createGridlet(document.createElement('div'), { assetBase: '/gridlet/', view: null, readOnly: true }); const r = await g.run('set a1 to 1').catch(e => e.code); await g.destroy(); return r; }), 'read_only');
});
