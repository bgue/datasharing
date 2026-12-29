import type { Value } from '../c1';
import { words } from './words';

const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30);
export const BLANK: Value = { t: 'blank' };
export const FEW = 5; // docs/LANGUAGE.md: beyond this a list

/** As a date field wants it. */
export const iso = (days: number) => new Date(EPOCH + Math.floor(days) * DAY).toISOString().slice(0, 10);
export const days = (iso: string) => (Date.parse(iso) - EPOCH) / DAY;
export const number = (region: string, v: number, groups = true) => new Intl.NumberFormat(region, { useGrouping: groups, maximumFractionDigits: 12 }).format(v);
/** A value in words, for a person. */
export function text(region: string, v: Value): string {
  switch (v.t) {
    case 'number': return number(region, v.v);
    case 'date': return new Intl.DateTimeFormat(region, { timeZone: 'UTC' }).format(EPOCH + v.v * DAY);
    case 'bool': return v.v ? words.yes : words.no;
    case 'text': return v.v;
    default: return '';
  }
}
/** The same to be typed over in a field. */
export const typed = (region: string, v: Value, date: boolean) => date && v.t === 'date' ? iso(v.v) : v.t === 'number' ? number(region, v.v, false) : text(region, v);
