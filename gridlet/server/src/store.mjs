// What the server keeps: one SQLite file. Nothing is answered before it is on the disk.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
const hash = text => createHash('sha256').update(text).digest();
/** 128 random bits: nobody finds one by trying. */
export const random = () => randomBytes(16).toString('base64url');

export class Store {
  constructor(file) {
    const db = this.db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value BLOB) STRICT;
      CREATE TABLE IF NOT EXISTS forms (id TEXT PRIMARY KEY, title TEXT NOT NULL, sheet TEXT NOT NULL, book TEXT NOT NULL, questions TEXT NOT NULL, notes TEXT NOT NULL, made INTEGER NOT NULL, ends INTEGER, closed INTEGER NOT NULL DEFAULT 0) STRICT;
      CREATE TABLE IF NOT EXISTS entries (n INTEGER PRIMARY KEY AUTOINCREMENT, form TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE, key TEXT NOT NULL, came INTEGER NOT NULL, saved TEXT NOT NULL, row_ids TEXT NOT NULL, rows TEXT NOT NULL, UNIQUE (form, key)) STRICT;`);
    const q = sql => db.prepare(sql);
    this.q = {
      fact: q('SELECT value FROM facts WHERE name = ?'), know: q('INSERT INTO facts VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value'),
      form: q('SELECT * FROM forms WHERE id = ?'), forms: q('SELECT id, title, questions, notes, made, ends, closed, (SELECT count(*) FROM entries WHERE form = forms.id) AS entries, (SELECT max(came) FROM entries WHERE form = forms.id) AS latest FROM forms ORDER BY made DESC, rowid DESC'),
      share: q('INSERT INTO forms (id, title, sheet, book, questions, notes, made, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'), set: q('UPDATE forms SET closed = ?, ends = ? WHERE id = ?'), drop: q('DELETE FROM forms WHERE id = ?'),
      has: q('SELECT row_ids FROM entries WHERE form = ? AND key = ?'), add: q('INSERT INTO entries (form, key, came, saved, row_ids, rows) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (form, key) DO NOTHING'),
      held: q('SELECT count(*) AS n, coalesce(sum(length(CAST(rows AS BLOB))), 0) AS bytes FROM entries WHERE form = ?'), list: q('SELECT n, came, saved, rows FROM entries WHERE form = ? AND n > ? ORDER BY n LIMIT ?'), forget: q('DELETE FROM entries WHERE form = ? AND n = ?'),
    };
  }
  /** The owner's key, once: only what it hashes to is kept. */
  newKey() { const key = randomBytes(24).toString('base64url'); this.q.know.run('key', hash(key)); return key; }
  hasKey() { return !!this.q.fact.get('key'); }
  isKey(key) { const kept = this.q.fact.get('key')?.value; return !!kept && timingSafeEqual(Buffer.from(kept), hash(key)); }
  form(id) { const f = this.q.form.get(id); return f && { ...f, questions: JSON.parse(f.questions), notes: JSON.parse(f.notes), closed: !!f.closed }; }
  forms() { return this.q.forms.all().map(f => ({ ...f, questions: JSON.parse(f.questions), notes: JSON.parse(f.notes), closed: !!f.closed })); }
  share({ title, sheet, book, questions, notes, ends }) { const id = random(); this.q.share.run(id, title, sheet, JSON.stringify(book), JSON.stringify(questions), JSON.stringify(notes), Date.now(), ends ?? null); return id; }
  set(id, closed, ends) { return this.q.set.run(+closed, ends ?? null, id).changes > 0; }
  drop(id) { this.#held.delete(id); return this.q.drop.run(id).changes > 0; }
  /** The ids of the rows it came with, if this key was taken before. */
  has(form, key) { const e = this.q.has.get(form, key); return e && JSON.parse(e.row_ids); }
  add(form, key, saved, rows) {
    const text = JSON.stringify(rows.map(r => r.values)), held = this.held(form);
    if (this.q.add.run(form, key, Date.now(), saved, JSON.stringify(rows.map(r => r.id)), text).changes) { held.n++; held.bytes += Buffer.byteLength(text); }
  }
  /** How much a form holds: counted once, then kept up. */
  #held = new Map();
  held(form) { let h = this.#held.get(form); if (!h) this.#held.set(form, h = { ...this.q.held.get(form) }); return h; }
  /** Some of them, in order: up to 1,000, and fewer if they are big. */
  entries(form, after = 0, bytes = 4e6) { const out = []; let size = 0; for (const e of this.q.list.iterate(form, after, 1000)) { size += e.rows.length; out.push({ ...e, rows: JSON.parse(e.rows) }); if (size > bytes) break; } return out; }
  *all(form) { for (let n = 0, some; (some = this.entries(form, n)).length; n = some.at(-1).n) yield* some; }
  forget(form, n) { this.#held.delete(form); return this.q.forget.run(form, n).changes > 0; }
  close() { this.db.close(); }
}
