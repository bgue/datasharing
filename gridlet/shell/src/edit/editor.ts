import { cellName, type Pos } from '../grid/address';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { words } from '../grid/words';
import { type Pointing, turnDollars } from './formula';

interface Open {
  at: Pos;
  via: 'cell' | 'line';
  /** Begun by typing over the cell. Arrow keys then finish and move on, as in Excel; after F2 they move the caret. */
  typed: boolean;
  /** The text it had, or `undefined` while the core is still being asked. */
  was: string | undefined;
  /** Letters of that text already rubbed out while waiting for it. */
  eaten: number;
}
/** The old text with what was typed since, before it came. */
const joined = (was: string, open: Open, typed: string) => was.slice(0, Math.max(0, was.length - open.eaten)) + typed;

/**
 * One text box that always has focus and lies over the active cell, see-through until something is typed.
 * That is what lets Japanese, Chinese and Korean input start straight from a cell (spikes/canvas-a11y.mjs).
 */
export class Editor {
  readonly box = make('textarea', 'ed idle', { 'aria-label': words.editor, 'aria-controls': 'grid', 'aria-describedby': 'leave', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', rows: '1', enterkeyhint: 'enter', part: 'field' });
  open: Open | null = null;
  pointing: Pointing | null = null;
  private composing = false;
  private switching = false;
  private ruler = document.createElement('canvas').getContext('2d')!;
  private cell = { x: 0, y: 0, w: 0, h: 0 };
  private named = '';

  constructor(private g: Grid) {
    const { box } = this, fx = g.line.input;
    this.quiet(true);
    // `beforeinput` comes before the letter, so the cell is in view and the box can be seen by the time it lands.
    box.addEventListener('beforeinput', e => { if (box.readOnly) return e.preventDefault(); if (!this.open) this.begin(); });
    for (const input of [box, fx]) {
      input.addEventListener('compositionstart', () => { this.composing = true; if (!this.open) input === box ? this.begin() : this.start('line'); });
      input.addEventListener('keydown', e => { const o = this.open; if ((e as KeyboardEvent).key === 'Backspace' && o && !o.typed && o.was === undefined && !input.value) o.eaten++; });
      input.addEventListener('compositionend', () => { this.composing = false; });
      input.addEventListener('blur', e => {
        const to = (e as FocusEvent).relatedTarget;
        // Losing focus finishes the edit, except when the whole window loses it.
        if (this.open && !this.switching && to !== box && to !== fx && document.hasFocus()) this.commit();
      });
    }
    box.addEventListener('input', () => { this.pointing = null; g.outline(null); g.line.content(box.value); this.fit(); });
    fx.addEventListener('focus', () => { if (this.open) this.open.via = 'line'; else this.start('line'); this.fit(); });
    fx.addEventListener('input', () => { this.pointing = null; g.outline(null); box.value = fx.value; this.fit(); });
    box.addEventListener('focus', () => { if (this.open) { this.open.via = 'cell'; this.fit(); } });
  }

  get input() { return this.open?.via === 'line' ? this.g.line.input : this.box; }
  get inCell() { return this.open?.via === 'cell'; }

  focus() {
    if (this.g.root.activeElement !== this.box) return this.box.focus({ preventScroll: true });
    // Chromium gives focus back when a window closes, but not always the caret, and then letters go nowhere.
    if (!this.open) this.box.setSelectionRange(0, 0);
  }
  /** Names the active cell for screen readers. While typing, the box speaks for itself. */
  name(id: string) { if (this.named !== id) { this.named = id; if (!this.open) this.box.setAttribute('aria-activedescendant', id); } }
  /** On touch screens the keyboard must stay away until someone edits. */
  private quiet(on: boolean) { this.box.inputMode = on && matchMedia('(pointer: coarse)').matches ? 'none' : 'text'; }

  private begin() {
    const { g } = this;
    this.open = { at: g.sel.active, via: 'cell', typed: true, was: g.source, eaten: 0 };
    this.opened();
  }
  private opened() {
    const { g } = this;
    this.box.classList.toggle('idle', !this.inCell);
    this.box.removeAttribute('aria-activedescendant');
    this.box.setAttribute('aria-label', words.editing(cellName(this.open!.at)));
    const style = getComputedStyle(this.box); this.ruler.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    g.notes.leave(); g.notes.noProblem(); g.line.sum(null);
    g.reveal(this.open!.at); g.render();
  }
  /** Opens the active cell for editing what it holds, or `text` if given. */
  start(via: Open['via'], text?: string) {
    if (this.open) return; if (this.box.readOnly) this.g.tellShut();
    const { g } = this, now = text ?? g.source, open: Open = this.open = { at: g.sel.active, via, typed: false, was: g.source, eaten: 0 };
    if (via === 'cell') {
      this.switching = true; this.quiet(false);
      if (g.root.activeElement === this.box && matchMedia('(pointer: coarse)').matches) this.box.blur(); // or the keyboard won't come up
      this.focus(); this.switching = false;
    }
    this.box.value = now ?? ''; g.line.content(now ?? '');
    if (via === 'cell') this.box.setSelectionRange(this.box.value.length, this.box.value.length);
    this.opened();
    if (open.was === undefined) this.load(open).then(was => {
      if (this.open !== open || text !== undefined) return;
      // Whatever was typed while waiting belongs after the text that was there.
      const v = joined(was, open, this.box.value); this.box.value = v; g.line.content(v);
      this.input.setSelectionRange(v.length, v.length); this.fit();
    });
  }
  private async load(open: Open) {
    const { sheet } = this.g.scene.layout;
    return open.was = await this.g.port.source({ sheet, ...open.at });
  }

  /** Ends the input method's word, so that it lands in this cell and not the next. */
  private finishWord() {
    if (!this.composing) return;
    this.switching = true;
    const { input } = this; input.blur(); input.focus({ preventScroll: true });
    this.switching = false; this.composing = false;
  }
  private close() {
    this.open = null; this.pointing = null; this.box.value = '';
    this.box.className = 'ed idle'; this.quiet(true);
    this.box.setAttribute('aria-label', words.editor);
    if (this.named) this.box.setAttribute('aria-activedescendant', this.named);
    this.g.outline(null);
  }
  /** Takes an edit along to the active cell, when typing began before a jump had landed. */
  carry() { if (this.open) { this.open.at = this.g.sel.active; this.open.was = undefined; this.box.setAttribute('aria-label', words.editing(cellName(this.open.at))); } }

  /** Finishes the edit. `everywhere` fills the whole selection. Always leaves the editor closed. */
  commit(everywhere = false): boolean {
    if (!this.open) return true;
    this.finishWord();
    const { g, open } = this; if (!open) return true;
    const text = this.input.value;
    this.close();
    const send = (text: string) => everywhere ? g.typeEverywhere(open.at, text) : g.type(open.at, text);
    if (!open.typed && open.was === undefined) { if (text || open.eaten) this.load(open).then(was => send(joined(was, open, text))); } // Enter came before the old text did
    else if (text !== open.was || everywhere) send(text);
    g.source = text === open.was ? text : undefined;
    g.line.content(text); g.look();
    return true;
  }
  cancel() {
    if (!this.open) return;
    const { g } = this;
    this.finishWord(); this.close();
    g.line.content(g.source ?? ''); g.look(g.sel.active); g.announce(words.cancelled);
    this.focus();
  }

  /** Puts a reference at the caret, in place of the last one if nothing was typed since. */
  insert(word: string, from: Pos, to = from) {
    const { input } = this, v = input.value, at = this.pointing?.at ?? input.selectionStart, end = this.pointing?.end ?? input.selectionEnd;
    input.value = v.slice(0, at) + word + v.slice(end);
    this.pointing = { at, end: at + word.length, from, to };
    this.wrote(this.pointing.end);
  }
  dollars() { const t = turnDollars(this.input.value, this.input.selectionStart); if (t) { this.input.value = t.text; this.pointing = null; this.wrote(t.caret); } }
  newLine() {
    const { input } = this, at = input.selectionStart, v = input.value;
    input.value = v.slice(0, at) + '\n' + v.slice(input.selectionEnd); this.pointing = null; this.wrote(at + 1);
  }
  private wrote(caret: number) {
    const { input } = this, other = input === this.box ? this.g.line.input : this.box;
    other.value = input.value; input.setSelectionRange(caret, caret); this.fit();
  }

  place(cell: { x: number; y: number; w: number; h: number }) { this.cell = cell; this.fit(); }
  /** Lies exactly over the cell, and grows to the right and then down when the text needs it. */
  private fit() {
    const { box, cell: c, g } = this, st = box.style;
    let { w, h } = c;
    if (this.open) {
      box.classList.toggle('idle', !this.inCell);
      const lines = box.value.split('\n'), need = Math.max(...lines.map(l => this.ruler.measureText(l).width)) + 24;
      const room = Math.max(c.w, g.box.scrollLeft + g.box.clientWidth - c.x - 8), wraps = need > room;
      w = Math.max(c.w, Math.min(room, need));
      const count = wraps ? lines.reduce((n, l) => n + Math.ceil((this.ruler.measureText(l).width + 1) / (room - 20)) , 0) + 1 : lines.length;
      h = Math.max(c.h, Math.min(Math.max(c.h, g.box.clientHeight * .6), (count * 22 + 10) * g.times));
      box.classList.toggle('wraps', wraps);
    }
    st.transform = `translate(${c.x}px,${c.y}px)`; st.width = w + 'px'; st.height = h + 'px';
    st.paddingBlock = h > c.h ? '5px' : Math.max(0, (c.h - 22 * g.times) / 2) + 'px';
  }
}
