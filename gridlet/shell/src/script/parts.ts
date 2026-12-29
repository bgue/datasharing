import { make } from '../grid/rows';

export function button(cls: string, label: string, click: () => void, attrs: Record<string, string> = {}) {
  const b = make('button', cls, { type: 'button', part: 'button', ...attrs }, label);
  b.addEventListener('click', click);
  return b;
}
/** The cross in a corner. */
export function cross(name: string, click: () => void) {
  const b = button('x', '', click, { 'aria-label': name, title: name }), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(svg.namespaceURI!, 'path');
  svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', 'M3 3l14 14M17 3L3 17');
  svg.append(p); b.append(svg);
  return b;
}
/** A window over the page. The browser keeps focus inside it, and gives it back when it closes. `leave`: Escape was pressed. */
export function box(within: Element, cls: string, leave: () => void) {
  const d = make('dialog', cls, { part: 'dialog' });
  d.addEventListener('cancel', e => { e.preventDefault(); leave(); });
  // Browsers may close it at a second Escape whatever we say, so Escape never gets that far.
  d.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); leave(); } });
  // Chromium gives focus back to the sheet, but not always the caret, and then letters go nowhere.
  d.addEventListener('close', () => { const a = (d.getRootNode() as ShadowRoot).activeElement; if (a instanceof HTMLTextAreaElement && !a.value) a.setSelectionRange(0, 0); });
  within.append(d);
  return d;
}
