import type { Id, Op, OutlineSheet, Style } from '../c1';
import { letters, toRange } from '../grid/address';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import type { Stage } from '../bridge/view';
import { box, button, cross } from '../script/parts';
import { type Action, actions, area, type Around, elsewhere, fold, grouped, placeOf } from './actions';
import { filterAgain, filterWindow, showAll, Strip } from './filter';
import { files } from './files';
import { css } from './look';
import { type Sheets, Tabs } from './tabs';
import { words } from './words';

const FEW = 6; // besides cut, copy and paste
/** Pale backgrounds with dark text on them, and text that can be read on light and dark paper. */
const FILLS = { yellow: '#fff0a3', green: '#cdeccb', blue: '#cfe4ff', pink: '#ffd6e2', grey: '#e2e2de' }, INKS = { red: '#c8372d', green: '#2e8540', blue: '#2f74d0', purple: '#8a55c8', grey: '#7a7a74' };
const DARK = '#161615';
const FORMATS = [[words.plain, null], ['1,234', '#,##0'], ['1.00', '0.00'], ['$1.00', '$#,##0.00'], ['€1.00', '€#,##0.00'], ['£1.00', '£#,##0.00'], ['%', '0%']] as const;

/** The small menu at a cell, the list of everything behind Do…, and the two small windows that they open. */
export class Menu {
  private pop: HTMLDialogElement;
  private list: HTMLDialogElement;
  private dress: HTMLDialogElement;
  private ask: HTMLDialogElement;
  private around: Around;
  private tabs: Tabs;
  private strip: Strip;
  private sheets: Sheets = { all: [], now: '' };
  constructor(private g: Grid, around: Omit<Around, 'style' | 'search' | 'name' | 'nameCell' | 'filter' | 'sheets' | 'others' | 'files'>, private more: { search?: Stage['search']; starters: Stage['starters']; add: Stage['addStarter']; files?: Stage['files']; forms?: Around['forms']; region(): string; turn(id: Id): Promise<void> }) {
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    this.around = { ...around, style: () => this.style(), name: (col, was) => this.name(col, was), nameCell: (at, was) => { const many = at.top < at.bottom || at.left < at.right; this.naming(words.nameAsk(many ? 'these cells' : 'this cell'), was, to => ({ op: 'name', target: { target: 'range', name: was, ...(was ? {} : { at: toRange(g.scene.layout.sheet, at) }) }, to }), words.labels.name, many ? words.cellsHint : words.cellHint); },
      filter: (s, col, id) => { void filterWindow(g, this.ask, more.region(), s, col, id); }, sheets: () => [...this.tabs.actions(), ...more.starters ? [{ label: words.starters, run: () => more.starters!().then(m => m.startersWindow(g, this.ask, more.add!), e => g.notes.show((e as Error).message)) }] : []], files: () => more.files ? files(g, this.ask, more.files, () => this.sheets.all.find(s => s.id === this.sheets.now)!.name) : [], ...(more.forms ? { forms: more.forms } : {}),
      others: () => this.sheets.all.filter(s => s.id !== this.sheets.now).map(s => ({ label: words.turnTo(s.name), run: () => more.turn(s.id) })) };
    const look = (s: OutlineSheet) => { void more.search!().then(m => m.searchWindow(g, this.ask, more.region(), s, async text => { const r = await g.port.ask({ ask: 'find_by', sheet: s.id, src: text === null ? null : { text, dialect: 'patter' } }); return r.say === 'refused' ? r.message : ''; }), e => g.notes.show((e as Error).message)); };
    if (more.search) this.around.search = look;
    this.tabs = new Tabs(g, { turn: more.turn, menu: (x, y, list) => { g.focus(); this.drop(x, y, list); }, ask: (...a) => this.naming(...a) });
    const now = async (f: (g: Grid, s: OutlineSheet) => unknown) => { g.editor.commit(); f(g, (await around.outline()).sheet); };
    this.strip = new Strip(g, () => { void now(showAll); }, () => { void now(filterAgain); }, more.search && (() => { void now((_, s) => look(s)); }));
    const at = (cls: string, label: string) => { const d = box(g.app, cls, () => d.close()); d.setAttribute('aria-label', label); return outside(d); };
    this.pop = at('pop', words.menu); this.list = at('find', words.all); this.dress = at('dress', words.styleTitle); this.ask = at('', words.nameHint);
  }
  /** What has become of the sheets and the rows. */
  learn(sheets: Sheets, seen: number, rows: number, searched: boolean) { this.sheets = sheets; this.tabs.show(sheets); this.strip.show(seen, rows, searched); }
  /** Folds columns away beside the sheet, or opens them. */
  fold(on: boolean) { if (!this.g.fixed) void fold(this.g, on); }
  /** Saves a copy to a file, where that is switched on. */
  copy() { void this.around.files().find(a => a.label === words.saveCopy)?.run(); }
  private do(from: HTMLDialogElement, a: Action) { from.close(); this.g.focus(); void a.run(); }
  /** One of the two lists. Asking the core takes a moment, and by then something else may be open. */
  private async all() {
    this.g.focus(); // closing a window gives focus back to where it was
    const all = await actions(this.g, this.around).catch(() => null); return this.g.root.querySelector('dialog[open]') ? null : all;
  }

  async near(x: number, y: number) {
    const all = await this.all(); if (!all) return;
    const place = placeOf(this.g), few = all.filter(a => a.near?.includes(place)).slice(0, FEW + 3);
    this.drop(x, y, [...few, { label: words.more, run: () => this.everything() }], [words.cut, words.copy, words.paste].flatMap(l => all.filter(a => a.label === l)));
  }
  private drop(x: number, y: number, list: Action[], clips: Action[] = []) {
    const item = (a: Action) => button('', a.label, () => this.do(this.pop, a), { role: 'menuitem' });
    const menu = make('div', '', { role: 'menu', tabindex: '-1', 'aria-label': words.menu }, ...(clips.length ? [make('div', 'clip', { role: 'none' }, ...clips.map(item))] : []), ...list.map(item));
    const items = [...menu.querySelectorAll('button')];
    menu.addEventListener('keydown', e => {
      const i = items.indexOf(e.target as HTMLButtonElement), by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      const to = by ? items[i < 0 ? by > 0 ? 0 : items.length - 1 : (i + by + items.length) % items.length] : e.key === 'Home' ? items[0] : e.key === 'End' ? items.at(-1) : undefined;
      if (to) { e.preventDefault(); to.focus(); } else if (e.key === 'Tab') { e.preventDefault(); this.pop.close(); }
    });
    const { pop } = this, { style } = pop;
    pop.replaceChildren(menu); style.left = style.top = '0'; pop.showModal();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'; style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
    menu.focus();
  }

  async everything() {
    const all = await this.all(); if (!all) return;
    const { g, list } = this, field = make('input', '', { type: 'search', part: 'field', 'aria-label': words.find, placeholder: words.find, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }), acts = make('div', 'acts', { tabindex: '-1' });
    let first: Action | undefined;
    const draw = () => {
      const typed = field.value.toLowerCase().split(/\s+/).filter(Boolean), [go, seek] = ((e: Action[]) => e.length > 1 ? e : [undefined, e[0]])(elsewhere(g, field.value));
      const show = [...go ? [go] : [], ...all.filter(a => typed.every(w => a.label.toLowerCase().includes(w))), ...seek ? [seek] : []];
      first = typed.length ? show[0] : undefined;
      const item = (a: Action) => { const b = button(a === first ? 'first' : '', a.label, () => this.do(list, a)); if (a.key) b.append(make('kbd', '', {}, a.key)); return b; };
      acts.replaceChildren(...typed.length ? show.map(item) : grouped(all, g).flatMap(([title, l]) => [...title ? [make('h3', '', {}, title)] : [], ...l.map(item)]));
      acts.scrollTop = 0;
    };
    field.addEventListener('input', draw);
    const move = (e: KeyboardEvent) => {
      const items = [field, ...acts.querySelectorAll('button')], by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (by) { e.preventDefault(); items[(items.indexOf(e.target as HTMLInputElement) + by + items.length) % items.length]!.focus(); }
      else if (e.key === 'Enter' && e.target === field && !e.isComposing) { e.preventDefault(); if (first) this.do(list, first); }
    };
    const head = make('header', '', {}, field, cross(words.close, () => list.close()));
    head.addEventListener('keydown', move); acts.addEventListener('keydown', move);
    draw(); list.replaceChildren(head, acts); list.showModal();
    // On touch screens the keyboard would cover half the list, so it waits until the box is tapped.
    (matchMedia('(pointer: coarse)').matches ? acts : field).focus();
  }

  /** Every press shows at once on the sheet behind. */
  private style() {
    const { g, dress } = this;
    let now: Style = { ...g.rows.peek(g.sel.active)?.style };
    const put = (style: Style) => { now = { ...now, ...style }; draw(); void g.apply(words.labels.style, g.ranges().map((at): Op => ({ op: 'style', at, style }))); };
    const body = make('div', 'opts'), pressed: [HTMLElement, () => boolean][] = [];
    const draw = () => { for (const [b, on] of pressed) b.setAttribute('aria-pressed', String(on())); };
    const one = (label: string, on: () => boolean, style: () => Style, colour = '', text = colour ? '' : label) => {
      const b = button(colour === 'none' ? 'none' : '', text, () => put(style()), { 'aria-label': label, title: label });
      if (colour && colour !== 'none') b.style.background = colour;
      pressed.push([b, on]); return b;
    };
    const line = (label: string, ...all: HTMLElement[]) => { body.append(make('span', '', { 'aria-hidden': 'true' }, label), make('div', '', { role: 'group', 'aria-label': label }, ...all)); };
    const flag = (label: string, k: 'bold' | 'italic' | 'underline') => { const b = one(label, () => !!now[k], () => ({ [k]: now[k] ? null : true }), '', label[0]!); b.style[k === 'bold' ? 'fontWeight' : k === 'italic' ? 'fontStyle' : 'textDecoration'] = k === 'bold' ? '700' : k; return b; };
    line(words.letters, flag(words.bold, 'bold'), flag(words.italic, 'italic'), flag(words.underline, 'underline'));
    line(words.place, ...([[words.alignLeft, 'left'], [words.alignCentre, 'centre'], [words.alignRight, 'right']] as const).map(([l, align]) => one(l, () => now.align === align, () => ({ align: now.align === align ? null : align }))));
    const colours = words.colours;
    // On a pale background the text must be dark, also where the paper is dark.
    line(words.fill, one(words.noColour, () => !now.fill, () => ({ fill: null, ...(now.ink === DARK ? { ink: null } : {}) }), 'none'), ...Object.entries(FILLS).map(([n, c]) => one(colours[n as keyof typeof colours], () => now.fill === c, () => ({ fill: c, ...(now.ink ? {} : { ink: DARK }) }), c)));
    line(words.ink, one(words.noColour, () => !now.ink || now.ink === DARK, () => ({ ink: now.fill ? DARK : null }), 'none'), ...Object.entries(INKS).map(([n, c]) => one(colours[n as keyof typeof colours], () => now.ink === c, () => ({ ink: c }), c)));
    line(words.numbers, ...FORMATS.map(([l, format]) => one(l, () => (now.format ?? null) === format, () => ({ format }))));
    draw();
    const title = make('h2', '', {}, `${words.styleTitle}: ${area(g)}`);
    dress.replaceChildren(make('div', 'ask', {}, make('header', '', {}, title, cross(words.close, () => dress.close())), body,
      make('div', 'foot', {}, button('quiet', words.reset, () => { void g.apply(words.labels.style, g.ranges().map((at): Op => ({ op: 'clear', at, what: 'style' }))); now = {}; draw(); }), button('key', words.ok, () => { dress.close(); g.focus(); }))));
    dress.showModal();
  }

  private name(col: number, was: string) {
    void (async () => {
      const { sheet, id } = await this.around.outline(), column = await id(col);
      this.naming(words.nameAsk(was || words.column(letters(col))), was, to => ({ op: 'name', target: { target: 'column', sheet: sheet.id, column }, to }), words.labels.name, words.nameHint);
    })();
  }
  private naming(title: string, was: string, op: (to: string) => Op, label: string, hint = '') {
    const { g, ask } = this, field = make('input', '', { type: 'text', part: 'field', 'aria-labelledby': 'naming', autocomplete: 'off', enterkeyhint: 'done' }), wrong = make('p', 'wrong', { role: 'alert', id: 'misnamed' });
    field.value = was; wrong.hidden = true;
    const close = () => { ask.close(); g.focus(); };
    const form = make('form', 'ask', { novalidate: '' }, make('header', '', {}, make('h2', '', { id: 'naming' }, title), cross(words.close, close)), field, ...(hint ? [make('p', 'hint', {}, hint)] : []), wrong,
      make('div', 'foot', {}, make('button', 'key', { type: 'submit', part: 'button' }, words.ok)));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const to = field.value.trim(); if (!to || to === was) return close();
      // Asked directly, so that a refusal is said here and not behind the window.
      const r = await g.attempt(label, [op(to)]);
      if (r.say === 'done') return close();
      wrong.textContent = r.message; wrong.hidden = false; field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', 'misnamed'); field.select(); field.focus();
    });
    ask.replaceChildren(form); ask.setAttribute('aria-label', title); ask.showModal(); field.focus(); field.select();
  }
}
/** A press outside closes it. The finger that opened it with a long press is still down, and lifting it mustn't press anything. */
function outside(d: HTMLDialogElement) {
  let pressed: EventTarget | null = null;
  d.addEventListener('pointerdown', e => { pressed = e.target; });
  d.addEventListener('close', () => { pressed = null; });
  d.addEventListener('click', e => {
    const byHand = e.detail > 0, own = pressed; pressed = null;
    if (byHand && !own) { e.preventDefault(); e.stopPropagation(); } else if (own === d && e.target === d) d.close();
  }, { capture: true });
  d.addEventListener('contextmenu', e => { if (d.classList.contains('pop')) e.preventDefault(); });
  return d;
}
