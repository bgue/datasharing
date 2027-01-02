export const css = `
:host{display:inline-block;max-width:100%;vertical-align:top;--ink:#161615;--paper:transparent;--soft:#5d5d58;--lines:#d9d9d4;--bad:#b3261e;--accent:#ffe600;--size:1em;--times:1}
@supports (color:light-dark(#000,#fff)){:host{--ink:light-dark(#161615,#f3f3ef);--soft:light-dark(#5d5d58,#b0b0a8);--lines:light-dark(#d9d9d4,#4a4a45);--bad:light-dark(#b3261e,#ff9a90)}}
:host([hidden]),[hidden]{display:none!important}
*{box-sizing:border-box}
.all{overflow-x:auto;background:var(--paper);color:var(--ink);font-size:var(--size);line-height:1.35}
table{border-collapse:collapse;font:inherit;font-variant-numeric:tabular-nums}
td,th{padding:5px 10px;border-bottom:1px solid var(--lines);text-align:left;font-weight:400;max-width:28em;overflow-wrap:break-word;white-space:pre-line;unicode-bidi:plaintext}
th{font-weight:600}
tr:last-child>*{border-bottom:0}
.num{text-align:right}
.in{padding:3px 4px}
.out{font-weight:600}
input{font:inherit;color:inherit;width:100%;min-width:5.5em;min-height:38px;margin:0;padding:4px 8px;border:1px solid var(--soft);border-radius:7px;background:#ffe60029}
@supports (color:color-mix(in srgb,red,blue)){input{background:color-mix(in srgb,var(--accent) 16%,transparent)}}
@media (pointer:coarse){input{min-height:44px;font-size:max(16px,1em)}}
input[type=checkbox]{width:26px;min-width:0;min-height:26px;accent-color:var(--ink)}
input:focus-visible{outline:2px solid currentColor;outline-offset:1px}
input[aria-invalid]{border:2px solid var(--bad)}
.why{margin:6px 10px;color:var(--bad)}
`;
