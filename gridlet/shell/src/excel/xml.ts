import { words } from './words';
import { Refused } from './zip';
export interface Tag { name: string; /** `</name>` */ end: boolean; /** `<name/>` */ empty: boolean; raw: string; /** What follows it, up to the next tag. */ text: string }

const TAG = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:\s+[^\s=>\/"']+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>([^<]*)/y;
/** Reads tags one after another. Declarations are passed over, so nothing that a file declares is ever put in. */
export function* tags(xml: string): Generator<Tag> {
  let at = xml.indexOf('<'), last: Tag | null = null;
  while (at >= 0 && at < xml.length) {
    if (xml.startsWith('<!--', at)) { const to = xml.indexOf('-->', at); if (to < 0) break; at = xml.indexOf('<', to + 3); continue; }
    if (xml.startsWith('<![CDATA[', at)) {
      const to = xml.indexOf(']]>', at); if (to < 0) break;
      const next = xml.indexOf('<', to + 3); if (last) last.text += xml.slice(at + 9, to).replace(/&/g, '&amp;') + xml.slice(to + 3, next < 0 ? undefined : next);
      at = next; continue;
    }
    if (xml[at + 1] === '?' || xml[at + 1] === '!') { at = xml.indexOf('<', at + 2); continue; }
    TAG.lastIndex = at; const m = TAG.exec(xml); if (!m) throw new Refused(words.damaged);
    if (last) yield last;
    last = { end: !!m[1], name: m[2]!, raw: m[3]!, empty: !!m[4], text: m[5]! }; at = TAG.lastIndex;
  }
  if (last) yield last;
}
const finders = new Map<string, RegExp>();
/** An attribute, whatever its prefix. */
export function attr(t: Tag, name: string): string | undefined {
  if (!t.raw) return undefined;
  let f = finders.get(name); if (!f) finders.set(name, f = new RegExp(`\\s(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  const m = f.exec(t.raw); return m ? plain(m[1] ?? m[2]!) : undefined;
}
export const on = (t: Tag, name: string) => /^(1|true|on)$/.test(attr(t, name) ?? '');
/** `<b/>` is on, `<b val="0"/>` is off. */
export const flag = (t: Tag) => !/^(0|false|off|none)$/.test(attr(t, 'val') ?? '1');

const FIVE: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
export const plain = (s: string) => s.includes('&') ? s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
  const n = hex ? parseInt(hex, 16) : dec ? Number(dec) : -1; return n >= 0 ? n <= 0x10ffff ? String.fromCodePoint(n) : '' : FIVE[name as string] ?? all; }) : s;
/** Text in a cell may also hold `_x000D_`. */
export const cellText = (s: string) => { const t = plain(s); return (t.includes('_x') ? t.replace(/_x([\da-f]{4})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))) : t).replace(/\r\n?/g, '\n'); };
export const esc = (s: string) => s.replace(/_(?=x[\da-f]{4}_)/gi, '_x005F_').replace(/[\x00-\x08\x0b-\x1f\ufffe\uffff]/g, c => `_x${c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}_`)
  .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
