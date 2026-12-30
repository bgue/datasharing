// What forms and scripts both need to talk to services.
export type Json = null | string | number | boolean | Json[];
/** A place that entries go to and that scripts may call. */
export interface Service {
  /** https, or this computer. */
  url: string;
  /** Asked for before each attempt, and never kept. Failing means that the person must sign in. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  credentials?: RequestCredentials;
  /** `plain`: an entry is one row as a flat object, `{ "item": "Tea", "quantity": 3 }`, as SurveyJS sends its answers. What wasn't answered is left out. */
  answers?: 'plain';
  /** `any`: every 2xx means that it was accepted, whatever the text with it says. Only for a service that can't be mistaken for a sign-in page. */
  accept?: 'any';
  /** Sends in the host's own way instead. Throwing means no connection. */
  send?: (request: { url: string; id: string; method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; body?: string; retryAfter?: number }>;
}
/** `crypto.randomUUID` is missing on pages without https. */
export const key = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
export function safe(url: string): boolean {
  try { const u = new URL(url, document.baseURI); return u.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) && u.protocol === 'http:'; } catch { return false; }
}

/** `stock.price` is a service of that name, or else `price` at the service `stock`. */
export function find(services: Record<string, Service>, name: string): { name: string; service: Service; path: string } | null {
  for (let n = name.trim(), path = ''; ;) {
    const known = Object.keys(services).find(k => k.toLowerCase() === n.toLowerCase());
    if (known !== undefined) return { name: known, service: services[known]!, path };
    const dot = n.lastIndexOf('.'); if (dot < 0) return null;
    path = '/' + encodeURIComponent(n.slice(dot + 1)) + path; n = n.slice(0, dot);
  }
}
/** A service's address, or one below it. */
export function below(address: string, path = ''): string {
  const url = new URL(address, document.baseURI); if (path) url.pathname = url.pathname.replace(/\/$/, '') + path; return url.href;
}

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30);
/** Dates as services see them: the clock on the wall, with no time zone. */
export const iso = (days: number) => { const t = new Date(EPOCH + Math.round(days * DAY)).toISOString(); return days % 1 ? t.slice(0, 19) : t.slice(0, 10); };
/** This moment by the clock on the wall, and how far that is from UTC: `2026-12-28T10:15:00+01:00`. */
export function here(t = new Date()): string {
  const off = -t.getTimezoneOffset(), two = (n: number) => String(Math.trunc(n)).padStart(2, '0'), far = Math.abs(off);
  return new Date(t.getTime() + off * 6e4).toISOString().slice(0, 19) + (off < 0 ? '-' : '+') + two(far / 60) + ':' + two(far % 60);
}
/** Whether there is such a day: not 31 February. */
export const real = (t: string) => { const d = Date.parse(t.slice(0, 10)); return !Number.isNaN(fromIso(t)) && new Date(d).toISOString().slice(0, 10) === t.slice(0, 10); };
export const fromIso = (t: string) => (Date.parse(t.length > 10 ? t + 'Z' : t) - EPOCH) / DAY;

/** The things from a list that a text such as `Tea, Milk` holds, or null if there is anything else in it. They may have commas in them, so the longest that fits comes first, as in the core. */
export function several(text: string, values: readonly string[]): string[] | null {
  const known = new Map(values.map(v => [v.toLowerCase(), v])), out: string[] = [], most = Math.max(0, ...values.map(v => v.length));
  for (let t = text.trim(); t;) {
    let end = t.length <= most && known.has(t.toLowerCase()) ? t.length : -1;
    if (end < 0) for (let i = t.indexOf(','); i >= 0 && i <= most; i = t.indexOf(',', i + 1)) if (known.has(t.slice(0, i).toLowerCase())) end = i;
    if (end < 0) return null;
    out.push(known.get(t.slice(0, end).toLowerCase())!); if (end === t.length) break;
    t = t.slice(end + 1).trimStart(); if (!t) return null;
  }
  return out;
}
/** `3` for "3", but not for "03" or "3.0". */
export const numeral = (t: string) => /^-?\d+(\.\d+)?$/.test(t) && String(+t) === t ? +t : null;
