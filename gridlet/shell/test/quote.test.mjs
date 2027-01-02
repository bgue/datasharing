// The quote (demo/quote.html), from draft to sent: two people, an AI's script, and no connection for a while.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { launch, patient } from './browser.mjs';

const none = !process.env.GRIDLET_CORE && 'needs GRIDLET_CORE';
let s, b; before(async () => { if (!none) { s = await serve(); b = await launch(); } }); after(async () => { await b?.close(); s?.close(); });

test('a quote goes through its steps, and what happened offline arrives in order', { skip: none }, async () => {
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }), wrong = []; p.setDefaultTimeout(patient(8000));
  p.on('pageerror', e => wrong.push(e.message)); p.on('console', m => m.type() === 'error' && wrong.push(m.text()));
  const g = p.locator('grid-let'), d = g.getByRole('dialog'), key = name => g.getByRole('button', { name, exact: true });
  const has = (id, text) => p.locator(id).filter({ hasText: text }).waitFor();
  const step = async (action, why, then) => {
    await key('Next step').click(); await d.getByLabel(action).check(); await d.getByRole('textbox').fill(why); await d.getByRole('button', { name: 'Go on' }).click();
    await p.locator('#chart [aria-current]').filter({ hasText: then }).waitFor();
  };
  await p.goto(s.url + '/quote.html'); await has('#total', '$423.10'); await has('#next', 'Ann can');

  await p.click('#add'); await key('Discount').click(); await d.getByRole('textbox').fill('50'); await d.getByRole('button', { name: 'Apply' }).click();
  await d.getByText('no more than 30').waitFor(); await d.getByRole('textbox').fill('10'); await d.getByRole('button', { name: 'Apply' }).click();
  await has('#total', '$380.94'); await has('#log', 'L1 price: 3.25 → 2.93');

  await step('ask Ben to check it', 'Took 10% off', 'waiting'); await has('#got', 'Step 1: waiting'); await has('#next', 'Waiting for Ben.');
  // Nobody can change it now, and Ann can't approve it herself.
  await g.getByRole('gridcell', { name: '30', exact: true }).dblclick(); await p.keyboard.press('ControlOrMeta+a'); await p.keyboard.type('99'); await p.keyboard.press('Enter');
  await g.getByText('quantity can\'t be changed at the moment.').waitFor(); await p.keyboard.press('Escape'); await has('#total', '$380.94');
  // The delivery form doesn't ask for a date yet.
  const form = g.locator('.form'), delivery = async f => { await p.click('#delivery'); await form.getByText('Who do we talk to?').waitFor(); await f(); await form.getByRole('button', { name: 'Done' }).click(); await form.waitFor({ state: 'detached' }); }, when = form.getByText('When should we deliver?'), order = form.getByText('What is their order number?');
  // Not even for a moment, while the form is being put together.
  await g.evaluate(el => { globalThis.flashed = []; new MutationObserver(() => { for (const f of el.shadowRoot.querySelectorAll('.form .field')) if (!f.hidden) flashed.push(f.textContent); }).observe(el.shadowRoot, { childList: true, subtree: true, attributes: true }); });
  await delivery(async () => { assert.deepEqual((await p.evaluate(() => flashed)).filter(t => /When should|order number/.test(t)), []); assert.equal(await when.isVisible(), false); assert.equal(await order.isVisible(), false); assert.equal(await form.locator('input:visible').count(), 0); });
  await key('Next step').click(); await d.getByText('nothing Ann can do').waitFor(); await d.getByRole('button', { name: 'OK' }).click();

  await p.selectOption('#who', 'Ben'); await has('#next', 'Ben can'); await step('approve it', 'Fine by me', 'approved'); await has('#got', 'Step 2: approved');
  await p.selectOption('#who', 'Ann'); await has('#next', 'Ann can'); await p.check('#offline');
  // It can't be sent without a date.
  await key('Next step').click(); await d.getByLabel('send it to the customer').check(); await d.getByRole('textbox').fill('Too soon'); await d.getByRole('button', { name: 'Go on' }).click();
  await d.getByText('First fill in when to deliver').waitFor(); await d.getByRole('button', { name: 'OK' }).click();
  await delivery(async () => { await when.waitFor(); assert.equal(await order.isVisible(), false); await form.locator('input[type=date]').fill('2027-03-09'); });
  await step('send it to the customer', 'By e-mail', 'sent'); await delivery(async () => { await order.waitFor(); await form.locator('input:visible').fill('PO 0071'); });
  await step('the customer said yes', 'She rang', 'accepted');
  await delivery(async () => { await order.waitFor(); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT }); assert.equal(await form.locator('input[type=date]').isVisible(), false); assert.match(await form.locator('output:visible').nth(1).textContent(), /2027/); });
  await has('#waiting', '4 waiting'); await has('#history', 'Ann: She rang (not sent yet)'); assert.equal(await p.locator('#got li').count(), 2);
  await p.selectOption('#who', 'Ben'); await has('#waiting', 'Ann has steps waiting'); assert.equal(await p.inputValue('#who'), 'Ann');
  // The history is only for reading, and what is in it can't be undone.
  await g.getByRole('tab', { name: 'History' }).click(); await g.getByText('Only buttons and scripts can change this sheet.').waitFor();
  await g.getByRole('gridcell', { name: 'She rang' }).click(); await p.keyboard.type('Nothing'); await p.keyboard.press('Enter'); await p.keyboard.press('ControlOrMeta+z');
  await g.getByText('keeps its history').waitFor(); await has('#history', 'Ann: She rang'); await has('#history', 'Ben: Fine by me');
  await g.getByRole('tab', { name: 'Lines' }).click(); await g.getByText('Only buttons and scripts can change this sheet.').waitFor({ state: 'hidden' });
  await p.uncheck('#offline'); await has('#got', 'Step 3: sentwith 4 lines, delivery on 2027-03-09');
  await p.locator('#got li').filter({ hasText: 'Step 4: acceptedtheir order number is PO 0071' }).waitFor();
  assert.deepEqual((await p.locator('#got li').allTextContents()).map(t => t.slice(0, 6)), ['Step 4', 'Step 3', 'Step 2', 'Step 1']);
  await p.locator('#history').filter({ hasNotText: 'not sent yet' }).waitFor(); await has('#next', 'finished');
  assert.deepEqual(wrong, []); await p.close();
});
