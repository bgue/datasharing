'use strict';
/* How busy the site is, for Brian's desk. Only totals are kept: no addresses, and nothing about who asked.
   traffic.json: { "2027-01-01": { asks, bytes, errors } }   one a day, Alberta time, for a year. bytes is what went out, which is what Fly charges for
   Pages opened and phones come from the register, which has them from before this was counted. */
const fs = require('fs'), path = require('path');
const KEEP = 366, EVERY = 60e3, TZ = 'America/Edmonton';
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }), dayOf = (at) => { const p = {}; fmt.formatToParts(at).forEach(x => { p[x.type] = x.value; }); return p.year + '-' + p.month + '-' + p.day; };

function createTraffic({ dataDir, writeJsonAtomic, register }) {
  const FILE = path.join(dataDir, 'traffic.json'); let days = {}, dirty = false, saving = Promise.resolve();
  try { days = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (e) { if (e.code !== 'ENOENT') console.error('[traffic]', e.message); }   // a spoilt count never stops the site
  const save = () => { if (!dirty) return saving; dirty = false; Object.keys(days).sort().slice(0, -KEEP).forEach(k => delete days[k]); return (saving = saving.then(() => writeJsonAtomic(FILE, days)).catch(e => console.error('[traffic]', e.message))); };
  setInterval(save, EVERY).unref();
  function count(req, res) {
    if (req.url === '/healthz') return;   // Fly asks for this every 30 seconds
    const s = req.socket, was = s.bytesWritten || 0;
    res.once('close', () => { const k = dayOf(Date.now()), d = days[k] || (days[k] = { asks: 0, bytes: 0, errors: 0 }); d.asks++; d.bytes += Math.max(0, (s.bytesWritten || 0) - was); if (res.statusCode >= 500) d.errors++; dirty = true; });
  }
  async function read(n) {   // the last n days, newest first, and the pages opened most in them
    const ev = (await register.read({ limit: 1e6, days: n + 1, what: 'open', who: '' })).events, out = [], by = {}, pages = {}, all = new Set(), now = Date.now();
    for (let i = 0; i < n; i++) { const k = dayOf(now - i * 86400e3); if (!by[k]) { by[k] = { day: k, opens: 0, set: new Set(), t: days[k] || null }; out.push(by[k]); } }
    for (const x of ev) { const d = by[dayOf(x.at)]; if (!d) continue; d.opens++; if (x.d) { d.set.add(x.d); all.add(x.d); } const p = pages[x.synth] || (pages[x.synth] = 0); pages[x.synth] = p + 1; }
    return { phones: all.size, pages: Object.keys(pages).map(f => ({ file: f, opens: pages[f] })).sort((a, b) => b.opens - a.opens).slice(0, 15), days: out.map(d => ({ day: d.day, opens: d.opens, phones: d.set.size, asks: d.t ? d.t.asks : null, bytes: d.t ? d.t.bytes : null, errors: d.t ? d.t.errors : null })) };
  }
  return { count, read, save };
}
module.exports = { createTraffic };
