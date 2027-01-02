'use strict';
/* Every morning at 10 in Alberta: which synths have earned their liner notes, what everybody did since the last
   morning, who is on top, and anything new. The popup on the synths and the feed on Brian's desk both read it.

   The machine sleeps when nobody is here, so nothing waits for a clock. The first request after 10 makes that
   morning, and it counts up to 10 exactly, whenever the request comes.

   mornings.json: { upto, counts: { "<page>": [shares, recordings] }, open: { "<card number>": { day, why } }, told: [titles], days: [the newest 120] } */
const fs = require('fs'), path = require('path');

const HOUR = 16 * 3600e3, DAY = 86400e3;        // 10:00 in Alberta, which is on UTC-6 all year now
const FIRST = Date.UTC(2026, 11, 27, 16);
const SHARES = 5, RECORDINGS = 10, KEEP = 120, NEWS = 5;
const START = [1, 8, 24, 27, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69];   // 808 Grid, Living Dots, Scratch Deck and Beatbox had theirs from the start, and so do Keys and Steps, Ambient Eno, the four classics, House Drums 909, Cumbia Circle, Drip Cave, Sound Immersion, Water Drum and Big Sleepy
const lastTen = (now) => Math.floor((now - HOUR) / DAY) * DAY + HOUR;
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const EARLY = { '2026-12-31': Date.UTC(2026, 11, 31, 15, 30) };   // days when the notes go out before 10. Those days get no second set at 10
function lastCut(now) { const ten = lastTen(now), e = EARLY[dayOf(ten + DAY)]; return e && now >= e ? e : EARLY[dayOf(ten)] || ten; }
const nextTen = (now) => { const ten = lastTen(now) + DAY, e = EARLY[dayOf(ten)]; return !e ? ten : now < e ? e : ten + DAY; };
const isShare = (x) => x.what === 'tape' || x.what === 'setup';

function createMorning({ dataDir, writeJsonAtomic, register, synths, board, news, now = Date.now }) {
  const FILE = path.join(dataDir, 'mornings.json'), fresh = () => ({ upto: 0, counts: {}, open: Object.fromEntries(START.map(n => [n, { day: '', why: '' }])), told: [], days: [] });
  let s = fresh(), busy = null;
  try { s = Object.assign(s, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  s.open = Object.assign(fresh().open, s.open);   // cards added to START since the last morning

  const events = async (from, to) => (await register.read({ limit: Infinity, days: 36500 })).events.filter(x => x.at > from && x.at <= to);
  function add(counts, list) {
    const c = Object.assign({}, counts);
    for (const x of list) if (isShare(x) || x.what === 'record') { const o = c[x.synth] || [0, 0]; c[x.synth] = isShare(x) ? [o[0] + 1, o[1]] : [o[0], o[1] + 1]; }
    return c;
  }
  function sum(list) {   // what happened, in numbers
    const did = { opens: 0, recordings: 0, saved: 0, shares: 0, loops: 0 }, people = {}, opens = {};
    for (const x of list) {
      const k = isShare(x) ? 'shares' : { open: 'opens', record: 'recordings', save: 'saved', loop: 'loops' }[x.what]; if (!k) continue;
      did[k]++; if (k === 'opens' && /_synth\.html$/.test(x.synth)) opens[x.synth] = (opens[x.synth] || 0) + 1;
      if (x.who) { const p = people[x.who] = people[x.who] || {}; p[k] = (p[k] || 0) + 1; }
    }
    const top = Object.keys(opens).sort((a, b) => opens[b] - opens[a])[0], t = top && synths().find(y => y.file === top);
    return { did, people, top: t ? { name: t.name, file: t.file, opens: opens[top] } : null };
  }
  async function make(cut) {
    const list = await events(s.upto, cut), counts = add(s.counts, list), open = Object.assign({}, s.open), day = dayOf(cut), unlocked = [];
    for (const y of synths()) {
      const c = counts[y.file] || [0, 0], was = open[y.n]; if ((was && was.day) || !register.canRead(y.n)) continue;   // a card locked on the desk waits
      const why = was ? '' : c[0] >= SHARES ? c[0] + ' shares' : c[1] >= RECORDINGS ? c[1] + ' recordings' : null; if (why == null) continue;
      open[y.n] = { day, why }; unlocked.push({ n: y.n, name: y.name, file: y.file, why });
    }
    const fresh = news().filter(x => !s.told.includes(x.title) && !(x.from > day)).slice(0, NEWS), since = s.upto || cut - DAY;
    const d = Object.assign({ day, at: cut, since, unlocked, news: fresh, board: board() }, sum(list.filter(x => x.at > since)));
    const next = { upto: cut, counts, open, told: s.told.concat(fresh.map(x => x.title)).slice(-300), days: [d].concat(s.days).slice(0, KEEP) };
    await writeJsonAtomic(FILE, next); s = next;
  }
  // A note dated today that came with a release after this morning's went out. It goes on top of today's, and today's card shows once more
  const late = () => { const d = s.days[0]; return d ? news().filter(x => x.from === d.day && !s.told.includes(x.title)) : []; };
  async function addLate(l) {
    const d = s.days[0], next = Object.assign({}, s, { told: s.told.concat(l.map(x => x.title)).slice(-300), days: [Object.assign({}, d, { news: l.concat(d.news), late: (d.late || 0) + 1 })].concat(s.days.slice(1)) });
    await writeJsonAtomic(FILE, next); s = next;
  }
  function tick() {
    const cut = lastCut(now()); if (cut < FIRST) return Promise.resolve(); const due = s.upto < cut, l = due ? [] : late(); if (!due && !l.length) return Promise.resolve();
    return busy || (busy = (due ? make(cut) : addLate(l)).catch(e => console.error('[morning]', e.message)).finally(() => { busy = null; }));
  }
  return {
    // For the synths. Names and points only go to phones that may see the leaderboard.
    async today(names) {
      await tick();
      const open = {}, d = s.days[0]; for (const y of synths()) if (s.open[y.n] && register.canRead(y.n)) open[y.file] = y.n;
      const busyDay = d && (d.unlocked.length || d.news.length || d.did.recordings + d.did.saved + d.did.shares + d.did.loops);
      return { open, today: busyDay ? { day: d.day, mark: d.day + (d.late ? '+' + d.late : ''), since: d.since, unlocked: d.unlocked, news: d.news, did: d.did, top: d.top, board: names ? d.board.slice(0, 3) : undefined } : null };
    },
    // For the desk
    async feed() {
      await tick();
      const list = await events(s.upto, Infinity), counts = add(s.counts, list), since = s.upto || now() - DAY;
      const close = synths().filter(y => !s.open[y.n] && counts[y.file]).map(y => ({ name: y.name, shares: counts[y.file][0], recordings: counts[y.file][1] }))
        .sort((a, b) => Math.max(b.shares / SHARES, b.recordings / RECORDINGS) - Math.max(a.shares / SHARES, a.recordings / RECORDINGS)).slice(0, 8);
      return { need: { shares: SHARES, recordings: RECORDINGS }, next: Math.max(FIRST, nextTen(now())), now: Object.assign({ since, board: board() }, sum(list.filter(x => x.at > since))), close, open: synths().filter(y => s.open[y.n]).map(y => y.name), days: s.days };
    },
    dump: () => s,
    async load(x) { s = Object.assign(fresh(), x); await writeJsonAtomic(FILE, s); }
  };
}
module.exports = { createMorning };
