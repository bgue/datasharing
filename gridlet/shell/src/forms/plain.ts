// What forms and scripts both need to talk to services.
export type Json = null | string | number | boolean | Json[];
/** A place that entries go to and that scripts may call. */
export interface Service {
  /** https, or this computer. */
  url: string;
  /** Asked for before each attempt, and never kept. Failing means that the person must sign in. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  credentials?: RequestCredentials;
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
