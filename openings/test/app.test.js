import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { normalise, publicName, toCSV, iso } from '../data.js';

const ago = d => iso(Date.now() - d * 864e5) + 'T00:00:00.000';
const tx = (id, type, d, name, extra = {}) => ({ application_id: id, license_type: type, applicationstatus: 'Received', submission_date: ago(d), trade_name: name, owner: name + ' LLC', address: id.slice(0, 3) + ' Main St', city: 'AUSTIN', zip: '787011234', ...extra });
const TX = [tx('100a', 'MB', 2, 'Fresh Fig'), tx('100b', 'FB', 2, 'Fresh Fig'), tx('200a', 'BQ', 2, 'Corner Store'), ...[30, 31, 32, 33, 34].map((d, i) => tx(`30${i}`, 'BG', d, `Old <i>${i}`)), tx('900', 'MB', 400, 'Ancient')];
const NY = [{ application_id: 'n1', premises_county: 'Kings', description: 'Restaurant', legalname: 'Jane Doe', actual_address_of_premises: '1 A St', city: 'Brooklyn', received_date: ago(40), status: 'Under Review' }, { application_id: 'n2', premises_county: 'Kings', description: 'Grocery Store', legalname: 'G Inc', actual_address_of_premises: '2 A St', city: 'Brooklyn', received_date: ago(4), status: 'Under Review' }];
const IL = [{ id: 'c1', doing_business_as_name: 'Diner', legal_name: 'D LLC', address: '3 B St', city: 'CHICAGO', date_issued: ago(1), business_activity: 'Preparation of Food and Dining on Premises With Seating' }];

test('sources: one row per venue, on-premises only, stale dropped', () => {
  const t = normalise('TX', TX);
  assert.equal(t.length, 6);
  assert.deepEqual([t[0].name, t[0].kind, t[0].area, t[0].zip], ['Fresh Fig', 'Restaurant', 'austin-tx', '78701']);
  const y = normalise('NY', NY);
  assert.equal(y.length, 1); assert.equal(y[0].area, 'brooklyn-ny'); assert.equal(publicName(y[0]), 'Individual applicant');
  assert.equal(normalise('IL', IL)[0].stage, 'License issued');
  assert.match(toCSV([{ name: '=1+1' }]), /"'=1\+1"/);
});

test('site: fresh leads stay behind the subscription', async () => {
  let status = 'active';
  const fake = http.createServer((q, r) => {
    const src = { '/TX': TX, '/NY': NY, '/IL': IL }[q.url];
    if (src) return r.end(JSON.stringify(src));
    if (q.url.includes('billing_portal')) return r.end('{"url":"https://billing.stripe.com/x"}');
    if (q.method === 'POST') return r.end('{"url":"https://checkout.stripe.com/x"}');
    const known = /cs_test_0000000000(good|dead|other)/.exec(q.url)?.[1];
    if (!known) { r.statusCode = 404; return r.end('{}'); }
    r.end(JSON.stringify({ customer: 'cus_1', metadata: { product: known === 'other' ? 'x' : 'softopen' }, subscription: { status: known === 'dead' ? 'canceled' : status } }));
  });
  await new Promise(r => fake.listen(0, r));
  const f = `http://localhost:${fake.address().port}`, port = 20000 + Math.floor(Math.random() * 20000), u = `http://localhost:${port}`;
  const p = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, PORT: port, FIXTURE_BASE: f, STRIPE_API_BASE: f, STRIPE_SECRET_KEY: 'x', SELLER_NAME: 'S', SUPPORT_EMAIL: 'e@example.com' } });
  await new Promise(r => p.stdout.once('data', r));
  const get = (path, o = {}) => fetch(u + path, { redirect: 'manual', ...o });
  try {
    for (const path of ['/', '/new-restaurants/austin-tx', '/leads', '/sitemap.xml']) {
      const r = await get(path), b = await r.text();
      assert.equal(r.status, 200, path); assert.ok(!b.includes('Fresh Fig'), path + ' leaks a fresh lead'); assert.ok(!b.includes('Old <i>'), path);
    }
    assert.equal((await get('/new-restaurants/brooklyn-ny')).status, 404);
    assert.equal((await get('/subscribe', { method: 'POST' })).headers.get('location'), 'https://checkout.stripe.com/x');
    const inn = await get('/leads?session_id=cs_test_0000000000good');
    const cookie = inn.headers.get('set-cookie').split(';')[0];
    assert.match(await (await get('/leads', { headers: { cookie } })).text(), /Fresh Fig/);
    assert.match(await (await get('/feed/cs_test_0000000000good.csv?area=austin-tx')).text(), /Fresh Fig/);
    assert.equal((await get('/billing', { method: 'POST', headers: { cookie } })).headers.get('location'), 'https://billing.stripe.com/x');
    for (const k of ['dead', 'other', 'none']) { assert.equal((await get(`/leads?session_id=cs_test_0000000000${k}`)).status, 403); assert.equal((await get(`/feed/cs_test_0000000000${k}.csv`)).status, 403); }
  } finally { p.kill(); fake.close(); }
});
