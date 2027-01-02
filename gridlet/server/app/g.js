// A tiny sheet at its own address. Whoever has the link reads it, and whoever has the link that ends in #edit=… can save it back.
import { createGridlet } from '/files/gridlet.js';
const $ = id => document.getElementById(id), note = $('note'), key = new URLSearchParams(location.hash.slice(1)).get('edit'), address = location.pathname.replace(/\/$/, '') + '.gridlet', say = (text, bad = false) => { $('when').textContent = text; $('when').classList.toggle('bad', bad); };
addEventListener('hashchange', () => location.reload());
try {
  const got = await fetch(address, { headers: key ? { Authorization: `Bearer ${key}` } : {} }); if (!got.ok) throw Error(got.status === 410 ? 'This sheet isn\'t shared any more.' : got.status === 404 ? 'There is no sheet here. Check the link.' : got.status === 401 ? 'This link can\'t change the sheet any more. Ask its owner for a new one.' : 'The sheet can\'t be opened right now. Try again in a minute.');
  const book = await got.json(); let tag = got.headers.get('ETag'), changed = false, busy = false; document.title = $('title').textContent = decodeURIComponent(got.headers.get('X-Title'));
  // Those without the key may fill in what its maker didn't lock, if the maker lets them. The server holds them to it.
  const fills = !key && got.headers.get('X-Others') === 'change', may = !!key || fills, others = $('others').firstChild; if (fills) { const [s] = book.sheets; s.style = { ...s.style, locked: s.style?.locked ?? false }; s.locked = true; }
  const grid = await createGridlet($('sheet'), { assetBase: '/files/', book, trusted: false, readOnly: !may, extensions: ['files', 'excel'] }); note.hidden = true;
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
    const touched = () => { changed = true; if (!busy) { $('save').disabled = false; if (!$('save').hidden) say('Not saved yet.'); } }; grid.on('change', touched);
    if (key) { $('others').hidden = false; others.checked = got.headers.get('X-Others') === 'change'; others.onchange = () => { touched(); if (others.checked) say('Not saved yet. Lock what must stay as it is: select it, then choose Do… and Lock these cells.'); }; }
    $('save').onclick = () => void save(); $('mine').onclick = () => void save(true); $('theirs').onclick = () => { changed = false; location.reload(); };
    $('copy').hidden = !key; $('copy').onclick = async () => { const link = location.origin + location.pathname; try { await navigator.clipboard.writeText(link); say(`Copied. Whoever has this link can ${others.checked ? 'change what isn\'t locked' : 'read the sheet'}. Keep the address of this page for yourself: it can change everything.`); } catch { say(`The link for others is ${link}`); } };
    addEventListener('beforeunload', e => { if (changed) e.preventDefault(); });
    addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (changed && !$('save').hidden) void save(); } }, true);
  }
} catch (e) { note.textContent = e instanceof TypeError ? 'There is no connection. Try again when you\'re online.' : e.message; }
