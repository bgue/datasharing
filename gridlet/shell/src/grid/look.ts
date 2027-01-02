import type { Edge, Style } from '../c1';

// Colours, sizes and spacing are those of docs/mockup.html. Custom properties set on :host lose to the page's own
// rules for the element, which is what lets a host restyle the sheet.
// `light-dark` follows the page's `color-scheme`, so a sheet in a light-only page stays light on a dark device.
export const css = `
:host{display:block;position:relative;height:480px;min-width:0;contain:size;contain-intrinsic-size:320px 480px; /* never as tall as its rows: more would be drawn, and it would grow for ever */
  --ink:#161615;--paper:#fff;--soft:#5d5d58;--lines:#e3e3df;--bad:#b3261e;--accent:#ffe600;--on-accent:#161615;
  --size:15px;--row-height:36px;--corner:10px;
  --times:1; /* what the person chose, times what the page says: Grid.grow() */
  --text:calc(var(--size)*var(--times));
  /* Made of the others unless a host says more: bands, edges of fields, the frame, corners of buttons and dialogs, how strong the selection is. */
  --head:var(--paper);--field:var(--soft);--frame:var(--ink);--round:7px;--wide:12px;--strength:24%;--lift:0 16px 48px #0004,0 0 0 1px var(--lines);
  /* Sizes around the sheet. Fingers need more, and a phone zooms in on fields with letters under 16 pixels. */
  --say:var(--text);--small:calc(var(--text) - 1px);--title:calc(var(--text) + 3px);--press:36px;--type:var(--text)}
@media (pointer:coarse){:host{--say:max(17px,var(--text));--small:max(15px,var(--text) - 1px);--title:max(20px,var(--text) + 3px);--press:44px;--type:max(16px,var(--text))}}
@supports (color:light-dark(#000,#fff)){:host{--ink:light-dark(#161615,#f3f3ef);--paper:light-dark(#fff,#1f1f1d);
  --soft:light-dark(#5d5d58,#b0b0a8);--lines:light-dark(#e3e3df,#3d3d39);--bad:light-dark(#b3261e,#ff9a90)}}
:host([hidden]),[hidden]{display:none!important}
*{box-sizing:border-box}
.app{--h:calc(var(--row-height)*var(--times));--edge:var(--soft);--tint:#ffe6003d;height:100%;display:flex;flex-direction:column;position:relative;overflow:hidden;
  background:var(--paper);color:var(--ink);border-radius:var(--corner);font-family:var(--font,inherit);font-size:var(--text);font-weight:400;font-style:normal;letter-spacing:normal;text-align:left;line-height:1.3}
@supports (color:color-mix(in srgb,red,blue)){.app{--tint:color-mix(in srgb,var(--accent) var(--strength),transparent);--edge:color-mix(in srgb,var(--ink) 45%,var(--paper))}}
@media (pointer:coarse){.app{--h:max(44px,var(--row-height)*var(--times))}}
.probe{position:absolute;visibility:hidden;width:0;height:var(--h)}
button,textarea{font:inherit;color:inherit;letter-spacing:inherit}
button{cursor:pointer}
:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}

.line{flex:none;display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--lines)}
.at{color:var(--soft);min-width:52px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fx{flex:1;min-width:0;height:calc(22px*var(--times) + 14px);border:solid transparent;border-width:7px 0;border-radius:0;background:none;padding:0 4px;margin:0;font-size:var(--type);line-height:calc(22px*var(--times));resize:none;overflow:hidden;white-space:pre;scrollbar-width:none}
.fx:focus{outline:0;box-shadow:0 2px 0 var(--ink)}
.sum{color:var(--soft);font-size:calc(14px*var(--times));white-space:nowrap;font-variant-numeric:tabular-nums;display:flex;gap:12px}
.do,.undo{flex:none;background:var(--ink);color:var(--paper);border:1px solid var(--ink);border-radius:var(--round);padding:6px 13px;font-weight:600;white-space:nowrap}
.undo{background:none;color:inherit;border-color:var(--field)}
@media (pointer:coarse){.do,.undo{min-height:44px}.fx{height:calc(22px*var(--times) + 22px);border-width:11px 0}}
.narrow .at{max-width:96px;min-width:44px}
.narrow .sum{flex:1;justify-content:space-between;gap:6px;overflow:hidden;font-size:calc(13px*var(--times))}
.narrow .summing:not(:focus-within) .fx{display:none}

.banner{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;padding:8px 12px;border-bottom:1px solid var(--lines);background:var(--paper);font-size:calc(14px*var(--times))}
@supports (color:color-mix(in srgb,red,blue)){.banner{background:color-mix(in srgb,var(--ink) 7%,var(--paper))}}
.banner button{border:0;background:none;padding:4px 0;font-weight:600;text-decoration:underline;text-align:left}
@media (pointer:coarse){.banner button{min-height:44px}}
.middle{flex:1;min-height:0;display:flex}.middle.low{flex-direction:column}
.box{flex:1;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overflow-anchor:none;touch-action:pan-x pan-y;scrollbar-color:var(--soft) transparent}
.space{position:relative;min-width:100%}
.grid{height:100%;display:flex;flex-direction:column;font-variant-numeric:tabular-nums}
.row{position:absolute;left:0;width:100%;display:flex;line-height:calc(var(--h) - 1px)}
.cell,.heading,.number,.tot{position:absolute;top:0;height:100%;padding:0 9px;border:0 solid var(--lines);border-width:0 1px 1px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:cell;line-height:inherit;unicode-bidi:plaintext}
.cell{contain:strict}
.num{text-align:right}
.pin{position:sticky;flex:none;z-index:2;background-color:var(--paper)}
.last{border-right:2px solid var(--edge)!important}
.bare .number,.bare .at,.none{display:none}
.folded{padding:0;cursor:pointer;background:var(--head)}.heading.folded{text-align:center;color:var(--soft)}
.number{position:sticky;display:block;flex:none;left:0;z-index:4;background-color:var(--head);color:var(--soft);font-size:calc(13px*var(--times));text-align:center;padding:0;cursor:pointer;text-overflow:clip}
.pins{flex:none;position:sticky;z-index:5;background:var(--paper);border-bottom:2px solid var(--edge)}
.top .cell{font-weight:600}.top .cell,.top .number{background-color:var(--head)}
.pins .row:last-of-type .cell{border-bottom-color:transparent}
.heads,.tots{flex:none;display:flex;position:sticky;z-index:5;height:var(--h);line-height:calc(var(--h) - 1px);background:var(--head)}
.heads{top:0}
.heading{font-weight:600;cursor:pointer;background-color:var(--head)}.heading.only{text-align:center}.heading.in small{color:inherit}
.heading small{font-weight:400;color:var(--soft);font-size:calc(12px*var(--times));margin-right:1px}
.heading b{font-weight:inherit}
.heading.only small{font-size:calc(14px*var(--times));margin:0}
.grip{position:absolute;top:0;right:0;width:9px;height:100%;cursor:col-resize;touch-action:none}
.grip:hover,.grip.held{border-right:3px solid var(--ink)}
@media (pointer:coarse){.grip{width:24px}}
.tots{bottom:0;margin-top:auto;font-weight:600}
.tot,.tots .number{background-color:var(--paper);border-top:2px solid var(--ink);border-bottom:0}

/* Locked. A fill of its own stays. */
.shut{background-color:color-mix(in srgb,var(--ink) 7%,var(--paper))}
/* Selection and problem marks use !important so that no host rule can hide them. */
.in{background-image:linear-gradient(var(--tint) 0 0)!important}
.on{background-image:none!important} /* the frame says it, and a fill would look like one of the book's */
.bad{color:var(--bad)!important}
.fail{box-shadow:inset 0 0 0 2px var(--bad)!important}
.own::after{content:"";position:absolute;top:0;right:0;border:4px solid;border-color:var(--soft) var(--soft) transparent transparent}
.stale{animation:dim 0s 200ms forwards}
@keyframes dim{to{opacity:.45}}
.wait::before{content:"";position:absolute;left:9px;top:50%;width:min(56px,60%);height:8px;margin-top:-5px;border-radius:4px;background:var(--lines)}
.flow{contain:none;overflow:visible}
.under{border-right-color:transparent}

.frame,.trace{position:absolute;left:0;top:0;z-index:1;pointer-events:none;border:2px solid var(--frame)}
.app:not(:focus-within) .frame{border-color:var(--soft)}
.frame.aside,.handle.aside{z-index:3}
.trace{border-style:dashed;z-index:6}
.handle{position:absolute;left:0;top:0;z-index:2;width:12px;height:12px;background:var(--frame);border:2px solid var(--paper);cursor:crosshair;touch-action:none}
.handle.off{display:none}
.handle::before{content:"";position:absolute;inset:-8px}
@media (pointer:coarse){.handle{width:18px;height:18px;border-radius:50%}.handle::before{inset:-16px}}
.ed{position:absolute;left:0;top:0;z-index:3;margin:0;border:0;border-radius:0;padding:0 9px;background:var(--paper);color:var(--ink);box-shadow:inset 0 0 0 2px var(--frame),0 6px 18px #0003;font-size:var(--type);line-height:calc(22px*var(--times));outline:0;resize:none;overflow:hidden;white-space:pre;user-select:text;-webkit-user-select:text}
.ed.above{z-index:6}
.ed.wraps{white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto}
.ed.idle{opacity:0;pointer-events:none}

.note{position:absolute;left:14px;right:14px;bottom:24px;margin:auto;width:fit-content;max-width:calc(100% - 28px);background:var(--ink);color:var(--paper);border-radius:var(--round);padding:11px 16px;z-index:9;display:flex;gap:4px 14px;align-items:center;flex-wrap:wrap}
.note button{border:0;background:none;font-weight:600;text-decoration:underline;padding:4px 0;text-align:left}
@media (pointer:coarse){.note button{min-height:44px}}

/* The browser replaces our colours here, and background pictures vanish, so selection needs system colours of its own. */
@media (forced-colors:active){
  .in{forced-color-adjust:none;background:Highlight!important;color:HighlightText!important}
  .on{forced-color-adjust:none;background:Canvas!important;color:CanvasText!important}
  .heading.in,.number.in{border-color:Highlight}
  .heading.in small,.heading.in b{color:HighlightText}
  .fx{border-color:Canvas}
  .fx:focus{outline:2px solid Highlight}
  .frame,.trace{border-color:Highlight!important;border-width:3px}
  .handle{forced-color-adjust:none;background:Highlight;border-color:Canvas}
  .ed:not(.idle){border:2px solid Highlight}
  .note,.do,.undo{border:1px solid ButtonText}
  .fail{outline:2px dashed CanvasText;outline-offset:-3px}
}`;

/** SPEC 7.4: for work. Values for the same names, which a host's own still win over, and quieter buttons. */
export const professional = `
:host{--accent:#1f5fd1;--on-accent:#fff;--ink:#1c2128;--soft:#5b6470;--lines:#dfe3e8;--head:#f5f6f8;--field:#8a93a0;
  --size:13px;--row-height:28px;--corner:4px;--frame:var(--accent);--round:4px;--wide:8px;--strength:10%;--press:30px;--code:ui-monospace,Menlo,Consolas,monospace;--lift:0 8px 24px #0003,0 0 0 1px var(--lines)}
@supports (color:light-dark(#000,#fff)){:host{--accent:light-dark(#1f5fd1,#7aa7ff);--on-accent:light-dark(#fff,#0b1220);--ink:light-dark(#1c2128,#e8eaed);--paper:light-dark(#fff,#16181c);
  --soft:light-dark(#5b6470,#a3abb6);--lines:light-dark(#dfe3e8,#33383f);--head:light-dark(#f5f6f8,#1e2126);--field:light-dark(#8a93a0,#7d8692)}}
@media (pointer:coarse){:host{--press:44px}}
.pro .line{padding:5px 8px}.pro .fx{height:calc(22px*var(--times) + 6px);border-width:3px 0}
.pro :is(.do,.undo),.pro .buttons .key:not(.stop){background:var(--paper);color:var(--ink);border:1px solid var(--field);box-shadow:none;padding:4px 11px;font-weight:500}
.pro .do:hover,.pro .buttons .key:hover{background:var(--head)}
.pro .heading,.pro .number,.pro .heading.only small{font-size:calc(12px*var(--times))}.pro .heading small{font-size:calc(11px*var(--times))}
.pro dialog::backdrop{background:#0003}.pro dialog.pop::backdrop,.pro dialog.dress::backdrop{background:none}
section.form .field .label{font-weight:500}section.form .field .label::first-letter{text-transform:uppercase}
@media (pointer:coarse){.pro .fx{height:calc(22px*var(--times) + 22px);border-width:11px 0}}
`;

const FILL_INK = '#161615'; // fills are light colours, so text on them is dark in dark mode too
const colour = (c: string | null | undefined) => c && /^#[0-9a-f]{6}$/i.test(c) ? c : '';
const edge = (e: Edge | null | undefined) => e && colour(e.colour) ? `${{ thin: '1px solid', thick: '2px solid', double: '3px double' }[e.width] ?? '1px solid'} ${colour(e.colour)}` : '';
/** A font's name from a file is only ever a name: nothing in it can end the declaration. */
const fonts = (f: string) => f.split(',').map(x => x.trim().replace(/^["']|["']$/g, '').replace(/[^\p{L}\p{N} _-]/gu, '')).filter(Boolean)
  .map(x => /^(serif|sans-serif|monospace|cursive|system-ui|ui-[a-z-]+)$/.test(x) ? x : `"${x}"`).join(',');

const made = new WeakMap<Style, string>();
/** SPEC 7.3 levels 3 to 6. They need !important, because a page's ::part rule beats an ordinary style set in here. */
export function cssOf(s: Style): string {
  const old = made.get(s); if (old !== undefined) return old;
  let out = '';
  const put = (k: string, v: string | number | false) => { if (v !== '' && v !== false) out += `${k}:${v}!important;`; };
  if (s.font) put('font-family', fonts(s.font));
  if (s.size) put('font-size', `calc(${Math.max(1, Math.min(400, +s.size))}px*var(--times))`);
  if (s.bold != null) put('font-weight', s.bold ? 600 : 400);
  if (s.italic != null) put('font-style', s.italic ? 'italic' : 'normal');
  if (s.underline != null || s.strike != null) put('text-decoration', [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ') || 'none');
  put('background-color', colour(s.fill));
  put('color', colour(s.ink) || (colour(s.fill) && FILL_INK));
  if (s.align) put('text-align', { left: 'left', centre: 'center', right: 'right' }[s.align] ?? '');
  if (s.wrap || (s.valign && s.valign !== 'middle')) {
    put('line-height', '1.3'); put('padding-block', '4px');
    put('align-content', { top: 'start', middle: 'center', bottom: 'end' }[s.valign ?? 'middle'] ?? '');
  }
  if (s.wrap) { put('white-space', 'pre-wrap'); put('overflow-wrap', 'anywhere'); }
  put('border-top', edge(s.top)); put('border-right', edge(s.right)); put('border-bottom', edge(s.bottom)); put('border-left', edge(s.left));
  made.set(s, out);
  return out;
}
/** "Unit price" becomes `style-unit-price`. */
export const partOf = (look: string) => 'style-' + look.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

export function contrast(ink: string, paper: string): number | null {
  const light = (c: string) => {
    const m = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(c); if (!m) return null;
    const [r, g, b] = [m[1], m[2], m[3]].map(x => { const v = +x! / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
    return .2126 * r! + .7152 * g! + .0722 * b!;
  };
  const a = light(ink), b = light(paper);
  return a === null || b === null ? null : (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
