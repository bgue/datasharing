// A tiny sheet at its own address. Whoever has the link reads it, and whoever has the link that ends in #edit=… can save it back.
import { createGridlet } from '/files/gridlet.js';
const $ = id => document.getElementById(id), note = $('note'), key = new URLSearchParams(location.hash.slice(1)).get('edit'), asked = new URLSearchParams(location.search), plain = !key && asked.has('plain'), address = location.pathname.replace(/\/$/, '') + '.gridlet', say = (text, bad = false) => { $('when').textContent = text; $('when').classList.toggle('bad', bad); };
if (plain) document.body.classList.add('plain');
addEventListener('hashchange', () => location.reload());
try {
  const got = await fetch(address, { headers: key ? { Authorization: `Bearer ${key}` } : {} }); if (!got.ok) throw Error(got.status === 410 ? 'This sheet isn\'t shared any more.' : got.status === 404 ? 'There is no sheet here. Check the link.' : got.status === 401 ? 'This link can\'t change the sheet any more. Ask its owner for a new one.' : 'The sheet can\'t be opened right now. Try again in a minute.');
  const book = await got.json(); let tag = got.headers.get('ETag'), changed = false, busy = false; document.title = $('title').textContent = decodeURIComponent(got.headers.get('X-Title'));
  // Those without the key may fill in what its maker didn't lock, if the maker lets them. The server holds them to it.
  const fills = !key && got.headers.get('X-Others') === 'change', may = !!key || fills, others = $('others').firstChild; if (fills) { const [s] = book.sheets; s.style = { ...s.style, locked: s.style?.locked ?? false }; s.locked = true; }
  // What others see is the part its maker chose, unless the address asks for another. Whoever can change everything sees everything.
  const chosen = b => b.names.find(n => n.name.toLowerCase() === 'shown'), show = key ? undefined : asked.get('show') || (chosen(book) && 'shown');
  const grid = await createGridlet($('sheet'), { assetBase: '/files/', ...(show ? { show } : {}), ...(plain ? { line: false, addresses: false } : {}), book, trusted: false, readOnly: !may, extensions: ['files', 'excel'] }); note.hidden = true;
  say(key ? 'Everyone who has the link sees what you save.' : fills ? 'You can change what isn\'t grey. Everyone who has the link sees what you save.' : 'Only for reading.'); if (may) {
    $('save').hidden = false; $('save').disabled = true; const choose = on => { $('theirs').hidden = $('mine').hidden = !on; $('save').hidden = on; };
    const save = async (over = false) => {
      if (busy) return; busy = true; $('save').disabled = true; say('Saving…'); changed = false; let done = false;
      try {
        if (over) tag = (await fetch(address, { method: 'HEAD', cache: 'no-store' })).headers.get('ETag');
        const r = await fetch(address, { method: 'PUT', headers: { ...(key ? { Authorization: `Bearer ${key}`, 'X-Others': others.checked ? 'change' : 'read' } : {}), 'Content-Type': 'application/json', 'If-Match': tag }, body: JSON.stringify(await grid.save()) }), { message, notes = [] } = await r.json().catch(() => ({}));
        if (r.status === 412) { say('Somebody else has saved a newer one.', true); choose(true); } else if (!r.ok) say(message ?? 'It couldn\'t be saved. Try again.', true); else { done = true; tag = r.headers.get('ETag'); choose(false); say(['Saved.', ...notes].join(' ')); }
      } catch { say('There is no connection, so it isn\'t saved yet. Leave this page open and try again.', true); }
      busy = false; if (!done) changed = true; $('save').disabled = !changed;
    };
    const touched = () => { changed = true; document.body.classList.add('touched'); if (!busy) { $('save').disabled = false; if (!$('save').hidden) say('Not saved yet.'); } }; grid.on('change', touched);
    if (key) { $('others').hidden = false; others.checked = got.headers.get('X-Others') === 'change'; others.onchange = () => { touched(); if (others.checked) say('Not saved yet. Lock what must stay as it is: select it, then choose Do… and Lock these cells.'); }; }
    if (key) {
      const [text, button] = $('part').children, name = ({ row, col, rows, cols }) => { const l = n => (n > 25 ? l(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + n % 26), a = rows === null ? l(col) : cols === null ? row + 1 : l(col) + (row + 1), b = rows === null ? l(col + cols - 1) : cols === null ? row + rows : l(col + cols - 1) + (row + rows); return a === b ? a : `${a}:${b}`; };
      let now = chosen(book), cells = null; $('part').hidden = false;
      const tell = () => { text.textContent = now ? `Others see only ${name(now.at)}` : 'Others see all of it'; button.textContent = now ? 'Show all of it' : 'Show only what\'s selected'; }; tell();
      grid.on('select', at => { cells = at; }); grid.on('change', async () => { now = chosen(await grid.save()); tell(); });
      button.onclick = async () => {
        if (!now && (!cells || cells.rows === 1 && cells.cols === 1)) return say('First select the cells that others should see. Then press it again.', true);
        try { await grid.apply({ label: 'What others see', ops: [{ op: 'name', target: now ? { target: 'range', name: now.name } : { target: 'range', name: '', at: cells }, to: now ? null : 'shown' }] }); } catch (e) { say(e.message, true); }
      };
    }
    $('save').onclick = () => void save(); $('mine').onclick = () => void save(true); $('theirs').onclick = () => { changed = false; location.reload(); };
    $('copy').hidden = !key; $('copy').onclick = async () => { const link = location.origin + location.pathname; try { await navigator.clipboard.writeText(link); say(`Copied. Whoever has this link can ${others.checked ? 'change what isn\'t locked' : 'read the sheet'}. Keep the address of this page for yourself: it can change everything.`); } catch { say(`The link for others is ${link}`); } };
    addEventListener('beforeunload', e => { if (changed) e.preventDefault(); });
    addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (changed && !$('save').hidden) void save(); } }, true);
  }
} catch (e) { note.textContent = e instanceof TypeError ? 'There is no connection. Try again when you\'re online.' : e.message; }
