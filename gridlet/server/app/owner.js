const $ = id => document.getElementById(id), make = (tag, text = '', more = {}, ...kids) => { const e = Object.assign(document.createElement(tag), more); if (text) e.textContent = text; e.append(...kids); return e; };
let key = sessionStorage.getItem('key') ?? '', book = null;
const news = (text, bad = false) => { $('news').textContent = text; $('news').className = bad ? 'bad' : ''; };
async function ask(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (r.ok) return r; const { message } = await r.json().catch(() => ({})); if (r.status === 401) out(); throw Error(message ?? 'That didn\'t work.');
}
/** Runs what a button does, and says so if it fails. */
const doing = f => async e => { e?.preventDefault?.(); news(''); try { await f(e); } catch (x) { news(x.message, true); } };
function out() { key = ''; sessionStorage.removeItem('key'); $('inside').hidden = true; $('enter').hidden = false; }
const size = n => n < 1e5 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`, kind = () => document.querySelector('[name=kind]:checked').value, ALL = '\0';
const day = t => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(t), time = t => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(t);
const OFTEN = { soon: 'At once, at most every 5 minutes', hour: 'At most once an hour', day: 'At most once a day' };

async function show() {
  const [{ forms, can }, { sheets }] = await Promise.all(['forms', 'sheets'].map(async k => (await ask(k)).json())), all = [...forms, ...sheets.map(s => ({ ...s, read: true }))].sort((a, b) => b.made - a.made); $('enter').hidden = true; $('inside').hidden = false;
  $('list').replaceChildren(...all.map(f => card(f, can))); $('list').style.display = 'grid'; $('list').style.gap = '14px'; $('inside').style.display = $('inside').hidden ? '' : 'grid'; $('inside').style.gap = '22px';
}
function card(f, can) {
  const link = `${location.origin}/${f.small ? 'g' : f.read ? 's' : 'f'}/${f.id}`, path = `${f.read ? 'sheets' : 'forms'}/${f.id}`, over = f.ends !== null && f.ends < Date.now(), state = f.closed ? 'Closed' : over ? `Ended ${day(f.ends)}` : f.ends === null ? 'Open' : `Open until ${day(f.ends)}`, c = make('section', '', { className: 'card' }), rows = make('div');
  const sure = (label, really, f) => { const b = make('button', label, { type: 'button', className: 'quiet' }); b.onclick = doing(async () => { if (b.textContent === label) { b.textContent = really; return; } await f(); await show(); }); return b; }, act = (label, f) => make('button', label, { type: 'button', onclick: doing(f) });
  c.append(make('h2', f.title), make('p', f.read ? `${f.small ? f.fill ? 'A tiny sheet. Others may change what isn\'t locked' : 'A tiny sheet' : 'A sheet to read'}. ${state}. ${f.version > 1 ? `Version ${f.version}` : 'A copy'} from ${time(f.made)}, ${size(f.size)}.${f.added ? ` Apps have added ${f.added === 1 ? '1 row' : `${f.added.toLocaleString()} rows`}.` : ''}` : `A form. ${state}. ${f.entries === 1 ? '1 entry' : `${f.entries.toLocaleString()} entries`}${f.latest ? `, the last ${time(f.latest)}` : ''}.`, { className: 'soft' }), ...f.browse ? [make('p', 'Everyone with the link can look through the entries, except photos.', { className: 'bad' })] : [], make('label', 'Link', {}, make('input', '', { value: link, readOnly: true, onfocus: e => e.target.select() })),
    make('div', '', { className: 'row' }, act('Copy the link', async () => { await navigator.clipboard.writeText(link); news(`Copied. Anyone who has the link can ${f.read ? 'read the sheet' : 'fill in the form'}.`); }), ...f.small ? [sure('Make a new link for changing it', 'The one before stops working. Make it?', async () => { const { edit } = await (await ask(`${path}/edit`, 'POST', {})).json(); location.assign(`${link}#edit=${edit}`); })] : [], ...f.forApps ? [act('Copy for an assistant', async () => { await navigator.clipboard.writeText(link + '.md'); news('Copied. Give this address to an assistant that builds something with your sheet. Whoever has it can read the sheet. Text in the sheet can mislead an assistant, so share only sheets whose content you trust.'); })] : [], ...f.tiny ? [act('Copy as a calculator', async () => { await navigator.clipboard.writeText(`${location.origin}/t/${f.id}`); news('Copied. Whoever opens this link can fill in the cells that have a name, and sees the answers. Your sheet stays as it is.'); })] : [], ...f.read && !f.small && f.part !== null ? [act('Put in a newer file…', () => newer(f, path, rows))] : [], ...f.forApps ? [act('Let an app add rows…', () => tokens(f, path, rows))] : [], ...f.added ? [act('See the added rows', () => added(f, path, rows))] : [], ...f.read ? [] : [act('See the entries', () => entries(f, rows)), act('Download as CSV', async () => { const url = URL.createObjectURL(await (await ask(`forms/${f.id}/csv`)).blob()); make('a', '', { href: url, download: `${f.title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim() || 'entries'}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }), ...f.entries ? [act('Delete some…', () => some(f, rows))] : [], ...can.google || can.mail || Object.keys(f.passes).length ? [act('Pass on…', () => passOn(f, can, rows))] : []]),
    make('div', '', { className: 'row' }, ...f.read ? [] : [f.browse ? act('Hide the entries from people', async () => { await ask(path, 'POST', { browse: false }); await show(); news('Only you can see the entries now.'); }) : sure('Let people look through the entries', 'Everyone with the link will see every answer. Allow it?', () => ask(path, 'POST', { browse: true }))], act(f.closed || over ? 'Open it again' : 'Close it', async () => { await ask(path, 'POST', f.closed || over ? { closed: false, ends: null } : { closed: true }); await show(); }), sure('Delete', f.read ? 'Delete it?' : `Delete it and ${f.entries === 1 ? 'its entry' : `all ${f.entries.toLocaleString()} entries`}?`, () => ask(path, 'DELETE'))), ...Object.values(f.passes ?? {}).filter(p => p.trouble).map(p => make('p', p.trouble, { className: 'bad' })), rows);
  return c;
}
/** To a Google sheet, and a mail that some came. Only what the server was started with. */
function passOn(f, can, el) {
  if (el.firstChild) return el.replaceChildren(); const { google: g, mail: m } = f.passes, path = k => `forms/${f.id}/${k}`, act = (label, does, said) => make('button', label, { type: 'button', onclick: doing(async () => { await does(); await show(); news(said); }) }), stop = k => act('Stop', () => ask(path(k), 'DELETE'), 'Stopped.'), again = k => act('Try again now', () => ask(path(k), 'POST', { again: true }), 'Trying again.');
  const part = (title, ...kids) => el.append(make('form', '', {}, make('h3', title), ...kids)), send = (k, what, said) => doing(async e => { const b = e.submitter; b.disabled = true; try { await ask(path(k), 'POST', what()); } finally { b.disabled = false; } await show(); news(said); });
  if (g) part('Google Sheets', make('p', g.waiting ? `${g.waiting.toLocaleString()} still to go.` : 'Everything has arrived there.'), make('div', '', { className: 'row' }, make('a', 'Open the Google sheet', { href: g.link, target: '_blank', rel: 'noreferrer' }), ...g.trouble ? [again('google')] : [], stop('google')));
  else if (can.google) { const to = make('input', '', { type: 'url', required: true, placeholder: 'https://docs.google.com/spreadsheets/…' }); part('Google Sheets', make('ol', '', {}, make('li', 'In Google Sheets, share the sheet as an editor with ', {}, make('b', can.google)), make('li', 'Paste its address here')), make('label', 'Address of the Google sheet', {}, to), make('p', 'New entries go to a tab of their own there, and so do the ones you have. Google then holds the answers too.', { className: 'soft' }), make('div', '', { className: 'row' }, make('button', 'Pass entries on'))); el.lastChild.onsubmit = send('google', () => ({ sheet: to.value }), 'Entries go to your Google sheet now.'); }
  if (m) part('Mail', make('p', `To ${m.to.join(', ')}. ${OFTEN[m.every]}.`), make('div', '', { className: 'row' }, ...m.trouble ? [again('mail')] : [], stop('mail')));
  else if (can.mail) { const to = make('input', '', { type: 'text', inputMode: 'email', autocapitalize: 'off', required: true }), often = make('select', '', {}, ...Object.entries(OFTEN).map(([value, text]) => make('option', text, { value }))); often.value = 'hour'; part('Mail', make('label', 'Tell me when entries come', {}, to), make('label', 'How often', {}, often), make('p', 'The mail says how many came, never what they say.', { className: 'soft' }), make('div', '', { className: 'row' }, make('button', 'Send me mails'))); el.lastChild.onsubmit = send('mail', () => ({ to: to.value, every: often.value, page: location.origin }), 'A first mail is on its way. If it doesn\'t come, look in your spam.'); }
}
/** Those that came in between two times, for when somebody has filled a form with rubbish. */
function some(f, el) {
  if (el.firstChild) return el.replaceChildren(); const box = value => make('input', '', { type: 'datetime-local', required: true, value }), local = t => new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 16), from = box(local(f.latest)), to = box(local(f.latest)), go = make('button', 'Delete these', {});
  const again = () => { go.textContent = 'Delete these'; }; from.onchange = to.onchange = again;
  el.append(make('form', '', { onsubmit: doing(async () => { if (go.textContent !== 'Really delete them?') { go.textContent = 'Really delete them?'; return; } const { gone } = await (await ask(`forms/${f.id}/entries?from=${new Date(from.value).getTime()}&to=${new Date(to.value).getTime() + 59_999}`, 'DELETE')).json(); await show(); news(gone === 1 ? '1 entry is deleted.' : `${gone.toLocaleString()} entries are deleted.`); }) }, make('label', 'Handed in from ', {}, from), make('label', 'to ', {}, to), make('div', '', { className: 'row' }, go)));
}
/** What apps added, newest last, with the name of the token they used. */
async function added(f, path, el) {
  if (el.firstChild) return el.replaceChildren(); const { columns, added } = await (await ask(`${path}/added`)).json(), box = make('div', '', { className: 'sheet' }); el.append(box); const { createGridlet } = await import('/files/gridlet.js'), names = ['added', 'by', ...columns], text = v => Array.isArray(v) ? v.join(', ') : v ?? null;
  const own = (r, n) => r[n] ?? r[Object.keys(r).find(k => k.trim().toLowerCase() === n.toLowerCase())];
  await createGridlet(box, { assetBase: '/files/', readOnly: true, book: added.flatMap(e => e.rows.map(r => Object.fromEntries(names.map((n, i) => [names.indexOf(n) < i ? `${n} (sheet)` : n, i === 0 ? time(e.came) : i === 1 ? e.who : text(own(r, n))])))) });
}
/** Tokens for apps that add rows. */
function tokens(f, path, el) {
  if (el.firstChild) return el.replaceChildren(); const name = make('input', '', { required: true, maxLength: 100, placeholder: 'Anna\'s page' }), ends = make('input', '', { type: 'date' });
  const say = t => `${t.ends === null ? 'No end' : t.ends < Date.now() ? `Ended ${day(t.ends)}` : `Until ${day(t.ends)}`}. ${t.used ? `Last used ${time(t.used)}` : 'Not used yet'}.`;
  el.append(make('form', '', { onsubmit: doing(async () => {
    const d = ends.value, { token } = await (await ask(`${path}/tokens`, 'POST', { name: name.value, ends: d ? new Date(`${d}T23:59:59`).getTime() : null })).json(), shown = make('input', '', { value: token, readOnly: true, onfocus: e => e.target.select() });
    el.replaceChildren(make('form', '', { onsubmit: e => e.preventDefault() }, make('h3', 'Your token, shown only now'), make('label', 'Token', {}, shown), make('p', 'Give it only to whoever runs that app, and the address from "Copy for an assistant" with it. Whoever has the token can add rows. It can\'t change or delete any.', { className: 'soft' }), make('div', '', { className: 'row' }, make('button', 'Copy the token', { type: 'button', className: 'key', onclick: doing(async () => { await navigator.clipboard.writeText(token); news('The token is copied.'); }) }), make('button', 'Done', { type: 'button', onclick: doing(show) }))));
  }) }, make('h3', 'Let an app add rows'), ...f.tokens.map(t => make('div', '', { className: 'row' }, make('b', t.name), make('span', say(t), { className: 'soft' }), make('button', 'Take it away', { type: 'button', className: 'quiet', ariaLabel: `Take away ${t.name}`, onclick: doing(async () => { await ask(`${path}/tokens/${t.id}`, 'DELETE'); await show(); news(`${t.name} can't add rows any more.`); }) }))),
  make('label', 'What is it for?', {}, name), make('label', 'Until (if left empty, until you take it away)', {}, ends), make('div', '', { className: 'row' }, make('button', 'Make a token'))));
}
/** A newer file at the same address, seen before it goes out. */
function newer(f, path, el) {
  if (el.firstChild) return el.replaceChildren(); const name = JSON.parse(f.part), pick = make('input', '', { type: 'file', accept: '.gridlet,.json,application/json' }), what = make('div'), go = make('button', 'Replace it', { className: 'key', disabled: true }); let now = null, n = 0, has = 0;
  pick.onchange = doing(async () => {
    const mine = ++n; now = null; has = 0; go.disabled = true; what.replaceChildren(); const file = pick.files[0]; if (!file) return; let book; try { book = JSON.parse(await file.text()); } catch { throw Error('This isn\'t a file saved by Gridlet. Open it there and choose "Save a copy".'); }
    const r = await (await ask(path, 'POST', { look: true, book })).json(); if (mine !== n) return; now = book; has = r.added; go.disabled = false;
    what.replaceChildren(make('p', `${r.rows === undefined || r.rows === null ? '' : `${r.rows.toLocaleString()} rows, `}${size(r.size)}. Everyone who has the link gets this instead. Apps can still ask for the 20 latest versions by number.`), ...r.notes.length ? [make('ul', '', {}, ...r.notes.map(n => make('li', n)))] : [],
      ...has ? [make('p', `Apps have added ${has === 1 ? '1 row' : `${has.toLocaleString()} rows`}. What about ${has === 1 ? 'it' : 'them'}?`), make('fieldset', '', { className: 'kinds' }, ...[['keep', 'Add them below the new file'], ['drop', 'Leave them out, as they are in my file already or I don\'t want them']].map(([value, text]) => make('label', '', {}, make('input', '', { type: 'radio', name: 'added', value, required: true }), text)))] : []);
  });
  el.append(make('form', '', { onsubmit: doing(async () => { if (!now) return; go.disabled = true; try { await ask(path, 'POST', { book: now, ...has ? { added: what.querySelector('[name=added]:checked').value } : {} }); } finally { go.disabled = false; } await show(); news('The newer one is at the link now.'); }) }, make('label', name === null ? 'The newer file, with all its sheets' : `The newer file. Its sheet "${name}" goes out`, {}, pick), what, make('div', '', { className: 'row' }, go)));
}
/** In a sheet that can be read, sorted and copied. */
async function entries(f, el) {
  if (el.firstChild) return el.replaceChildren();
  const all = []; let questions = f.questions; for (let after = 0; all.length < 20_000;) { const r = await (await ask(`forms/${f.id}/entries?after=${after}`)).json(); questions = r.questions; if (!r.entries.length) break; all.push(...r.entries); after = r.entries.at(-1).n; }
  if (!all.length) return news('Nobody has filled it in yet.');
  const { createGridlet } = await import('/files/gridlet.js'), box = make('div', '', { className: 'sheet' }); el.append(box);
  const pics = all.flatMap(e => e.rows.flatMap(r => Object.entries(r).filter(([, v]) => /^photo-[0-9a-f]{32}\.jpg$/.test(v)).map(([field, name]) => ({ n: e.n, came: e.came, field, name })))), wall = make('div', '', { className: 'photos' }), row = make('div', '', { className: 'row' }); if (pics.length) el.append(wall, row);
  const some = doing(async () => { const now = pics.splice(0, 24); row.replaceChildren(...pics.length ? [make('button', `More photos (${pics.length.toLocaleString()})`, { type: 'button', onclick: some })] : []); for (const p of now) { const got = await ask(`forms/${f.id}/entries/${p.n}/${p.name}`).catch(() => null); if (!got) continue; const src = URL.createObjectURL(await got.blob()); // somebody may have written such a name as an answer
    wall.append(make('a', '', { href: src, download: p.name }, make('img', '', { src, alt: `${p.field}, ${time(p.came)}` }), make('span', `${p.field}, ${time(p.came)}`))); } }); void some();
  const names = ['handed in', ...questions], text = v => Array.isArray(v) ? v.join(', ') : v ?? null;
  await createGridlet(box, { assetBase: '/files/', readOnly: true, book: all.flatMap(e => e.rows.map(r => Object.fromEntries(names.map((n, i) => [n, i ? text(r[n]) : time(e.came)])))) });
}

$('enter').onsubmit = doing(async () => { key = $('key').value.trim(); await show(); sessionStorage.setItem('key', key); $('key').value = ''; });
/** The choices for what is being shared. */
function sheets() { const now = $('which').value; $('which').replaceChildren(...kind() === 'sheets' && book.sheets.length > 1 ? [make('option', 'All of them', { value: ALL })] : [], ...book.sheets.map(s => make('option', s.name, { value: s.name }))); if ([...$('which').options].some(o => o.value === now)) $('which').value = now; }
const which = () => $('which').value === ALL ? null : $('which').value;
/** A tiny sheet is a sheet too, that says so. */
const sends = b => [kind() === 'forms' && !b.tiny ? 'forms' : 'sheets', 'POST', kind() === 'tiny' ? { ...b, tiny: true } : b];
let looks = 0;
async function look() {
  $('share').disabled = true; $('look').replaceChildren(make('p', 'Looking at what goes out…')); const n = ++looks, read = kind() !== 'forms', r = await ask(...sends({ look: true, book, sheet: which() })).then(r => r.json(), e => { if (n === looks) $('look').replaceChildren(); throw e; }); if (n !== looks) return; $('title').value = r.title;
  $('look').replaceChildren(make('p', read ? `Anyone who has the link can read it and keep a copy. ${kind() === 'tiny' ? 'Only you get the link for changing it.' : 'It is a copy of now: what you change later isn\'t in it.'} ${size(r.size)}.` : `It asks for: ${r.questions.join(', ')}.`), ...(r.notes.length ? [make('ul', '', {}, ...r.notes.map(n => make('li', n)))] : []), ...read ? [] : [make('p', 'What is already in the sheet stays with you. Anyone who has the link can fill in the form.', { className: 'soft' })]); $('share').disabled = false;
}
$('file').onchange = doing(async () => {
  $('more').hidden = true; const f = $('file').files[0]; if (!f) return; try { book = JSON.parse(await f.text()); sheets(); } catch { throw Error('This isn\'t a file saved by Gridlet. Open it there and choose "Save a copy".'); }
  $('share').disabled = true; $('more').hidden = false; await look();
});
$('which').onchange = doing(look); for (const k of document.querySelectorAll('[name=kind]')) k.onchange = doing(async () => { sheets(); await look(); });
const open = ({ id, edit }) => location.assign(`/g/${id}#edit=${edit}`);
$('blank').onsubmit = doing(async () => open(await (await ask(...sends({ tiny: true, title: $('called').value, region: navigator.language }))).json()));
$('new').onsubmit = doing(async () => {
  const d = $('ends').value, ends = d ? new Date(`${d}T23:59:59`).getTime() : null; const r = await (await ask(...sends({ book, sheet: which(), title: $('title').value, ends }))).json(); if (r.edit) return open(r);
  $('new').reset(); $('more').hidden = true; await show(); news('Your link is ready. Copy it below.');
});
if (key) show().catch(() => out());
