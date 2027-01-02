// Gridlet asks the network for its own files and nothing else, whatever people do with it. SPEC 1.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../demo/serve.mjs';
import { buildCore } from './engine/core.mjs';
import { launch, patient } from './browser.mjs';

let browser, site;
before(async () => {
  const page = '<!doctype html><meta charset=utf-8><title>t</title><link rel=icon href=data:,><script type=module src=/test.js></script><link rel=stylesheet href=/test.css><body>';
  [browser, site] = await Promise.all([launch(), readFile(new URL('join/page.js', import.meta.url)).then(js => serve({ core: process.env.GRIDLET_CORE ?? buildCore(), more: { '/test.html': page, '/test.js': String(js).replace('new GridView()', 'new GridView({ scripts: options.scripts })'), '/test.css': '#a>grid-let{height:640px}' } }))]);
});
after(async () => { await browser?.close(); site?.close(); });
const SCRIPT = 'on hi\n  ask "Who?" into who\n  set b1 to who\nend\n';

test('everything there is to choose is chosen, and only its own files are fetched', async t => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, locale: 'en-US' }), p = await ctx.newPage(), asked = [], sockets = []; t.after(() => ctx.close()); p.setDefaultTimeout(patient(5000));
  ctx.on('request', r => { if (!/^(blob|data):/.test(r.url())) asked.push({ method: r.method(), url: r.url(), body: r.postData() }); }); p.on('websocket', w => sockets.push(w.url())); p.on('filechooser', () => {});
  await p.goto(site.url + '/test.html'); await p.waitForFunction(() => !!globalThis.T);
  await p.evaluate(() => { globalThis.beacons = []; navigator.sendBeacon = u => { beacons.push(String(u)); return true; }; });
  const make = () => p.evaluate(async text => { await T.g?.destroy(); await T.make({ keep: 'quiet' + Math.random(), scripts: true, user: 'ann', extensions: ['files', 'excel', 'survey', 'starters'], book: [{ item: 'Tea', price: 2 }, { item: 'https://elsewhere.example/x.png', price: 3 }, { item: '=1/0', price: 4 }] }); await T.g.type('a5', 'elsewhere.example'); await T.g.type('b6', '=sum(b2:b4)'); await T.g.apply({ ops: [{ op: 'script', id: 'x', name: 'x', text }] }).catch(() => {}); }, SCRIPT);
  const calm = async () => { for (let i = 0; i < 6 && await root.locator('dialog[open], .form').count(); i++) await p.keyboard.press('Escape'); };
  await make(); const root = p.locator('#a').last(), dialog = root.getByRole('dialog'), open = async () => {
    // On a slow machine the window of an earlier choice may come only now, and lie on top.
    for (let i = 0; ; i++) { await calm(); try { await root.getByRole('button', { name: 'Do…' }).click({ timeout: 1000 }); break; } catch (e) { if (i > 4) throw e; } } await dialog.waitFor();
  };
  await open(); const all = [...new Set((await dialog.getByRole('button').allTextContents()).map(x => x.trim()).filter(Boolean))]; assert.ok(all.length > 25, `only ${all.length} things to choose`);
  await calm(); let chosen = 0;
  for (const name of all) {
    const b = dialog.getByRole('button').filter({ hasText: RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).first(); await open();
    if (!await b.count()) { await calm(); await make(); await open(); } // an earlier choice took it away
    // Here too, a late one may come. Something that really is in the way stays there, and fails.
    for (let i = 0; ; i++) { try { await b.click({ timeout: patient(1000) }); break; } catch (e) { if (i > 4) throw e; await open(); } } chosen++; await p.waitForTimeout(60); await calm();
    if (await root.locator('dialog[open], .form').count() || !await root.getByRole('button', { name: 'Do…' }).count()) await make();
  }
  t.diagnostic(`${chosen} of ${all.length} things chosen, ${asked.length} requests`); assert.equal(chosen, all.length);
  await p.evaluate(async () => { const { file } = await T.g.saveFile({ as: 'excel' }); await T.g.openFile(file); await T.g.openForm((await T.g.save()).sheets[0].name); }); await p.waitForTimeout(1500);
  await p.evaluate(() => T.g.destroy());
  const own = asked.filter(a => !/\/test\.(html|js|css)$/.test(a.url)); assert.ok(own.length > 8);
  for (const a of own) { assert.ok(a.url.startsWith(site.url + '/gridlet/'), a.url); assert.ok(!/[?#]/.test(a.url), a.url); assert.equal(a.method, 'GET'); assert.equal(a.body, null); }
  assert.deepEqual(sockets, []); assert.deepEqual(await p.evaluate(() => beacons), []); assert.equal(await p.evaluate(() => document.cookie), '');
});
test('its files hold no address of anyone, and no way to send unseen', async () => {
  const files = await (await import('../build.mjs')).scripts(); assert.ok(Object.keys(files).length > 8);
  for (const [name, bytes] of Object.entries(files)) {
    const text = Buffer.from(bytes).toString('utf8'), found = (text.match(/(?:https?|wss?):\/\/[\w.-]*[a-z][\w.-]*\.[a-z]{2,}[^"'`\s]*/gi) ?? []).filter(u => !/^http:\/\/(www\.w3\.org|schemas\.openxmlformats\.org)\//.test(u)); // names of formats, never fetched
    assert.deepEqual(found, [], name); assert.doesNotMatch(text, /sendBeacon|WebSocket|EventSource|RTCPeerConnection|importScripts|document\.cookie/, name);
  }
});
