// What happens with entries once they are safe here, if the owner wants it: they go on to a Google sheet, and a mail says that some came.
// Both work from what is on the disk, so being offline or killed only delays them. Nobody who fills in a form waits for them.
import { randomInt } from 'node:crypto';
import { Readable } from 'node:stream';
import { rowsOf, Trouble } from './google.mjs';

/** The least time between two mails about one form. */
export const EVERY = { soon: 5 * 60_000, hour: 3600_000, day: 864e5 };
const MOST = 1.8e6, KEEP = 50;
export const address = t => /^[^\s@<>,;:"()[\]\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(t);

export class Passing {
  #all = new Map(); #lines = {}; #stop = new AbortController(); #last = 0;
  /** `google`, `mail`: what the server was started with, or null. `gap`: between requests to Google, which allows 60 a minute. */
  constructor({ store, google = null, mail = null, gap = 1100, gather = 2000, most = 1000, say = console.error }) {
    Object.assign(this, { store, google, mail, gap, gather, most, say }); for (const kind of ['google', 'mail']) this.#lines[kind] = { busy: null, timer: null };
    for (const p of store.passes()) { this.#all.set(`${p.kind} ${p.form}`, { ...p, state: { ...p.state, next: 0 }, stop: new AbortController() }); } for (const kind of ['google', 'mail']) this.#turn(kind);
  }
  #save(p) { if (this.#all.get(`${p.kind} ${p.form}`) === p) this.store.pass(p.form, p.kind, p.state); }
  get(form, kind) { return this.#all.get(`${kind} ${form}`); }
  /** For the owner's page. */
  about(form) {
    const g = this.get(form, 'google')?.state, m = this.get(form, 'mail')?.state;
    return { ...(g ? { google: { link: `https://docs.google.com/spreadsheets/d/${g.file}/edit#gid=${g.tab}`, waiting: this.store.after(form, g.after), trouble: g.trouble ?? null } } : {}), ...(m ? { mail: { to: m.to, every: m.every, trouble: m.trouble ?? null } } : {}) };
  }
  /** An entry came in. */
  came(form) { for (const kind of ['google', 'mail']) { const p = this.get(form, kind); if (!p || p.state.next !== null) continue; p.state.next = kind === 'google' ? Date.now() + this.gather : Math.max(Date.now() + this.gather, (p.state.last ?? 0) + EVERY[p.state.every]); this.#turn(kind); } }
  again(form, kind) { const p = this.get(form, kind); if (!p) return false; p.state.next = 0; this.#turn(kind); return true; }
  /** Nothing more goes out, not even what is waiting its turn. */
  #end(form, kind) { this.get(form, kind)?.stop.abort(); this.#all.delete(`${kind} ${form}`); }
  /** The form is being deleted. */
  gone(form) { this.#end(form, 'google'); this.#end(form, 'mail'); }
  drop(form, kind) { this.#end(form, kind); return this.store.dropPass(form, kind); }

  /** Makes the tab at once, so that the owner hears of a mistake at once. What came before goes there too. */
  async toGoogle(form, file) {
    const f = this.store.form(form), state = { file, tab: randomInt(1, 2 ** 31 - 1), mark: 0, marks: [], after: 0, open: null, tries: 0, trouble: null, next: 0 };
    await this.google.begin(file, state.tab, f.title, f.questions, this.#stop.signal); this.#keep(form, 'google', state);
  }
  /** Sends one at once, to show that it arrives. */
  async toMail(form, to, every, page) {
    const state = { to, every, page, after: this.store.newest(form), open: null, seq: 0, last: 0, tries: 0, trouble: null, next: null };
    await this.#post(form, state, `Mails about "${this.store.form(form).title}" arrive`, `You will get a mail when somebody fills in "${this.store.form(form).title}"${every === 'soon' ? '' : `, at most once ${every === 'hour' ? 'an hour' : 'a day'}`}.`, `${form}-${randomInt(2 ** 40)}`); this.#keep(form, 'mail', state);
  }
  #keep(form, kind, state) { if (!this.store.form(form)) return; this.#end(form, kind); const p = { form, kind, state, stop: new AbortController() }; this.#all.set(`${kind} ${form}`, p); this.#save(p); this.#turn(kind); }

  /** One line for each kind, so that a slow Google holds up no mail. */
  #turn(kind) {
    const line = this.#lines[kind]; if (line.busy || this.#stop.signal.aborted || !this[kind]) return; clearTimeout(line.timer);
    const p = [...this.#all.values()].filter(p => p.kind === kind && p.state.next !== null).sort((a, b) => a.state.next - b.state.next)[0]; if (!p) return;
    const wait = p.state.next - Date.now(); if (wait > 0) { line.timer = setTimeout(() => this.#turn(kind), Math.min(wait, 3600_000)); line.timer.unref(); return; }
    line.busy = this.#work(p).catch(e => { p.state.next = Date.now() + 60_000; this.say(e); }).finally(() => { line.busy = null; this.#turn(kind); });
  }
  async #work(p) {
    const { state: s, form } = p; if (!this.store.form(form)) { this.#all.delete(`${p.kind} ${form}`); return; } s.next = null; // one that comes in from here on wakes it again
    try { const more = p.kind === 'google' ? await this.#toGoogle(p) : await this.#toMail(p); s.tries = 0; s.trouble = null; if (more) s.next = 0; }
    catch (e) {
      if (this.#stop.signal.aborted || p.stop.signal.aborted) return; if (!(e instanceof Trouble)) { this.say(e); e = new Trouble('later', 'Something went wrong here.'); }
      s.tries++; s.trouble = e.message; s.next = Date.now() + (e.kind === 'help' ? 3600_000 : Math.max(e.wait, Math.min(15 * 60_000, 2 ** s.tries * this.gap) + Math.random() * this.gap));
    }
    this.#save(p);
  }
  async #calm() { const wait = this.#last + this.gap - Date.now(); if (wait > 0) await new Promise(r => { const t = setTimeout(r, wait); this.#stop.signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); }); this.#last = Date.now(); }
  async #toGoogle(p) {
    const s = p.state, { questions } = this.store.form(p.form), stop = AbortSignal.any([this.#stop.signal, p.stop.signal]), sent = s.open !== null, done = () => { s.after = s.open; s.open = null; s.marks.push(s.mark); this.#save(p); return true; };
    if (!sent && !this.store.after(p.form, s.after)) return false; if (sent) { await this.#calm(); if (await this.google.arrived(s.file, s.mark, stop)) return done(); }
    /** What goes with this batch, read at the last moment: an entry that was deleted meanwhile isn't sent. */
    const pick = () => {
      let rows = [], size = 0, until = s.after; const again = s.open !== null;
      all: for (let some; (some = this.store.entries(p.form, until, 1e6)).length;) for (const e of some) {
        if (again && e.n > s.open) break all; const more = rowsOf(questions, e), long = JSON.stringify(more).length; if (!again && rows.length && size + long > MOST) break all; rows.push(...more); size += long; until = e.n; if (!again && rows.length >= this.most) break all;
      }
      // On the disk before it is sent: after a crash the same batch goes again, with the same mark. Never one that was used before, not even after the owner has put back a backup.
      if (!again) { s.open = until; s.mark = randomInt(1, 2 ** 31 - 1); this.#save(p); } return rows;
    };
    const add = old => { const rows = pick(); return rows.length ? this.google.add(s.file, s.tab, s.mark, old, rows, stop) : null; };
    await this.#calm(); stop.throwIfAborted(); const old = !sent && s.marks.length > KEEP ? s.marks.shift() : 0;
    try { await add(old)?.catch(e => { if (e.status === 400 && old) return add(0); throw e; }); } // the old one may be gone already
    catch (e) {
      if (e.status === 400) { if (await this.google.arrived(s.file, s.mark, stop)) return done(); /* an earlier try was only slow */ if (!(await this.google.tabs(s.file, stop)).some(t => t.id === s.tab)) throw new Trouble('help', 'Its tab in the Google sheet is gone. Stop passing on, and start again to make a new one.'); } throw e;
    }
    return done();
  }
  /** Only that some came and how many: a mail may be read on its way. */
  async #toMail(p) {
    const s = p.state, f = this.store.form(p.form); if (s.open === null) { const newest = this.store.newest(p.form), n = this.store.after(p.form, s.after); if (!n) { s.after = Math.max(s.after, newest); return false; } if (s.last + EVERY[s.every] > Date.now()) { s.next = s.last + EVERY[s.every]; return false; } s.open = { until: newest, n }; s.seq++; this.#save(p); }
    const { n } = s.open, stuck = !!this.get(p.form, 'google')?.state.trouble, what = `${n === 1 ? '1 new entry' : `${n.toLocaleString('en')} new entries`} in "${f.title}"`;
    await this.#post(p.form, s, what, `${what}.${stuck ? `\n\nPassing them on to Google Sheets has stopped. That page says why.` : ''}`, `${p.form}-${s.seq}`, p);
    s.unsure = 0; s.after = s.open.until; s.open = null; s.last = Date.now(); s.next = this.store.after(p.form, s.after) ? s.last + EVERY[s.every] : null; return false;
  }
  /** Sent again after a crash it has the same id, and most mailboxes then show it once. */
  async #post(form, s, subject, text, id, p) {
    const from = this.mail.from, host = from.split('@').at(-1).replace(/[^\w.-]/g, '');
    // Read only when the mail server has asked for what is in the mail. If it then falls silent, it may well have taken it.
    let handed = false; const inside = body => Readable.from((function* () { yield Buffer.from(body); handed = true; })()); if (p?.stop.signal.aborted) return;
    try { await this.mail.send({ from, to: s.to, subject, textEncoding: 'quoted-printable', text: inside(`${text}\n\nSee them here: ${s.page}\n\nThe answers aren't in this mail, because others may read it on its way. To get no more of these, open that page and choose "Pass on…".\n`), messageId: `<gridlet-${id}@${host}>`, headers: { 'Auto-Submitted': 'auto-generated' } }, !p); }
    catch (e) { if (p && handed && !e.responseCode && (s.unsure = (s.unsure ?? 0) + 1) >= 3) return; if (/^5/.test(String(e.responseCode)) || e.code === 'EAUTH') throw new Trouble('help', `The mail server refused: ${String(e.response ?? e.message).slice(0, 200)}`); throw new Trouble('later', 'The mail server can\'t be reached.'); }
  }
  async close() { this.#stop.abort(); for (const l of Object.values(this.#lines)) { clearTimeout(l.timer); await l.busy; } this.mail?.close?.(); }
}

/** Mail goes out through the owner's own mail server. Encrypted, unless that is on this very machine. */
export async function mailer({ host, port = 587, user, password, from, ...rest }) {
  if (typeof host !== 'string' || typeof from !== 'string' || !address(from) || Object.keys(rest).length) throw Error('The mail file needs "host" and "from", and may have "port", "user" and "password".');
  // Some look through a mail for minutes before they say that they have it. Somebody who waits at the page isn't kept that long.
  const { default: nodemailer } = await import(new URL('nodemailer.cjs', import.meta.url)), here = ['127.0.0.1', '::1', 'localhost'].includes(host), [way, quick] = [5 * 60_000, 30_000].map(socketTimeout => nodemailer.createTransport({ socketTimeout, host, port, secure: port === 465, requireTLS: !here && port !== 465, ...(here ? { ignoreTLS: true } : {}), ...(user ? { auth: { user, pass: password } } : {}), connectionTimeout: 15_000, greetingTimeout: 15_000, disableFileAccess: true, disableUrlAccess: true }));
  return { from, send: (m, now) => (now ? quick : way).sendMail(m), close: () => { way.close(); quick.close(); } };
}
