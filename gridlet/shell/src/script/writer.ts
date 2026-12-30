import type { Op, Script } from '../c1';
import { Builder } from './builder';
import { dialogsIn } from './dialog-text';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { box, button, cross } from './parts';
import type { Needs, Wrong } from './player';
import { css } from './writer-look';
import { words } from './writer-words';

interface Mistake { line: number; sentence: string }
const LINE = 26, TOP = 10; // px, as in look.ts
const clicks = (source: string) => [...source.matchAll(/^[ \t]*on[ \t]+click[ \t]+of[ \t]+\[([^\]\n]+)\]/gim)].map(m => m[1]!.trim());
/** What a script is called in the list: its first button, else its first event or function. */
function nameOf(source: string) {
  const [click] = clicks(source), m = /^[ \t]*(on|to)[ \t]+([^#\n]+)/im.exec(source);
  return click ?? (!m ? words.unnamed : m[1]!.toLowerCase() === 'on' ? `On ${m[2]!.trim()}` : words.functionNamed(m[2]!.split('(')[0]!.trim()));
}
/** What runs when something happens, for the handler around line `at`, else the first. */
function handlerAt(source: string, at: number) {
  let found = '';
  source.split('\n').forEach((l, i) => { const m = /^\s*on\s+([^#]+)/i.exec(l); if (m && (!found || i < at)) found = m[1]!.trim(); });
  return found;
}

/** A small script editor, in a file of its own (gridlet-writer.js), fetched when it is first opened. Saving is an operation like any other, so Ctrl+Z on the sheet takes it back. */
export class Writer {
  private dialog: HTMLDialogElement;
  private nav = make('nav', '', { 'aria-label': words.list });
  private area = make('textarea', '', { 'aria-label': words.text, part: 'field', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off' });
  private side = make('div', 'side', { 'aria-hidden': 'true' });
  private oops = make('div', 'oops', { id: 'oops', role: 'status' });
  private say = make('span', 'say', { role: 'status' });
  private more = button('quiet', words.next, () => this.nextMistake());
  private place = button('quiet', '', () => { void this.addButton(); });
  private shape = button('quiet', words.changeDialog, () => { void this.reshape(); });
  private builder: Builder;
  private list: Script[] = [];
  private labels: string[] = [];
  private id = '';
  /** The text as the book has it, and null for a script it doesn't have yet. */
  private kept: string | null = null;
  private mistakes: Mistake[] = [];
  /** A text that couldn't be saved. Leaving a second time gives it up, or nobody could get out. */
  private lost: string | null = null;

  constructor(private g: Grid, private needs: Needs, private play: (script: string, handler: string, what: string) => void) {
    try { const s = new CSSStyleSheet(); s.replaceSync(css); g.root.adoptedStyleSheets.push(s); } catch { g.root.append(make('style', '', {}, css)); }
    this.dialog = box(g.app, 'write', () => { void this.close(); });
    this.dialog.setAttribute('aria-labelledby', 'scripts');
    this.dialog.append(
      make('header', '', {}, make('h2', '', { id: 'scripts' }, words.scripts), cross(words.closeEditor, () => { void this.close(); })), this.nav,
      make('div', 'code', {}, this.side, this.area, this.oops),
      make('div', 'foot', {}, this.say, this.more, this.place, this.shape, button('quiet', words.remove, () => { void this.remove(); }), button('key plain', words.save, () => { void this.check(); }), button('key', words.run, () => { void this.run(); })));
    this.builder = new Builder(g, needs, play, (script, message) => { this.id = script; void this.open(message ? { script, handler: '', message } : undefined); });
    this.area.addEventListener('scroll', () => this.follow());
    this.area.addEventListener('input', () => { this.mistakes = []; this.say.textContent = ''; this.draw(); });
    for (const e of ['keyup', 'click']) this.area.addEventListener(e, () => this.point());
    this.area.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void this.run(); }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        // The next line starts where this one does, and two further in after a line that opens something.
        const { value, selectionStart: at } = this.area, line = value.slice(value.lastIndexOf('\n', at - 1) + 1, at);
        const deeper = /^\s*(on|to|repeat|try|otherwise)\b/i.test(line) || /^\s*if\b.*\bthen\s*$/i.test(line);
        e.preventDefault();
        document.execCommand('insertText', false, '\n' + /^\s*/.exec(line)![0] + (deeper ? '  ' : ''));
      }
    });
  }

  /** `wrong` is what a run came back with: opens the script that it was in, at the line. */
  async open(wrong?: Wrong) {
    if (!await this.read()) return;
    const label = wrong && /^click of \[(.*)\]$/.exec(wrong.handler)?.[1]?.toLowerCase();
    const at = wrong && (this.list.find(s => s.id === wrong.script) ?? this.list.find(s => clicks(s.source).some(c => c.toLowerCase() === label)));
    this.take(at ?? this.list.find(s => s.id === this.id) ?? this.list[0]);
    if (!this.dialog.open) this.dialog.showModal();
    this.area.focus();
    if (at) this.judge(wrong!.message); else this.toLine(1);
  }
  /** Puts a new dialog together. */
  build() { return this.builder.begin(); }
  /** Changes the dialog that the caret is in, or else the nearest above, by filling in. */
  private async reshape() {
    if (!await this.check()) return;
    const source = this.area.value, all = dialogsIn(source), at = all.findLast(l => l < this.line()) ?? all[0]!;
    this.dialog.close();
    if (await this.builder.change({ id: this.id, source }, at)) return;
    this.dialog.showModal(); this.toLine(at + 1); this.area.focus(); this.say.textContent = words.onlyHere;
  }
  private async read() {
    const got = await this.needs.scripts().catch(() => null);
    if (got) { this.list = got.scripts; this.labels = got.buttons; }
    return !!got;
  }
  private take(s?: Script) {
    this.id = s?.id ?? 'x' + Array.from(crypto.getRandomValues(new Uint32Array(2)), n => n.toString(36)).join('');
    this.kept = s ? s.source : null;
    this.area.value = s?.source ?? words.starter;
    this.area.scrollTop = this.area.scrollLeft = 0;
    this.mistakes = []; this.say.textContent = '';
    this.draw();
  }
  private draw() {
    const { value } = this.area, tabs = this.list.map(s => ({ id: s.id, name: nameOf(s.id === this.id ? value : s.source) }));
    if (!this.list.some(s => s.id === this.id)) tabs.push({ id: this.id, name: nameOf(value) });
    this.nav.replaceChildren(...tabs.map(t => button('', t.name, () => { void this.turn(t.id); }, t.id === this.id ? { 'aria-current': 'true' } : {})), button('add', '+ ' + words.add, () => { void this.turn(''); }));
    const bad = new Set(this.mistakes.map(m => m.line));
    this.side.replaceChildren(...value.split('\n').map((_, i) => make('span', bad.has(i + 1) ? 'bad' : '', {}, String(i + 1))));
    const missing = this.missing();
    this.place.hidden = !missing; this.place.textContent = missing ? words.addButton(missing) : '';
    this.shape.hidden = !dialogsIn(value).length;
    this.more.hidden = this.mistakes.length < 2;
    this.point();
    this.follow();
  }
  /** A button this script is for, that no sheet has. */
  private missing() { const has = new Set(this.labels.map(l => l.toLowerCase())); return clicks(this.area.value).find(l => !has.has(l.toLowerCase())); }
  private follow() {
    this.side.style.transform = `translateY(${-this.area.scrollTop}px)`;
    const m = this.mistakes.find(m => m.line === this.line());
    if (!m) return;
    // Under its line, or above it at the foot of the box.
    const y = TOP + m.line * LINE - this.area.scrollTop + 2, h = this.oops.offsetHeight;
    this.oops.style.transform = `translateY(${y + h > this.area.clientHeight ? y - LINE - h - 4 : y}px)`;
  }
  private line() { return this.area.value.slice(0, this.area.selectionStart).split('\n').length; }
  private toLine(n: number) {
    const lines = this.area.value.split('\n'), at = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
    this.area.setSelectionRange(at, at);
    const y = TOP + (n - 1) * LINE;
    if (y < this.area.scrollTop || y + 4 * LINE > this.area.scrollTop + this.area.clientHeight) this.area.scrollTop = Math.max(0, y - 3 * LINE);
    this.point();
  }
  /** The mistake of the line the caret is on, in words. */
  private point() {
    const m = this.mistakes.find(m => m.line === this.line()), text = m ? words.line(m.line, m.sentence) : '';
    if (this.oops.textContent !== text) this.oops.textContent = text;
    this.oops.hidden = !m;
    if (m) { this.area.setAttribute('aria-invalid', 'true'); this.area.setAttribute('aria-describedby', 'oops'); this.follow(); } else { this.area.removeAttribute('aria-invalid'); this.area.removeAttribute('aria-describedby'); }
  }
  private nextMistake() { const now = this.line(); this.toLine((this.mistakes.find(m => m.line > now) ?? this.mistakes[0]!).line); this.area.focus(); }
  private judge(message: string) {
    this.mistakes = message.split('\n').flatMap(l => { const m = /^Line (\d+)[^:]*: (.*)/.exec(l); return m ? [{ line: +m[1]!, sentence: m[2]! }] : []; });
    this.say.textContent = this.mistakes.length ? words.mistakes(this.mistakes.length) : message;
    this.draw();
    if (this.mistakes[0]) this.toLine(this.mistakes[0].line);
    this.area.focus();
  }

  // ---- doing

  private async apply(label: string, op: Op): Promise<boolean> {
    const r = await this.g.apply(label, [op]);
    if (r?.say !== 'refused') return true;
    this.say.textContent = r.message;
    return false;
  }
  private async save(): Promise<boolean> {
    const source = this.area.value;
    if (source === this.kept) return true;
    // A new script that nobody has touched isn't worth keeping.
    if (!await this.apply(words.labels.save, { op: 'script', id: this.id, source })) return false;
    this.kept = source;
    const known = this.list.find(s => s.id === this.id);
    if (known) known.source = source; else this.list.push({ id: this.id, source });
    this.draw();
    return true;
  }
  /** Saves, and says what is wrong with it. */
  private async check(): Promise<boolean> {
    if (!await this.save()) return false;
    const r = await this.needs.ask({ ask: 'run', script: this.id, handler: '' });
    if (r.say === 'refused') { this.judge(r.message); return false; }
    this.mistakes = [];
    this.draw();
    this.say.textContent = words.noMistakes;
    return true;
  }
  private async run() {
    if (!await this.check()) return;
    const handler = handlerAt(this.area.value, this.line());
    if (!handler) { this.say.textContent = words.nothingToRun; return; }
    this.dialog.close(); // so that the sheet can be seen
    this.play(this.id, handler, /^click of \[(.*)\]$/i.exec(handler)?.[1] ?? '');
  }
  private async turn(id: string) {
    if (id === this.id || !await this.leave()) return;
    this.take(this.list.find(s => s.id === id));
    this.area.focus(); this.toLine(1);
  }
  private async leave() {
    const { value } = this.area;
    if ((this.kept === null && value === words.starter) || value === this.lost || await this.save()) { this.lost = null; return true; }
    this.lost = value;
    this.say.textContent += ' ' + words.leaveAnyway;
    return false;
  }
  private async close() { if (await this.leave()) this.dialog.close(); }
  private async remove() {
    if (this.kept !== null && !await this.apply(words.labels.remove, { op: 'script', id: this.id, source: null })) return;
    this.list = this.list.filter(s => s.id !== this.id);
    this.dialog.close();
    if (this.kept !== null) this.g.notes.show(words.removed, { label: words.undo, run: () => { void this.g.send({ ask: 'undo' }); } });
  }
  private async addButton() {
    const label = this.missing();
    if (!label || !await this.save()) return;
    const id = 'b' + crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36);
    if (!await this.apply(words.labels.button, { op: 'button', sheet: this.needs.sheet(), id, label })) return;
    this.labels.push(label);
    this.draw();
    this.say.textContent = words.buttonAdded(label);
    this.area.focus();
  }
}
