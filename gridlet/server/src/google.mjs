// Google Sheets, through a service account: a robot with an address of its own, which the owner shares a sheet with.
import { createPrivateKey, createSign } from 'node:crypto';

/** `kind`: 'later' may go well by itself, 'help' needs the owner. */
export class Trouble extends Error { constructor(kind, message, wait = 0) { super(message); this.kind = kind; this.wait = wait; } }
const url64 = v => Buffer.from(v).toString('base64url'), AUD = 'https://oauth2.googleapis.com/token', SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const EPOCH = Date.UTC(1899, 11, 30), DAY = /^\d{4}-\d\d-\d\d$/;
/** The id in the address of a Google sheet. */
export const sheetId = text => /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/.exec(String(text).trim())?.[1];
/** As it is, never as something typed in: a text that starts with "=" stays a text. */
const cell = v => {
  if (v === null || v === undefined || v === '') return {}; if (typeof v === 'number') return { userEnteredValue: { numberValue: v } }; if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  const t = Array.isArray(v) ? v.join(', ') : String(v), at = DAY.test(t) ? Date.parse(t) : NaN; return Number.isNaN(at) ? { userEnteredValue: { stringValue: t } } : { userEnteredValue: { numberValue: (at - EPOCH) / 864e5 }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' } } };
};
const moment = ms => ({ userEnteredValue: { numberValue: (ms - EPOCH) / 864e5 }, userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'yyyy-mm-dd hh:mm' } } });
/** One row for each row of an entry. The time is in UTC, as the server doesn't know the owner's. */
export const rowsOf = (questions, e) => e.rows.map(r => ({ values: [moment(e.came), ...questions.map(q => cell(r[q]))] }));

export class Google {
  #key; #token = null; #until = 0;
  /** `key`: the file that Google gives for a service account. `at` is for tests. */
  constructor(key, at = {}) {
    if (key?.type !== 'service_account' || typeof key.client_email !== 'string' || typeof key.private_key !== 'string') throw Error('That isn\'t the key file of a Google service account.');
    this.email = key.client_email; this.#key = createPrivateKey(key.private_key); this.at = { token: AUD, api: 'https://sheets.googleapis.com', patience: 200_000, ...at };
  }
  async #fetch(url, more, stop) {
    let r, body; try { r = await fetch(url, { ...more, redirect: 'error', signal: AbortSignal.any([stop, AbortSignal.timeout(this.at.patience)]) }); body = await r.json().catch(() => ({})); } catch { throw new Trouble('later', 'Google can\'t be reached.'); }
    if (r.status === 429 || r.status >= 500 || r.status === 408) throw new Trouble('later', r.status === 429 ? 'Google asks to wait a little.' : 'Google has a problem at the moment.', Number(r.headers.get('retry-after')) * 1000 || 0); return { status: r.status, body };
  }
  async #allowed(stop) {
    if (this.#token && Date.now() < this.#until) return this.#token; const now = Math.floor(Date.now() / 1000), text = `${url64('{"alg":"RS256","typ":"JWT"}')}.${url64(JSON.stringify({ iss: this.email, scope: SCOPE, aud: AUD, iat: now, exp: now + 3600 }))}`;
    const { status, body } = await this.#fetch(this.at.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${text}.${createSign('RSA-SHA256').update(text).sign(this.#key, 'base64url')}` }) }, stop);
    if (status !== 200 || typeof body.access_token !== 'string') throw new Trouble('help', 'Google doesn\'t accept the server\'s key any more. Make a new one, and start the server with it.'); this.#until = Date.now() + (Number(body.expires_in) || 3600) * 1000 - 120_000; return this.#token = body.access_token;
  }
  async #ask(path, body, stop) {
    for (let again = false; ; again = true) {
      const { status, body: got } = await this.#fetch(`${this.at.api}/v4/spreadsheets/${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${await this.#allowed(stop)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }, stop);
      if (status === 401 && !again) { this.#token = null; continue; } if (status === 200) return got; const said = String(got.error?.message ?? status).slice(0, 300);
      if (status === 403) throw new Trouble('help', /has not been used|is disabled/.test(said) ? 'The Google Sheets API is switched off in the project of the server\'s key. Switch it on there.' : `Share the Google sheet with ${this.email}, as an editor.`);
      const t = new Trouble('help', status === 404 ? 'There is no such Google sheet.' : `Google refused: ${said}`); t.status = status; throw t;
    }
  }
  /** Its tabs: ids and titles. */
  async tabs(file, stop) { return ((await this.#ask(`${file}?fields=sheets.properties(sheetId,title)`, null, stop)).sheets ?? []).map(s => ({ id: s.properties.sheetId ?? 0, title: s.properties.title })); }
  /** A tab with the questions on top. Asked for twice, it is made once: its id is ours. */
  async begin(file, tab, title, questions, stop) {
    const has = await this.tabs(file, stop); if (has.some(t => t.id === tab)) return; const taken = new Set(has.map(t => t.title.toLowerCase())), clean = title.replace(/\p{Cc}/gu, ' ').slice(0, 80).trim() || 'Entries'; let name = clean; for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${clean} ${i}`;
    await this.#ask(`${file}:batchUpdate`, { requests: [{ addSheet: { properties: { sheetId: tab, title: name, gridProperties: { rowCount: 100, columnCount: Math.max(26, questions.length + 1), frozenRowCount: 1 } } } },
      { updateCells: { start: { sheetId: tab, rowIndex: 0, columnIndex: 0 }, fields: 'userEnteredValue,userEnteredFormat', rows: [{ values: ['handed in (UTC)', ...questions].map(t => ({ userEnteredValue: { stringValue: t }, userEnteredFormat: { textFormat: { bold: true } } })) }] } }] }, stop);
  }
  /** Whether a batch has arrived. */
  async arrived(file, mark, stop) { try { await this.#ask(`${file}/developerMetadata/${mark}`, null, stop); return true; } catch (e) { if (e.status === 404) return false; throw e; } }
  /** Adds rows below the last. The batch goes in whole or not at all, and Google takes a mark only once: so even one that is slow and lands after it was sent again can't add its rows twice.
   * `old`: a mark that nothing can be on its way with any more. */
  async add(file, tab, mark, old, rows, stop) {
    await this.#ask(`${file}:batchUpdate`, { requests: [{ createDeveloperMetadata: { developerMetadata: { metadataId: mark, metadataKey: 'g', visibility: 'DOCUMENT', location: { sheetId: tab } } } }, ...(old ? [{ deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId: old } } } }] : []), { appendCells: { sheetId: tab, rows, fields: 'userEnteredValue,userEnteredFormat.numberFormat' } }] }, stop);
  }
}
