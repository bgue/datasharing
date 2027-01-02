// Opening and saving Gridlet's own files and CSV, on the real core in a real browser, under a strict page policy. FILES_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { launch, patient } from './browser.mjs';

let browser, site;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body><input id=before>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({
    core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:420px}' },
  }))]);
});
after(async () => { await browser?.close(); site?.close(); });

const DEVICES = { desktop: { viewport: { width: 1100, height: 760 } }, phone: { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } };
const until = async (f, want, what = '') => {
  let got; const stop = Date.now() + patient(6000);
  for (;;) { got = await f(); try { assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); }
};
async function start(t, options = {}, device = 'desktop') {
  const ctx = await browser.newContext({ ...DEVICES[device], locale: 'en-US', deviceScaleFactor: process.env.FILES_SHOTS ? 2 : 1 }), p = await ctx.newPage(), errors = [], asked = [];
  p.setDefaultTimeout(patient(8000)); p.on('request', r => asked.push(r.url()));
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T);
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  await p.evaluate(o => T.make({ book: [{ item: 'Tea', price: 2 }], scripts: true, extensions: ['files'], ...o }), options);
  const root = p.locator('#a'), dialog = root.getByRole('dialog'), press = name => dialog.getByRole('button', { name, exact: true }).click(), title = want => until(() => dialog.locator('h2').textContent(), want);
  const act = async name => { await root.getByRole('button', { name: 'Do…' }).click(); await press(name); };
  return { p, root, dialog, press, errors, act, title, note: root.locator('.note'), asked: () => asked.filter(a => /gridlet-files/.test(a)).length, got: r => asked.filter(a => r.test(a)).length,
    pick: async (name, text) => { const wait = p.waitForEvent('filechooser'); await act('Open a file…'); await (await wait).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) }); },
    saves: async (name, then) => { const wait = p.waitForEvent('download'); await act(name); await then?.(); const d = await wait; return [d.suggestedFilename(), String(await readFile(await d.path()))]; },
    read: at => p.evaluate(at => T.g.read(at), at), shot: async n => { if (process.env.FILES_SHOTS) await p.screenshot({ path: `${process.env.FILES_SHOTS}/${n}.png` }); } };
}
const table = d => d.locator('.peek tr').evaluateAll(rows => rows.map(r => [...r.cells].map(c => c.textContent)));

for (const device of ['desktop', 'phone']) test(`a CSV file is shown before it is opened, and can be put right, on a ${device}`, async t => {
  const s = await start(t, {}, device), { p, dialog } = s; assert.equal(s.asked(), 0);
  await s.pick('My stall.csv', 'Item;Price;Day;Code\nTea;1,50;03/04/2026;007\nCake;12,25;05/04/2026;=1+1\n'); await s.title('Open "My stall.csv"?'); await s.shot(`csv-${device}`);
  assert.deepEqual((await table(dialog)).slice(0, 2), [['Item', 'Price', 'Day', 'Code'], ['Tea', '1.50', 'Mar 4, 2026', '007']]);
  assert.match(await dialog.locator('.sure').textContent(), /^"03\/04\/2026" could be March 4 or April 3\./); // nothing in the file tells, so it asks
  await dialog.getByLabel('Dates').selectOption('dmy'); await until(async () => (await table(dialog))[1][2], 'Apr 3, 2026'); await dialog.getByText('Does it look wrong?').click();
  await dialog.getByLabel('Decimals').selectOption('.'); await until(async () => (await table(dialog))[1][1], '1,50'); await dialog.getByLabel('Decimals').selectOption(',');
  const names = dialog.getByLabel('The first row has the names'); await names.uncheck(); await until(async () => (await table(dialog))[0][0], 'Item'); await names.check(); await s.shot(`csv-right-${device}`);
  await s.press('Open it'); await s.title('It\'s open.'); assert.match(await dialog.textContent(), /2 rows and 4 columns\..*1 cell begins with =/); await s.shot(`csv-open-${device}`); await s.press('OK');
  assert.deepEqual(await p.evaluate(async () => [await T.g.get('a1'), await T.g.get('b2'), (await T.g.get('c1')).getMonth(), await T.g.get('d1'), await T.g.get('d2'), (await T.g.save()).sheets[0].name]), ['Tea', 12.25, 3, '007', '=1+1', 'My stall']);
  await until(async () => /Item.*Price.*1\.50/s.test(await s.root.locator('.app').innerText()), true); await s.shot(`csv-sheet-${device}`);
});
test('a sheet is saved as CSV, and asks about text that looks like formulas', async t => {
  const s = await start(t), { p } = s; await p.evaluate(() => T.g.type('b2', '=b1*2'));
  assert.deepEqual(await s.saves('Save this sheet as CSV'), ['Sheet1.csv', 'item,price\r\nTea,2\r\n,4\r\n']); await until(async () => /"Sheet1\.csv" is ready\. It holds the values/.test(await s.note.textContent()), true);
  await p.evaluate(() => T.g.set('a2', '=cmd()'));
  assert.equal((await s.saves('Save this sheet as CSV', async () => { await s.title('Some text looks like formulas'); await s.shot('risky'); await s.press('Put a \' in front'); }))[1], "item,price\r\nTea,2\r\n'=cmd(),4\r\n");
  await until(() => s.dialog.count(), 0);
  assert.equal((await s.saves('Save this sheet as CSV', () => s.press('Leave as is')))[1], 'item,price\r\nTea,2\r\n=cmd(),4\r\n');
});
test('a copy is saved and opened again, with its scripts off until they are allowed', async t => {
  const s = await start(t), { p, dialog, root } = s;
  await p.evaluate(async () => { await T.g.type('b2', '=b1*2'); await T.g.apply({ ops: [{ op: 'button', sheet: 's1', id: 'go', label: 'Go' }, { op: 'script', id: 'go', source: 'on click of [Go]\n  set a5 to 9\nend' }] }); });
  const [name, text] = await s.saves('Save a copy'); assert.equal(name, 'Sheet1.gridlet.json');
  await p.evaluate(() => T.g.load([['other']])); await until(() => s.read('a1'), [['other']]);
  const again = async allow => { await s.pick(name, text); await s.title(`Open "${name}"?`); await s.shot('scripts'); if (allow) await dialog.getByLabel('Let its scripts run').check(); await s.press('Open it'); };
  await again(false); await s.title('It\'s open.'); assert.match(await dialog.textContent(), /Its scripts are off\./); await s.press('OK');
  await until(() => s.read('b1:b2'), [[2], [4]]); await root.getByRole('button', { name: 'Go' }).click(); await until(async () => /scripts are off/.test(await root.locator('.app').innerText()), true); assert.equal(await p.evaluate(() => T.g.get('a5')), null);
  await p.evaluate(() => T.g.load([['other']])); await again(true); await until(async () => /It's open/.test(await s.note.textContent()), true);
  await root.getByRole('button', { name: 'Go' }).click(); await until(() => p.evaluate(() => T.g.get('a5')), 9);
});
test('what is open can be saved first, and then the question comes back', async t => {
  const s = await start(t), wait = s.p.waitForEvent('download'); await s.pick('b.csv', '1,2\n3,4\n'); await s.press('Save this one first'); assert.equal((await wait).suggestedFilename(), 'Sheet1.gridlet.json');
  await s.title('Open "b.csv"?'); await s.press('Open it'); await until(() => s.read('a1:b2'), [[1, 2], [3, 4]]);
});
test('a file that can\'t be opened changes nothing', async t => {
  const s = await start(t);
  for (const [name, text, why] of [['a.json', '{"a":1}', /not a Gridlet file/], ['a.xlsx', 'PK\x03\x04', /can't be opened here/], ['a.csv', 'a\0b', /can't be opened here/]]) { await s.pick(name, text); await s.title('That didn\'t work'); assert.match(await s.dialog.textContent(), why); await s.press('OK'); }
  await s.pick('a.csv', '\n\n'); await s.press('Open it'); await s.title('That didn\'t work'); assert.match(await s.dialog.textContent(), /nothing in this file/); await s.press('OK');
  assert.deepEqual(await s.read('a1:b1'), [['Tea', 2]]);
});
test('a host gives CSV text as a book, and opens and saves files itself', async t => {
  const s = await start(t, { book: 'item,price\nTea,2\nCake,3.5\n', extensions: [] }), { p } = s;
  assert.deepEqual(await p.evaluate(() => T.g.read('price')), [2, 3.5]);
  await s.root.getByRole('button', { name: 'Do…' }).click(); assert.ok(!/file|CSV|copy of/i.test(await s.dialog.innerText())); await p.keyboard.press('Escape');
  assert.deepEqual(await p.evaluate(async () => {
    const { file, risky } = await T.g.saveFile({ as: 'csv' }), text = await file.text(), copy = (await T.g.saveFile({ as: 'gridlet' })).file;
    await T.g.load('a;b\n1,5;2\n'); const a = await T.g.get('a1');
    const { csv, summary } = await T.g.openFile(new Blob(['a,b\n03/04/2026,x\n']), { csv: { dates: 'dmy' } }), day = (await T.g.get('a1')).getDate();
    await T.g.openFile(copy); return [text, risky, a, csv, summary, day, await T.g.get('b2'), await T.code(T.g.saveFile({ as: 'csv', sheet: 'None' })), await T.code(T.g.saveFile()), await T.code(T.g.load(''))];
  }), ['item,price\r\nTea,2\r\nCake,3.5\r\n', 0, 1.5, { separator: ',', decimal: '.', dates: 'dmy', names: true }, '1 row and 2 columns.', 3, 3.5, 'unknown', 'not_on', 'bad_file']);
});
test('the part that only scripts need comes with the first script, or beforehand where people may write some', async t => {
  const s = await start(t, { scripts: false }), { p } = s, asked = () => p.evaluate(() => performance.now()).then(() => s.got(/gridlet_scripts/));
  await p.evaluate(() => T.g.type('b2', '=b1*2')); await p.evaluate(() => T.g.undo()); assert.equal(await asked(), 0);
  await p.evaluate(() => T.g.apply({ ops: [{ op: 'button', sheet: 's1', id: 'go', label: 'Go' }, { op: 'script', id: 'go', source: 'on click of [Go]\n  set a5 to 9\nend' }] }));
  await s.root.getByRole('button', { name: 'Go' }).click(); await until(() => p.evaluate(() => T.g.get('a5')), 9); assert.equal(await asked(), 1);
  const book = await p.evaluate(() => T.g.save()); await p.evaluate(b => T.make({ book: b }, 'b'), book); assert.equal(await asked(), 2); // at once, with the core
  await p.evaluate(() => T.make({ scripts: true }, 'c')); await until(asked, 3);
});
test('without the part for scripts, or the script editor, the sheet goes on and says what is missing', async t => {
  const s = await start(t), { p } = s; let gone = true;
  await p.context().route(/gridlet[-_](scripts|writer)/, r => gone ? r.abort() : r.continue());
  await p.evaluate(() => T.make({}, 'b')); await p.evaluate(() => T.g.set('a1', 4)); // no `scripts`, so nothing was asked for
  const add = () => p.evaluate(() => T.g.apply({ ops: [{ op: 'script', id: 'go', source: 'on click of [Go]\n  set a5 to 9\nend' }] }).then(() => 'fine', e => `${e.code} ${e.message}`));
  const said = await add(); assert.match(said, /^no_files .*gridlet_scripts/); assert.equal(await p.evaluate(() => T.g.get('a1')), 4);
  const whole = await p.evaluate(() => T.g.save()).then(b => p.evaluate(b => T.g.load(b).then(() => 'fine', e => e.code), { ...b, scripts: [{ id: 'x', source: 'on open\nend' }] }));
  assert.equal(whole, 'no_files'); assert.equal(await p.evaluate(() => T.g.get('a1')), 4);
  gone = false; assert.equal(await add(), 'fine'); assert.equal(await p.evaluate(() => T.g.get('a1')), 4);
  gone = true; await p.evaluate(() => T.make({ scripts: true }, 'c')); const c = p.locator('#c'), open = async () => { await c.getByRole('button', { name: 'Do…' }).click(); await c.getByRole('button', { name: 'Scripts…' }).click(); };
  await open(); await c.getByText(/gridlet-writer\.js/).first().waitFor();
  gone = false; await open(); await c.getByRole('textbox', { name: 'The script' }).waitFor();
  for (let i = s.errors.length; i--;) if (s.errors[i] === 'Failed to load resource: net::ERR_FAILED') s.errors.splice(i, 1); // the browser's own
});
