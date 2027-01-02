import type { Op, Style } from '../c1';
import { type Pos, rectName, rectOf, toRange, toRef } from '../grid/address';
import type { Grid } from '../grid/grid';
import { COLS, KIND, ROWS } from '../grid/port';
import { words } from '../grid/words';
import { wantsCell } from './formula';

type Step = -1 | 0 | 1;
const ARROWS: Record<string, [Step, Step]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** Every key the grid and the editor know (SPEC 3.2 and 3.3). */
export class Keys {
  private leaving = false;      // after Escape, Tab leaves the sheet
  private tabbedFrom = -1;      // the column where a run of Tabs began; Enter goes back to it
  private jumping = false;      // waiting to hear where Ctrl+arrow lands
  private queue: { e: KeyboardEvent; typing: boolean }[] = [];

  constructor(private g: Grid) {
    g.on(g.editor.box, 'keydown', (e: KeyboardEvent) => this.key(e));
    g.on(g.line.input, 'keydown', (e: KeyboardEvent) => this.key(e));
    g.on(g.app, 'keydown', (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k' && g.options.onDo) { e.preventDefault(); g.editor.commit(); g.options.onDo(); }
    });
  }

  private key(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return; // these belong to the input method
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    // Keys that come while a jump is on its way must act where it lands. Letters go straight into the box meanwhile.
    if ((this.jumping || this.queue.length) && (e.key.length > 1 || e.ctrlKey || e.metaKey) && !(this.g.editor.open && e.key === 'Backspace')) { e.preventDefault(); this.queue.push({ e, typing: !!this.g.editor.open }); return; }
    if (this.g.editor.open ? this.editing(e) : this.idle(e)) e.preventDefault();
    if (e.key !== 'Escape') this.leaving = false;
  }

  /** While a cell is being edited. True when the key is used up. */
  private editing(e: KeyboardEvent): boolean {
    const { g } = this, ed = g.editor, open = ed.open!, cmd = e.ctrlKey || e.metaKey, step = ARROWS[e.key];
    if (e.key === 'Enter') {
      if (e.altKey) { ed.newLine(); return true; }
      ed.commit(cmd); g.focus();
      if (!cmd) this.enter(open.at, e.shiftKey);
      return true;
    }
    if (e.key === 'Tab') { ed.commit(); g.focus(); this.tab(open.at, e.shiftKey); return true; }
    if (e.key === 'Escape') { ed.cancel(); return true; }
    if (e.key === 'F4') { ed.dollars(); return true; }
    if (e.key === 'F2') { open.typed = !open.typed; ed.pointing = null; g.outline(null); return true; }
    if (cmd && e.key.toLowerCase() === 'k') return false;
    if (!step || !open.typed || cmd || e.altKey) return false;
    const { input } = ed;
    if (ed.pointing || wantsCell(input.value, input.selectionStart)) {
      const from = ed.pointing ? e.shiftKey ? ed.pointing.to : ed.pointing.to : open.at, to = this.step(from, step[0], step[1]), start = e.shiftKey && ed.pointing ? ed.pointing.from : to;
      ed.insert(rectName(rectOf(start, to)), start, to);
      g.reveal(to); g.render(); g.outline(rectOf(start, to));
      return true;
    }
    if (input.value[0] === '=' || e.shiftKey) return false;
    ed.commit(); g.focus(); g.go(this.step(open.at, step[0], step[1]));
    return true;
  }

  /** While a cell is only selected. */
  private idle(e: KeyboardEvent): boolean {
    const { g } = this, { sel } = g, { shown, layout } = g.scene, k = e.key, cmd = e.ctrlKey || e.metaKey, step = ARROWS[k];
    if (k !== 'Tab' && k !== 'Enter' && (k.length > 1 || cmd)) this.tabbedFrom = -1;
    if (step && !e.altKey) {
      if (cmd) this.jump(step[0], step[1], e.shiftKey); else this.move(step[0], step[1], e.shiftKey);
      return true;
    }
    if (k.length === 1 && !cmd && !e.altKey && k !== ' ') g.tellShut();
    const first = shown.row(0), end = { row: Math.max(0, layout.used.rows - 1), col: Math.max(0, layout.used.cols - 1) };
    const to = (p: Pos) => { if (e.shiftKey) { sel.extend(p, null); g.look(p); } else g.go(p); return true; };
    if (cmd && !e.altKey) switch (k.toLowerCase()) {
      case 'z': g.send({ ask: e.shiftKey ? 'redo' : 'undo' }); return true;
      case 'y': g.send({ ask: 'redo' }); return true;
      case 'b': return this.toggle('bold');
      case 'i': return this.toggle('italic');
      case 'u': return this.toggle('underline');
      case 'd': return this.repeat('down');
      case 'r': return this.repeat('right');
      case ';': { const d = new Date(), two = (n: number) => String(n).padStart(2, '0'); g.type(sel.active, `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`); return true; }
      case 'a': sel.set({ top: 0, left: 0, bottom: ROWS - 1, right: COLS - 1 }, sel.active); g.look(); return true;
      case ' ': sel.extend(sel.end, 'columns'); g.look(); return true;
      case 'home': return to({ row: first, col: 0 });
      case 'end': return to(end);
      default: return false; // copy, cut and paste arrive as events of their own
    }
    if (e.altKey) return false;
    switch (k) {
      case 'Enter': this.enter(sel.active, e.shiftKey); return true;
      case 'Tab': if (this.leaving) return false; this.tab(sel.active, e.shiftKey); return true;
      case 'F2': g.editor.start('cell'); return true;
      case 'F8': if (e.shiftKey) { sel.startAdding(); g.announce(words.adding); } return e.shiftKey;
      case 'Home': return to({ row: (e.shiftKey ? sel.end : sel.active).row, col: 0 });
      case 'PageDown': this.move(g.pageRows, 0, e.shiftKey); return true;
      case 'PageUp': this.move(-g.pageRows, 0, e.shiftKey); return true;
      case ' ': if (!e.shiftKey) return false; sel.extend(sel.end, 'rows'); g.look(); return true;
      case 'Delete': case 'Backspace': this.clear(); return true;
      case 'Escape':
        this.leaving = true;
        if (sel.adding) { sel.stopAdding(); g.announce(words.addingDone); }
        else { if (sel.many) { sel.collapse(); g.look(); } g.announce(words.leaving); }
        return true;
    }
    return false;
  }

  /** The next cell in a direction, among the rows you can see. */
  private step(p: Pos, down: number, right: number): Pos {
    const { scene: { shown }, rows } = this.g, at = this.g.scene.rows, col = Math.max(0, Math.min(COLS - 1, p.col + right));
    return { row: down ? shown.row(Math.max(at.first, Math.min(at.last, shown.place(p.row) + down))) : p.row, col: right ? rows.unfolded(col, Math.sign(right)) : col };
  }
  private move(down: number, right: number, extend: boolean) {
    const { g } = this, { sel } = g;
    if (!extend) return g.go(this.step(sel.active, down, right));
    const p = this.step(sel.end, down, right); sel.extend(p);
    g.look(p, { rows: sel.whole !== 'columns', cols: sel.whole !== 'rows' });
  }
  private enter(at: Pos, up: boolean) {
    const col = this.tabbedFrom >= 0 && !up ? this.tabbedFrom : at.col; this.tabbedFrom = -1;
    this.g.go(this.step({ row: at.row, col }, up ? -1 : 1, 0));
  }
  private tab(at: Pos, back: boolean) { if (this.tabbedFrom < 0) this.tabbedFrom = at.col; this.g.go(this.step(at, 0, back ? -1 : 1)); }

  private jump(down: Step, right: Step, extend: boolean) {
    const { g } = this, { sel } = g, from = extend ? sel.end : sel.active, whole = sel.whole;
    const land = (p: Pos) => {
      if (extend) { sel.extend(p); g.look(p, { rows: whole !== 'columns', cols: whole !== 'rows' }); }
      else { g.go(p); g.editor.carry(); }
    };
    const near = this.near(from, down, right); if (near) return land(near);
    this.jumping = true;
    g.port.edge(toRef(g.scene.layout.sheet, from), down, right).then(p => {
      this.jumping = false; land({ row: p.row, col: right ? g.rows.unfolded(p.col, right) : p.col });
      while (this.queue.length && !this.jumping) {
        const { e, typing } = this.queue.shift()!;
        // Keys from before the typing began still move the cell that the typing is for.
        if (typing && g.editor.open) this.editing(e); else { this.idle(e); g.editor.carry(); }
      }
    });
  }
  /** The same answer without asking, when the view in hand settles it. */
  private near(from: Pos, down: Step, right: Step): Pos | null {
    const filled = (p: Pos) => { const c = this.g.rows.peek(p); return c && c.kind !== KIND.blank; };
    let p = from, next = this.step(p, down, right);
    const same = () => next.row === p.row && next.col === p.col;
    if (same()) return p;
    const here = filled(p), there = filled(next);
    if (here === null || there === null) return null;
    const through = here && there; // run to the end of the block, or else to the next filled cell
    for (;;) {
      p = next; next = this.step(p, down, right);
      if (!through && filled(p)) return p;
      if (same()) return p;
      const f = filled(next); if (f === null) return null;
      if (through && !f) return p;
    }
  }

  private toggle(what: 'bold' | 'italic' | 'underline'): boolean {
    const { g } = this, on = !g.rows.peek(g.sel.active)?.style[what], style: Style = { [what]: on };
    g.apply(words.labels.style, g.ranges().map((at): Op => ({ op: 'style', at, style })));
    return true;
  }
  clear() { const { g } = this; g.apply(words.labels.clear, g.ranges().map((at): Op => ({ op: 'clear', at, what: 'content' }))); }

  /** Ctrl+D and Ctrl+R: an exact copy of the first row or column, shifting references. Not a pattern, unlike `fill`. */
  private repeat(way: 'down' | 'right'): boolean {
    const { g } = this, { sheet, used } = g.scene.layout, r = { ...g.sel.last }, down = way === 'down';
    if (down ? r.top === r.bottom : r.left === r.right) { if (down ? !r.top : !r.left) return true; if (down) r.top--; else r.left--; }
    const lines = down ? [r.left, Math.min(r.right, Math.max(r.left, used.cols - 1))] : [r.top, Math.min(r.bottom, Math.max(r.top, used.rows - 1))];
    (async () => {
      for (let i = lines[0]!; i <= lines[1]!; i++) {
        const from = down ? { row: r.top, col: i } : { row: i, col: r.left };
        const to = down ? { ...r, top: r.top + 1, left: i, right: i } : { ...r, left: r.left + 1, top: i, bottom: i };
        const done = await g.send({ ask: 'type_all', at: [toRange(sheet, to)], from: toRef(sheet, from), text: await g.port.source(toRef(sheet, from)) });
        if (done.say === 'refused') return;
      }
    })();
    return true;
  }
}
