import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';

const listen = s => new Promise(r => s.listen(0, () => r(s.address().port)));
async function boot(extra) {
  const probe = http.createServer(); const port = await listen(probe); await new Promise(r => probe.close(r));
  const p = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, PORT: port, ...extra } });
  await new Promise((ok, bad) => { p.stdout.once('data', ok); p.once('exit', bad); });
  return { url: `http://localhost:${port}`, stop: () => p.kill() };
}

test('checkout stays closed until seller details are set', async () => {
  const s = await boot({ STRIPE_SECRET_KEY: 'sk_test_x' });
  try {
    assert.equal((await fetch(s.url + '/api/checkout', { method: 'POST' })).status, 503);
    for (const p of ['/', '/terms', '/privacy', '/engine.js', '/sitemap.xml']) assert.equal((await fetch(s.url + p)).status, 200, p);
    assert.equal((await fetch(s.url + '/..%2fserver.js')).status, 404);
  } finally { s.stop(); }
});

test('checkout and pass rules', async () => {
  const now = Math.floor(Date.now() / 1000), sent = [];
  const base = { created: now, payment_status: 'paid', metadata: { product: 'paidtwice' }, payment_intent: { latest_charge: { refunded: false, disputed: false } } };
  const sessions = {
    good: base, unpaid: { ...base, payment_status: 'unpaid' }, old: { ...base, created: now - 31 * 86400 },
    other: { ...base, metadata: {} }, refunded: { ...base, payment_intent: { latest_charge: { refunded: true } } },
  };
  const fake = http.createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c;
    if (q.method === 'POST') { sent.push(new URLSearchParams(b)); return r.end('{"url":"https://checkout.example/x"}'); }
    const s = sessions[/cs_test_0000000000(\w+)/.exec(q.url)[1]];
    r.statusCode = s ? 200 : 404; r.end(JSON.stringify(s || { error: { message: 'none' } }));
  });
  const port = await listen(fake);
  const s = await boot({ STRIPE_SECRET_KEY: 'sk_test_x', SELLER_NAME: 'T <b>', SUPPORT_EMAIL: 't@example.com', STRIPE_API_BASE: `http://localhost:${port}`, BASE_URL: 'https://shop.example' });
  try {
    assert.equal((await (await fetch(s.url + '/api/checkout', { method: 'POST' })).json()).url, 'https://checkout.example/x');
    assert.equal(sent[0].get('line_items[0][price_data][unit_amount]'), '14900');
    assert.equal(sent[0].get('success_url'), 'https://shop.example/?session_id={CHECKOUT_SESSION_ID}');
    const pass = async k => (await (await fetch(`${s.url}/api/pass?session_id=cs_test_0000000000${k}`)).json()).valid;
    assert.equal(await pass('good'), true);
    for (const k of ['unpaid', 'old', 'other', 'refunded', 'missing']) assert.equal(await pass(k), false, k);
    assert.equal((await (await fetch(s.url + '/api/pass?session_id=../../x')).json()).valid, false);
    assert.match(await (await fetch(s.url + '/terms')).text(), /T &#60;b&#62;/);
  } finally { s.stop(); fake.close(); }
});
