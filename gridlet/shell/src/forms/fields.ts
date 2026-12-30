// What a form asks for and how values are written, the same for the form and for the small server (../../../server).
import type { Check, Content, OutlineSheet, Request, Value } from '../c1';
import { readTabs } from '../edit/clipboard';
import { letters } from '../grid/address';
import { fromIso, iso, type Json, real } from './plain';
import { sentence, words } from './words';

export interface Field { col: number; label: string; checks: Check[]; /** A rule fills it. */ fixed: boolean; /** The service fills it. */ given?: boolean; /** What entries call it, if not by its label. */ name?: string; /** Questions are on, and this is what people see instead of the name. */ ask?: string; long?: boolean; help?: string; from?: string[] }

export const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30), DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?)?$/;
export function toJson(v: Value): Json | undefined {
  switch (v.t) {
    case 'blank': return null;
    case 'date': return v.v >= 0 && v.v < 2958466 ? iso(v.v) : undefined; // up to the year 9999
    case 'list': return v.v.map(x => toJson(x) ?? null);
    case 'problem': case 'waiting': return undefined;
    default: return v.v;
  }
}
/** The list that a column's values come from. */
export const listOf = (checks: Check[]) => checks.find((c): c is Check & { check: 'list' } => c.check === 'list');
/** Whether a service means this field. */
export const called = (f: Field, name = '') => same(f.label, name) || !!f.name && same(f.name, name);
export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const cell = (f: Field, v: Json, dated = f.checks.some(c => c.check === 'date')): Content => v === null ? { t: 'blank' } : typeof v === 'number' ? { t: 'number', v } : typeof v === 'boolean' ? { t: 'bool', v } : dated && typeof v === 'string' && DATE.test(v) && real(v) ? { t: 'date', v: fromIso(v) } : { t: 'text', v: Array.isArray(v) ? v.join(', ') : String(v) };
/** What to say about a check that fails. */
export function say(c: Check, region: string): string { return sentence(c, n => new Intl.NumberFormat(region, { maximumFractionDigits: 12 }).format(n), d => new Intl.DateTimeFormat(region, { timeZone: 'UTC' }).format(EPOCH + d * DAY)); }
/** A field for each column that has a name or a heading. `given`: those that a service fills. */
export async function fieldsOf(sheet: OutlineSheet, ask: (r: Request) => Promise<{ text?: string }> | { text?: string }, given: string[] = []): Promise<Field[]> {
    const cols = Math.max(sheet.usedCols, ...sheet.columns.filter(c => c.name || c.rule || c.checks).map(c => c.at + 1)), at = { sheet: sheet.id, row: sheet.headings - 1, col: 0, rows: 1, cols };
    const heads = sheet.headings && cols ? readTabs((await ask({ ask: 'text_of', at })).text ?? '')[0] ?? [] : [], all: (Field & { head: boolean })[] = [], used = new Set<string>();
    for (let col = 0; col < cols; col++) {
      const c = sheet.columns.find(c => c.at === col), head = c?.name ?? heads[col]?.trim(), label = head && !used.has(head.toLowerCase()) ? head : words.column(letters(col));
      const told = c?.checks?.find(c => c.check === 'question');
      used.add(label.toLowerCase()); all.push({ col, label, checks: c?.checks ?? [], ...(told?.name ? { name: told.name } : {}), fixed: !!c?.rule, head: !!head });
    }
    // Where some have a heading, the others are notes in the margin.
    const some = all.some(f => f.head);
    return all.filter(f => !some || f.head || f.fixed || f.checks.length).map(({ head, ...f }) => ({ ...f, given: given.some(g => called(f, g)) }));
}
