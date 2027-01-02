import type { Op } from '../c1';
import { type Rect, toRange, toRef } from '../grid/address';
import type { Grid } from '../grid/grid';
import { COLS, ROWS } from '../grid/port';
import { words } from '../grid/words';

/** Tab-separated text as spreadsheets write it: a cell holding a tab, a line break or a quote is quoted. */
export function readTabs(text: string): string[][] {
  const rows: string[][] = [[]];
  const part = /("(?:[^"]|"")*"(?=[\t\r\n]|$)|[^\t\r\n]*)(\t|\r\n|\r|\n|$)/y;
  while (part.lastIndex < text.length) {
    const m = part.exec(text)!, v = m[1]!;
    rows.at(-1)!.push(v.length > 1 && v[0] === '"' && v.endsWith('"') ? v.slice(1, -1).replace(/""/g, '"') : v);
    if (m[2] === '\t') { if (part.lastIndex === text.length) rows.at(-1)!.push(''); }
    else if (m[2] && part.lastIndex < text.length) rows.push([]);
  }
  return rows;
}
const same = (a: string, b: string) => a.replace(/\r\n?/g, '\n').trimEnd() === b.replace(/\r\n?/g, '\n').trimEnd();

/** The same from a menu, where the browser gives no clipboard event. */
export interface Clip { copy(cut: boolean): Promise<void>; paste(): Promise<void> }

export function copyPaste(g: Grid): Clip {
  /** What was copied here last. If the clipboard still holds the same text, pasting copies the cells and not just the text. */
  let mine: { from: Rect; text: string; cut: boolean; /** The browser refused, so only we have it. */ only?: boolean } | null = null;

  const copy = async (e: ClipboardEvent, cut: boolean) => {
    if (g.editor.open) return;
    e.preventDefault();
    if (!g.sel.single) return g.notes.show(words.oneArea);
    const { shown, layout } = g.scene, from = g.sel.last;
    // The browser wants the text now, and the core is a message away. So take it from the view if it is all there.
    const rows: string[] = [], bottom = Math.min(from.bottom, layout.used.rows - 1), right = Math.min(from.right, Math.max(from.left, layout.used.cols - 1));
    // Beyond what has been looked at there may be more to copy, so then the core is asked.
    let whole = !(layout.used.more && from.right > right && !g.rows.peek({ row: from.top, col: from.right }));
    for (let row = from.top; whole && row <= bottom; row++) {
      if (shown.isHidden(row)) continue;
      const cells: string[] = [];
      for (let col = from.left; col <= right; col++) { const c = g.rows.peek({ row, col }); if (!c) { whole = false; break; } cells.push(/[\t\r\n"]/.test(c.text) ? `"${c.text.replace(/"/g, '""')}"` : c.text); }
      rows.push(cells.join('\t'));
    }
    const kept = mine = { from, text: rows.join('\n'), cut };
    if (whole) e.clipboardData!.setData('text/plain', mine.text);
    else try {
      const text = g.port.textOf(toRange(layout.sheet, from));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => { kept.text = t; return new Blob([t], { type: 'text/plain' }); }) })]);
    } catch { mine = null; return g.notes.show(words.copyFailed); }
    g.announce(words.copied(g.sel.count(shown)) + (cut ? ' ' + words.cutReady : ''));
  };
  let heard = false;
  g.on(g.editor.box, 'copy', (e: ClipboardEvent) => { heard = true; copy(e, false); });
  g.on(g.editor.box, 'cut', (e: ClipboardEvent) => { heard = true; copy(e, true); });
  // Safari thinks there is nothing to copy, as no letters are selected. Saying no to this tells it that there is.
  for (const what of ['beforecopy', 'beforecut']) g.on(g.editor.box, what, (e: Event) => { if (!g.editor.open) e.preventDefault(); });
  // And where nothing may be typed, it can leave out the event altogether.
  g.on(g.editor.box, 'keydown', (e: KeyboardEvent) => {
    if (!g.editor.box.readOnly || g.editor.open || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'c') return;
    heard = false; setTimeout(() => { if (!heard) void clip.copy(false); });
  });
  g.on(g.editor.box, 'paste', async (e: ClipboardEvent) => {
    if (g.editor.open) return;
    e.preventDefault();
    await paste(e.clipboardData?.getData('text/plain') ?? '');
  });
  const paste = async (text: string) => {
    const { layout: { sheet } } = g.scene, { sel } = g;
    const at = { row: sel.last.top, col: sel.last.left }, to = toRef(sheet, at);
    const land = (rows: number, cols: number) => { if (rows > 1 || cols > 1) { sel.set({ top: at.row, left: at.col, bottom: Math.min(ROWS, at.row + rows) - 1, right: Math.min(COLS, at.col + cols) - 1 }); g.look(); }
      for (let c = at.col; c < at.col + cols && cols < 1000; c++) if (g.rows.folded(c)) return g.notes.show(words.pastedBeside);
    };
    const fits = (rows: number, cols: number) => sel.inside({ row: at.row + rows - 1, col: at.col + cols - 1 }) || !g.scene.layout.part || (g.notes.show(words.noRoom), false);
    if (mine && same(mine.text, text)) {
      const { from, cut } = mine, one = from.top === from.bottom && from.left === from.right;
      const r = toRange(sheet, from), size = [from.bottom - from.top + 1, from.right - from.left + 1] as const; if (!fits(...size)) return;
      if (cut) { mine = null; const op: Op = { op: 'move', from: r, to }; if ((await g.apply(words.labels.move, [op]))?.say === 'done') land(...size); }
      else if (one && sel.many) g.send({ ask: 'type_all', at: g.ranges(), from: toRef(sheet, { row: from.top, col: from.left }), text: await g.port.source(toRef(sheet, { row: from.top, col: from.left })) });
      else if ((await g.send({ ask: 'copy', from: r, to, what: 'all' })).say === 'done') land(...size);
      return;
    }
    if (!text) return;
    const cells = readTabs(text);
    if (cells.length === 1 && cells[0]!.length === 1) { if (sel.many) g.typeEverywhere(at, cells[0]![0]!); else g.type(at, cells[0]![0]!); return; }
    const wide = Math.max(...cells.map(c => c.length)); if (!fits(cells.length, wide)) return;
    const r = await g.port.paste(to, cells);
    if (r.say === 'refused') g.notes.show(r.message); else land(cells.length, wide);
  };

  const clip: Clip = {
    async copy(cut) {
      if (!g.sel.single) return g.notes.show(words.oneArea);
      const from = g.sel.last, kept: NonNullable<typeof mine> = mine = { from, text: '', cut }, n = g.sel.count(g.scene.shown);
      const text = g.port.textOf(toRange(g.scene.layout.sheet, from));
      // Safari wants this in the same breath as the press, so the text follows as a promise.
      const given = (async () => navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })]))().catch(() => { kept.only = true; });
      try { kept.text = await text; } catch { mine = null; return g.notes.show(words.copyFailed); }
      await given;
      g.notes.show(words.copied(n) + (cut ? ' ' + words.cutReady : ''));
    },
    async paste() {
      if (mine?.only) return paste(mine.text);
      let text: string;
      try { text = await navigator.clipboard.readText(); } catch { if (!mine) return g.notes.show(words.pasteFailed); text = mine.text; }
      return paste(text);
    },
  };
  return clip;
}
