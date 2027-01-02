#!/usr/bin/env node
'use strict';
/* Sonic Suite admin, run from your own computer.

   export SONIC_URL=https://sonic-suite.fly.dev
   export ADMIN_TOKEN=...            # the same value you gave: fly secrets set ADMIN_TOKEN=...

   node admin.js mint <card-slug|40-48|all> <count> [note]   > codes.csv   new card codes (CSV for printing)
   node admin.js fixes                                              everything on the fix list, with the tape and kind of phone
   node admin.js fixed <number>                                     tick one off (unfixed <number> puts it back)
   node admin.js delete-fix <number>                                take one off the list
   node admin.js reports                                            newest reports first
   node admin.js tape <id>                                          a tape: synth, owner card, reports, contents
   node admin.js delete <id>                                        delete a tape
   node admin.js restore <id>                                       un-hide a reported tape you checked
   node admin.js revoke-tape <id> [--card]                          switch off the phone that made a tape (or its whole card)
   node admin.js revoke <code|serial>                               switch off a card and every phone using it
   node admin.js reset <code|serial>                                free a card's phone slots (new phone); old phones stop
   node admin.js scores                                             the Ear Gym leaderboard, with entry ids
   node admin.js unscore <entry-id>                                 take a name off the leaderboard
   node admin.js events [count] [ABC]                               the register: who opened, recorded and sent what
   node admin.js notes                                              which liner notes are locked, and who can read them
   node admin.js lock <number|all> [ABC DEF ...]                    lock a card's liner notes, except for these initials
   node admin.js unlock <number|all>                                open them to everyone
   node admin.js backup backup.json                                 save card codes (scrambled), scores and passed loops
   node admin.js restore-backup backup.json                         put one back, onto an empty server only
   node admin.js stats
*/
const BASE = (process.env.SONIC_URL || 'http://localhost:8080').replace(/\/$/, '');
const TOKEN = process.env.ADMIN_TOKEN;
const cards = require('./cards.json');

async function call(method, p, body, accept) {
  const r = await fetch(BASE + p, {
    method,
    headers: Object.assign({ Authorization: 'Bearer ' + TOKEN, Accept: accept || 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  if (!r.ok) { console.error(`${r.status}: ${text}`); process.exit(1); }
  return text;
}
const out = (t) => { try { console.log(JSON.stringify(JSON.parse(t), null, 2)); } catch (e) { console.log(t); } };

(async () => {
  if (!TOKEN) { console.error('Set ADMIN_TOKEN (and SONIC_URL).'); process.exit(1); }
  const [cmd, a, b, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'mint': {
      const count = +b;
      const span = /^(\d+)-(\d+)$/.exec(a || '');   // 40-48: the cards with those numbers
      const slugs = a === 'all' ? Object.keys(cards) : span ? Object.keys(cards).filter((c) => { const n = +(/(\d+)$/.exec(c) || [])[1]; return n >= +span[1] && n <= +span[2]; }) : [a];
      if (!slugs.length) { console.error('No cards have those numbers.'); process.exit(1); }
      let first = true;
      for (const card of slugs) {
        const csv = await call('POST', '/api/admin/codes', { card, count, note: rest.join(' ') }, 'text/csv');
        process.stdout.write(first ? csv : csv.split('\n').slice(1).join('\n'));
        first = false;
      }
      console.error(`Minted ${count * slugs.length} codes. Keep this file safe: the server only stores scrambled codes.`);
      break;
    }
    case 'reports': return out(await call('GET', '/api/admin/reports'));
    case 'fixes': return out(await call('GET', '/api/admin/fixes'));
    case 'fixed': case 'unfixed': return out(await call('POST', '/api/admin/fixes/' + a, { done: cmd === 'fixed' }));
    case 'delete-fix': return out(await call('DELETE', '/api/admin/fixes/' + a));
    case 'tape': return out(await call('GET', '/api/admin/tapes/' + a));
    case 'delete': await call('DELETE', '/api/admin/tapes/' + a); return console.log('Deleted.');
    case 'restore': return out(await call('POST', '/api/admin/tapes/' + a + '/restore', {}));
    case 'revoke-tape': return out(await call('POST', '/api/admin/revoke', { tape: a, card: b === '--card' }));
    case 'revoke': return out(await call('POST', '/api/admin/revoke', { code: a }));
    case 'reset': return out(await call('POST', '/api/admin/reset', { code: a }));
    case 'scores': return out(await call('GET', '/api/admin/scores'));
    case 'unscore': return out(await call('DELETE', '/api/admin/scores/' + a));
    case 'events': return out(await call('GET', '/api/admin/events?limit=' + (+a || 50) + '&who=' + encodeURIComponent(b || '')));
    case 'notes': return out(await call('GET', '/api/admin/notes'));
    case 'lock': case 'unlock': return out(await call('POST', '/api/admin/notes', { cards: a === 'all' ? 'all' : [+a], locked: cmd === 'lock', who: [b, ...rest].filter(Boolean) }));
    case 'backup': {
      const f = a || 'sonic-backup.json'; if (require('fs').existsSync(f)) { console.error(f + ' is already there. Pick another name.'); process.exit(1); }
      require('fs').writeFileSync(f, await call('GET', '/api/admin/backup'), { mode: 0o600 });
      return console.log('Saved ' + f + '. It holds no readable codes. Keep your CODE_PEPPER too: the codes need it.');
    }
    case 'restore-backup': return out(await call('POST', '/api/admin/backup', JSON.parse(require('fs').readFileSync(a, 'utf8').replace(/^\uFEFF/, ''))));
    case 'stats': return out(await call('GET', '/api/admin/stats'));
    default:
      console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].split('\n').slice(2).join('\n'));
  }
})();
