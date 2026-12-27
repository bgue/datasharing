'use strict';
/* What happens in the suite, for Brian's desk (desk.html), and which liner notes are locked.

   register.jsonl: one line each, { at, what, synth, who, d, phone, name }
     what: open, record, play, tape, setup, sound, midi, loopstart, loop, game, fix, prize
     who:  the initials on that phone, if it has any. d: a short made-up tag for the phone. No addresses are kept.
   notes.json: { "<card number>": ["ABC", ...] }   a card in here is locked, except for those initials */
const fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto');

const FROM_PAGES = new Set(['open', 'record', 'save', 'play', 'setup', 'sound', 'midi', 'game']);   // the server writes the rest itself
const PRIZES = {
  share: { points: 100, words: 'First share' },
  remix: { points: 100, words: 'First remix' },
  ten: { points: 100, words: '10 synths opened' }
};
const MAX_BYTES = 5 * 1048576;

function createRegister({ dataDir, writeJsonAtomic }) {
  const FILE = path.join(dataDir, 'register.jsonl'), NOTES = path.join(dataDir, 'notes.json');
  let queue = Promise.resolve(), locks = {};
  try { locks = JSON.parse(fs.readFileSync(NOTES, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }

  function write(what, x) {   // never holds up a request, and never fails one
    const line = { at: Date.now(), what };
    for (const k of ['synth', 'who', 'phone', 'name']) if (x[k]) line[k] = x[k];
    if (x.device) line.d = crypto.createHash('sha256').update(x.device).digest('hex').slice(0, 4);
    queue = queue.then(async () => {
      const st = await fsp.stat(FILE).catch(() => null);
      if (st && st.size > MAX_BYTES) {   // keep the newer half
        const all = (await fsp.readFile(FILE, 'utf8')).split('\n'), tmp = FILE + '.tmp';
        await fsp.writeFile(tmp, all.slice(Math.floor(all.length / 2)).join('\n')); await fsp.rename(tmp, FILE);
      }
      await fsp.appendFile(FILE, JSON.stringify(line) + '\n');
    }).catch(e => console.error('[register]', e.message));
    return queue;
  }
  async function read({ limit, what, who, days }) {
    await queue;
    let raw = ''; try { raw = await fsp.readFile(FILE, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const all = [], counts = {}, since = Date.now() - days * 86400e3;
    for (const l of raw.split('\n')) { if (!l) continue; let x; try { x = JSON.parse(l); } catch (e) { continue; } if (x.at < since) continue; counts[x.what] = (counts[x.what] || 0) + 1; if ((!what || x.what === what) && (!who || x.who === who)) all.push(x); }
    return { counts, total: all.length, events: all.reverse().slice(0, limit) };
  }

  const saveLocks = () => writeJsonAtomic(NOTES, locks);
  const canRead = (n, who) => !locks[n] || (!!who && locks[n].includes(who));
  return { write, read, FROM_PAGES, PRIZES, canRead, locks: () => locks, setLocks: async (l) => { locks = l; await saveLocks(); } };
}
module.exports = { createRegister, PRIZES };
