// The bridge in a real browser, with a pretend core. Run: node --test test/bridge.test.mjs [SEED=n in the environment]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { build } from 'esbuild';
import { tinyCore } from './bridge/tiny-core.mjs';
import { launch, notWebkit, pw, webkit } from './browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundle = async entry => (await build({ entryPoints: [root + entry], bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'error' })).outputFiles[0].text;
let browser, web, home, unit;
const errors = [];

before(async () => {
  const [page, pretend, real, parts] = await Promise.all(['test/bridge/page.ts', 'test/bridge/pretend-worker.ts', 'src/bridge/worker-main.ts', 'test/bridge/parts.ts'].map(bundle));
  const js = 'text/javascript', html = '<!doctype html><title>t</title><script type=module src=/page.js></script><body>';
  const strict = "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'";
  const files = {
    '/': ['text/html', html], '/strict': ['text/html', html, strict], '/page.js': [js, page],
    '/files/gridlet-worker.js': [js, pretend], '/real/gridlet-worker.js': [js, real], '/real/gridlet_core.wasm': ['text/plain', tinyCore],
    '/barred/gridlet-worker.js': [js, real, strict], '/barred/gridlet_core.wasm': ['application/wasm', tinyCore],
    '/broken/gridlet-worker.js': [js, real], '/broken/gridlet_core.wasm': ['application/wasm', 'not a module'],
  };
  web = http.createServer((q, s) => {
    const f = files[new URL(q.url, 'http://x').pathname];
    if (!f) { s.statusCode = 404; return s.end(); }
    s.setHeader('Content-Type', f[0]); if (f[2]) s.setHeader('Content-Security-Policy', f[2]);
    s.end(f[1]);
  });
  await new Promise(r => web.listen(0, '127.0.0.1', r));
  home = `http://127.0.0.1:${web.address().port}`;
  browser = await launch();
  unit = await import('data:text/javascript,' + encodeURIComponent(parts));
});
after(async () => { await browser?.close(); web?.close(); });

const open = async (ctx, path = '/') => {
  const p = await ctx.newPage();
  p.on('pageerror', e => { if (!(p.reloads && webkit && /^(Error: )?Cannot load .*gridlet-worker\.js due to access control checks/.test(String(e)))) errors.push(String(e)); }); // how Safari's engine says that a reload cut it off
  await p.goto(home + path); await p.waitForFunction(() => !!globalThis.T);
  return p;
};
/** A test with its own storage. No test may leave an unhandled error behind. */
const inPage = (name, f, options = {}) => test(name, options, async t => {
  errors.length = 0;
  const ctx = await browser.newContext();
  try { await f(await open(ctx), ctx, t); assert.deepEqual(errors, []); } finally { await ctx.close(); }
});
const stored = p => p.evaluate(() => new Promise(ok => { const r = indexedDB.open('gridlet'); r.onsuccess = () => { const q = r.result.transaction('entries').objectStore('entries').getAll(); q.onsuccess = () => { r.result.close(); ok(q.result); }; }; }));

test('places, dates and folding', () => unit.run(assert));

inPage('get, set, type, read, undo, redo, load and save', async p => {
  const got = await p.evaluate(async () => {
    const g = await T.make({ book: [{ id: 'A-1', price: 3, when: new Date(2026, 1, 3, 4, 5) }, { id: 'A-2', price: 4 }] }), out = {}, events = [];
    g.on('change', e => events.push(e));
    out.when = (await g.get('when'))[0].getTime() === new Date(2026, 1, 3, 4, 5).getTime();
    out.set = await g.set('b2', 10);
    await g.set('d1', '=1+1'); await g.type('d2', '=sum(b1:b2)');
    out.text = await g.get('Sheet1!d1'); out.sum = await g.get('D2');
    out.price = await g.read('Sheet1.price'); out.range = await g.get('a1:b2');
    await g.set('a3:b4', [['A-3', 5], ['A-4', 6]]);
    await g.undo(); out.undone = await g.read('price'); await g.redo(); out.redone = await g.read('price');
    await g.apply({ label: 'Both', ops: [{ op: 'clear', at: 'a3:b4', what: 'content' }] });
    out.saved = (await g.save()).sheets[0].cells.length;
    out.codes = [await T.code(g.get('nothing')), await T.code(g.get('a..b')), await T.code(g.set('a1', NaN)), await T.code(g.type('a1:b2', 'x')), await T.code(g.set('a1:b2', 5)), await T.code(g.set('a1', [[1, 2]])), await T.code(g.load({ gridlet: '9' })), await T.code(g.set({ key: 1, column: 'price' }, 1))];
    out.still = await g.get('b2');
    await g.load([[7]]); out.loaded = await g.get('a1'); out.nothing = await g.undo();
    out.events = events.map(e => [e.by, e.label, e.cells.length]); out.first = events[0].cells;
    await g.destroy(); await g.destroy(); out.after = await T.code(g.get('a1'));
    return out;
  });
  assert.equal(got.when, true);
  assert.equal(got.set.saved, false); assert.match(got.set.tx, /^h/);
  assert.equal(got.text, '=1+1'); assert.equal(got.sum, 13);
  assert.deepEqual(got.price, [3, 10]); assert.deepEqual(got.range, [['A-1', 3], ['A-2', 10]]);
  assert.deepEqual(got.undone, [3, 10]); assert.deepEqual(got.redone, [3, 10, 5, 6]);
  assert.equal(got.saved, 7);
  assert.deepEqual(got.codes, ['unknown', 'bad_place', 'bad_value', 'bad_range', 'bad_range', 'shape', 'bad_book', 'no_key']);
  assert.equal(got.still, 10); assert.equal(got.loaded, 7); assert.deepEqual(got.nothing, { saved: false });
  assert.deepEqual(got.first, [{ sheet: 'Sheet1', column: 'price', before: 4, after: 10 }]);
  assert.deepEqual(got.events, [['api', '', 1], ['api', '', 1], ['api', 'Typed =sum(b1:b2)', 1], ['api', '', 4], ['undo', '', 4], ['undo', '', 4], ['api', 'Both', 4]]);
  assert.equal(got.after, 'destroyed');
});

inPage('a row is found by key while rows are being sorted, and names follow renames', async p => {
  const got = await p.evaluate(async () => {
    const n = 20, rows = Array.from({ length: n }, (_, i) => ({ id: `K${i}`, price: i }));
    const g = await T.make({ book: rows, rowKey: 'id' }), changes = [], work = [];
    g.on('change', e => e.by === 'api' && e.cells?.[0]?.key && changes.push([e.cells[0].key, e.cells[0].after]));
    for (let i = 0; i < 60; i++) {
      const turn = i % n;
      work.push(g.apply({ label: 'Sort', ops: [{ op: 'sort', sheet: 's1', by: [], order: [{ from: turn, count: n - turn }, ...(turn ? [{ from: 0, count: turn }] : []), { from: n, count: 1048576 - n }] }] }));
      work.push(g.set({ key: `K${i % n}`, column: 'price' }, 1000 + i));
    }
    work.push(g.apply({ ops: [{ op: 'name', target: { target: 'column', sheet: 's1', column: 1 }, to: 'cost' }] }), g.set({ key: 'K3', column: 'cost' }, 5));
    await Promise.all(work);
    const table = (await g.read('a1:b20')).sort((a, b) => a[0].slice(1) - b[0].slice(1));
    const codes = [await T.code(g.set({ key: 'zz', column: 'cost' }, 1)), await T.code(g.set({ key: 'K1', column: 'price' }, 1))];
    await g.set('a2', 'K0'); await g.set('a1', 'K0'); codes.push(await T.code(g.set({ key: 'K0', column: 'cost' }, 1)));
    return { table, changes, codes };
  });
  assert.deepEqual(got.table, Array.from({ length: 20 }, (_, i) => [`K${i}`, i === 3 ? 5 : 1040 + i]));
  assert.deepEqual(got.changes.slice(0, 61), [...Array.from({ length: 60 }, (_, i) => [`K${i % 20}`, 1000 + i]), ['K3', 5]]);
  assert.deepEqual(got.codes, ['unknown', 'unknown', 'bad_value']);
});

inPage('views arrive decoded, buffers are used again, and the window returns after a crash', async p => {
  const got = await p.evaluate(async () => {
    // Every buffer the page receives, by the worker's own count of new ones: a transferred buffer is a new object each time.
    const notes = new T.Notes(), g = await T.make({ view: () => notes }), sent = [];
    const post = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, t) { if (m.is === 'used') sent.push(m.buffer.byteLength); return post.call(this, m, t); };
    await notes.stage.ask({ ask: 'window', sheet: 's1', row: 0, col: 0, rows: 3, cols: 3 });
    await g.type('b1', '=c1'); await g.type('c1', '42'); await g.set('a2', 'naïve 日本');
    const before = [notes.texts, notes.last];
    for (let i = 0; i < 20; i++) await g.set('a3', i);
    const views = notes.views; T.kill();
    await g.set('a3', 'back'); await T.sleep(50);
    const picked = new Promise(r => g.on('select', r)); notes.stage.select({ sheet: 's1', row: 1, col: 1, rows: 1, cols: 1 });
    const out = { before, sent, views, after: notes.texts, picked: (await picked).row, outline: (await notes.stage.outline()).sheets[0].dataRows, element: document.querySelectorAll('div > grid-let').length };
    await g.destroy();
    return { ...out, ended: notes.ended, left: document.querySelectorAll('div > grid-let').length };
  });
  assert.deepEqual(got.before[0], ['', '42', '42', 'naïve 日本', '', '', '', '', '']);
  assert.deepEqual(got.before[1], { row: 0, rowAt: [0, 1, 2], rowId: [0, 1, 2], kind: [0, 1, 1, 4, 0, 0, 0, 0, 0], flags: [0, 4, 0, 0, 0, 0, 0, 0, 0], bold: [false, false, false, true, false, false, false, false, false] });
  assert.ok(got.sent.length >= got.views - 1 && got.sent.every(n => n === 65536), 'every buffer but the last goes back');
  assert.deepEqual(got.after, ['', '42', '42', 'naïve 日本', '', '', 'back', '', '']);
  assert.equal(got.picked, 1); assert.equal(got.outline, 3);
  assert.deepEqual([got.element, got.ended, got.left], [1, 1, 0]);
});

inPage('nothing is reported done before its journal entry is on the device, in order', async p => {
  const got = await p.evaluate(async () => {
    const g = await T.make({ keep: 'order' }), log = [];
    const add = IDBObjectStore.prototype.put, begin = IDBDatabase.prototype.transaction, how = [], rows = new Map();
    // Listens from the moment a transaction begins, so this hears of its end before the bridge does.
    IDBDatabase.prototype.transaction = function (...a) { const tx = begin.apply(this, a); rows.set(tx, []); tx.addEventListener('complete', () => { for (const seq of rows.get(tx)) log.push(['kept', seq]); }); return tx; };
    IDBObjectStore.prototype.put = function (v, k) { if (this.name === 'entries') { rows.get(this.transaction).push(v.seq); how.push(this.transaction.durability); } return k === undefined ? add.call(this, v) : add.call(this, v, k); };
    const work = Array.from({ length: 50 }, (_, i) => g.set('a1', i).then(r => log.push(['done', i + 1, r.saved])));
    await Promise.all(work);
    return { log, how: [...new Set(how)] };
  });
  assert.deepEqual(got.how, ['strict']);
  const place = new Map(got.log.map((x, i) => [x[0] + x[1], i]));
  for (let i = 1; i <= 50; i++) assert.ok(place.get('kept' + i) < place.get('done' + i), `entry ${i}`);
  assert.ok(got.log.every(x => x[0] === 'kept' || x[2] === true));
  assert.deepEqual(got.log.filter(x => x[0] === 'done').map(x => x[1]), Array.from({ length: 50 }, (_, i) => i + 1));
  const rows = await stored(p);
  assert.deepEqual(rows.map(r => r.entry.tx.ops[0].cells[0][0].v), Array.from({ length: 50 }, (_, i) => i));
});

inPage('worker killed and page reloaded at random during 600 changes: nothing finished is lost', async (p, ctx, t) => {
  let seed = +(process.env.SEED ?? Date.now() % 1e6); t.diagnostic(`seed ${seed}`);
  const rnd = n => (seed = seed * 48271 % 2147483647) % n;
  const done = [], uncertain = [];
  await p.exposeFunction('told', (...x) => { done.push(x); });
  let next = 0, kills = 0, reloads = 0;
  // Each change writes its number to its own cell, so afterwards every one can be accounted for by itself.
  while (next < 600) {
    const count = 40 + rnd(60), kill = Array.from({ length: 1 + rnd(3) }, () => rnd(120)), cut = rnd(3) === 0 ? rnd(150) : -1;
    const from = next; next += count; kills += kill.length;
    const work = p.evaluate(async ({ from, count, kill }) => {
      const g = globalThis.g ??= await T.make({ keep: 'chaos' }, { foldAt: 40, foldWait: 20 });
      for (const ms of kill) setTimeout(T.kill, ms);
      await Promise.all(Array.from({ length: count }, async (_, i) => {
        await T.sleep(i * 2);
        const n = from + i, code = await g.set(`a${n + 1}`, n).then(r => r.saved ? 'fine' : 'unsaved', e => e.code);
        await told(n, code);
      }));
    }, { from, count, kill }).catch(() => {});
    if (cut >= 0) { await new Promise(r => setTimeout(r, cut)); reloads++; p.reloads = true; await p.reload(); await p.waitForFunction(() => !!globalThis.T); }
    await work;
    for (let n = from; n < next; n++) if (!done.some(d => d[0] === n)) uncertain.push(n);
  }
  await p.reload(); await p.waitForFunction(() => !!globalThis.T);
  const length = (await stored(p)).length;
  const { cells, undone } = await p.evaluate(async () => {
    const g = await T.make({ keep: 'chaos' }), cells = await g.read('a:a');
    let undone = 0; while ((await g.undo()).tx) undone++;
    return { cells: cells.map(r => r[0]), undone };
  });
  const missing = done.filter(([n, code]) => code === 'fine' && cells[n] !== n), odd = cells.filter((v, n) => v !== null && v !== n);
  const undead = done.filter(([n, code]) => !['fine', 'unsaved'].includes(code) && cells[n] != null);
  // A browser may stop writing as soon as the page is told to go. Then it was never called saved.
  const unsaved = done.filter(d => d[1] === 'unsaved').length; assert.ok(!unsaved || reloads, 'unsaved without a reason');
  t.diagnostic(`${done.length} answered, ${uncertain.length} cut off, ${kills} kills, ${reloads} reloads, ${done.filter(d => !['fine', 'unsaved'].includes(d[1])).length} refused, ${unsaved} said to be unsaved, ${length} entries left`);
  // What was set aside tells whether a change was lost or blamed.
  if (missing.length) t.diagnostic('set aside: ' + JSON.stringify(await p.evaluate(() => new Promise(ok => { const r = indexedDB.open('gridlet'); r.onsuccess = () => { const q = r.result.transaction('aside').objectStore('aside').getAll(); q.onsuccess = () => ok(q.result.flatMap(x => x.rows.map(y => y.entry.tx.ops?.[0]?.at?.row ?? y.entry))); }; }))));
  assert.deepEqual(missing, []); assert.deepEqual(odd, []); assert.deepEqual(undead, []);
  assert.ok(length < 500, 'the base moved forward');
  assert.equal(undone, 200, 'the undo history survives moving the base');
});

inPage('when workers end again and again for no fault of the book, no saved change is blamed for it', async p => {
  // It ends while idle, twice while it starts again, and once more while the change at fault is looked for.
  for (const next of [[true, true, false, true], [true, true, false, true, false, true], [true, true, true, false, true]]) {
    const got = await p.evaluate(async next => {
      const problems = [], g = await T.make({ keep: 'blame' + next.length }); g.on('problem', e => problems.push(e.message));
      for (let i = 1; i <= 8; i++) await g.set(`a${i}`, i);
      T.doom(next.slice()); T.kill(); const cells = await g.read('a1:a8'); T.doom([]); await g.destroy();
      const again = await T.make({ keep: 'blame' + next.length }), kept = await again.read('a1:a8'); await again.destroy(); return { cells, kept, problems };
    }, next), all = Array.from({ length: 8 }, (_, i) => [i + 1]);
    assert.deepEqual(got, { cells: all, kept: all, problems: [] });
  }
});

inPage('a file that can\'t be had while a change at fault is looked for blames none', async p => {
  const got = await p.evaluate(async () => {
    const problems = [], g = await T.make({ keep: 'lost' }); g.on('problem', e => problems.push(e.message)); await g.set('a1', 1); await g.set('a2', 2);
    // Twice while it starts again, and then the network is away, or the page is on its way out.
    T.doom([true, true, false, 'lost', 'lost', 'lost']); T.kill(); return { a3: await g.set('a3', 3).then(r => r.saved), cells: (await g.read('a1:a3')).map(r => r[0]), problems };
  });
  assert.deepEqual(got, { a3: true, cells: [1, 2, 3], problems: [] }); assert.deepEqual((await stored(p)).map(r => r.entry.tx.ops[0].cells[0][0].v), [1, 2, 3]);
});

inPage('a change that crashes the core twice is left out, and the person is told', async (p, ctx) => {
  const got = await p.evaluate(async () => {
    const g = await T.make({ keep: 'bad' }), problems = [];
    g.on('problem', e => problems.push(e));
    await g.set('a1', 1);
    const first = T.workers();
    const early = T.code(g.set('a2', 'crash early!')), beside = T.code(g.set('a3', 3));
    const out = { early: await early, beside: await beside, tries: T.workers() - first };
    out.late = await T.code(g.type('a4', 'crash!')); out.next = await T.code(g.set('a5', 5));
    return { ...out, problems, cells: await g.read('a1:a5') };
  });
  assert.deepEqual([got.early, got.beside, got.late, got.next], ['crashed', 'fine', 'crashed', 'fine']);
  assert.equal(got.tries, 2);
  assert.deepEqual(got.cells, [[1], [null], [3], [null], [5]]);
  assert.deepEqual(got.problems.map(x => x.code), ['set_aside', 'set_aside']);
  assert.match(got.problems[1].message, /Typed crash!/);
  // One that is already on the device, among good ones: found by halving.
  const q = await open(ctx); await p.close();
  const again = await q.evaluate(async () => {
    const db = await new Promise(ok => { const r = indexedDB.open('gridlet'); r.onsuccess = () => ok(r.result); });
    const tx = db.transaction('entries', 'readwrite'), s = tx.objectStore('entries');
    const put = (seq, row, v) => s.put({ book: 'bad', seq, entry: { j: 'do', tx: { id: 'x' + seq, by: 'user', label: 'Entry ' + seq, now: 1, seed: 1, ops: [{ op: 'set', at: { sheet: 's1', row, col: 1, rows: 1, cols: 1 }, cells: [[{ t: 'text', v }]] }] } } });
    for (let i = 0; i < 20; i++) put(100 + i, i, i === 7 ? 'crash!' : 'v' + i);
    await new Promise(r => { tx.oncomplete = r; }); db.close();
    const g = await T.make({ keep: 'bad' });
    return (await g.read('b1:b20')).map(r => r[0]);
  });
  assert.deepEqual(again, Array.from({ length: 20 }, (_, i) => i === 7 ? null : 'v' + i));
});

inPage('stop ends a calculation that never finishes', async p => {
  const got = await p.evaluate(async () => {
    const notes = new T.Notes(), g = await T.make({ view: () => notes }, { stopWait: 100 });
    await g.set('a1', 1);
    const hung = T.code(g.set('a2', 'hang!')); await T.sleep(100);
    void T.code(notes.stage.ask({ ask: 'stop' })); await T.sleep(400); // the core hangs again reading its journal
    void T.code(notes.stage.ask({ ask: 'stop' }));
    return [await hung, await g.read('a1:a2')];
  });
  assert.deepEqual(got, ['crashed', [[1], [null]]]);
});

inPage('two tabs: one edits, the other can take over, and nothing is lost or mixed', async (a, ctx) => {
  await a.evaluate(async () => { globalThis.g = await T.make({ keep: 'tabs' }); await g.set('a1', 'one'); });
  const b = await open(ctx);
  const second = await b.evaluate(async () => {
    globalThis.g = await T.make({ keep: 'tabs' });
    return { status: g.status, a1: await g.get('a1'), set: await T.code(g.set('a1', 'no')), undo: await T.code(g.undo()) };
  });
  assert.deepEqual([second.status.editing, second.status.why, second.a1, second.set, second.undo], [false, 'other_tab', 'one', 'read_only', 'read_only']);
  // Take over in the middle of a burst.
  const burst = a.evaluate(async () => {
    let gone = 0; globalThis.lost = new Promise(r => g.on('status', s => { gone = 10; r(s); })); globalThis.some = 0;
    // On until ten after it was taken over, however long that takes here.
    const all = []; for (let i = 0; gone !== 1 && i < 3000; i++) { if (gone) gone--; all.push(T.code(g.set(`b${i + 1}`, i)).then(c => { some++; return c; })); await T.sleep(2); }
    return Promise.all(all);
  });
  await a.waitForFunction(() => globalThis.some > 5);
  const taken = await b.evaluate(async () => { await g.takeOver(); const r = await g.set('a2', 'two'); return { status: g.status, saved: r.saved, cells: (await g.read('b1:b3000')).map(r => r[0]) }; });
  const codes = await burst; taken.cells.length = codes.length;
  assert.deepEqual([taken.status.editing, taken.status.storage, taken.saved], [true, 'kept', true]);
  assert.ok(codes.includes('fine') && codes.includes('read_only'), 'the burst was cut in the middle');
  assert.deepEqual(taken.cells.map((v, i) => v === i ? 'fine' : 'read_only'), codes);
  const first = await a.evaluate(async () => ({ status: await lost, cells: (await g.read('b1:b3000')).map(r => r[0]), set: await T.code(g.set('a1', 'no')) }));
  first.cells.length = codes.length; assert.deepEqual([first.status.editing, first.set], [false, 'read_only']);
  assert.deepEqual(first.cells, taken.cells);
  assert.equal(await a.evaluate(async () => { await g.takeOver(); return g.get('a2'); }), 'two');
  // Closing the tab that edits frees the book.
  await b.evaluate(() => g.destroy()); await a.close();
  assert.equal(await b.evaluate(async () => { // the browser frees a closed tab's lock in its own time
    for (let i = 0; i < 40; i++) { const h = await T.make({ keep: 'tabs' }); if (h.status.editing) return true; await h.destroy(); await T.sleep(50); }
    return false;
  }), true);
});

test('storage blocked by the browser is reported, and never called saved', notWebkit('Safari has no such setting to start with'), async () => {
  const dir = mkdtempSync(tmpdir() + '/bridge-');
  mkdirSync(dir + '/Default', { recursive: true });
  writeFileSync(dir + '/Default/Preferences', JSON.stringify({ profile: { default_content_setting_values: { cookies: 2 } } }));
  const ctx = await pw.chromium.launchPersistentContext(dir, { channel: 'chromium' });
  try {
    const p = await open(ctx);
    const got = await p.evaluate(async () => {
      const real = await new Promise(ok => { try { const r = indexedDB.open('x'); r.onsuccess = () => ok('open'); r.onerror = () => ok('blocked'); } catch { ok('blocked'); } });
      const g = await T.make({ keep: 'x' }), r = await g.set('a1', 5); T.kill();
      return { real, status: g.status, r, a1: await g.get('a1') };
    });
    assert.equal(got.real, 'blocked', 'this test needs a browser that really blocks');
    assert.equal(got.status.storage, 'blocked'); assert.equal(got.status.editing, true); assert.match(got.status.message, /lost/);
    assert.equal(got.r.saved, false); assert.equal(got.a1, 5);
  } finally { await ctx.close(); rmSync(dir, { recursive: true, force: true }); }
});

inPage('full storage is reported, and what was missed is kept once there is room', async (p, ctx) => {
  const cdp = await ctx.newCDPSession(p);
  // First, because the browser remembers for a while how much room there was.
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: home, quotaSize: 3e6 });
  await p.evaluate(async () => { globalThis.g = await T.make({ keep: 'full' }); globalThis.seen = []; g.on('status', s => seen.push(s.storage)); await g.set('a1', 1); });
  const full = await p.evaluate(async () => {
    const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(20000)), x => x.toString(36)).join(''); // can't be compressed much
    for (let n = 1; n <= 60; n++) { const r = await g.set('b1:b4', Array.from({ length: 4 }, () => [noise()])); if (!r.saved) return { n, r, status: g.status }; }
  });
  assert.equal(full?.r.saved, false); assert.equal(full.status.storage, 'full'); assert.match(full.status.message, /no room/);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: home });
  const room = await p.evaluate(async () => {
    for (let n = 1; n <= 100; n++) { const r = await g.set('a3', n); if (r.saved) return { n, seen }; await T.sleep(50); }
  });
  assert.deepEqual(room?.seen, ['full', 'kept']);
  assert.equal((await stored(p)).length, full.n + room.n + 1);
}, notWebkit('only Chrome can be given less room'));

inPage('destroy and cancel at any moment', async p => {
  const got = await p.evaluate(async () => {
    const out = [];
    for (const ms of [0, 1, 5, 20, 60]) {
      const g = T.make({ keep: 'early' + ms }); if (ms) await T.sleep(ms);
      const end = g.destroy(); out.push(await T.code(g)); await end;
    }
    const c = new AbortController(), g = T.make({ signal: c.signal }); c.abort(); const cancelled = await T.code(g);
    const already = await T.code(T.make({ signal: AbortSignal.abort() }));
    // Pending changes are finished first, and the last `save` still comes.
    const h = await T.make({ keep: 'early0' }); let last; h.on('save', async get => { last = get; });
    for (let i = 0; i < 30; i++) void h.set(`a${i + 1}`, i);
    await h.destroy(); const cells = (await last()).sheets[0].cells.length;
    const again = await T.make({ keep: 'early0' });
    const el = document.createElement('grid-let'); el.setAttribute('asset-base', '/files/'); document.body.append(el);
    const e = await el.gridlet; document.body.prepend(el); await T.sleep(5); const moved = await T.code(e.set('a1', 1)); el.remove(); await T.sleep(20);
    return { out, cancelled, already, cells, kept: (await again.read('a1:a30')).flat().filter(x => x !== null).length, moved, removed: await T.code(e.get('a1')) };
  });
  assert.ok(got.out.slice(0, 2).every(x => x === 'destroyed') && got.out.every(x => ['destroyed', 'fine'].includes(x)), got.out.join());
  assert.deepEqual([got.cancelled, got.already, got.cells, got.kept, got.moved, got.removed], ['cancelled', 'cancelled', 30, 30, 'fine', 'destroyed']);
});

test('a page with a strict security policy: the real loader, and what is said when it cannot start', async () => {
  errors.length = 0;
  const ctx = await browser.newContext(), logs = [];
  try {
    const p = await open(ctx, '/strict');
    p.on('console', m => logs.push(m.text()));
    const got = await p.evaluate(async () => {
      const notes = new T.Notes(), one = base => T.make({ assetBase: base });
      const g = await T.make({ view: () => notes }); await g.set('a1', 1);
      return { page: await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => 'allowed', () => 'blocked'), a1: await g.get('a1'),
        real: await T.code(one('/real/')), barred: await T.code(one('/barred')), broken: await T.code(one('/broken/')), none: await T.code(one('/nowhere/')), away: await T.code(one('https://example.com/')) };
    });
    assert.deepEqual(got, { page: 'blocked', a1: 1, real: 'fine', barred: 'no_wasm', broken: 'bad_core', none: 'no_files', away: 'no_files' });
    assert.deepEqual(errors, []);
    assert.deepEqual(logs.filter(l => /style|inline/i.test(l)), []);
  } finally { await ctx.close(); }
});
