import type { Id, RowId, Value } from '../c1';
import type { Grid } from '../grid/grid';
import { Still } from '../edit/still';
import { make } from '../grid/rows';
import { button, cross } from '../script/parts';
import type { Field, FormOptions, Kit } from './index';
import { fromIso, iso } from './index';
import type { Entry } from './outbox';
import { words } from './words';

type Input = HTMLInputElement | HTMLSelectElement;
interface Shown extends Field { box: HTMLElement; input: Input | null; /** What the input last held of the sheet's. */ was: string; out: HTMLOutputElement; wrong: HTMLElement; touched: boolean; said: string; date: boolean; text: boolean }

/** One row of a sheet, a field for each column. What is typed goes into the sheet's own cells, so rules and formulas work as they do there. */
export class Form {
  private el = make('section', 'form', { role: 'dialog', part: 'form', 'aria-labelledby': 'form-title' });
  private body = make('div', 'fields');
  private head = make('h2', '', { id: 'form-title', tabindex: '-1' });
  private where = make('span', 'where');
  private state = make('p', 'state', { role: 'status' });
  private foot = make('div', 'foot');
  private back: HTMLButtonElement;
  private on: HTMLButtonElement;
  private fields: Shown[] = [];
  private row = 0;
  private id: RowId = -1;
  private first = 0;
  private rows = 0;
  private region = 'en-US';
  private entry: Entry | null = null;
  /** Submit was pressed on this row, so everything that is wrong is marked. */
  private tried = false;
  private edited = false;
  private note = '';
  private busy = false;
  private work: Promise<unknown> = Promise.resolve();
  private asked = false;
  private gone = false;
  private still = new Still(this.el);

  constructor(private kit: Kit, private g: Grid, private sheet: Id, private options: FormOptions, private closed: () => void) {
    const form = make('form', '', { novalidate: '' });
    this.back = button('x go', '‹', () => { void this.go(this.row - 1); }, { 'aria-label': words.before, title: words.before }); this.on = button('x go', '›', () => { void this.go(this.row + 1); }, { 'aria-label': words.after, title: words.after });
    this.back.hidden = this.on.hidden = this.where.hidden = !!options.one;
    form.append(make('header', '', {}, this.head, this.back, this.where, this.on, ...options.only ? [] : [cross(words.close, () => { void this.leave(); })]), this.body, this.foot);
    form.addEventListener('submit', e => { e.preventDefault(); void this.submit(); });
    this.el.append(form);
    this.el.addEventListener('keydown', e => {
      e.stopPropagation(); if (e.isComposing) return;
      if (e.key === 'Escape' && !options.only) { e.preventDefault(); void this.leave(); }
      // Enter goes on to the next field, and submits from the last.
      const from = this.fields.findIndex(f => f.input === e.target);
      if (e.key === 'Enter' && from >= 0) { e.preventDefault(); void this.enter(from); }
    });
    g.editor.commit(); g.notes.hide(); g.app.inert = true; g.root.append(this.el);
  }
  close() { if (this.gone) return; this.gone = true; this.g.app.inert = false; this.el.remove(); this.closed(); }
  private async enter(from: number) {
    // The answer may be what brings up the next question.
    if (this.kit.host.questions) { this.save(); await this.work; if (this.gone) return; }
    const next = this.fields.slice(from + 1).find(f => f.input && !f.input.hidden && !f.box.hidden)?.input;
    if (next) next.focus(); else if (this.options.service) void this.submit(); else this.foot.querySelector<HTMLElement>('.key')?.click();
  }
  private async leave() { this.save(); await this.work; this.close(); this.g.go({ row: this.row, col: 0 }); this.g.focus(); }

  /** Shows a row; null is a new one under the last. */
  async go(row: number | null) {
    // Until the other row is there, nothing may be typed: it would go into this one.
    this.save(); this.body.inert = true; await this.work;
    const { outline, sheet, fields } = await this.kit.fields(this.sheet); if (this.gone) return;
    this.first = sheet.headings; this.rows = Math.max(0, sheet.dataRows - sheet.headings); this.region = outline.region;
    this.row = row === null ? sheet.headings + this.rows : Math.max(this.first, Math.min(row, this.first + this.rows));
    this.head.textContent = this.options.title ?? sheet.name; this.el.setAttribute('aria-label', this.head.textContent);
    // What the first row holds says what its keyboard should be.
    if (this.kit.host.questions) await Promise.all(fields.map(async f => {
      for (const c of f.checks) if (c.check === 'question') { f.ask = c.text; f.help = c.help; } else if (c.check === 'from') f.from = await this.kit.choices(outline, c);
    }));
    const width = Math.max(1, ...fields.map(f => f.col + 1)), like = this.rows ? (await this.kit.host.ask({ ask: 'read', at: { sheet: this.sheet, row: this.first, col: 0, rows: 1, cols: width } })).values![0]! : [];
    this.fields = fields.map(f => this.field(f, like[f.col])); this.body.replaceChildren(...this.fields.map(f => f.box));
    this.tried = this.edited = false; this.note = ''; this.entry = null; this.id = -1;
    await this.read(); if (this.gone) return;
    this.body.inert = false; this.el.scrollTop = 0;
    // On touch screens the keyboard would cover the form before it has been seen.
    const input = this.fields.find(f => f.input)?.input; if (input && !matchMedia('(pointer: coarse)').matches) input.focus(); else this.head.focus();
  }
  private field(f: Field, like?: Value): Shown {
    const id = `f${f.col}`, needed = f.checks.some(c => c.check === 'needed' && !c.when), list = f.from ?? f.checks.find(c => c.check === 'list')?.values, date = f.checks.some(c => c.check === 'date') || !list && like?.t === 'date', number = f.checks.some(c => c.check === 'number') || like?.t === 'number';
    const input: Input | null = f.fixed || f.given ? null : list ? make('select', '', {}, make('option', '', { value: '' }, words.choose), ...list.map(v => make('option', '', { value: v }, v)))
      : make('input', '', { type: date ? 'date' : 'text', autocomplete: 'off', enterkeyhint: 'next', ...(number && !date ? { inputmode: 'decimal' } : {}) });
    const out = make('output', '', { 'aria-labelledby': id + 'l' }), wrong = make('p', 'wrong', { id: id + 'w' }), help = f.help ? [make('p', 'hint', { id: id + 'h' }, f.help)] : []; wrong.hidden = true; out.hidden = !!input;
    const label = make(input ? 'label' : 'span', 'label', { id: id + 'l' }, f.ask ?? f.label), box = make('div', 'field', {}, label, ...help, ...input ? [input] : [], out, wrong);
    const shown: Shown = { ...f, box, input, was: '', out, wrong, touched: false, said: '', date, text: f.checks.some(c => c.check === 'pattern') };
    if (input) {
      input.id = id; label.setAttribute('for', id); input.setAttribute('aria-describedby', (f.help ? id + 'h ' : '') + id + 'w'); input.setAttribute('part', 'field'); if (needed) input.setAttribute('aria-required', 'true');
      input.addEventListener('input', () => { this.mark(shown, ''); }); input.addEventListener('change', () => this.save(shown));
    }
    return shown;
  }
  private mark(f: Shown, text: string) { f.wrong.textContent = text; f.wrong.hidden = !text; if (text) f.input?.setAttribute('aria-invalid', 'true'); else f.input?.removeAttribute('aria-invalid'); }

  /** Sends to the sheet whatever was typed since. `last`: the newest, which may decide whether the others can still change. */
  private save(last?: Shown) {
    const at = (f: Shown) => ({ sheet: this.sheet, row: this.row, col: f.col });
    for (const f of last ? [...this.fields.filter(f => f !== last), last] : this.fields) {
      const text = f.input?.value; if (text === undefined || text === f.was) continue;
      f.was = text; f.touched = true; this.edited = true; f.said = ''; this.note = '';
      const day = f.date && text ? fromIso(text) : NaN;
      // At once, because the grid may be about to close.
      this.run(async () => {
        const r = { ...at(f), rows: 1, cols: 1 };
        // A code such as 0123 must stay as it is typed.
        if (f.date && text && !Number.isNaN(day)) await this.kit.host.change(f.label, async () => [{ op: 'set', at: r, cells: [[{ t: 'date', v: day }]] }], 'user');
        else if (f.text && text.trim()) await this.kit.host.change(f.label, async () => [{ op: 'set', at: r, cells: [[{ t: 'text', v: text }]] }], 'user');
        else await this.kit.host.ask({ ask: 'type', at: at(f), text });
      });
      this.refresh();
    }
  }
  private failed = (e: unknown) => { this.note = (e as Error).message; if (!this.gone) this.draw(); };
  private run(f: () => Promise<unknown>) { this.work = Promise.all([this.work, f().catch(this.failed)]); }
  /** Reads the row again, once, after whatever is on its way. */
  refresh() { if (this.asked || this.gone) return; this.asked = true; this.work = this.work.then(async () => { this.asked = false; if (!this.gone) await this.read(); }).catch(this.failed); }
  /** The grid is about to close. */
  finish() { this.save(); }
  private async read() {
    const { host } = this.kit, width = Math.max(1, ...this.fields.map(f => f.col + 1)), at = { sheet: this.sheet, row: this.row, col: 0, rows: 1, cols: width }, here = this.fields, row = this.row;
    const [{ failed, rows, asked = [] }, { values }, ...texts] = await Promise.all([host.ask({ ask: 'check', at }), host.ask({ ask: 'read', at }), ...here.map(f => host.ask({ ask: 'source', at: { sheet: this.sheet, row, col: f.col } }))]);
    const is = (f: Field) => asked.find(a => a.col === f.col)?.is;
    const shown = await Promise.all(here.map((f, i) => !f.input || is(f) === 'fixed' || texts[i]!.text![0] === '=' ? host.ask({ ask: 'text_of', at: { ...at, col: f.col, cols: 1 } }).then(r => r.text ?? '') : null));
    if (this.gone || this.fields !== here || this.row !== row || this.still.busy(() => this.refresh())) return;
    const id = rows![0]!.from; if (this.id !== id) { this.id = id; await this.find(); }
    here.forEach((f, i) => {
      const v = values![0]![f.col]!, text = shown[i], now = is(f); f.out.hidden = text === null; f.box.hidden = now === 'hidden';
      if (f.checks.some(c => c.check === 'needed' && c.when)) f.input?.setAttribute('aria-required', String(now === 'needed'));
      if (text !== null) { f.out.textContent = text!; if (f.input) f.input.hidden = true; else f.box.hidden ||= !text; }
      else if (f.input) {
        f.input.hidden = false;
        const now = f.date ? v.t === 'date' ? iso(v.v).slice(0, 10) : '' : v.t === 'text' ? v.v : texts[i]!.text!, to = f.input;
        if (texts[i]!.text![0] === '\'') f.text = true; // text that would be read as something else
        if (to.value === f.was || !this.edited) { // else more has been typed meanwhile
          if (to instanceof HTMLSelectElement) { const o = [...to.options].find(o => o.value.toLowerCase() === now.toLowerCase()); if (o) f.was = to.value = o.value; else { to.add(new Option(now, now)); f.was = to.value = now; } }
          else { if (to.value !== now) to.value = now; f.was = to.value; }
        }
      }
      const bad = failed!.find(x => x.col === f.col), filled = v.t !== 'blank';
      this.mark(f, bad && (this.tried || f.touched || filled) ? this.kit.say(bad.check, this.region) : f.said);
    });
    this.draw();
  }

  /** The entry this row was last handed in with. */
  private async find() {
    const all = await this.kit.outbox.list(), { home } = this.kit.host, was = this.entry;
    this.entry = all.findLast(e => e.home === home && e.sheet === this.sheet && e.rows.includes(this.id)) ?? null;
    if (this.entry && this.entry.state === 'fix' && (was?.id !== this.entry.id || was.state !== 'fix')) for (const p of this.entry.problems ?? []) {
      if (p.row && p.row !== `r${this.id}`) continue;
      const f = this.fields.find(f => f.label.toLowerCase() === p.field?.toLowerCase()); if (f) { f.said = p.message; this.mark(f, p.message); } else this.note = p.message;
    }
  }
  /** The outbox has news. */
  told() { if (!this.gone) void this.find().then(() => { if (!this.gone) this.draw(); }); }

  private async submit() {
    if (this.busy || !this.options.service) return;
    this.busy = true; this.save(); this.tried = true; this.note = ''; for (const f of this.fields) f.said = ''; this.draw();
    await this.work;
    try {
      const r = await this.kit.submit(this.sheet, this.row, 1, this.entry?.state === 'clash');
      if ('problems' in r) {
        for (const p of r.problems) { const f = this.fields.find(f => f.label === p.field); if (f) this.mark(f, p.message); }
        const marked = this.fields.find(f => !f.wrong.hidden); this.note = marked ? words.fixFirst(r.problems.length) : r.problems[0]!.message; marked?.input?.focus();
      } else { this.edited = false; await this.find(); }
    } catch (e) { this.note = (e as Error).message; }
    this.busy = false; if (this.gone) return;
    const next = !this.note && this.foot; await this.shape(); if (next) this.foot.querySelector<HTMLElement>('.key')?.focus();
  }
  private async shape() { const { sheet } = await this.kit.fields(this.sheet); this.rows = Math.max(0, sheet.dataRows - sheet.headings); this.draw(); }

  // ---- what stands under the fields

  private draw() {
    if (this.still.busy(() => this.refresh())) return;
    const { entry: e, kit: { outbox } } = this, fresh = this.row >= this.first + this.rows && !this.edited;
    this.rows = Math.max(this.rows, this.edited ? this.row - this.first + 1 : 0);
    this.where.textContent = fresh ? words.newRow : words.row(this.row - this.first + 1, this.rows);
    this.back.disabled = this.row <= this.first; this.on.disabled = fresh;
    const extra: HTMLElement[] = []; let text = this.note, bad = !!text, main: HTMLElement;
    const act = (label: string, f: () => unknown) => extra.push(button('quiet', label, () => { void f(); }));
    if (!text && e && !(this.edited && e.state !== 'fix')) {
      const s = words.states;
      if (e.state === 'waiting' || e.state === 'sending') {
        text = outbox.loose(e.id) ? s.loose : outbox.needsSignIn(e.service) ? s.signIn : e.state === 'sending' ? s.sending : outbox.offline ? s.offline : e.tries ? s.later : s.waiting; bad = outbox.loose(e.id);
        if (outbox.needsSignIn(e.service)) act(words.signedIn, () => outbox.send());
        if (e.state === 'waiting' && !e.tries) act(words.takeBack, async () => { this.note = await outbox.remove(e.id) ? s.takenBack : s.tooLate; await this.find(); this.edited = true; this.draw(); });
      } else if (e.state === 'help') { bad = true; text = s.help(explain(e.message)); act(words.retry, () => outbox.retry(e.id)); act(words.drop, async () => { await outbox.remove(e.id); await this.find(); this.edited = true; this.draw(); }); }
      else { text = e.state === 'fix' && e.message ? e.message : s[e.state]; bad = e.state === 'fix' || e.state === 'clash'; }
    }
    if (this.busy) { text = words.saving; bad = false; }
    const go = () => this.options.one && !this.options.only ? button('key', words.done, () => { void this.leave(); }) : button('key', words.another, () => { void this.go(null); }), send = (label: string) => { const b = make('button', 'key', { type: 'submit', part: 'button' }, label); if (this.busy) b.setAttribute('aria-disabled', 'true'); return b; };
    this.foot.querySelector('.two')?.remove();
    if (!this.options.service) main = go();
    else if (e?.state === 'clash') { this.clash(e, extra); main = send(words.keepMine); }
    else if (!e || this.edited || e.state === 'fix') main = send(e && e.state !== 'fix' ? words.submitAgain : words.submit);
    else main = go();
    this.state.textContent = text; this.state.classList.toggle('bad', bad);
    const had = this.foot.contains(this.g.root.activeElement);
    this.foot.replaceChildren(...this.theirs ? [this.theirs] : [], this.state, ...extra, main); this.theirs = null;
    if (had && !this.foot.contains(this.g.root.activeElement)) main.focus();
  }
  private theirs: HTMLElement | null = null;
  /** Both versions, where they differ. */
  private clash(e: Entry, extra: HTMLElement[]) {
    const reply = e.reply?.find(r => r.id === `r${this.id}`) ?? e.reply?.[0]; if (!reply) return;
    const sent = Object.entries((JSON.parse(e.body) as { rows: { id: string; values: Record<string, unknown> }[] }).rows.find(r => r.id === reply.id)?.values ?? {});
    const say = (v: unknown) => v === null || v === undefined || v === '' ? words.nothing : String(v), rows = Object.entries(reply.values).flatMap(([k, v]) => { const mine = sent.find(([n]) => n.toLowerCase() === k.toLowerCase())?.[1]; return mine === v ? [] : [make('tr', '', {}, make('th', '', { scope: 'row' }, k), make('td', '', {}, say(mine)), make('td', '', {}, say(v)))]; });
    if (rows.length) this.theirs = make('table', 'two', {}, make('thead', '', {}, make('tr', '', {}, make('td'), make('th', '', { scope: 'col' }, words.mine), make('th', '', { scope: 'col' }, words.theirs))), make('tbody', '', {}, ...rows));
    extra.push(button('key plain', words.keepTheirs, async () => { if (await this.kit.write(e, words.theirsLabel)) { await this.kit.outbox.remove(e.id); await this.find(); this.edited = false; this.refresh(); } }));
  }
}
export const explain = (m = '') => words.strange[m] ?? (/^\d+$/.test(m) ? words.code(m) : m);
