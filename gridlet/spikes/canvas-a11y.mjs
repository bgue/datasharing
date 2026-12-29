// Spike: can a canvas grid with a parallel, see-through DOM grid work with assistive technology and input methods?
// Compares canvas+DOM with a plain DOM-cell grid, and three focus models: roving focus, activedescendant on the grid,
// and activedescendant on a text box that always has focus. 1M virtual rows.
// A correct accessibility tree is NOT proof that NVDA, VoiceOver or TalkBack work. A person has to try those.
// Run: node spikes/canvas-a11y.mjs checks
//      node spikes/canvas-a11y.mjs timing <a11y 0|1> <size 0|1>   (four runs, each under 60 s)
// Needs Playwright + Chromium.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

// ---- the page ----------------------------------------------------------------------------------------------------
function app(o) {
  const N = 1e6, NC = o.cols, CW = o.cw, RH = o.rh, HW = 60, MAXH = 30e6, PROBLEM = `Can't add "apple", because it isn't a number`;
  const data = new Map([['2,2', 'apple']]);
  const value = (r, c) => r === 2 && c === 3 ? PROBLEM : data.get(r + ',' + c) ?? (c === 0 ? 'item ' + (r + 1) : c < 3 ? String((r * 7 + c) % 100) : '');
  const col = c => String.fromCharCode(65 + c);
  document.body.innerHTML = `<style>
    body{margin:0;font:13px sans-serif} #s{overflow:auto;height:100vh;position:relative}
    #hold{position:sticky;top:0;height:100vh;margin-bottom:-100vh;overflow:clip;width:${HW + NC * CW}px}
    canvas,[role=grid]{position:absolute;left:0;top:0} [role=row]{position:absolute;left:0;height:${RH}px;width:100%}
    [role=row]>div{position:absolute;top:0;height:${RH}px;width:${CW}px;box-sizing:border-box;overflow:hidden;white-space:nowrap;line-height:${RH}px}
    .canvas [role=grid]{opacity:0;pointer-events:none;width:100%;height:100%}
    .dom [role=row]>div{border:solid #ddd;border-width:0 1px 1px 0} .dom [aria-selected=true]{background:#cde} .dom .active{outline:2px solid #06c;outline-offset:-2px}
    #ed{position:absolute;width:${CW}px;height:${RH}px;box-sizing:border-box;border:2px solid #06c;padding:0;margin:0;resize:none;overflow:hidden;font:inherit;opacity:0}
    #ed.on{opacity:1}
    .sr{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}</style>
    <div id=s class=${o.paint}><div id=hold><canvas></canvas><div role=grid id=g aria-label="Sheet 1" aria-rowcount=${N + 1} aria-colcount=${NC + 1} aria-multiselectable=true></div>
    <textarea id=ed aria-label="Cell editor" tabindex=-1></textarea></div><div id=sp></div></div>
    <div class=sr id=live aria-live=polite></div><div class=sr id=why>${PROBLEM}</div>`;
  const $ = id => document.getElementById(id), s = $('s'), g = $('g'), ed = $('ed'), cv = document.querySelector('canvas'), ctx = cv.getContext('2d');
  const height = (N + 1) * RH, scaled = height > MAXH; $('sp').style.height = Math.min(height, MAXH) + 'px';
  const el = (parent, attrs, text) => { const e = document.createElement('div'); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; parent.append(e); return e; };
  const head = el(g, { role: 'row', 'aria-rowindex': 1 });
  el(head, { role: 'columnheader', 'aria-colindex': 1, style: `left:0;width:${HW}px` }, 'Row');
  for (let c = 0; c < NC; c++) el(head, { role: 'columnheader', 'aria-colindex': c + 2, style: `left:${HW + c * CW}px` }, col(c));

  let cur = { r: 0, c: 0 }, anchor = cur, areas = [[0, 0, 0, 0]], adding = false, editing = false, composing = false, first = 0;
  const rows = new Map(), spare = [];
  const vis = () => Math.ceil(s.clientHeight / RH) - 1;
  const firstRow = () => scaled ? Math.round(s.scrollTop / (s.scrollHeight - s.clientHeight) * (N - vis() + 1)) : Math.floor(s.scrollTop / RH);
  const top = r => RH + Math.max(-2 * RH, Math.min(s.clientHeight, (r - first) * RH)); // far-off active row is parked just outside
  const selected = (r, c) => areas.some(([a, b, x, y]) => r >= a && r <= x && c >= b && c <= y);
  const cellEl = (r, c) => rows.get(r)?.children[c + 1];

  function fill(row, r) {
    row.setAttribute('aria-rowindex', r + 2);
    row.children[0].textContent = r + 1;
    for (let c = 0; c < NC; c++) { const d = row.children[c + 1]; d.id = `c-${r}-${c}`; d.dataset.r = r; d.dataset.c = c; set(d, r, c); }
  }
  function set(d, r, c) {
    const v = value(r, c); if (d.textContent !== v) d.textContent = v;
    if (v === PROBLEM) { d.setAttribute('aria-invalid', 'true'); d.setAttribute('aria-describedby', 'why'); } else { d.removeAttribute('aria-invalid'); d.removeAttribute('aria-describedby'); }
  }
  function newRow() {
    const row = document.createElement('div'); row.setAttribute('role', 'row');
    el(row, { role: 'rowheader', 'aria-colindex': 1, style: `left:0;width:${HW}px` });
    for (let c = 0; c < NC; c++) el(row, { role: 'gridcell', 'aria-colindex': c + 2, tabindex: -1, style: `left:${HW + c * CW}px` });
    return row;
  }
  function render() {
    first = firstRow();
    const want = []; for (let r = first; r < Math.min(N, first + vis() + 2); r++) want.push(r);
    if (o.naive) { // fixed pool: row i always shows first+i, so the focused element changes meaning under the user
      want.forEach((r, i) => { let row = head.parentNode.children[i + 1]; if (!row) g.append(row = newRow()); if (row.dataset.r !== String(r)) { row.dataset.r = r; fill(row, r); } row.style.top = RH + i * RH + 'px'; rows.set(r, row); });
      for (const r of rows.keys()) if (r < first || r >= first + want.length) rows.delete(r);
    } else {       // keyed pool: a row element keeps its row number, and the active row is never recycled
      if (!want.includes(cur.r)) cur.r < first ? want.unshift(cur.r) : want.push(cur.r);
      const keep = new Set(want);
      for (const [r, row] of rows) if (!keep.has(r)) { rows.delete(r); row.remove(); spare.push(row); }
      let ref = head.nextSibling; // kept rows never move, so focus survives; DOM order stays equal to row order
      for (const r of want) { let row = rows.get(r); if (!row) { row = spare.pop() ?? newRow(); rows.set(r, row); fill(row, r); g.insertBefore(row, ref); } else ref = row.nextSibling; row.style.top = top(r) + 'px'; }
    }
    mark(); if (o.paint === 'canvas') paint(); placeEditor();
  }
  function mark() {
    for (const [r, row] of rows) for (let c = 0; c < NC; c++) {
      const d = row.children[c + 1], on = r === cur.r && c === cur.c;
      d.setAttribute('aria-selected', selected(r, c)); d.classList.toggle('active', on);
      if (o.focus === 'roving') d.tabIndex = on ? 0 : -1;
    }
    if (o.focus !== 'roving') (o.focus === 'input' ? ed : g).setAttribute('aria-activedescendant', `c-${cur.r}-${cur.c}`);
  }
  // Canvas ignores forced-colors mode, so ask for system colours ourselves.
  const hc = matchMedia('(forced-colors: active)');
  function paint() {
    const dpr = devicePixelRatio, w = HW + NC * CW, h = s.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
    const C = o.system && hc.matches ? { bg: 'Canvas', ink: 'CanvasText', line: 'CanvasText', sel: 'Highlight', selInk: 'HighlightText' } : { bg: '#fff', ink: '#111', line: '#ddd', sel: '#cde', selInk: '#111' };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h); ctx.font = '13px sans-serif'; ctx.textBaseline = 'middle'; ctx.lineWidth = 1; ctx.strokeStyle = C.line;
    for (let i = 0; i <= vis() + 1; i++) {
      const r = first + i - 1, y = i * RH;
      for (let c = -1; c < NC; c++) {
        const x = c < 0 ? 0 : HW + c * CW, cw = c < 0 ? HW : CW, on = i && c >= 0 && selected(r, c);
        if (on) { ctx.fillStyle = C.sel; ctx.fillRect(x, y, cw, RH); }
        ctx.strokeRect(x + .5, y + .5, cw, RH); ctx.fillStyle = on ? C.selInk : C.ink;
        const t = !i ? (c < 0 ? '' : col(c)) : c < 0 ? r + 1 : value(r, c);
        ctx.fillText(t === PROBLEM ? '! problem' : t, x + 4, y + RH / 2, cw - 8);
      }
    }
    if (cur.r >= first) { ctx.lineWidth = 2; ctx.strokeStyle = o.system && hc.matches ? 'CanvasText' : '#06c'; ctx.strokeRect(HW + cur.c * CW + 1, top(cur.r) + 1, CW - 2, RH - 2); }
  }
  function placeEditor() { ed.style.left = HW + cur.c * CW + 'px'; ed.style.top = top(cur.r) + 'px'; }
  function focusCell() { if (o.focus === 'roving') cellEl(cur.r, cur.c).focus({ preventScroll: true }); else (o.focus === 'input' ? ed : g).focus({ preventScroll: true }); }
  function reveal() {
    const x = HW + cur.c * CW; if (x < s.scrollLeft) s.scrollLeft = x; else if (x + CW > s.scrollLeft + s.clientWidth) s.scrollLeft = x + CW - s.clientWidth;
    const v = vis() - 1; let f = firstRow();
    if (cur.r < f) f = cur.r; else if (cur.r > f + v) f = cur.r - v; else return;
    s.scrollTop = scaled ? f / (N - vis() + 1) * (s.scrollHeight - s.clientHeight) : f * RH;
  }
  function announce() {
    const [a, b, x, y] = areas.at(-1), n = areas.reduce((t, [p, q, r, u]) => t + (r - p + 1) * (u - q + 1), 0);
    $('live').textContent = n > 1 ? `${areas.length} area${areas.length > 1 ? 's' : ''}, ${n} cells selected, ${col(b)}${a + 1} to ${col(y)}${x + 1} last` : '';
  }
  function move(r, c, extend, add) {
    cur = { r: Math.max(0, Math.min(N - 1, r)), c: Math.max(0, Math.min(NC - 1, c)) };
    if (!extend) anchor = cur;
    const rect = [Math.min(anchor.r, cur.r), Math.min(anchor.c, cur.c), Math.max(anchor.r, cur.r), Math.max(anchor.c, cur.c)];
    if (add) areas.push(rect); else if (extend || adding) areas[areas.length - 1] = rect; else areas = [rect];
    reveal(); render(); focusCell(); announce();
  }
  function open(text) {
    editing = true; ed.classList.add('on'); if (text != null) ed.value = text;
    ed.focus({ preventScroll: true });
  }
  function close(save, dr, dc) {
    if (save) data.set(cur.r + ',' + cur.c, ed.value);
    editing = false; ed.value = ''; ed.classList.remove('on');
    const d = cellEl(cur.r, cur.c); set(d, cur.r, cur.c);
    move(cur.r + dr, cur.c + dc);
    $('live').textContent = save ? `${col(cur.c - dc)}${cur.r - dr + 1} is now ${d.textContent}` : 'Edit cancelled';
  }
  function key(e) {
    if (composing || e.isComposing || e.keyCode === 229) return; // these keys belong to the input method
    const k = e.key, stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (editing) {
      if (k === 'Enter') { stop(); close(true, 1, 0); } else if (k === 'Tab') { stop(); close(true, 0, 1); } else if (k === 'Escape') { stop(); close(false, 0, 0); }
      return;
    }
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageDown: [vis(), 0], PageUp: [-vis(), 0] }[k];
    if (step) { stop(); move(cur.r + step[0], cur.c + step[1], e.shiftKey); }
    else if (k === 'F8' && e.shiftKey) { stop(); adding = true; areas.push([cur.r, cur.c, cur.r, cur.c]); $('live').textContent = 'Add to selection'; }
    else if (k === 'Escape') { stop(); adding = false; move(cur.r, cur.c); }
    else if (k === 'F2') { stop(); open(value(cur.r, cur.c)); }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && o.focus !== 'input') { stop(); open(k); } // the text box model gets the letter by itself
  }
  g.addEventListener('keydown', key); ed.addEventListener('keydown', key);
  ed.addEventListener('beforeinput', () => { if (!editing) { editing = true; ed.classList.add('on'); } });
  ed.addEventListener('compositionstart', () => { composing = true; editing = true; ed.classList.add('on'); });
  ed.addEventListener('compositionend', () => { composing = false; });
  s.addEventListener('pointerdown', e => {
    if (e.target === ed) return;
    const y = e.clientY - s.getBoundingClientRect().top, c = Math.floor((e.clientX - HW + s.scrollLeft) / CW), r = first + Math.floor(y / RH) - 1;
    if (y < RH || c < 0 || c >= NC) return;
    e.preventDefault(); adding = false; if (e.ctrlKey || e.metaKey) anchor = { r, c }; move(r, c, e.shiftKey, e.ctrlKey || e.metaKey);
  });
  g.addEventListener('click', e => { const d = e.target.closest('[role=gridcell]'); if (d) move(+d.dataset.r, +d.dataset.c); }); // screen reader "activate"
  s.addEventListener('scroll', () => { if (firstRow() !== first) render(); }); // our own scrolls have already rendered
  addEventListener('resize', render); hc.addEventListener('change', render);
  if (o.focus === 'grid') g.tabIndex = 0;
  if (o.focus === 'input') ed.tabIndex = 0;
  render(); focusCell();
  window.api = {
    move, render, focusCell, scaled,
    state: () => ({ cur, editing, composing, first, top: s.scrollTop, areas, value: value(cur.r, cur.c), live: $('live').textContent }),
    scrollToRow: r => { s.scrollTop = r * RH; render(); },
  };
}

// ---- driving it ----------------------------------------------------------------------------------------------------
const base = { paint: 'canvas', focus: 'roving', cols: 8, cw: 100, rh: 24, system: true, naive: false };
async function open(browser, o = {}, ctxOpts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...ctxOpts });
  const p = await context.newPage(), cdp = await context.newCDPSession(p);
  await p.setContent('<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body></body>');
  await p.evaluate(app, { ...base, ...o });
  return { context, p, cdp, state: () => p.evaluate(() => api.state()) };
}
const frame = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
async function ax({ cdp }) {
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const prop = (n, k) => n.properties?.find(x => x.name === k)?.value;
  const brief = n => n && { role: n.role?.value, name: n.name?.value, description: n.description?.value, invalid: prop(n, 'invalid')?.value, selected: prop(n, 'selected')?.value };
  const live = nodes.filter(n => !n.ignored);
  const focused = live.find(n => prop(n, 'focused')?.value && n.role?.value !== 'RootWebArea');
  const target = focused && prop(focused, 'activedescendant')?.relatedNodes?.[0]?.backendDOMNodeId;
  return {
    live, prop, focused: brief(focused), descendant: target ? brief(live.find(n => n.backendDOMNodeId === target)) : undefined,
    grid: live.find(n => n.role?.value === 'grid'),
  };
}
const domNow = p => p.evaluate(() => {
  const a = document.activeElement, id = a.getAttribute('aria-activedescendant'), d = id ? document.getElementById(id) : a, idx = [...document.querySelectorAll('[role=row]')].map(r => +r.getAttribute('aria-rowindex'));
  return { focusTag: a.tagName + (a.id ? '#' + a.id : ''), cell: d?.id, text: d?.textContent, rowindex: d?.closest('[role=row]')?.getAttribute('aria-rowindex'), domRows: idx.length, inOrder: idx.every((v, i) => !i || v > idx[i - 1]) };
});

async function checks() {
  const b = await pw.chromium.launch(), out = {};
  // 1. accessibility tree, per focus model
  for (const focus of ['roving', 'grid', 'input']) {
    const t = await open(b, { focus });
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight']) await t.p.keyboard.press(k);
    const a = await ax(t);
    const o = out['tree_' + focus] = { focused: a.focused, activeDescendant: a.descendant, dom: await domNow(t.p) };
    if (focus === 'roving') Object.assign(o, {
      gridName: a.grid.name.value, gridProps: a.grid.properties.map(x => x.name),
      cdpShowsRowOrColIndex: a.live.some(n => n.properties?.some(x => /rowindex|rowcount|colindex/i.test(x.name))),
      domAria: await t.p.evaluate(() => [g.getAttribute('aria-rowcount'), g.getAttribute('aria-colcount')]),
      columnHeaders: a.live.filter(n => n.role?.value === 'columnheader').map(n => n.name.value).join(),
    });
    // 3. scrolling away and back
    await t.p.mouse.move(400, 400); await t.p.mouse.wheel(0, 2_400_000); await frame(t.p);
    const far = await ax(t), dom = await domNow(t.p), st = await t.state();
    o.afterScroll100kRows = { firstRow: st.first, active: far.descendant ?? far.focused, ...dom };
    await t.p.keyboard.press('ArrowDown'); await frame(t.p);
    o.arrowAfterScroll = { ...await domNow(t.p), firstRow: (await t.state()).first };
    await t.context.close();
  }
  { const t = await open(b, { naive: true }); await t.p.keyboard.press('ArrowDown'); const before = await domNow(t.p);
    await t.p.mouse.move(400, 400); await t.p.mouse.wheel(0, 2400); await frame(t.p); const after = await domNow(t.p);
    out.naiveRecycling = { focusedBefore: before.text + ' (row ' + before.rowindex + ')', focusedAfterScroll: after.text + ' (row ' + after.rowindex + ')', modelStillOn: (await t.state()).cur }; await t.context.close(); }

  // 4. several areas
  { const t = await open(b);
    await t.p.keyboard.press('Shift+ArrowDown'); await t.p.keyboard.press('Shift+ArrowRight');
    await t.p.keyboard.press('Shift+F8'); await t.p.keyboard.press('ArrowDown'); await t.p.keyboard.press('ArrowDown'); // moving in add mode drops the start cell
    await t.p.keyboard.press('Shift+ArrowRight');
    const keyboard = await t.state();
    await t.p.keyboard.down('Control'); await t.p.mouse.click(60 + 550, 24 * 10 + 12); await t.p.keyboard.up('Control');
    const s = await t.state(), a = await ax(t);
    const selectedCells = a.live.filter(n => n.role?.value === 'gridcell' && a.prop(n, 'selected')?.value).length;
    await t.p.evaluate(() => api.move(0, 0)); await t.p.evaluate(() => { api.move(0, 0); api.move(5000, 0, true); });
    const big = await t.state();
    out.selection = { keyboardAreas: keyboard.areas, afterCtrlClick: s.areas, live: s.live, selectedInAXTree: selectedCells,
      bigRange: { live: big.live, selectedCellsInDom: await t.p.locator('[aria-selected=true]').count() } };
    await t.context.close(); }

  // 5. editing
  for (const focus of ['roving', 'grid', 'input']) {
    const t = await open(b, { focus }); await t.p.keyboard.press('ArrowDown');
    await t.p.keyboard.type('42'); const mid = await t.state(); await t.p.keyboard.press('Enter');
    const s = await t.state(), shown = await t.p.evaluate(() => document.getElementById('c-1-0').textContent);
    await t.p.keyboard.press('F2'); await t.p.keyboard.type('x'); await t.p.keyboard.press('Escape');
    out['edit_' + focus] = { editingWhileTyping: mid.editing, cellA2: shown, movedTo: s.cur, live: s.live, focusAfterEscape: (await domNow(t.p)).cell };
    await t.context.close(); }

  // 8. input method composition (CDP stands in for a Japanese IME)
  for (const focus of ['roving', 'grid', 'input']) {
    const t = await open(b, { focus }); await t.p.keyboard.press('ArrowDown');
    await t.p.evaluate(() => { window.log = []; for (const n of ['compositionstart', 'compositionend']) addEventListener(n, e => log.push(n + ':' + e.data), true); });
    const compose = text => t.cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    const imeKey = key => t.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: 229 });
    await compose('に'); await compose('にほん');
    const o = out['ime_' + focus] = { fromACellWithoutOpening: { events: await t.p.evaluate(() => log.join()), boxValue: await t.p.evaluate(() => ed.value), target: (await domNow(t.p)).focusTag } };
    if (focus === 'input') {
      o.lookWhileComposing = await t.p.evaluate(() => { const e = ed.getBoundingClientRect(), c = document.getElementById('c-1-0').getBoundingClientRect(); return { visible: getComputedStyle(ed).opacity, boxAt: [e.x, e.y, e.width, e.height], cellAt: [c.x, c.y, c.width, c.height] }; });
      await imeKey('ArrowDown'); await imeKey('Enter'); o.imeKeysMovedCell = (await t.state()).cur.r !== 1;
      await t.p.mouse.move(400, 400); await t.p.mouse.wheel(0, 2400); await frame(t.p); await compose('日本'); await frame(t.p);
      o.scrolledAwayWhileComposing = { ...(await t.state()), areas: undefined, live: undefined, boxValue: await t.p.evaluate(() => ed.value), boxTop: await t.p.evaluate(() => ed.getBoundingClientRect().top) };
      await t.cdp.send('Input.insertText', { text: '日本' }); const mid = await t.state(); await t.p.keyboard.press('Enter');
      o.committed = { stillEditingAfterImeCommit: mid.editing, events: await t.p.evaluate(() => log.join()), cellA2: (await t.p.evaluate(() => { api.scrollToRow(0); return document.getElementById('c-1-0').textContent; })) };
      // what if something else takes focus in mid-composition?
      await compose('か'); await t.p.evaluate(() => api.focusCell()); const same = await t.state();
      await t.p.evaluate(() => api.move(7, 0)); o.clickElsewhereWhileComposing = { sameElementRefocusKeeps: same.composing, after: { composing: (await t.state()).composing, boxValue: await t.p.evaluate(() => ed.value), boxNowOver: (await t.state()).cur } };
    } else {
      await t.p.keyboard.press('F2'); await t.p.evaluate(() => { ed.value = ''; log.length = 0; }); await compose('にほん'); await t.cdp.send('Input.insertText', { text: '日本' });
      o.afterF2 = { events: await t.p.evaluate(() => log.join()), boxValue: await t.p.evaluate(() => ed.value) };
    }
    await t.context.close(); }

  // 6. 200% zoom: half the CSS pixels, twice the device pixels
  { const t = await open(b, {}, { viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 });
    await t.p.keyboard.press('ArrowDown'); await t.p.keyboard.press('ArrowRight');
    out.zoom200 = await t.p.evaluate(() => {
      const cv = document.querySelector('canvas'), c = document.getElementById('c-1-1').getBoundingClientRect(), x = cv.getContext('2d');
      const px = x.getImageData((c.x + 1) * 2, (c.y + 1) * 2, 1, 1).data;
      return { backing: [cv.width, cv.height], css: [cv.clientWidth, cv.clientHeight], domCell: [c.x, c.y, c.width, c.height], paintedOutlineAtDomCell: [...px], rowsShown: api.state().first + Math.floor(s.clientHeight / 24) - 1, sidewaysScroll: s.scrollWidth - s.clientWidth };
    });
    for (let i = 0; i < 7; i++) await t.p.keyboard.press('ArrowRight');
    await frame(t.p);
    out.zoom200.lastColumnReached = await t.p.evaluate(() => { const c = document.activeElement.getBoundingClientRect(); return { id: document.activeElement.id, left: c.left, right: c.right, viewport: innerWidth, scrollLeft: s.scrollLeft }; });
    await t.context.close(); }

  // 7. forced colours (Chromium's emulation, not real Windows contrast themes)
  for (const system of [false, true]) {
    const t = await open(b, { system }, { forcedColors: 'active', colorScheme: 'dark' });
    await frame(t.p);
    out['forcedColors_' + (system ? 'systemColours' : 'authorColours')] = await t.p.evaluate(() => {
      const x = document.querySelector('canvas').getContext('2d');
      return { media: matchMedia('(forced-colors: active)').matches, pageBackground: getComputedStyle(document.body).backgroundColor, canvasEmptyCellPixel: [...x.getImageData(60 + 750, 100, 1, 1).data].slice(0, 3),
        probeAuthorColourImportant: (() => { const i = document.createElement('i'); i.style.cssText = 'color:rgb(0,99,0)!important'; document.body.append(i); return getComputedStyle(i).color; })() };
    });
    await t.context.close(); }

  // 2. touch: target sizes, tap, and whether 1M rows of 44 px can be scrolled
  { const t = await open(b, { rh: 44, cw: 100, cols: 3 }, { viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
    await t.p.touchscreen.tap(60 + 150, 44 * 3 + 20);
    const s = await t.state();
    out.touch = { coarsePointer: await t.p.evaluate(() => matchMedia('(pointer: coarse)').matches), tapSelected: s.cur,
      sizes: await t.p.evaluate(() => Object.fromEntries(['gridcell', 'rowheader', 'columnheader'].map(r => { const b = document.querySelector(`[role=${r}]`).getBoundingClientRect(); return [r, [b.width, b.height]]; }))),
      fullHeight: (1e6 + 1) * 44, chromiumClampsTo: await t.p.evaluate(() => { const d = document.createElement('div'); d.style.height = '60000000px'; document.body.append(d); const h = d.getBoundingClientRect().height; d.remove(); return h; }), scaledScrollbarUsed: await t.p.evaluate(() => api.scaled) };
    await t.p.evaluate(() => { s.scrollTop = s.scrollHeight; api.render(); });
    out.touch.lastRowReachable = await t.p.evaluate(() => !!document.getElementById('c-999999-0'));
    out.touch.rowsPerScrollPixelWhenScaled = +await t.p.evaluate(() => (1e6 / (s.scrollHeight - s.clientHeight)).toFixed(3));
    await t.context.close(); }

  // same tree from the plain DOM-cell grid?
  { const t = await open(b, { paint: 'dom' }); await t.p.keyboard.press('ArrowDown'); const a = await ax(t);
    out.domGrid = { focused: a.focused, columnHeaders: a.live.filter(n => n.role?.value === 'columnheader').length }; await t.context.close(); }
  await b.close();
  for (const [k, v] of Object.entries(out)) console.log(k, JSON.stringify(v));
}

// ms of main-thread task time per action, from CDP, with Chromium's full accessibility tree forced on or left off
async function timing() {
  const start = Date.now(), N = 20, forced = process.argv[3] === '1';
  {
    const b = await pw.chromium.launch({ args: forced ? ['--force-renderer-accessibility'] : [] });
    for (const [size, sz] of [[['400 cells', { cols: 12, cw: 100 }], ['1100 cells, 4x slower CPU', { cols: 26, cw: 70, slow: 4, viewport: { width: 1900, height: 1080 } }]][+process.argv[4] || 0]]) {
      for (const [name, o] of [['canvas+DOM roving', {}], ['canvas+DOM desc-grid', { focus: 'grid' }], ['canvas+DOM desc-input', { focus: 'input' }], ['DOM cells roving', { paint: 'dom' }], ['DOM cells desc-input', { paint: 'dom', focus: 'input' }]]) {
        if (Date.now() - start > 52000) { console.log('time limit, skipped', forced, size, name); continue; }
        const t = await open(b, { ...o, cols: sz.cols, cw: sz.cw }, sz.viewport ? { viewport: sz.viewport } : {});
        await t.cdp.send('Performance.enable');
        if (sz.slow) await t.cdp.send('Emulation.setCPUThrottlingRate', { rate: sz.slow });
        const metrics = async () => Object.fromEntries((await t.cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
        const measure = async fn => {
          await frame(t.p); const a = await metrics(); const js = [];
          for (let i = 0; i < N; i++) { js.push(await fn(i)); await frame(t.p); }
          const z = await metrics(), per = k => +((z[k] - a[k]) * 1000 / N).toFixed(2);
          js.sort((x, y) => x - y);
          return { task: per('TaskDuration'), script: per('ScriptDuration'), styleLayout: +(per('LayoutDuration') + per('RecalcStyleDuration')).toFixed(2), handlerP95: +js[Math.floor(N * .95)].toFixed(1) };
        };
        // handler time = our code plus the style and layout it forces
        const act = (kind, i) => t.p.evaluate(([kind, i]) => {
          const t0 = performance.now();
          if (kind === 'arrow') api.move(api.state().cur.r + 1, 1); else if (kind === 'line') api.scrollToRow(1000 + i * 3); else api.scrollToRow(100000 + i * 5000);
          document.body.offsetHeight; return performance.now() - t0;
        }, [kind, i]);
        const idle = await measure(async () => 0);
        const arrowStill = await measure(i => act('arrow', i));
        await t.p.evaluate(() => api.move(500, 0)); await frame(t.p);
        const arrowScrolling = await measure(i => act('arrow', i));
        const line = await measure(i => act('line', i)), jump = await measure(i => act('jump', i));
        console.log(JSON.stringify({ a11yForced: forced, size, name, idleTask: idle.task, arrowNoScroll: arrowStill, arrowWithScroll: arrowScrolling, scroll3Rows: line, scrollWholePage: jump }));
        await t.context.close();
      }
    }
    await b.close();
  }
}

await (process.argv[2] === 'timing' ? timing() : checks());
