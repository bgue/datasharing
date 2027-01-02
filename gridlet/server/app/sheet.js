import { createGridlet } from '/files/gridlet.js';
const $ = id => document.getElementById(id), note = $('note');
try {
  const got = await fetch(location.pathname.replace(/\/$/, '') + '/book'); if (!got.ok) throw Error(got.status === 410 ? 'This sheet isn\'t shared any more.' : got.status === 404 ? 'There is no sheet here. Check the link.' : 'The sheet can\'t be opened right now. Try again in a minute.');
  const book = await got.json(); document.title = $('title').textContent = decodeURIComponent(got.headers.get('X-Title')); $('when').textContent = `A copy from ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(+got.headers.get('X-Made'))}`;
  const show = new URLSearchParams(location.search).get('show') || (book.names.some(n => n.name.toLowerCase() === 'shown') && 'shown');
  await createGridlet($('sheet'), { assetBase: '/files/', ...(show ? { show } : {}), book, trusted: false, readOnly: true, extensions: ['files', 'excel'] }); note.hidden = true;
} catch (e) { note.textContent = e instanceof TypeError ? 'There is no connection. Try again when you\'re online.' : e.message; }
