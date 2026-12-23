import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';

const env = process.env;
const PORT = env.PORT || 3000;
const BASE = (env.BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const STRIPE = env.STRIPE_API_BASE || 'https://api.stripe.com';
const PRICE = Number(env.PRICE_CENTS || 14900);
const PASS_DAYS = 30;
const seller = env.SELLER_NAME, support = env.SUPPORT_EMAIL;
if (!Number.isInteger(PRICE) || PRICE < 100) throw new Error('PRICE_CENTS must be a whole number of cents, 100 or more');

// Nobody can be charged until the buyer can see who they are paying and how to reach them.
const ready = Boolean(env.STRIPE_SECRET_KEY && seller && support);
if (!ready) console.warn('Checkout is OFF. Set STRIPE_SECRET_KEY, SELLER_NAME and SUPPORT_EMAIL to take payments.');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };
const HEADERS = {
  // connect-src 'self' means the browser itself blocks sending a ledger to any third party.
  'Content-Security-Policy': "default-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  ...(BASE.startsWith('https:') && { 'Strict-Transport-Security': 'max-age=31536000' }),
};

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const vars = { BASE, PRICE: '$' + (PRICE % 100 ? (PRICE / 100).toFixed(2) : PRICE / 100), PASS_DAYS, SELLER: seller || 'Seller name not set yet', SUPPORT: support || 'Support email not set yet' };

const files = new Map();
const dir = new URL('./public/', import.meta.url);
for (const name of readdirSync(dir)) {
  let body = readFileSync(new URL(name, dir));
  const ext = extname(name);
  if (ext === '.html') body = Buffer.from(body.toString().replace(/\{\{(\w+)\}\}/g, (_, k) => esc(vars[k])));
  files.set(ext === '.html' ? '/' + name.slice(0, -5) : '/' + name, { body, type: TYPES[ext] || 'application/octet-stream' });
}
files.set('/', files.get('/index'));
files.delete('/index');
const pages = [...files].filter(([, f]) => f.type.startsWith('text/html')).map(([p]) => p);
files.set('/sitemap.xml', { type: 'application/xml', body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map(p => `<url><loc>${esc(BASE + p)}</loc></url>`).join('')}</urlset>` });
files.set('/robots.txt', { type: TYPES['.txt'], body: `User-agent: *\nAllow: /\nSitemap: ${BASE}/sitemap.xml\n` });

async function stripe(path, form) {
  const r = await fetch(STRIPE + path, {
    method: form ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(form && { 'Content-Type': 'application/x-www-form-urlencoded' }) },
    body: form && new URLSearchParams(form),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error?.message || `Stripe returned ${r.status}`), { status: r.status });
  return data;
}

const createCheckout = () => stripe('/v1/checkout/sessions', {
  mode: 'payment',
  'line_items[0][quantity]': 1,
  'line_items[0][price_data][currency]': 'usd',
  'line_items[0][price_data][unit_amount]': PRICE,
  'line_items[0][price_data][product_data][name]': `PaidTwice full report, ${PASS_DAYS}-day pass`,
  'metadata[product]': 'paidtwice',
  success_url: `${BASE}/?session_id={CHECKOUT_SESSION_ID}`,
  cancel_url: `${BASE}/?canceled=1`,
  ...(env.STRIPE_TAX === 'true' && { 'automatic_tax[enabled]': 'true' }),
});

// Stripe is the database: a pass is a paid, unrefunded session created in the last PASS_DAYS days.
async function checkPass(id) {
  if (!/^cs_(test|live)_\w{10,200}$/.test(id || '')) return { valid: false, reason: 'That pass link is not valid.' };
  let s;
  try { s = await stripe(`/v1/checkout/sessions/${id}?expand[]=payment_intent.latest_charge`); }
  catch (e) { if (e.status === 404) return { valid: false, reason: 'That pass link is not valid.' }; throw e; }
  const charge = s.payment_intent?.latest_charge;
  const expires = (s.created + PASS_DAYS * 86400) * 1000;
  if (s.metadata?.product !== 'paidtwice' || !['paid', 'no_payment_required'].includes(s.payment_status)) return { valid: false, reason: 'This payment has not completed.' };
  if (charge?.refunded || charge?.disputed) return { valid: false, reason: 'This payment was refunded or disputed.' };
  if (Date.now() > expires) return { valid: false, reason: `This ${PASS_DAYS}-day pass has expired.` };
  return { valid: true, expires };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, body, type, extra) => { res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra }); res.end(req.method === 'HEAD' ? undefined : body); };
  const json = (status, data) => send(status, JSON.stringify(data), 'application/json', { 'Cache-Control': 'no-store' });
  try {
    if (url.pathname === '/api/config') return json(200, { ready, price: PRICE });
    if (url.pathname === '/api/checkout') {
      if (req.method !== 'POST') return json(405, { error: 'Use POST' });
      if (!ready) return json(503, { error: 'Checkout is not open yet.' });
      return json(200, { url: (await createCheckout()).url });
    }
    if (url.pathname === '/api/pass') {
      if (!ready) return json(503, { error: 'Checkout is not open yet.' });
      return json(200, await checkPass(url.searchParams.get('session_id')));
    }
    if (!['GET', 'HEAD'].includes(req.method)) return json(405, { error: 'Method not allowed' });
    if (url.pathname === '/service') return send(302, '', 'text/plain', { Location: '/' });
    const f = files.get(url.pathname);
    if (!f) return send(404, 'Page not found', 'text/plain; charset=utf-8');
    send(200, f.body, f.type, { 'Cache-Control': f.type === 'font/woff2' ? 'public, max-age=31536000' : 'public, max-age=300' });
  } catch (e) {
    console.error(req.method, url.pathname, e.message);
    json(502, { error: 'The payment service did not respond. Nothing has changed; please try again.' });
  }
});
server.listen(PORT, () => console.log(`PaidTwice on ${BASE}`));
