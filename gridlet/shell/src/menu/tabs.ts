import type { Id, Op } from '../c1';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { button } from '../script/parts';
import type { Action } from './actions';
import { words } from './words';

export interface Sheets { all: { id: Id; name: string }[]; now: Id }
export interface TabNeeds { turn(id: Id): Promise<void>; menu(x: number, y: number, list: Action[]): void; ask(title: string, was: string, op: (to: string) => Op, label: string): void }

/** The sheets along the bottom, seen only when there are two or more. The tab in front opens its own menu. */
export class Tabs {
  readonly el = make('div', 'tabs');
  private list = make('div', 'tablist', { role: 'tablist', 'aria-label': words.sheets });
  private sheets: Sheets = { all: [], now: '' };
  private drawn = '';
  constructor(private g: Grid, private needs: TabNeeds) {
    this.el.hidden = true;
    this.el.append(this.list, button('tab plus', '+', () => { void this.add(); }, { 'aria-label': words.addSheet, title: words.addSheet }));
    g.app.insertBefore(this.el, g.middle.nextSibling);
    this.list.addEventListener('keydown', e => {
      const { all, now } = this.sheets, i = all.findIndex(s => s.id === now), by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (by) { e.preventDefault(); void needs.turn(all[(i + by + all.length) % all.length]!.id).then(() => this.front()?.focus()); }
    });
    this.list.addEventListener('contextmenu', e => {
      const id = (e.target as Element).closest('[data-id]')?.getAttribute('data-id'); if (!id) return;
      e.preventDefault(); void (async () => { if (id !== this.sheets.now) await needs.turn(id); this.menu(); })();
    });
  }
  private front() { return this.list.querySelector<HTMLElement>('[aria-selected=true]'); }
  show(sheets: Sheets) {
    this.sheets = sheets;
    const text = JSON.stringify(sheets); if (text === this.drawn) return;
    this.drawn = text; this.el.hidden = sheets.all.length < 2;
    const had = this.list.contains(this.g.root.activeElement);
    this.list.replaceChildren(...sheets.all.map(s => {
      const on = s.id === sheets.now;
      return button('tab', s.name, () => { if (s.id === this.sheets.now) this.menu(); else void this.needs.turn(s.id).then(() => this.g.focus()); },
        { role: 'tab', 'data-id': s.id, 'aria-selected': String(on), tabindex: on ? '0' : '-1', ...(on ? { 'aria-haspopup': 'menu' } : {}) });
    }));
    this.front()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (had) this.front()?.focus();
  }
  private menu() {
    const b = this.front(); if (!b || this.g.editor.box.readOnly) return;
    const r = b.getBoundingClientRect(); this.needs.menu(r.left, r.top - 8, this.actions());
  }
  async add() {
    const { all, now } = this.sheets, taken = new Set(all.map(s => s.name.toLowerCase()));
    let n = all.length + 1; while (taken.has(words.sheetNumber(n).toLowerCase())) n++;
    const id = 'n' + crypto.getRandomValues(new Uint32Array(2)).join('');
    const r = await this.g.apply(words.labels.addSheet, [{ op: 'sheet', do: 'add', id, name: words.sheetNumber(n), to: all.findIndex(s => s.id === now) + 1 }]);
    if (r?.say === 'done') { await this.needs.turn(id); this.g.focus(); }
  }
  actions(): Action[] {
    const { all, now } = this.sheets, at = all.findIndex(s => s.id === now), it = all[at]; if (!it) return [];
    const move = (to: number) => () => this.g.apply(words.labels.moveSheet, [{ op: 'sheet', do: 'reorder', id: it.id, to }]);
    const out: Action[] = [{ label: words.addSheet, run: () => this.add() }, { label: words.renameSheet(it.name), run: () => this.needs.ask(words.sheetAsk, it.name, to => ({ op: 'name', target: { target: 'sheet', sheet: it.id }, to }), words.labels.nameSheet) }];
    if (at > 0) out.push({ label: words.sheetLeft, run: move(at - 1) });
    if (at < all.length - 1) out.push({ label: words.sheetRight, run: move(at + 1) });
    if (all.length > 1) out.push({ label: words.removeSheet(it.name), run: async () => {
      await this.needs.turn(all[at ? at - 1 : 1]!.id); // first, so that the message outlives the turn
      if ((await this.g.apply(words.labels.removeSheet, [{ op: 'sheet', do: 'remove', id: it.id }]))?.say === 'done') this.g.notes.show(words.sheetGone(it.name), { label: words.undo, run: () => { void this.g.send({ ask: 'undo' }); } });
    } });
    return out;
  }
}
