// What the server keeps: one SQLite file. Nothing is answered before it is on the disk.
import { DatabaseSync } from 'node:sqlite';
import { brotliDecompressSync } from 'node:zlib';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
const hash = text => createHash('sha256').update(text).digest();
/** 128 random bits: nobody finds one by trying. */
export const random = () => randomBytes(16).toString('base64url');
/** For a tiny sheet: 72 bits in 12 letters. Short enough to read out, and still nobody finds one by trying, as the server answers only so often. */
const short = () => randomBytes(9).toString('base64url');

/** So many rows are kept together. The same number is in engine.ts. */
const PART = 2000;

export class Store {
  constructor(file) {
    const db = this.db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value BLOB) STRICT;
      CREATE TABLE IF NOT EXISTS forms (id TEXT PRIMARY KEY, title TEXT NOT NULL, sheet TEXT NOT NULL, book TEXT NOT NULL, questions TEXT NOT NULL, notes TEXT NOT NULL, made INTEGER NOT NULL, ends INTEGER, closed INTEGER NOT NULL DEFAULT 0) STRICT;
      CREATE TABLE IF NOT EXISTS entries (n INTEGER PRIMARY KEY AUTOINCREMENT, form TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE, key TEXT NOT NULL, came INTEGER NOT NULL, saved TEXT NOT NULL, row_ids TEXT NOT NULL, rows TEXT NOT NULL, UNIQUE (form, key)) STRICT;
      CREATE TABLE IF NOT EXISTS photos (entry INTEGER NOT NULL REFERENCES entries(n) ON DELETE CASCADE, name TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (entry, name)) STRICT;
      CREATE TABLE IF NOT EXISTS passes (form TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE, kind TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY (form, kind)) STRICT;
      CREATE TABLE IF NOT EXISTS sheets (id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, made INTEGER NOT NULL, ends INTEGER, closed INTEGER NOT NULL DEFAULT 0) STRICT;
      CREATE TABLE IF NOT EXISTS versions (sheet TEXT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE, n INTEGER NOT NULL, made INTEGER NOT NULL, title TEXT NOT NULL, about TEXT, PRIMARY KEY (sheet, n)) STRICT;
      CREATE TABLE IF NOT EXISTS parts (sheet TEXT NOT NULL, n INTEGER NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (sheet, n, part), FOREIGN KEY (sheet, n) REFERENCES versions(sheet, n) ON DELETE CASCADE) STRICT;
      CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, sheet TEXT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE, name TEXT NOT NULL, hash BLOB NOT NULL UNIQUE, made INTEGER NOT NULL, ends INTEGER, used INTEGER) STRICT;
      CREATE TABLE IF NOT EXISTS added (n INTEGER PRIMARY KEY AUTOINCREMENT, sheet TEXT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE, key TEXT NOT NULL, came INTEGER NOT NULL, who TEXT NOT NULL, count INTEGER NOT NULL, version INTEGER NOT NULL, rows TEXT NOT NULL, UNIQUE (sheet, key)) STRICT;`);
    // Files from before there was this choice.
    if (!db.prepare('SELECT 1 FROM pragma_table_info(\'forms\') WHERE name = \'browse\'').get()) db.exec('ALTER TABLE forms ADD COLUMN browse INTEGER NOT NULL DEFAULT 0');
    // Which sheet of a file it was, as JSON. Not known for those from before, so a newer file can't take their place.
    if (!db.prepare('SELECT 1 FROM pragma_table_info(\'sheets\') WHERE name = \'part\'').get()) db.exec('ALTER TABLE sheets ADD COLUMN part TEXT');
    // What the link for changing a tiny sheet hashes to. Only those have one.
    if (!db.prepare('SELECT 1 FROM pragma_table_info(\'sheets\') WHERE name = \'edit\'').get()) db.exec('ALTER TABLE sheets ADD COLUMN edit BLOB');
    // Whether everyone with the link may change what isn't locked in it.
    if (!db.prepare('SELECT 1 FROM pragma_table_info(\'sheets\') WHERE name = \'fill\'').get()) db.exec('ALTER TABLE sheets ADD COLUMN fill INTEGER NOT NULL DEFAULT 0');
    const q = sql => db.prepare(sql);
    this.q = {
      tokens: q('SELECT id, name, made, ends, used FROM tokens WHERE sheet = ? ORDER BY made'), token: q('SELECT id, name, ends FROM tokens WHERE sheet = ? AND hash = ?'), addToken: q('INSERT INTO tokens (id, sheet, name, hash, made, ends) VALUES (?, ?, ?, ?, ?, ?)'), dropToken: q('DELETE FROM tokens WHERE sheet = ? AND id = ?'), use: q('UPDATE tokens SET used = ? WHERE id = ?'),
      wasAdded: q('SELECT count, version FROM added WHERE sheet = ? AND key = ?'), putAdded: q('INSERT INTO added (sheet, key, came, who, count, version, rows) VALUES (?, ?, ?, ?, ?, ?, ?)'), added: q('SELECT n, came, who, rows FROM added WHERE sheet = ? AND rows <> \'\' ORDER BY n'), howMany: q('SELECT coalesce(sum(count), 0) AS n FROM added WHERE sheet = ? AND rows <> \'\''),
      // Their keys stay, so that what is sent again late isn't taken for new.
      letGo: q('UPDATE added SET rows = \'\' WHERE sheet = ?'),
      fact: q('SELECT value FROM facts WHERE name = ?'), know: q('INSERT INTO facts VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value'),
      form: q('SELECT * FROM forms WHERE id = ?'), forms: q('SELECT id, title, questions, notes, made, ends, closed, browse, (SELECT count(*) FROM entries WHERE form = forms.id) AS entries, (SELECT max(came) FROM entries WHERE form = forms.id) AS latest FROM forms ORDER BY made DESC, rowid DESC'),
      share: q('INSERT INTO forms (id, title, sheet, book, questions, notes, made, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'), set: q('UPDATE forms SET closed = ?, ends = ?, browse = coalesce(?, browse) WHERE id = ?'), back: q('SELECT n, came, rows FROM entries WHERE form = ? AND n < ? ORDER BY n DESC'), drop: q('DELETE FROM forms WHERE id = ?'),
      has: q('SELECT row_ids FROM entries WHERE form = ? AND key = ?'), add: q('INSERT INTO entries (form, key, came, saved, row_ids, rows) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (form, key) DO NOTHING'),
      held: q('SELECT count(*) AS n, coalesce(sum(length(CAST(rows AS BLOB))), 0) + (SELECT coalesce(sum(length(data)), 0) FROM photos WHERE entry IN (SELECT n FROM entries WHERE form = ?1)) AS bytes FROM entries WHERE form = ?1'), list: q('SELECT n, came, saved, rows FROM entries WHERE form = ? AND n > ? ORDER BY n LIMIT ?'), forget: q('DELETE FROM entries WHERE form = ? AND n = ?'), forgetMany: q('DELETE FROM entries WHERE form = ? AND came BETWEEN ? AND ?'),
      passes: q('SELECT form, kind, state FROM passes'), pass: q('INSERT INTO passes VALUES (?, ?, ?) ON CONFLICT (form, kind) DO UPDATE SET state = excluded.state'), dropPass: q('DELETE FROM passes WHERE form = ? AND kind = ?'), after: q('SELECT count(*) AS n FROM entries WHERE form = ? AND n > ?'), newest: q('SELECT coalesce(max(n), 0) AS n FROM entries WHERE form = ?'),
      snap: q('INSERT INTO photos VALUES (?, ?, ?)'), photo: q('SELECT data FROM photos WHERE entry = ? AND name = ? AND entry IN (SELECT n FROM entries WHERE form = ?)'),
      lay: q('INSERT INTO sheets (id, title, notes, size, data, made, ends, part, edit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'), edits: q('SELECT edit FROM sheets WHERE id = ?'), setFill: q('UPDATE sheets SET fill = ? WHERE id = ?'), setEdit: q('UPDATE sheets SET edit = ? WHERE id = ?'), renew: q('UPDATE sheets SET notes = ?, size = ?, data = ?, made = ? WHERE id = ?'), version: q('SELECT n, made, title, about FROM versions WHERE sheet = ?1 AND n = coalesce(?2, (SELECT max(n) FROM versions WHERE sheet = ?1))'), addVersion: q('INSERT INTO versions VALUES (?, ?, ?, ?, ?)'), addPart: q('INSERT INTO parts VALUES (?, ?, ?, ?)'), part: q('SELECT data FROM parts WHERE sheet = ? AND n = ? AND part = ?'), old: q('DELETE FROM versions WHERE sheet = ? AND n <= ?'),
      sheet: q('SELECT id, title, size, made, ends, closed, part, edit IS NOT NULL AS small, fill FROM sheets WHERE id = ?'), data: q('SELECT data FROM sheets WHERE id = ?'),
      sheets: q('SELECT id, title, notes, size, made, ends, closed, part, edit IS NOT NULL AS small, fill, (SELECT max(n) FROM versions WHERE sheet = sheets.id) AS version, (SELECT about IS NOT NULL FROM versions WHERE sheet = sheets.id ORDER BY n DESC LIMIT 1) AS forApps, (SELECT coalesce(json_extract(about, \'$.tiny\'), 0) FROM versions WHERE sheet = sheets.id ORDER BY n DESC LIMIT 1) AS tiny FROM sheets ORDER BY made DESC, rowid DESC'), setSheet: q('UPDATE sheets SET closed = ?, ends = ? WHERE id = ?'), dropSheet: q('DELETE FROM sheets WHERE id = ?'),
    };
  }
  /** The owner's key, once: only what it hashes to is kept. */
  newKey() { const key = randomBytes(24).toString('base64url'); this.q.know.run('key', hash(key)); return key; }
  hasKey() { return !!this.q.fact.get('key'); }
  isKey(key) { const kept = this.q.fact.get('key')?.value; return !!kept && timingSafeEqual(Buffer.from(kept), hash(key)); }
  form(id) { const f = this.q.form.get(id); return f && { ...f, questions: JSON.parse(f.questions), notes: JSON.parse(f.notes), closed: !!f.closed, browse: !!f.browse }; }
  forms() { return this.q.forms.all().map(f => ({ ...f, questions: JSON.parse(f.questions), notes: JSON.parse(f.notes), closed: !!f.closed, browse: !!f.browse })); }
  share({ title, sheet, book, questions, notes, ends }) { const id = random(); this.q.share.run(id, title, sheet, JSON.stringify(book), JSON.stringify(questions), JSON.stringify(notes), Date.now(), ends ?? null); return id; }
  set(id, closed, ends, browse) { return this.q.set.run(+closed, ends ?? null, browse === undefined ? null : +browse, id).changes > 0; }
  drop(id) { this.#held.delete(id); return this.#gone(this.q.drop.run(id)) > 0; }
  /** Deleted is gone from the disk too, not only from the lists: the log beside the file still held it. */
  #gone({ changes }) { if (changes) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); return changes; }
  /** The ids of the rows it came with, if this key was taken before. */
  has(form, key) { const e = this.q.has.get(form, key); return e && JSON.parse(e.row_ids); }
  /** `photos`: bytes by name. All of it or nothing. */
  add(form, key, saved, rows, photos = new Map()) {
    const text = JSON.stringify(rows.map(r => r.values)), held = this.held(form);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const { changes, lastInsertRowid: n } = this.q.add.run(form, key, Date.now(), saved, JSON.stringify(rows.map(r => r.id)), text);
      if (changes) for (const [name, data] of photos) this.q.snap.run(n, name, data);
      this.db.exec('COMMIT'); if (changes) { held.n++; held.bytes += Buffer.byteLength(text); for (const d of photos.values()) held.bytes += d.length; }
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* it was over already */ } throw e; }
  }
  /** How much a form holds: counted once, then kept up. */
  #held = new Map();
  held(form) { let h = this.#held.get(form); if (!h) this.#held.set(form, h = { ...this.q.held.get(form) }); return h; }
  /** Some of them, in order: up to 1,000, and fewer if they are big. */
  entries(form, after = 0, bytes = 4e6) { const out = []; let size = 0; for (const e of this.q.list.iterate(form, after, 1000)) { size += e.rows.length; out.push({ ...e, rows: JSON.parse(e.rows) }); if (size > bytes) break; } return out; }
  /** The latest first, those with `text` in an answer. Looks through a part at a time: `next` is where to go on, also if this part had none. */
  browse(form, text, before, most = 25, looks = 1000, bytes = 2e6) {
    const rows = [], want = text.toLowerCase(), says = v => Array.isArray(v) ? v.some(says) : v !== null && typeof v !== 'object' && String(v).toLowerCase().includes(want); let n = 0, size = 0;
    for (const e of this.q.back.iterate(form, before)) {
      if (rows.length >= most || n++ >= looks || size > bytes) return { rows, next: before }; size += e.rows.length; before = e.n;
      for (const values of JSON.parse(e.rows)) if (!want || Object.values(values).some(says)) rows.push({ came: e.came, values });
    }
    return { rows, next: null };
  }
  *all(form) { for (let n = 0, some; (some = this.entries(form, n)).length; n = some.at(-1).n) yield* some; }
  forget(form, n) { this.#held.delete(form); return this.#gone(this.q.forget.run(form, n)) > 0; }
  /** Those that came in this time, both ends included. Says how many. */
  forgetMany(form, from, to) { this.#held.delete(form); return this.#gone(this.q.forgetMany.run(form, from, to)); }
  /** How far entries were passed on. */
  passes() { return this.q.passes.all().map(p => ({ ...p, state: JSON.parse(p.state) })); }
  pass(form, kind, state) { this.q.pass.run(form, kind, JSON.stringify(state)); }
  dropPass(form, kind) { return this.q.dropPass.run(form, kind).changes > 0; }
  after(form, n) { return this.q.after.get(form, n).n; }
  newest(form) { return this.q.newest.get(form).n; }
  photo(form, n, name) { const p = this.q.photo.get(n, name, form); return p && Buffer.from(p.data.buffer, p.data.byteOffset, p.data.byteLength); }

  /** A sheet to read. `data` is its book, compressed. */
  lay({ title, sheet, notes, size, data, ends, about, parts, edit }) {
    const id = edit ? short() : random(), made = Date.now(); this.#whole(() => { this.q.lay.run(id, title, JSON.stringify(notes), size, data, made, ends ?? null, JSON.stringify(sheet), edit ? hash(edit) : null); this.#version(id, 1, made, title, about, parts); }); return id;
  }
  /** A newer one at the same address. Gives its number. Of earlier ones only the data is kept, for `@3.json`, and only so many. */
  renew(id, { notes, size, data, about, parts }, { came, letGo = false, fill, keep = 20 } = {}) {
    const made = Date.now(), { title } = this.q.sheet.get(id), n = (this.q.version.get(id, null)?.n ?? 0) + 1;
    this.#whole(() => { this.q.renew.run(JSON.stringify(notes ?? this.sheets().find(s => s.id === id).notes), size, data, made, id); this.#version(id, n, made, title, about, parts); this.q.old.run(id, n - keep); if (letGo) this.q.letGo.run(id); if (fill !== undefined) this.q.setFill.run(+fill, id); if (came) { this.q.putAdded.run(id, came.key, made, came.token.name, came.rows.length, n, JSON.stringify(came.rows)); this.q.use.run(made, came.token.id); } }); if (letGo) this.#gone({ changes: 1 }); return n;
  }
  /** What an app may add rows with. Shown once: only what it hashes to is kept. */
  newToken(sheet, name, ends) { const token = 'grid_' + randomBytes(24).toString('base64url'), id = random(); this.q.addToken.run(id, sheet, name, hash(token), Date.now(), ends ?? null); return { id, token }; }
  token(sheet, token) { return this.q.token.get(sheet, hash(token)); }
  tokens(sheet) { return this.q.tokens.all(sheet); }
  dropToken(sheet, id) { return this.q.dropToken.run(sheet, id).changes > 0; }
  /** Rows that apps added and that the owner's own file doesn't have. */
  added(sheet) { return this.q.added.all(sheet).map(a => ({ ...a, rows: JSON.parse(a.rows) })); }
  howMany(sheet) { return this.q.howMany.get(sheet).n; }
  /** What came of it, if this key was taken before. */
  wasAdded(sheet, key) { return this.q.wasAdded.get(sheet, key); }
  #version(id, n, made, title, about, parts) { this.q.addVersion.run(id, n, made, title, about ? JSON.stringify(about) : null); parts.forEach((p, i) => this.q.addPart.run(id, n, i, p)); }
  #whole(f) { this.db.exec('BEGIN IMMEDIATE'); try { f(); this.db.exec('COMMIT'); } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* it was over already */ } throw e; } }
  /** The latest, or the one with this number. `about` is null if it was more than one sheet. */
  version(id, n = null) { const v = this.q.version.get(id, n); return v && { ...v, about: v.about && JSON.parse(v.about) }; }
  /** Its rows, a part at a time, from one place on. */
  *rows(id, n, from, count) {
    for (let at = from, end = from + count; at < end;) { const d = this.q.part.get(id, n, Math.floor(at / PART))?.data; if (!d) return; const p = JSON.parse(brotliDecompressSync(d).toString('utf8')).slice(at % PART, at % PART + end - at); if (!p.length) return; yield p; at += p.length; }
  }
  /** For a link that can change a tiny sheet. The one before stops working. */
  newEdit(id) { const key = randomBytes(18).toString('base64url'); this.q.setEdit.run(hash(key), id); return key; }
  mayEdit(id, key) { const kept = this.q.edits.get(id)?.edit; return !!kept && timingSafeEqual(Buffer.from(kept), hash(key)); }
  sheet(id) { const s = this.q.sheet.get(id); return s && { ...s, closed: !!s.closed }; }
  sheetData(id) { const d = this.q.data.get(id).data; return Buffer.from(d.buffer, d.byteOffset, d.byteLength); }
  sheets() { return this.q.sheets.all().map(s => ({ ...s, tokens: this.tokens(s.id), added: this.howMany(s.id), notes: JSON.parse(s.notes), closed: !!s.closed })); }
  setSheet(id, closed, ends) { return this.q.setSheet.run(+closed, ends ?? null, id).changes > 0; }
  dropSheet(id) { return this.#gone(this.q.dropSheet.run(id)) > 0; }
  close() { this.db.close(); }
}
