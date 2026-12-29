import type { Edge, Style } from '../c1';
import { attr, esc, flag, on, tags, type Tag } from './xml';

const SHORT: Record<string, string> = { 'en-US': 'm/d/yyyy', 'en-GB': 'd/m/yyyy', 'en-AU': 'd/m/yyyy', 'en-CA': 'yyyy-mm-dd', 'ja-JP': 'yyyy/mm/dd', 'de-DE': 'd.m.yyyy', 'es-ES': 'd/m/yyyy', 'it-IT': 'd/m/yyyy', 'pt-BR': 'd/m/yyyy', 'nl-NL': 'd-m-yyyy', 'fr-FR': 'd/m/yyyy', 'pl-PL': 'd.m.yyyy', 'sv-SE': 'yyyy-mm-dd' };
const BUILT: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 37: '#,##0;(#,##0)', 38: '#,##0;(#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;(#,##0.00)', 41: '#,##0', 42: '$#,##0', 43: '#,##0.00', 44: '$#,##0.00', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss', 48: '##0.0E+0', 49: '@' };
const PIECE = /"[^"]*"|\\[\s\S]|_[\s\S]|\*[\s\S]|\[[^\]]*\]|AM\/PM|A\/P|yyyy|yy|e|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|General|[\s\S]/gi;
/** Excel's way of showing a number in the parts that ours has. `null` means it has more. */
export function format(code: string): { code: string | null; date: boolean } {
  const parts: string[] = ['']; let date = false, ok = true, digits = false;
  const out = (s: string) => { parts[parts.length - 1] += s; };
  for (const p of code.match(PIECE) ?? []) {
    const c = p[0]!, low = p.toLowerCase();
    if (c === '"') out(p.length > 2 ? p : ''); else if (c === '\\') out(/[\s$€£¥+()-]/.test(p[1]!) ? p[1]! : p); else if (c === '_' && p.length > 1 || c === '*' && p.length > 1) continue;
    else if (c === '[' && p.length > 1) { const m = /^\[\$([^\-\]]*)/.exec(p); if (m) out(m[1] ? /^[$€£¥]$/.test(m[1]) ? m[1] : `"${m[1]}"` : ''); else if (/^\[(h+|m+|s+)\]$/i.test(p)) { ok = false; date = true; } else if (/^\[[<>=]/.test(p)) ok = false; }
    else if (/^(y+|m+|d+|h+|s+|am\/pm)$/i.test(p)) { date = true; out(low === 'am/pm' ? 'AM/PM' : low); }
    else if (low === 'general') { if (code.trim().toLowerCase() !== 'general') ok = false; }
    else if (low === 'e' || low === 'a/p') ok = false; else if (p === ';') parts.push('');
    else if (/[0#]/.test(p)) { digits = true; out(p); } else if (p === '?') { if (code.includes('/')) ok = false; }
    else if (/[,.%@$€£¥\-+() ]/.test(p)) out(p); else out(/[/:]/.test(p) ? `"${p}"` : `"${p.replace(/"/g, '')}"`);
  }
  if (date && digits && !/s"?\.0/.test(code)) ok = false;
  // The fourth part is for text, which ours shows as it is.
  const made = parts.slice(0, 3).join(';').replace(/;+$/, '').trim();
  return { code: ok && made ? made : null, date };
}

const OLD = '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(' ');
const LINE = '#808080'; // for lines in the usual colour, so that they can be seen on dark paper too
export interface Look { style: Style; date: boolean; /** The form of dates is the reader's own. */ short: boolean; /** Its way of showing numbers isn't ours. */ odd: string | null }

export function looks(xml: string, theme: string | null, region: string): { at(i: number): Look; short: string } {
  const themes: string[] = [];
  let slot = -1; const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  if (theme) for (const t of tags(theme)) { if (t.end) { if (t.name === 'clrScheme') break; continue; } const i = order.indexOf(t.name); if (i >= 0) slot = i; else if (slot >= 0 && (t.name === 'srgbClr' || t.name === 'sysClr')) themes[slot] ??= (attr(t, 'lastClr') ?? attr(t, 'val') ?? '').toLowerCase(); }
  const colour = (t: Tag): string | null => {
    const rgb = attr(t, 'rgb'), index = attr(t, 'indexed'), th = attr(t, 'theme'), tint = Number(attr(t, 'tint') ?? 0);
    const hex = rgb ? rgb.slice(-6).toLowerCase() : index !== undefined ? OLD[+index] : th !== undefined ? themes[+th] : undefined;
    if (!hex || !/^[\da-f]{6}$/.test(hex)) return null;
    return '#' + [0, 2, 4].map(i => { const v = parseInt(hex.slice(i, i + 2), 16), n = tint < 0 ? v * (1 + tint) : v + (255 - v) * tint; return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'); }).join('');
  };
  const formats = new Map<number, string>(), fonts: Style[] = [], fills: (string | null)[] = [], edges: Style[] = [], xfs: { t: Tag; align: Tag | null }[] = [], path: string[] = [];
  let side: 'left' | 'right' | 'top' | 'bottom' | null = null;
  for (const t of tags(xml)) {
    if (t.end) { path.pop(); continue; }
    const up = path.at(-1), top = path[1], n = t.name;
    if (n === 'numFmt' && top === 'numFmts') formats.set(Number(attr(t, 'numFmtId')), attr(t, 'formatCode') ?? '');
    else if (n === 'font' && up === 'fonts') fonts.push({});
    else if (top === 'fonts' && up === 'font') {
      const f = fonts.at(-1)!, v = attr(t, 'val');
      if (n === 'b') f.bold = flag(t); else if (n === 'i') f.italic = flag(t); else if (n === 'u') f.underline = flag(t); else if (n === 'strike') f.strike = flag(t);
      else if (n === 'sz') f.size = Number(v) / .75; else if (n === 'name' && v) f.font = v; else if (n === 'color') f.ink = colour(t);
    } else if (n === 'fill' && up === 'fills') fills.push(null);
    else if (top === 'fills' && n === 'patternFill') fills[fills.length - 1] = attr(t, 'patternType') && attr(t, 'patternType') !== 'none' ? '' : null;
    else if (top === 'fills' && n === 'fgColor') { if (fills.at(-1) !== null) fills[fills.length - 1] = colour(t); }
    else if (n === 'border' && up === 'borders') edges.push({});
    else if (top === 'borders' && up === 'border') {
      side = n === 'start' ? 'left' : n === 'end' ? 'right' : (['left', 'right', 'top', 'bottom'] as const).find(s => s === n) ?? null; const how = attr(t, 'style');
      if (side && how && how !== 'none') edges.at(-1)![side] = { width: how === 'double' ? 'double' : /medium|thick/i.test(how) ? 'thick' : 'thin', colour: LINE };
    } else if (top === 'borders' && n === 'color' && side) { const e = edges.at(-1)?.[side], c = colour(t); if (e && c && c !== '#000000') e.colour = c; }
    else if (n === 'xf' && up === 'cellXfs') xfs.push({ t, align: null });
    else if (n === 'alignment' && path.at(-2) === 'cellXfs') xfs.at(-1)!.align = t;
    if (!t.empty) path.push(n);
  }
  const num = (x: { t: Tag } | undefined, k: string) => Number((x && attr(x.t, k)) ?? 0), base = fonts[num(xfs[0], 'fontId')] ?? {}, made: Look[] = [], short = SHORT[region] ?? 'yyyy-mm-dd';
  return { short, at: i => made[i] ??= (() => {
    const xf = xfs[i], s: Style = {}, font = fonts[num(xf, 'fontId')] ?? {}, id = num(xf, 'numFmtId'), code = formats.get(id) ?? BUILT[id];
    if (font.font && font.font !== base.font && font.font.length <= 100) s.font = font.font;
    if (font.size && font.size !== base.size) s.size = Math.max(1, Math.min(400, Math.round(font.size * 10) / 10));
    for (const k of ['bold', 'italic', 'underline', 'strike'] as const) if (font[k]) s[k] = true;
    // Black text stays unsaid, so that it can be light on dark paper.
    if (font.ink && font.ink !== '#000000') s.ink = font.ink;
    const fill = fills[num(xf, 'fillId')]; if (fill) s.fill = fill;
    Object.assign(s, edges[num(xf, 'borderId')]);
    const a = xf?.align, h = a && attr(a, 'horizontal'), v = a && attr(a, 'vertical');
    if (h === 'left' || h === 'right') s.align = h; else if (h === 'center' || h === 'centerContinuous') s.align = 'centre';
    if (v === 'top') s.valign = 'top'; if (a && on(a, 'wrapText')) s.wrap = true;
    const own = id === 14 || id === 22 || code === undefined && id >= 27 && id <= 58, f = own ? { code: null, date: true } : code === undefined ? { code: null, date: false } : format(code);
    if (f.code && f.code !== '@') s.format = f.code; else if (id === 22) s.format = short + ' h:mm';
    return { style: s, date: f.date, short: own, odd: !own && !f.code && code && !/^general$/i.test(code) ? code : null };
  })() };
}

/** Collects the looks that are used, and writes styles.xml. */
export class Looks {
  private lists = { font: ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'], fill: ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], border: ['<border><left/><right/><top/><bottom/><diagonal/></border>'], format: [] as string[], xf: ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'] };
  private known = new Map<string, number>();
  private add(list: keyof Looks['lists'], x: string) { const l = this.lists[list], k = list + x; let i = this.known.get(k) ?? l.indexOf(x); if (i < 0) i = l.push(x) - 1; this.known.set(k, i); return i; }
  of(s: Style, date: 0 | 14 | 22 = 0): number {
    const key = JSON.stringify([s, date]), old = this.known.get(key); if (old !== undefined) return old;
    const hex = (c: string) => 'FF' + c.slice(1).toUpperCase();
    const font = s.font || s.size || s.bold || s.italic || s.underline || s.strike || s.ink ? this.add('font', `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}${s.strike ? '<strike/>' : ''}${s.underline ? '<u/>' : ''}<sz val="${s.size ? Math.round(s.size * 7.5) / 10 : 11}"/>${s.ink ? `<color rgb="${hex(s.ink)}"/>` : ''}<name val="${esc(s.font || 'Calibri')}"/><family val="2"/></font>`) : 0;
    const fill = s.fill ? this.add('fill', `<fill><patternFill patternType="solid"><fgColor rgb="${hex(s.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const edge = (n: string, e?: Edge | null) => e ? `<${n} style="${e.width === 'thick' ? 'medium' : e.width}">${e.colour === LINE ? '<color auto="1"/>' : `<color rgb="${hex(e.colour)}"/>`}</${n}>` : `<${n}/>`;
    const border = s.top || s.right || s.bottom || s.left ? this.add('border', `<border>${edge('left', s.left)}${edge('right', s.right)}${edge('top', s.top)}${edge('bottom', s.bottom)}<diagonal/></border>`) : 0;
    const format = s.format ? 164 + this.add('format', esc(s.format)) : date;
    const align = s.align || s.valign && s.valign !== 'middle' || s.wrap ? `<alignment${s.align ? ` horizontal="${s.align === 'centre' ? 'center' : s.align}"` : ''} vertical="${s.valign === 'top' ? 'top' : s.valign === 'bottom' ? 'bottom' : 'center'}"${s.wrap ? ' wrapText="1"' : ''}/>` : '';
    const i = this.add('xf', `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${align ? ` applyAlignment="1">${align}</xf>` : '/>'}`);
    this.known.set(key, i); return i;
  }
  xml() {
    const { font, fill, border, format, xf } = this.lists, list = (n: string, l: string[]) => `<${n} count="${l.length}">${l.join('')}</${n}>`;
    return `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${format.length ? list('numFmts', format.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${f}"/>`)) : ''}${list('fonts', font)}${list('fills', fill)}${list('borders', border)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', xf)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}
