import http from 'node:http';
import { readFileSync } from 'node:fs';
import { SOURCES, normalise, publicName, toCSV, iso } from './data.js';

const env = process.env, DAY = 864e5;
const PORT = env.PORT || 3000;
const BASE = (env.BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const STRIPE = env.STRIPE_API_BASE || 'https://api.stripe.com';
const PRICE = Number(env.PRICE_CENTS || 4900);
const DELAY = 21; // days before a filing appears on the free pages
const seller = env.SELLER_NAME, support = env.SUPPORT_EMAIL;
if (!Number.isInteger(PRICE) || PRICE < 100) throw new Error('PRICE_CENTS must be a whole number of cents, 100 or more');
const ready = Boolean(env.STRIPE_SECRET_KEY && seller && support);
if (!ready) console.warn('Checkout is OFF. Set STRIPE_SECRET_KEY, SELLER_NAME and SUPPORT_EMAIL to take payments.');
const price = '$' + (PRICE % 100 ? (PRICE / 100).toFixed(2) : PRICE / 100);

// ---------- Data: refreshed every 3 hours. A failed source keeps its last good copy. ----------
const store = {};
async function refresh() {
  await Promise.all(SOURCES.map(async s => {
    try {
      const r = await fetch(env.FIXTURE_BASE ? `${env.FIXTURE_BASE}/${s.key}` : s.url(Date.now()), { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = normalise(s.key, await r.json());
      if (!rows.length) throw new Error('no usable rows, the source format may have changed');
      store[s.key] = { rows, at: Date.now() };
    } catch (e) { console.error(`source ${s.key} failed: ${e.message}`); }
  }));
}
const all = () => Object.values(store).flatMap(s => s.rows).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
const free = rows => { const cut = iso(Date.now() - DELAY * DAY); return rows.filter(r => r.date <= cut); };
const since = (rows, days) => { const cut = iso(Date.now() - days * DAY); return rows.filter(r => r.date >= cut); };
function areas(rows, min = 5) {
  const m = new Map();
  for (const r of rows) { const a = m.get(r.area) || { slug: r.area, name: r.city, state: r.state, rows: [] }; a.rows.push(r); m.set(r.area, a); }
  return [...m.values()].filter(a => free(a.rows).length >= min).sort((a, b) => b.rows.length - a.rows.length);
}

// ---------- HTML ----------
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const n = (x, w) => `${x.toLocaleString('en-US')} ${w}${x === 1 ? '' : 's'}`;

const page = (title, desc, path, body, index = true) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
${index ? `<link rel="canonical" href="${esc(BASE + path)}">` : '<meta name="robots" content="noindex">'}
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"></head><body>
<header class="top"><a class="brand" href="/">SoftOpen</a><nav><a href="/#areas">Cities</a><a href="/#price">Price</a><a href="/leads">Sign in</a></nav></header>
<main>${body}</main>
<footer><p>Sold by ${esc(seller || 'Seller name not set yet')}. Support: ${esc(support || 'Support email not set yet')}. Not affiliated with any government agency.</p><nav><a href="/terms">Terms</a><a href="/privacy">Privacy</a></nav></footer>
</body></html>`;

const buyButton = () => ready ? `<form method="post" action="/subscribe"><button class="btn">Subscribe for ${price} a month</button></form>` : '<p><button class="btn" disabled>Subscriptions are not open yet</button></p>';

const table = (rows, full) => `<table><thead><tr><th>Filed</th><th>Venue</th><th>Address</th><th>Type</th><th>Status</th></tr></thead><tbody>${rows.map(r => {
  const name = full ? r.name : publicName(r);
  const q = encodeURIComponent(`${r.name} ${r.address} ${r.city} ${r.state}`);
  return `<tr data-area="${r.area}" data-kind="${esc(r.kind)}"><td>${day(r.date)}</td><td><b>${esc(name)}</b>${full && r.company !== r.name ? `<span>${esc(r.company)}</span>` : ''}</td><td>${esc(r.address)}<span>${esc(r.city)}, ${r.state} ${esc(r.zip)}</span>${full ? `<a href="https://www.google.com/maps/search/?api=1&amp;query=${q}" target="_blank" rel="noreferrer">Map</a> <a href="https://www.google.com/search?q=${q}" target="_blank" rel="noreferrer">Find contact</a>` : ''}</td><td>${esc(r.kind)}</td><td>${esc(r.stage)}</td></tr>`;
}).join('')}</tbody></table>`;

function home() {
  const rows = all(), list = areas(rows);
  // Chicago publishes issued licenses, not applications, so it is left out of the "filed" count.
  const month = since(rows, 30).filter(r => r.state !== 'IL'), board = free(rows).filter(r => r.name !== r.company && r.state !== 'IL').slice(0, 5);
  return page('SoftOpen: restaurants and bars before they open', 'New restaurant and bar license filings in Texas, New York and Chicago, collected daily from official records.', '/', `
<section class="hero"><div><h1>${month.length ? `${month.length.toLocaleString('en-US')} restaurants and bars filed for a license in the last 30 days.` : 'Restaurants and bars, before they open.'}</h1>
<p class="lead">If you sell to restaurants, get there while they are still choosing suppliers. SoftOpen lists new filings in Texas, New York and Chicago every day.</p>
<div class="cta">${buyButton()}<a href="#areas">See older filings free</a></div></div>
${board.length ? `<ul class="board">${board.map(r => `<li><b>${esc(publicName(r))}</b><span>${esc(r.city)}, ${r.state}. Filed ${day(r.date)}</span></li>`).join('')}</ul>` : ''}</section>
<section id="areas"><h2>Look up a city</h2><p>Free pages show filings that are at least ${DELAY} days old. Subscribers see everything newer.</p>
${list.length ? `<ul class="areas">${list.slice(0, 60).map(a => `<li><a href="/new-restaurants/${a.slug}">${esc(a.name)}, ${a.state}</a><span>${a.rows.length - free(a.rows).length} new, ${free(a.rows).length} older</span></li>`).join('')}</ul>` : '<p>Filings are loading. Please reload in a minute.</p>'}</section>
<section id="price" class="price"><div><h2>${price} a month, every city</h2>${buyButton()}<p class="small">Renews monthly. Cancel online at any time.</p></div>
<ul><li>New filings as soon as the agency publishes them, checked every three hours</li><li>Venue name where the record has one, company, address, type and license status</li><li>Filter by city and type, or download a CSV</li><li>A private feed link for Google Sheets or your CRM</li></ul></section>
<section><h2>Know what you are getting</h2>
<p>Filings come from public records and do not include phone numbers or email addresses. Each one links to a map and a web search to help you find the owner.</p>
<p>A filing does not guarantee a new opening. Some are existing venues that changed owners or added a license, and some never open. New York lists only the company name. Chicago publishes a license when it is issued, so those venues may already be open.</p>
<p>Sources: ${SOURCES.map(s => esc(s.label)).join('; ')}.</p></section>`);
}

function city(a) {
  const old = free(a.rows), fresh = a.rows.length - old.length, name = `${a.name}, ${a.state}`;
  return page(`New restaurants and bars coming to ${name}`, `${n(old.length, 'recent restaurant and bar license filing')} in ${name}, from official records.`, `/new-restaurants/${a.slug}`, `
<section class="cityhead"><h1>New restaurants and bars coming to ${esc(name)}</h1><p class="lead">License filings from public records, updated daily. A filing is a sign a venue is planned, not a promise that it will open.</p></section>
${fresh ? `<aside class="fresh"><p><b>${n(fresh, 'newer filing')}</b> in ${esc(a.name)} from the last ${DELAY} days ${fresh === 1 ? 'is' : 'are'} in the subscriber list.</p>${buyButton()}</aside>` : ''}
${table(old.slice(0, 100), false)}`);
}

function leads(id, rows) {
  const list = areas(rows, 0).map(a => [a.slug, `${a.name}, ${a.state}`]).sort((a, b) => a[1].localeCompare(b[1]));
  const feed = `${BASE}/feed/${id}.csv`;
  return page('Your leads | SoftOpen', 'Subscriber list', '/leads', `
<section class="cityhead"><h1>Your leads</h1><p>${n(since(rows, DELAY).length, 'filing')} in the last ${DELAY} days. Showing up to 90 days.</p></section>
<div class="tools"><label>City<select id="area"><option value="">All cities</option>${list.map(([s, l]) => `<option value="${s}">${esc(l)}</option>`).join('')}</select></label>
<label>Type<select id="kind"><option value="">All types</option>${[...new Set(rows.map(r => r.kind))].sort().map(k => `<option>${esc(k)}</option>`).join('')}</select></label>
<a class="btn" id="csv" href="/feed/${id}.csv">Download CSV</a></div><p id="count" role="status"></p>
${table(since(rows, 90), true)}
<section><h2>Your private feed</h2><p>Paste this in cell A1 of a Google Sheet. It uses the city and type selected above. Anyone with the link can read your feed, so keep it private.</p><pre id="feed" data-feed="${esc(feed)}">=IMPORTDATA("${esc(feed)}")</pre>
<p>To sign in on another device, open this link there: <a href="/leads?session_id=${id}">your sign-in link</a>.</p>
<form method="post" action="/billing"><button class="btn quiet">Manage or cancel subscription</button></form></section><script type="module" src="/app.js"></script>`, false);
}

const note = (h, p, extra = '') => page(`${h} | SoftOpen`, h, '/', `<section class="article"><h1>${esc(h)}</h1><p class="lead">${esc(p)}</p>${extra}</section>`, false);
const who = () => `${esc(seller || 'Seller name not set yet')}. Contact: ${esc(support || 'Support email not set yet')}`;
const terms = () => page('Terms | SoftOpen', 'Terms of sale', '/terms', `<section class="article"><h1>Terms</h1><p>SoftOpen is sold by ${who()}.</p>
<h2>Subscription</h2><p>${price} a month plus any tax shown at checkout. It renews each month until you cancel. Cancel from the subscriber page at any time. You keep access until the end of the paid month.</p>
<h2>The data</h2><p>Filings are copied from public records and may be late, incomplete or wrong. A filing does not mean a venue will open. We do not promise any sales or results.</p>
<h2>Using it</h2><p>Use the list for your own business. Do not resell it or share your private link. You are responsible for following the marketing, calling and email laws that apply to you.</p>
<h2>Refunds</h2><p>If the service does not work as described, write to the support address above. Your legal rights as a customer are not affected.</p></section>`);
const privacy = () => page('Privacy | SoftOpen', 'Privacy', '/privacy', `<section class="article"><h1>Privacy</h1><p>Run by ${who()}.</p>
<h2>Visitors</h2><p>No analytics, ads or tracking cookies. Our hosting provider may keep standard request logs, such as IP address and page requested.</p>
<h2>Subscribers</h2><p>Stripe takes payment and collects your email, billing and card details. We can see your name, email and subscription, but not your full card number. One cookie keeps you signed in.</p>
<h2>People named in filings</h2><p>Filings are public records published by government agencies. On free pages we hide the name when an application appears to be under a personal name. To have a listing corrected or removed, write to the support address above with the address of the venue.</p></section>`);

// ---------- Stripe: the subscriber record lives there, not here ----------
async function stripe(path, form) {
  const r = await fetch(STRIPE + path, { method: form ? 'POST' : 'GET', headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }, body: form && new URLSearchParams(form), signal: AbortSignal.timeout(15000) });
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error(d.error?.message || 'Stripe ' + r.status), { status: r.status });
  return d;
}
const subs = new Map();
async function subscriber(id) {
  if (!ready || !/^cs_(test|live)_\w{10,200}$/.test(id || '')) return null;
  const hit = subs.get(id);
  if (hit && hit.until > Date.now()) return hit.value;
  let value = null;
  try {
    const s = await stripe(`/v1/checkout/sessions/${id}?expand[]=subscription`);
    if (s.metadata?.product === 'softopen' && ['active', 'trialing'].includes(s.subscription?.status)) value = { customer: s.customer };
  } catch (e) { if (e.status !== 404) throw e; }
  if (subs.size > 5000) subs.clear();
  subs.set(id, { value, until: Date.now() + (value ? 6e5 : 3e4) });
  return value;
}

// ---------- HTTP ----------
const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  ...(BASE.startsWith('https:') && { 'Strict-Transport-Security': 'max-age=31536000' }),
};
const FILES = Object.fromEntries([['style.css', 'text/css'], ['app.js', 'text/javascript'], ['icon.svg', 'image/svg+xml'], ['archivo.woff2', 'font/woff2'], ['archivo-LICENSE.txt', 'text/plain']]
  .map(([f, type]) => ['/' + f, { type, body: readFileSync(new URL('./public/' + f, import.meta.url)) }]));

const server = http.createServer(async (req, res) => {
  const send = (status, body, type = 'text/html; charset=utf-8', extra = {}) => { res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra }); res.end(req.method === 'HEAD' ? undefined : body); };
  const go = (to, extra) => send(303, '', 'text/plain', { Location: to, 'Cache-Control': 'no-store', ...extra });
  const priv = { 'Cache-Control': 'private, no-store' }, pub = { 'Cache-Control': 'public, max-age=900' };
  try {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    const cookie = /(?:^|; )pass=(\w+)/.exec(req.headers.cookie || '')?.[1];
    if (req.method === 'POST') {
      if (p === '/subscribe') {
        if (!ready) return send(503, note('Not open yet', 'Subscriptions are not open yet.'));
        const s = await stripe('/v1/checkout/sessions', {
          mode: 'subscription', 'line_items[0][quantity]': 1, 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': PRICE,
          'line_items[0][price_data][recurring][interval]': 'month', 'line_items[0][price_data][product_data][name]': 'SoftOpen, all cities',
          'metadata[product]': 'softopen', success_url: `${BASE}/leads?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${BASE}/#price`,
          ...(env.STRIPE_TAX === 'true' && { 'automatic_tax[enabled]': 'true' }),
        });
        return go(s.url);
      }
      if (p === '/billing') {
        const s = await subscriber(cookie);
        return s ? go((await stripe('/v1/billing_portal/sessions', { customer: s.customer, return_url: BASE + '/leads' })).url) : go('/leads');
      }
      return send(405, 'Method not allowed', 'text/plain');
    }
    if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed', 'text/plain');
    if (FILES[p]) return send(200, FILES[p].body, FILES[p].type, pub);
    if (p === '/') return send(200, home(), undefined, all().length ? pub : priv);
    if (p === '/terms') return send(200, terms(), undefined, pub);
    if (p === '/privacy') return send(200, privacy(), undefined, pub);
    if (p === '/health') return send(200, JSON.stringify(Object.fromEntries(SOURCES.map(s => [s.key, store[s.key] ? { rows: store[s.key].rows.length, updated: new Date(store[s.key].at) } : null]))), 'application/json', priv);
    if (p === '/leads') {
      const q = url.searchParams.get('session_id');
      if (q) {
        if (await subscriber(q)) return go('/leads', { 'Set-Cookie': `pass=${q}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${BASE.startsWith('https:') ? '; Secure' : ''}` });
        return send(403, note('We could not find an active subscription', 'If you just paid, wait a minute and reload this page. If you canceled, you can subscribe again.', buyButton()), undefined, priv);
      }
      if (!(await subscriber(cookie))) return send(200, note('Subscriber list', 'Open the sign-in link from your subscriber page, or subscribe to see the newest filings.', buyButton()), undefined, priv);
      return send(200, leads(cookie, all()), undefined, priv);
    }
    const feed = /^\/feed\/(\w+)\.csv$/.exec(p);
    if (feed) {
      if (!(await subscriber(feed[1]))) return send(403, 'This feed needs an active subscription.', 'text/plain', priv);
      const a = url.searchParams.get('area'), k = url.searchParams.get('kind');
      return send(200, toCSV(since(all(), 90).filter(r => (!a || r.area === a) && (!k || r.kind === k))), 'text/csv; charset=utf-8', { ...priv, 'Content-Disposition': 'attachment; filename="softopen.csv"' });
    }
    const c = /^\/new-restaurants\/([a-z0-9-]+)$/.exec(p);
    const a = c && areas(all()).find(a => a.slug === c[1]);
    if (a) return send(200, city(a), undefined, pub);
    if (p === '/robots.txt') return send(200, `User-agent: *\nDisallow: /leads\nDisallow: /feed/\nSitemap: ${BASE}/sitemap.xml\n`, 'text/plain');
    if (p === '/sitemap.xml') return send(200, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', ...areas(all()).map(a => '/new-restaurants/' + a.slug)].map(u => `<url><loc>${esc(BASE + u)}</loc></url>`).join('')}</urlset>`, 'application/xml');
    send(404, note('Page not found', 'That city may not have enough recent filings yet.', '<p><a href="/#areas">See all cities</a></p>'));
  } catch (e) {
    console.error(req.method, e.message);
    if (!res.headersSent) send(502, note('Something did not respond', 'You have not been charged by this step. Please try again in a minute.'), undefined, { 'Cache-Control': 'no-store' });
  }
});
await refresh();
setInterval(refresh, 3 * 36e5);
// If a source was down at startup, do not wait three hours to try it again.
setInterval(() => { if (SOURCES.some(s => !store[s.key])) refresh(); }, 5 * 6e4);
server.listen(PORT, () => console.log(`SoftOpen on ${BASE}, ${all().length} filings`));
