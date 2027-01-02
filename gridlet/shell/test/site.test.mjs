// The front page (../site): its sheets are real, its code is what it shows, and it fetches nothing from elsewhere.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { launch, patient, webkit } from './browser.mjs';
let browser, site;
before(async () => { const f = n => readFile(new URL('../../site/' + n, import.meta.url), 'utf8'); [browser, site] = await Promise.all([launch(), Promise.all(['index.html', 'site.css', 'site.js', 'icon.svg', 'paint.json'].map(f)).then(([a, b, c, d, e]) => serve({ core: process.env.GRIDLET_CORE ?? buildCore(), images: "'self'", more: { '/front.html': a, '/site.css': b, '/site.js': c, '/icon.svg': d, '/paint.json': e } }))]); });
after(async () => { await browser?.close(); site?.close(); });
for (const [name, more] of Object.entries({ computer: { viewport: { width: 1280, height: 860 } }, phone: { viewport: { width: 375, height: 760 }, hasTouch: true }, dark: { viewport: { width: 1280, height: 860 }, colorScheme: 'dark' } })) test(`the front page on a ${name === 'dark' ? 'dark screen' : name}`, async t => {
  const c = await browser.newContext({ ...more, deviceScaleFactor: process.env.SHOTS ? 2 : 1 }), p = await c.newPage(), wrong = [], away = []; p.setDefaultTimeout(patient(8000)); p.on('pageerror', e => wrong.push(e.message)); p.on('console', m => { if (['error', 'warning'].includes(m.type())) wrong.push(m.text()); }); p.on('request', r => { if (/^http/.test(r.url()) && !r.url().startsWith(site.url)) away.push(r.url()); });
  t.after(async () => { await c.close(); });
  await p.goto(site.url + '/front.html'); await p.locator('html[data-ready]').waitFor({ state: 'attached' }); const live = p.locator('.live'), pick = n => p.locator('.picks').getByRole('button', { name: n }).click();
  await live.getByText('House insurance').first().waitFor(); if (process.env.SHOTS) { await p.screenshot({ path: `${process.env.SHOTS}/site-${name}.png` }); await p.screenshot({ path: `${process.env.SHOTS}/site-${name}-all.png`, fullPage: true }); }
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await pick('Stock'); await live.getByText('Toner').first().click(); await p.keyboard.type('Ink'); await p.keyboard.press('Enter'); await live.getByText('Ink').first().waitFor(); await pick('Appointments'); await live.getByText('Dentist').first().waitFor(); await pick('Stock'); await live.locator('div:not([hidden])').getByText('Ink').first().waitFor();
  await p.getByLabel('coats').fill('3'); await p.locator('tiny-grid').getByText('99.00').waitFor();
  await p.getByRole('button', { name: 'Try it on the Tasks sheet' }).click(); await live.getByRole('button', { name: 'Clear what is done' }).click(); await live.getByText('Cleared: 1.').waitFor(); assert.match(await p.locator('#script').textContent(), /^on click of \[Clear what is done\][\s\S]*end$/);
  // What the code says is what stands there.
  await p.getByLabel('Only for reading').check(); await p.getByLabel('No row numbers or letters').check(); await p.waitForFunction(() => /readOnly: true/.test(document.querySelector('#snippet').textContent)); await p.locator('.yours').getByText('Cake').first().waitFor();
  const code = /createGridlet\(.*?, (\{[\s\S]*?\n  \})\);/.exec(await p.locator('#snippet').textContent())[1]; assert.deepEqual(Object.keys(new Function(`return ${code}`)()), ['book', 'style', 'addresses', 'readOnly']);
  const before = wrong.length; await p.reload(); await p.locator('html[data-ready]').waitFor({ state: 'attached' }); await pick('Stock'); await live.getByText('Ink').first().waitFor(); // it was kept
  // How Safari's engine says that the reload cut off a download. Anything before the reload, or about another file, still counts.
  const cut = m => webkit && /^Fetch API cannot load \S+\/gridlet\/gridlet_core\.wasm due to access control checks\.$/.test(m);
  assert.deepEqual([...wrong.slice(0, before), ...wrong.slice(before).filter(m => !cut(m))], []); assert.deepEqual(away, []);
});
