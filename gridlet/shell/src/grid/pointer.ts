import type { Op } from '../c1';
import { columnWord, wantsCell } from '../edit/formula';
import { type Pos, type Rect, rectName, rectOf, toRange } from './address';
import type { Grid } from './grid';
import { COLS, ROWS } from './port';
import { words } from './words';

type Drag =
  | { do: 'select' }
  | { do: 'point'; from: Pos }
  | { do: 'fill'; from: Rect; to: Rect }
  | { do: 'size'; col: number; x: number; px: number; was: number; grip: HTMLElement };
const HOLD = 500; // ms until a finger resting on a cell opens the menu

/** Mouse, pen and touch. Fingers scroll, so on touch only taps, the corner handle and column edges are ours. */
export function pointer(g: Grid) {
  const { sel, scene, box, space, editor } = g;
  let drag: Drag | null = null, last = '', at = { x: 0, y: 0 }, edge = 0, hold = 0, held = false;
  let pressed: HTMLElement | null = null; // while the pointer is captured, later events no longer say what was pressed

  /** The place under a point. `row` or `col` is -1 on a heading or a row number. Points outside give the nearest cell. */
  const under = (x: number, y: number, inside = false): Pos => {
    const b = box.getBoundingClientRect(), dx = x - b.left - box.clientLeft, dy = y - b.top - box.clientTop, { foot, pins } = scene;
    if (!inside && dy > box.clientHeight - foot) return { row: -2, col: -2 };
    const inX = Math.max(scene.side, Math.min(box.clientWidth - 1, dx)), inY = Math.max(scene.head, Math.min(box.clientHeight - foot - 1, dy));
    const from = inX - scene.side, down = inY - scene.head, place = scene.rows.find(down < pins.h ? down : down + box.scrollTop - scene.shift);
    return { row: !inside && dy < scene.head ? -1 : scene.shown.row(place), col: !inside && dx < scene.side ? -1 : scene.cols.find(from < pins.w ? from : from + box.scrollLeft) };
  };
  const firstSeen = () => under(0, 0, true);

  const select = (p: Pos, how: { extend?: boolean; add?: boolean }) => {
    const whole = p.row < 0 ? p.col < 0 ? 'all' : 'columns' : p.col < 0 ? 'rows' : null, see = firstSeen();
    if (whole === 'all') { sel.set({ top: 0, left: 0, bottom: ROWS - 1, right: COLS - 1 }, sel.active); return g.look(); }
    const cell = { row: p.row < 0 ? see.row : p.row, col: p.col < 0 ? see.col : p.col };
    if (how.extend) sel.extend(cell, whole);
    else if (how.add) sel.add(cell, whole);
    else sel.to(cell, whole);
    g.look(whole ? null : cell);
  };

  /** Puts a tapped cell, column or row into the formula being typed. False when it isn't wanted there. */
  const point = (p: Pos, extend = false): boolean => {
    if (!editor.open || p.row === -2) return false;
    const input = editor.input;
    if (!editor.pointing && !wantsCell(input.value, input.selectionStart)) return false;
    if (p.row < 0 && p.col < 0) return true;
    if (p.row < 0) editor.insert(columnWord(g.rows.column(p.col)?.name, p.col), { row: 0, col: p.col });
    else if (p.col < 0) editor.insert(`${p.row + 1}:${p.row + 1}`, { row: p.row, col: 0 });
    else {
      const from = extend && editor.pointing ? editor.pointing.from : p;
      editor.insert(rectName(rectOf(from, p)), from, p);
      g.outline(rectOf(from, p));
      drag = { do: 'point', from };
    }
    return true;
  };

  const start = (d: Drag, e: PointerEvent) => { drag = d; at = { x: e.clientX, y: e.clientY }; box.setPointerCapture?.(e.pointerId); };

  // Focus must stay in the text box, or the next key press goes nowhere.
  g.on(space, 'mousedown', (e: MouseEvent) => { if (e.composedPath()[0] !== editor.box) e.preventDefault(); });
  // Beside a part of a sheet there is nothing. Typing ends there, and the keys go on working.
  g.on(box, 'mousedown', (e: MouseEvent) => { if (e.composedPath()[0] === box && e.offsetX < box.clientWidth && e.offsetY < box.clientHeight) { e.preventDefault(); editor.commit(); } });
  g.on(space, 'pointerdown', (e: PointerEvent) => {
    const target = e.composedPath()[0] as HTMLElement;
    last = e.pointerType; pressed = target; clearTimeout(hold); held = false;
    if (target === editor.box || e.button) return;
    if (target === g.handle) {
      if (!editor.commit()) return;
      const r = sel.last;
      if (e.pointerType === 'mouse') return start({ do: 'fill', from: r, to: r }, e);
      // A finger can't drag over cells, because that scrolls. So the corner selects, and filling is in the menu.
      if (sel.many) { sel.set(r); g.look(); }
      return start({ do: 'select' }, e);
    }
    const p = under(e.clientX, e.clientY);
    if (target.className === 'more' && g.options.onMenu || g.rows.folded(p.col) && p.row !== -2) return; // its click does it
    if (target.className.startsWith('grip')) {
      editor.commit(); target.classList.add('held');
      return start({ do: 'size', col: p.col, x: e.clientX, px: scene.cols.size(p.col), was: scene.cols.size(p.col), grip: target }, e);
    }
    if (e.pointerType !== 'mouse') {
      const { clientX: x, clientY: y } = e;
      hold = window.setTimeout(() => { held = true; menu(x, y); }, HOLD);
      return;
    }
    if (p.row === -2) return;
    if (point(p, e.shiftKey)) { if (drag) start(drag, e); return; }
    editor.commit();
    const plus = e.ctrlKey || e.metaKey;
    if (plus && !e.shiftKey || sel.adding && !e.shiftKey) { select(p, { add: true }); } else select(p, { extend: e.shiftKey });
    g.focus();
    if (p.row >= 0 || p.col >= 0) start({ do: 'select' }, e); // from the corner there is nothing more to select
  });
  // Taps, and the clicks that screen readers make.
  g.on(space, 'click', (e: PointerEvent) => {
    clearTimeout(hold);
    const target = e.composedPath()[0] as HTMLElement, mouse = last === 'mouse';
    last = '';
    if (target.className === 'more' && !held && g.options.onMenu) { const b = target.getBoundingClientRect(); return menu(b.left + b.width / 2, b.top + b.height / 2); }
    if (!held && !drag && target.closest('.folded')) { editor.commit(); g.options.onUnfold?.(); return; }
    if (mouse || held || drag || target === editor.box || target === g.handle || target.className.startsWith('grip')) return;
    let p = under(e.clientX, e.clientY);
    if (!e.clientX && !e.clientY) { // made by a screen reader: go by the element
      const row = target.closest('.row'), col = Number(target.closest('[aria-colindex]')?.getAttribute('aria-colindex') ?? 1) - 2;
      p = { row: row ? Number(row.getAttribute('aria-rowindex')) - 2 : -1, col };
    }
    if (p.row === -2) return;
    if (point(p)) { drag = null; return; }
    const same = !sel.many && p.row === sel.active.row && p.col === sel.active.col;
    editor.commit();
    if (sel.adding) return select(p, { add: true });
    if (same) return editor.start('cell');
    select(p, {});
    g.focus();
  });
  g.on(box, 'pointerdown', () => { pressed = null; }, { capture: true });
  g.on(box, 'dblclick', (e: MouseEvent) => {
    const p = under(e.clientX, e.clientY);
    if (!pressed || pressed === editor.box || pressed === g.handle) return;
    if (pressed.className.startsWith('grip')) { const px = g.rows.fitting(p.col); if (px) resize(p.col, px); }
    else if (p.row >= 0 && p.col >= 0 && !editor.open) editor.start('cell');
  });

  const menu = (x: number, y: number) => {
    const p = under(x, y); if (p.row === -2 || !editor.commit()) return;
    // A heading stands for its whole column, and one selected cell in it isn't that.
    const whole = p.row < 0 ? p.col < 0 ? 'all' : 'columns' : p.col < 0 ? 'rows' : null;
    if (!sel.has(Math.max(0, p.row), Math.max(0, p.col)) || whole && whole !== sel.whole) select(p, {});
    g.options.onMenu?.({ x, y });
  };
  g.on(space, 'contextmenu', (e: MouseEvent) => {
    if (e.composedPath()[0] === editor.box) { // while typing the browser's own menu is of more use
      if (editor.open) return;
      e.preventDefault(); const b = editor.box.getBoundingClientRect();
      return g.options.onMenu?.({ x: b.left + 12, y: b.bottom }); // the menu key
    }
    e.preventDefault(); clearTimeout(hold);
    if (!held) { held = last !== 'mouse'; menu(e.clientX, e.clientY); }
  });

  const move = () => {
    if (!drag) return;
    if (drag.do === 'size') { drag.px = Math.max(24, drag.px + at.x - drag.x); drag.x = at.x; return g.tryWidth(drag.col, Math.min(2000, drag.px)); }
    const p = under(at.x, at.y, true);
    if (drag.do === 'select') {
      if (p.row === sel.end.row && p.col === sel.end.col) return;
      sel.extend(p); g.look();
    } else if (drag.do === 'point') { editor.insert(rectName(rectOf(drag.from, p)), drag.from, p); g.outline(rectOf(drag.from, p)); }
    else {
      // A fill runs one way only: the way the pointer has gone furthest.
      const f = drag.from, down = Math.max(p.row - f.bottom, f.top - p.row, 0), over = Math.max(p.col - f.right, f.left - p.col, 0);
      drag.to = !down && !over ? f : down * 36 >= over * 120 ? { ...f, top: Math.min(f.top, p.row), bottom: Math.max(f.bottom, p.row) } : { ...f, left: Math.min(f.left, p.col), right: Math.max(f.right, p.col) };
      g.outline(drag.to);
    }
  };
  /** Keeps scrolling while the pointer is held beyond an edge. */
  const pull = () => {
    edge = 0;
    if (!drag || drag.do === 'size') return;
    const b = box.getBoundingClientRect(), far = (v: number, lo: number, hi: number) => v < lo ? v - lo : v > hi ? v - hi : 0, step = (d: number) => Math.sign(d) * Math.min(72, 6 + Math.abs(d) / 2);
    // A little before the right and lower edge, where the screen may end too.
    const { pins } = scene, y = far(at.y, b.top + scene.head + (box.scrollTop ? pins.h : 0), b.top + box.clientHeight - 4), x = far(at.x, b.left + scene.side + (box.scrollLeft ? pins.w : 0), b.left + box.clientWidth - 4);
    if (!x && !y) return;
    g.scrollBy(step(x), step(y)); move();
    edge = requestAnimationFrame(pull);
  };
  g.on(box, 'pointermove', (e: PointerEvent) => {
    if (hold && Math.hypot(e.movementX, e.movementY) > 4) clearTimeout(hold);
    if (!drag) return;
    at = { x: e.clientX, y: e.clientY }; move();
    if (!edge) edge = requestAnimationFrame(pull);
  });
  const end = (e: PointerEvent) => {
    clearTimeout(hold);
    const d = drag; drag = null; if (!d) return;
    if (d.do === 'size') { d.grip.classList.remove('held'); if (scene.cols.size(d.col) !== d.was) resize(d.col, scene.cols.size(d.col)); }
    if (d.do === 'fill') {
      g.outline(null);
      const { sheet } = scene.layout;
      if (e.type === 'pointerup' && d.to !== d.from) { g.send({ ask: 'fill', from: toRange(sheet, d.from), to: toRange(sheet, d.to) }); sel.set(d.to); g.look(); }
      g.focus();
    }
  };
  g.on(box, 'pointerup', end); g.on(box, 'pointercancel', end);
  g.on(box, 'scroll', () => clearTimeout(hold));

  const resize = (col: number, px: number) => {
    const op: Op = { op: 'size', sheet: scene.layout.sheet, axis: 'column', at: col, count: 1, px: g.plain(px) };
    g.apply(words.labels.size, [op])?.then(r => { if (r.say === 'refused') g.settle(); });
  };
}
