// A SurveyJS form in a real browser: opened from a file, filled in, handed in as SurveyJS would, and saved again. SURVEY_SHOTS=folder keeps screenshots.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { makeService } from './forms/service.mjs';
import { launch, patient } from './browser.mjs';

let browser, site; const service = makeService();
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>t</title><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({ core: process.env.GRIDLET_CORE ?? buildCore(), service: (q, a) => service.handle(q, a), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': 'body{margin:8px;font-family:Arial}#a>grid-let{height:740px}' } }))]);
});
after(async () => { await browser?.close(); site?.close(); });
const until = async (f, want, what = '') => { let got; const stop = Date.now() + patient(7000); for (;;) { got = await f(); try { want instanceof RegExp ? assert.match(String(got), want) : assert.deepEqual(got, want); return; } catch (e) { if (Date.now() > stop) { e.message = `${what} ${e.message}`; throw e; } } await new Promise(r => setTimeout(r, 20)); } };
const FORM = { title: 'Pizza order', elements: [{ type: 'text', name: 'q1', title: 'Your name', isRequired: true }, { type: 'radiogroup', name: 'size', title: 'What size?', choices: [{ value: 1, text: 'Small' }, { value: 2, text: 'Large' }] }, { type: 'checkbox', name: 'toppings', description: 'As many as you like', visibleIf: '{size} = 2', choices: ['Ham', { value: 'e', text: 'Egg' }, 'Salt, fine'] }, { type: 'boolean', name: 'sure', title: 'Are you sure?' }, { type: 'comment', name: 'note', visibleIf: "{toppings} contains 'e'" }, { type: 'file', name: 'photo' }] };
async function start(t, options = {}, more = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, locale: 'en-US' }), p = await ctx.newPage(), errors = [], asked = []; p.setDefaultTimeout(patient(7000)); service.requests.length = 0; service.taken.clear(); service.behave = more.behave ?? (() => undefined);
  p.on('pageerror', e => errors.push(String(e.stack))); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on('request', r => asked.push(r.url()));
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T); t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  await p.evaluate(o => T.make({ extensions: ['survey'], scripts: true, services: { pizza: { url: '/service/pizza', answers: 'plain', ...o.pizza } }, forms: { 'Pizza order': { service: 'pizza' } }, book: [{ item: 'Tea' }], ...o.options }), { options, pizza: more.service ?? {} });
  const root = p.locator('#a'), dialog = root.getByRole('dialog'), form = p.locator('.form'), press = n => dialog.getByRole('button', { name: n, exact: true }).click(), act = async n => { await root.getByRole('button', { name: 'Do…' }).click(); await press(n); };
  const field = n => form.locator('.fields:not([inert])').getByLabel(n, { exact: true }).and(form.locator('input,select,textarea'));
  return { p, root, dialog, form, field, press, act, asked: r => asked.filter(a => r.test(a)).length, state: () => form.locator('.state').textContent(), shot: async n => { if (process.env.SURVEY_SHOTS) await p.screenshot({ path: `${process.env.SURVEY_SHOTS}/${n}.png` }); }, open: async (json, name = 'form.json') => { const wait = p.waitForEvent('filechooser'); await act('Open a SurveyJS form…'); await (await wait).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(typeof json === 'string' ? json : JSON.stringify(json)) }); } };
}
test('a form is opened, filled in and handed in as SurveyJS would', async t => {
  const s = await start(t, {}, { service: { accept: 'any' }, behave: () => [200, 'Thanks!'] }), { p, form, dialog, field } = s; assert.equal(s.asked(/gridlet-survey/), 0);
  await s.open(FORM); await s.press('Open it'); await until(() => dialog.textContent(), /5 questions, a column for each.*Questions of the kind file: "photo"/); await s.shot('opened'); await s.press('OK'); assert.equal(s.asked(/gridlet-survey/), 1);
  await s.act('Fill in as a form'); await field('Your name').fill('Ann'); assert.equal(await form.getByText('As many as you like').isVisible(), false);
  await field('What size?').selectOption({ label: 'Large' }); const group = form.getByRole('group', { name: 'toppings' }); await group.waitFor();
  await group.getByText('Egg').click(); await group.getByText('Salt, fine').click(); await field('note').fill('Two\nlines'); await field('Are you sure?').selectOption({ label: 'Yes' }); await s.shot('form');
  await until(() => p.evaluate(() => T.g.read('a1:e1')), [['Ann', 2, 'e, Salt, fine', true, 'Two\nlines']]);
  await s.press('Submit'); await until(s.state, 'Sent.');
  const [{ entry, id }] = service.requests; assert.deepEqual(entry, { q1: 'Ann', size: 2, toppings: ['e', 'Salt, fine'], sure: true, note: 'Two\nlines' }); assert.ok(id.length > 20);
  // What isn't asked any more isn't sent, and what is there comes back.
  await field('What size?').selectOption({ label: 'Small' }); await until(() => group.isVisible(), false); await s.press('Submit again'); await until(() => service.requests.length, 2); assert.deepEqual(service.requests[1].entry, { q1: 'Ann', size: 1, sure: true, note: 'Two\nlines' });
  await until(s.state, 'Sent.'); await field('What size?').selectOption({ label: 'Large' }); await until(() => group.locator('input').evaluateAll(l => l.map(i => i.checked)), [false, true, true]);
});
test('it is saved as a form again, and a service can point at a question by its own name', async t => {
  const s = await start(t, {}, { behave: e => e.q1 === 'Bob' ? [422, { problems: [{ field: 'q1', message: 'Not Bob.' }] }] : undefined }), { p, form, field } = s; await s.open(FORM); await s.press('Open it'); await s.press('OK');
  const wait = p.waitForEvent('download'); await s.act('Save as a SurveyJS form'); const d = await wait; assert.match(d.suggestedFilename(), /^Pizza[ _]order\.json$/); // Safari's engine on Linux writes _ for a space
  const saved = JSON.parse(await readFile(await d.path())); assert.deepEqual(saved.pages[0].elements, FORM.elements.slice(0, 5));
  await p.evaluate(() => T.g.openForm('Pizza order')); await field('Your name').fill('Bob'); await s.press('Submit'); await until(() => form.locator('.wrong:visible').allTextContents(), ['Not Bob.']);
  assert.match(await p.evaluate(() => T.g.submit('Pizza order!1:2').then(() => '', e => `${e.code} ${e.message}`)), /^bad_range "pizza" takes plain answers/);
});
test('without the extension it is refused, and files that aren\'t forms are too', async t => {
  const off = await start(t, { extensions: ['files'] }); assert.match(await off.p.evaluate(f => T.g.openFile(new File([JSON.stringify(f)], 'x.json')).then(() => '', e => `${e.code} ${e.message}`), FORM), /^not_on .*'survey'/); assert.equal(await off.p.evaluate(() => T.g.get('a1')), 'Tea');
  const s = await start(t); await s.open('{"a": 1}'); await until(() => s.dialog.textContent(), /This is not a Gridlet file/); await s.press('OK'); assert.equal(await s.p.evaluate(() => T.g.get('a1')), 'Tea');
});
