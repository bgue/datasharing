/** The file `gridlet-beside.js`: some columns of the selected row, as text beside the sheet. Fetched for sheets that have such columns. */
import { readTabs } from '../edit/clipboard';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { button } from '../script/parts';
import { css } from './look';
import { words } from './words';

interface Part { col: number; name: string; text: string; kind: string; formula: boolean; source: string }
interface Row { row: number; title: string; parts: Part[]; at: number; of: number; may: boolean }
const LEAST = 420; // px of grid that must be left beside the panel, or it goes below

export class Beside {
  readonly el = make('section', 'beside', { part: 'beside', tabindex: '-1', 'aria-label': words.about });
  private pull = button('pull', '', () => this.open(!this.el.classList.contains('open')), { 'aria-expanded': 'false' });
  private body = make('div', 'about');
  private where = make('span');
  private before = button('quiet', words.before, () => this.step(-1)); private after = button('quiet', words.after, () => this.step(1));
  private foot = make('footer', '', {}, this.before, this.where, this.after);
  private shown: Row | null = null;
  private drawn = '';
  /** The text that is being changed. `save` gives whether it may be left. */
  private editing: { col: number; row: number; save(): Promise<boolean> } | null = null;
  private busy = false; private again = false; private sheet = '';
  private ends: (() => void)[] = [];

  constructor(private g: Grid) {
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    this.el.append(this.pull, this.body, this.foot); this.el.hidden = true; g.middle.append(this.el);
    let frame = 0; const sizes = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => this.fit()); }); sizes.observe(g.middle);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'F6' || e.ctrlKey || e.altKey || e.metaKey || this.el.hidden) return;
      e.preventDefault(); if (this.el.contains(g.root.activeElement)) g.focus(); else { g.editor.commit(); this.open(true); this.el.focus(); }
    };
    g.app.addEventListener('keydown', key);
    this.el.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); this.open(false); g.focus(); } });
    this.ends.push(() => { sizes.disconnect(); cancelAnimationFrame(frame); g.app.removeEventListener('keydown', key); });
    this.fit();
  }
  destroy() { for (const f of this.ends) f(); this.el.remove(); }

  /** Beside the grid if there is room for both, or else a bar below it. */
  private fit() {
    const { g, el } = this, room = g.middle.clientWidth; if (!room) return;
    const wide = Math.max(280, Math.min(420, 20 * parseFloat(getComputedStyle(el).fontSize))), low = room - wide < LEAST;
    g.middle.classList.toggle('low', low && !el.hidden); el.style.width = low ? '' : wide + 'px';
  }
  private open(on: boolean) { this.el.classList.toggle('open', on); this.pull.setAttribute('aria-expanded', String(on)); if (on) requestAnimationFrame(() => this.g.reveal(this.g.sel.active)); }

  /** Something may be different: the row, the sheet, or what is in it. One question at a time. */
  async update(): Promise<void> {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try { do { this.again = false; await this.look(); } while (this.again); } finally { this.busy = false; }
  }
  private async look() {
    const { g } = this, { layout, shown } = g.scene, { sheet } = layout, { row } = g.sel.active, beside = layout.columns.filter(c => c.beside);
    if (this.editing) {
      if (this.editing.row === row && this.sheet === sheet) return;
      if (!await this.editing.save()) return; // what is wrong with it is said there
      this.editing = null;
    }
    const was = this.el.hidden; this.el.hidden = !beside.length; if (was !== this.el.hidden) this.fit();
    if (!beside.length) { this.drawn = ''; return; }
    let first = 0; while (beside.some(c => c.col === first)) first++;
    const at = (col: number) => ({ sheet, row, col }), one = (col: number) => ({ ...at(col), rows: 1, cols: 1 });
    const text = async (col: number) => readTabs(await g.port.textOf(one(col)))[0]?.[0] ?? '';
    const kind = async (col: number) => { const r = await g.port.ask({ ask: 'read', at: one(col) }); return r.say === 'done' ? r.values?.[0]?.[0]?.t ?? 'blank' : 'blank'; };
    try {
      const [title, parts] = await Promise.all([text(first), Promise.all(beside.map(async c => {
        const [words, is, source] = await Promise.all([text(c.col), kind(c.col), g.port.source(at(c.col))]);
        return { col: c.col, name: c.name ?? '', text: words, kind: is, formula: source[0] === '=' && is !== 'text' || source[0] === '=' && source !== words, source };
      }))]);
      const top = shown.place(layout.headings ?? 0), of = shown.place(layout.used.rows) - top;
      this.sheet = sheet; this.draw({ row, title, parts, at: shown.place(row) - top, of, may: !g.editor.box.readOnly });
    } catch { /* the sheet is going, or the worker has just been started again: the next news brings another look */ }
  }

  private draw(r: Row) {
    const now = this.sheet + JSON.stringify(r); if (now === this.drawn) return; this.drawn = now;
    const same = this.shown?.row === r.row, held = (this.g.root.activeElement as HTMLElement | null)?.dataset.col; this.shown = r;
    const name = r.title || words.row(r.row + 1), full = r.parts.filter(p => p.text || p.kind === 'problem'), empty = r.parts.filter(p => !full.includes(p) && !p.formula);
    this.pull.replaceChildren(make('span', '', {}, words.aboutRow(name))); this.el.setAttribute('aria-label', words.aboutRow(name));
    const part = (p: Part) => {
      const label = p.name || words.column(p.col), head = make('h4', '', {}, label), text = make('p'), bad = p.kind === 'problem';
      if (bad) { text.className = 'bad'; text.textContent = this.g.rows.peek({ row: r.row, col: p.col })?.text || words.problem; } else if (p.kind === 'text') text.append(...linked(p.text)); else text.textContent = p.text;
      if (!r.may || p.formula) return [head, text];
      head.append(button('quiet', words.change, () => this.change(p, r.row, text), { 'aria-label': words.changeIt(label), 'data-col': String(p.col) })); return [head, text];
    };
    const inside = r.at >= 0 && r.at < r.of;
    this.body.replaceChildren(make('h3', '', {}, name), ...full.flatMap(part),
      ...!full.length ? [make('p', 'none-yet', {}, words.nothing)] : [],
      ...r.may && inside && empty.length ? [make('div', 'add', {}, ...empty.map(p => { const label = p.name || words.column(p.col), b: HTMLElement = button('quiet', words.add(label), () => { const text = make('p'), head = make('h4', '', {}, label); b.parentElement!.before(head, text); b.remove(); this.change(p, r.row, text); }, { 'data-col': String(p.col) }); return b; }))] : []);
    this.where.textContent = inside ? words.of(r.at + 1, r.of) : '';
    this.before.setAttribute('aria-disabled', String(r.at <= 0)); this.after.setAttribute('aria-disabled', String(r.at >= r.of - 1));
    if (!same) this.body.scrollTop = 0; else if (held) this.body.querySelector<HTMLElement>(`[data-col="${held}"]`)?.focus();
  }

  /** To the row before or after, among those that are shown, in the grid too. */
  private step(by: 1 | -1) {
    const { g, shown: r } = this, { shown, layout } = g.scene; if (!r) return;
    const place = Math.max(shown.place(layout.headings ?? 0), Math.min(shown.place(layout.used.rows) - 1, shown.place(r.row) + by)); if (place < 0) return;
    g.go({ row: shown.row(place), col: g.sel.active.col });
  }

  private change(p: Part, row: number, text: HTMLElement) {
    if (this.editing) { void this.editing.save().then(ok => { if (ok) { this.editing = null; this.drawn = ''; void this.update(); } }); return; }
    const { g } = this, at = { sheet: this.sheet, row, col: p.col }, label = p.name || words.column(p.col);
    const box = make('textarea', '', { part: 'field', 'aria-label': label, rows: '4' }), wrong = make('p', 'bad', { role: 'alert' }); box.value = p.source; wrong.hidden = true;
    const over = () => { this.editing = null; this.drawn = ''; void this.update().then(() => this.body.querySelector<HTMLElement>(`[data-col="${p.col}"]`)?.focus()); };
    const save = async () => {
      if (box.value === p.source) return true;
      const r = await g.port.ask({ ask: 'type', at, text: box.value }); if (r.say === 'done') { p.source = box.value; return true; }
      wrong.textContent = r.message; wrong.hidden = false; box.setAttribute('aria-invalid', 'true'); this.open(true); box.focus(); return false;
    };
    const finish = async () => { if (await save()) over(); };
    box.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); over(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void finish(); } });
    text.replaceWith(make('div', 'edit', {}, box, wrong, make('div', '', {}, button('key', words.save, () => { void finish(); }), button('quiet', words.cancel, over))));
    this.editing = { col: p.col, row, save }; box.focus(); box.setSelectionRange(box.value.length, box.value.length);
  }
}

const LINK = /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]}']|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w.,/-])(?:\+|\(?\d)[\d ()./-]{5,}\d(?![\w/-]|[.,]\d)/g, DATE = /^\d{1,4}([-./ ])\d{1,2}\1\d{1,4}$/;
/** The text, with web and mail addresses and phone numbers to tap. Everything else stays letters, whatever it looks like. */
export function linked(text: string): (string | HTMLElement)[] {
  const out: (string | HTMLElement)[] = []; let from = 0;
  for (const m of text.matchAll(LINK)) {
    const t = m[0], digits = t.replace(/\D/g, '').length, web = t.startsWith('http'), mail = !web && t.includes('@');
    // Seven digits with something between them, and not a date: most likely a phone.
    if (!web && !mail && (DATE.test(t) || digits < 7 || digits > 15 || !/[+()-]|^0/.test(t))) continue;
    if (web && !URL.canParse(t)) continue;
    out.push(text.slice(from, m.index), make('a', '', web ? { href: t, target: '_blank', rel: 'noopener noreferrer' } : { href: mail ? 'mailto:' + t : 'tel:' + t.replace(/[^\d+]/g, '') }, t)); from = m.index + t.length;
  }
  out.push(text.slice(from)); return out.filter(x => x !== '');
}
