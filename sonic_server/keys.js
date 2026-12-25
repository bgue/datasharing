'use strict';
/* Card codes and device tokens.

   Every printed trading card carries its own code (8 Crockford base32 characters, shown as
   K7QM-3XPA). Entering it on a phone ("redeeming") gives that phone a device token. Uploads
   need a device token, so the server only stores tapes for people holding a card.

   - Codes are stored as HMAC-SHA256(pepper, code): a copy of the data folder does not reveal them.
   - Device tokens are 192-bit random; only their SHA-256 is stored.
   - Each code works on at most MAX_DEVICES phones. A further phone takes the slot of the one
     that has gone longest unused, but only once that one has been idle for EVICT_IDLE_DAYS.
   - Revoking a code switches off every phone that used it.

   - With codes switched off (openPasses), a phone gets a token just by asking. Those all sit under one
     pretend card called "open", and stop working if codes are switched back on.

   Everything lives in one small JSON file (DATA_DIR/keys/keys.json), written atomically.
   That is plenty for tens of thousands of cards. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base32: no I, L, O, U
const CODE_LEN = 8;

function normalizeCode(s) {
  if (typeof s !== 'string') return null;
  const c = s.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (c.length !== CODE_LEN) return null;
  for (const ch of c) if (!ALPHABET.includes(ch)) return null;
  return c;
}
const pretty = (c) => c.slice(0, 4) + '-' + c.slice(4);
function newCode() {
  const bytes = crypto.randomBytes(CODE_LEN);
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += ALPHABET[bytes[i] & 31];
  return s;
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function createKeys({ dataDir, pepper, maxDevices = 3, evictIdleDays = 14, openPasses = false }) {
  const dir = path.join(dataDir, 'keys');
  const file = path.join(dir, 'keys.json');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  // The pepper should come from a Fly secret (CODE_PEPPER). Without one, keep a random one on the volume.
  if (!pepper) {
    const pf = path.join(dir, 'pepper');
    try { pepper = fs.readFileSync(pf, 'utf8').trim(); }
    catch (e) { pepper = b64url(crypto.randomBytes(32)); fs.writeFileSync(pf, pepper, { mode: 0o600 }); }
  }
  const codeHash = (code) => crypto.createHmac('sha256', pepper).update(code).digest('hex');

  let db = { v: 1, serials: {}, codes: {}, devices: {} };
  try { db = Object.assign(db, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) {}

  let dirty = false, timer = null;
  function saveNow() {
    clearTimeout(timer); timer = null;
    if (!dirty) return;
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 });
    fs.renameSync(tmp, file);
    dirty = false;
  }
  const saveSoon = () => { dirty = true; if (!timer) timer = setTimeout(saveNow, 5000); if (timer.unref) timer.unref(); };
  const save = () => { dirty = true; saveNow(); };

  function findCode(codeOrSerial) {
    if (typeof codeOrSerial !== 'string') return null;
    const c = normalizeCode(codeOrSerial);
    if (c && db.codes[codeHash(c)]) return codeHash(c);
    for (const [h, rec] of Object.entries(db.codes)) if (rec.serial === codeOrSerial && h !== 'open') return h;   // "open" is everybody
    return null;
  }
  function dropDevice(th) {
    const d = db.devices[th];
    if (!d) return;
    const rec = db.codes[d.code];
    if (rec) rec.devices = rec.devices.filter(x => x !== th);
    delete db.devices[th];
  }

  const OPEN = 'open', MAX_OPEN = 5000;
  return {
    normalizeCode, pretty,

    // A token without a code, or null when codes are needed.
    openPass() {
      if (!openPasses) return null;
      const rec = db.codes[OPEN] = db.codes[OPEN] || { serial: OPEN, card: OPEN, note: '', created: Date.now(), revoked: false, devices: [], redeemed: 0 };
      if (rec.devices.length >= MAX_OPEN) dropDevice(rec.devices.reduce((a, b) => ((db.devices[a] || {}).lastUsed || 0) <= ((db.devices[b] || {}).lastUsed || 0) ? a : b));
      const token = b64url(crypto.randomBytes(24)), th = sha256(token);
      db.devices[th] = { code: OPEN, created: Date.now(), lastUsed: Date.now() };
      rec.devices.push(th); rec.redeemed++;
      save();
      return { token, card: OPEN, serial: OPEN };
    },

    // Make `count` new codes for a card. Returns the plain codes: the only time they exist.
    mint(card, count, note) {
      const out = [];
      db.serials[card] = db.serials[card] || 0;
      while (out.length < count) {
        const c = newCode(), h = codeHash(c);
        if (db.codes[h]) continue;
        const serial = card + '#' + String(++db.serials[card]).padStart(4, '0');
        db.codes[h] = { serial, card, note: note || '', created: Date.now(), revoked: false, devices: [], redeemed: 0 };
        out.push({ code: pretty(c), serial, card });
      }
      save();
      return out;
    },

    // -> { token, card, serial } | { error }
    redeem(code) {
      const c = normalizeCode(code);
      const h = c && codeHash(c);
      const rec = h && db.codes[h];
      if (!rec) return { error: 'bad_code' };
      if (rec.revoked) return { error: 'revoked' };
      if (rec.devices.length >= maxDevices) {
        const now = Date.now();
        const oldest = rec.devices.map(t => [t, db.devices[t] ? db.devices[t].lastUsed : 0]).sort((a, b) => a[1] - b[1])[0];
        if (now - oldest[1] < evictIdleDays * 86400e3) return { error: 'full' };
        dropDevice(oldest[0]);
      }
      const token = b64url(crypto.randomBytes(24)), th = sha256(token);
      db.devices[th] = { code: h, created: Date.now(), lastUsed: Date.now() };
      rec.devices.push(th); rec.redeemed++;
      save();
      return { token, card: rec.card, serial: rec.serial };
    },

    // Device token -> { id, card, serial } (id is a short, stable label for logs and tape metadata) or null.
    check(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 64) return null;
      const th = sha256(token), d = db.devices[th];
      if (!d) return null;
      const rec = db.codes[d.code];
      if (!rec || rec.revoked || (d.code === OPEN && !openPasses)) return null;
      if (Date.now() - d.lastUsed > 3600e3) { d.lastUsed = Date.now(); saveSoon(); }
      return { id: th.slice(0, 16), card: rec.card, serial: rec.serial };
    },

    // Revoke a whole card (code or serial). Every phone using it stops working.
    revokeCode(codeOrSerial) {
      const h = findCode(codeOrSerial);
      if (!h) return null;
      const rec = db.codes[h];
      rec.revoked = true;
      for (const th of rec.devices.slice()) dropDevice(th);
      save();
      return rec.serial;
    },
    // Free a card's phone slots (a kid got a new phone); the old phones stop working.
    resetCode(codeOrSerial) {
      const h = findCode(codeOrSerial);
      if (!h) return null;
      const rec = db.codes[h];
      for (const th of rec.devices.slice()) dropDevice(th);
      rec.revoked = false;
      save();
      return rec.serial;
    },
    // Switch off one phone, by the device id stored on its tapes.
    revokeDevice(deviceId) {
      const th = Object.keys(db.devices).find(t => t.slice(0, 16) === deviceId);
      if (!th) return null;
      const d = db.devices[th], serial = db.codes[d.code] && db.codes[d.code].serial;
      dropDevice(th); save();
      return serial || '?';
    },
    serialOfDevice(deviceId) {
      const th = Object.keys(db.devices).find(t => t.slice(0, 16) === deviceId);
      const d = th && db.devices[th];
      return d && db.codes[d.code] ? db.codes[d.code].serial : null;
    },
    stats() {
      const codes = Object.values(db.codes).filter(c => c.serial !== OPEN);
      return { codes: codes.length, redeemed: codes.filter(c => c.redeemed).length, revoked: codes.filter(c => c.revoked).length, devices: Object.keys(db.devices).length };
    },
    // For backups. The tag tells two peppers apart without giving either away.
    dump() { return JSON.parse(JSON.stringify(db)); },
    load(d) { db = Object.assign({ v: 1, serials: {}, codes: {}, devices: {} }, d); save(); },
    pepperTag: () => codeHash('backup-tag').slice(0, 12),
    flush: saveNow
  };
}

module.exports = { createKeys, normalizeCode, newCode, ALPHABET };
