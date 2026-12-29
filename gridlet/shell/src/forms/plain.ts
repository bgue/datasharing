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

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30);
/** Dates as services see them: the clock on the wall, with no time zone. */
export const iso = (days: number) => { const t = new Date(EPOCH + Math.round(days * DAY)).toISOString(); return days % 1 ? t.slice(0, 19) : t.slice(0, 10); };
