import { iso, key, type Json, safe, type Service } from '../forms/plain';
import type { Value } from '../c1';
import { words } from './words';

/** A script's `call`, as core/src/engine/play.rs makes it. Values are C1's, with records too. */
export interface Calling { want: 'call'; service?: string; url?: string; using?: string; with: Told; within?: number }
type Told = Value | { t: 'record'; v: Record<string, Told> } | { t: 'list'; v: Told[] };
/** What scripts may reach. */
export interface Reach {
  services: Record<string, Service>;
  /** Sites beyond those services, as `https://api.example.com`; or `ask`, to ask the person about each. */
  sites: readonly string[] | 'ask';
}
interface Reply { ok: boolean; status: number; message: string; data: unknown }

const TIMEOUT = 30, MOST = 10_000_000, DEEP = 100;
type Any = Json | { [name: string]: Any } | Any[];
function plain(v: Told): Any {
  switch (v.t) {
    case 'blank': case 'problem': case 'waiting': return null;
    case 'date': return iso(v.v);
    case 'list': return (v.v as Told[]).map(plain);
    case 'record': return Object.fromEntries(Object.entries(v.v).map(([n, x]) => [n, plain(x)]));
    default: return v.v;
  }
}
/** `stock.price` is a service of that name, or else `price` at the service `stock`. */
function find(services: Record<string, Service>, name: string): { service: Service; url: string } | null {
  const has = (n: string) => Object.keys(services).find(k => k.toLowerCase() === n.toLowerCase());
  for (let n = name, rest = ''; ;) {
    const known = has(n);
    if (known !== undefined) {
      const service = services[known]!, url = new URL(service.url, document.baseURI);
      if (rest) url.pathname = url.pathname.replace(/\/$/, '') + rest;
      return { service, url: url.href };
    }
    const dot = n.lastIndexOf('.'); if (dot < 0) return null;
    rest = '/' + encodeURIComponent(n.slice(dot + 1)) + rest; n = n.slice(0, dot);
  }
}
const depth = (v: unknown, left = DEEP): boolean => left > 0 && (v === null || typeof v !== 'object' || Object.values(v).every(x => depth(x, left - 1)));
/** Reads no more than it takes, whatever the other side sends. */
async function read(r: Response): Promise<string | null> {
  if (!r.body) return '';
  const from = r.body.getReader(), decode = new TextDecoder(); let out = '', n = 0;
  for (;;) {
    const { done, value } = await from.read(); if (done) return out + decode.decode();
    if ((n += value.length) > MOST) { void from.cancel(); return null; }
    out += decode.decode(value, { stream: true });
  }
}

/** Makes the call and gives the script's answer, a record as JSON. Whatever goes wrong is an answer too, with `ok` no. */
export async function call(c: Calling, reach: Reach, allow: (site: string) => Promise<boolean>, ended: AbortSignal): Promise<string> {
  const no = (message: string, status = 0): Reply => ({ ok: false, status, message, data: null });
  const reply = await (async (): Promise<Reply> => {
    let url: string, service: Service | null = null, who: string;
    if (c.service !== undefined) {
      const found = find(reach.services, c.service); if (!found) return no(words.noService(c.service));
      ({ url, service } = found); who = c.service;
      if (!safe(url)) return no(words.unsafe);
    } else {
      if (!/^https?:\/\//i.test(c.url ?? '') || !safe(c.url!)) return no(words.unsafe);
      const u = new URL(c.url!); url = u.href; who = u.host;
      // A name or password in an address could make one site look like another.
      if (u.username || u.password) return no(words.unsafe);
      const may = reach.sites === 'ask' ? await allow(u.origin) : reach.sites.some(s => { try { return new URL(s).origin === u.origin; } catch { return false; } });
      if (!may) return no(words.notAllowed(who));
    }
    if (ended.aborted) return no('');
    if (!service?.send && navigator.onLine === false) return no(words.offline);
    const method = c.using ?? 'POST', given = plain(c.with) as Record<string, Any>;
    let body = '';
    if (method === 'GET') {
      const u = new URL(url);
      for (const [n, v] of Object.entries(given)) for (const x of Array.isArray(v) ? v : [v]) if (x !== null) u.searchParams.append(n, typeof x === 'object' ? JSON.stringify(x) : String(x));
      url = u.href;
    } else body = JSON.stringify(given);
    const id = key(), late = new AbortController(), stop = () => late.abort();
    let slow = false;
    const headers: Record<string, string> = { Accept: 'application/json', ...body ? { 'Content-Type': 'application/json' } : {}, ...service && method !== 'GET' ? { 'Idempotency-Key': id } : {} };
    const seconds = Number.isFinite(c.within) && c.within! > 0 ? Math.min(c.within!, 86_400) : TIMEOUT;
    const timer = setTimeout(() => { slow = true; late.abort(); }, seconds * 1000);
    ended.addEventListener('abort', stop);
    const over = new Promise<never>((_, fail) => late.signal.addEventListener('abort', () => fail(Error('over')))); over.catch(() => {});
    try {
      try { Object.assign(headers, await Promise.race([service?.headers?.(), over])); } catch { return no(slow ? words.late(who) : words.signIn); }
      let status: number, text: string | null;
      if (service?.send) { const r = await Promise.race([service.send({ url, id, method, headers, body, signal: late.signal }), over]); status = r.status; text = r.body ?? ''; } else {
        // Not followed elsewhere: only this address was allowed.
        const r = await fetch(url, { method, headers, ...body ? { body } : {}, credentials: service ? service.credentials ?? 'same-origin' : 'omit', referrerPolicy: 'no-referrer', redirect: 'manual', cache: 'no-store', signal: late.signal });
        if (r.type === 'opaqueredirect') return no(words.moved(who));
        status = r.status; text = await read(r);
      }
      if (text === null) return no(words.tooLong(who), status);
      let data: unknown = text;
      try { data = text.trim() ? JSON.parse(text) : null; } catch { /* then it is text */ }
      if (!depth(data)) return no(words.tooLong(who), status);
      const ok = status >= 200 && status < 300, said = data && typeof data === 'object' && 'message' in data && typeof data.message === 'string' ? data.message.slice(0, 500) : '';
      return { ok, status, message: said || (ok ? '' : words.refused(who, status)), data };
    } catch { return no(slow ? words.late(who) : service?.send || navigator.onLine ? words.unreachable(who) : words.offline); }
    finally { clearTimeout(timer); ended.removeEventListener('abort', stop); }
  })();
  return JSON.stringify(reply);
}
