/** Buttons in the line, questions, and the script editor. Colours and sizes are the grid's own: see grid/look.ts. */
export const css = `
.buttons{flex:none;display:flex;align-items:center;gap:8px;max-width:55%;overflow-x:auto;scrollbar-width:none;padding:3px;margin:-3px}
.buttons.cut{mask-image:linear-gradient(to right,#000 calc(100% - 28px),#0000)}
.key{flex:none;border:0;border-radius:var(--round);padding:7px 14px;font-weight:600;white-space:nowrap;background:var(--accent);color:var(--on-accent)}
.key[aria-disabled=true]{opacity:.45;cursor:default}
.key.plain{background:none;color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.key.stop{background:var(--ink);color:var(--paper)}
.key.stop::before{content:"";display:inline-block;width:.7em;height:.7em;margin-right:.5em;border-radius:2px;background:currentColor}
.busy{color:var(--soft);font-size:var(--small);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.narrow .line{flex-wrap:wrap}
.narrow .buttons{order:1;flex:1 0 100%;max-width:100%}
.narrow .busy{flex:1}
@media (pointer:coarse){.key{min-height:var(--press)}}

dialog{border:0;border-radius:var(--wide);padding:0;background:var(--paper);color:var(--ink);width:min(440px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);box-shadow:var(--lift);font-size:var(--say);line-height:1.4;overflow:auto}
dialog:not(.write){margin-top:18dvh;max-height:80dvh} /* it may grow by a line, and then what is in it mustn't move */
dialog::backdrop{background:#0004}
dialog input,dialog textarea{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--field);border-radius:var(--round);padding:7px 11px;width:100%;margin:0}
dialog input:focus,dialog textarea:focus{outline:2px solid var(--ink);outline-offset:-1px}
.ask{padding:20px;display:grid;gap:16px}
.ask h2{margin:0;font-size:var(--title);font-weight:600;line-height:1.3;white-space:pre-wrap;overflow-wrap:anywhere;max-height:50dvh;overflow:auto}
.ask header{display:flex;align-items:flex-start;justify-content:flex-end;gap:12px}
.ask h2{flex:1}
.x{flex:none;width:var(--press);height:var(--press);margin:-6px -8px -6px 0;border:0;border-radius:var(--round);background:none;color:var(--soft);padding:calc(var(--press) * .28)}
.x svg{display:block;width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
dialog .key{min-height:var(--press);padding:7px 18px;font-size:var(--say)}
.ask input[aria-invalid=true],.ask textarea[aria-invalid=true]{border:2px solid var(--bad)}
.ask textarea{min-height:120px;resize:vertical}
.wrong{color:var(--bad);margin:-8px 0 0;font-size:var(--say)}
.foot{display:flex;align-items:center;justify-content:flex-end;gap:12px;min-height:var(--press)}
.foot .key{min-width:96px}
.foot:not(:has(>:not([hidden]))){display:none}
.quiet{border:0;background:none;color:var(--soft);padding:0;min-height:var(--press);font-size:var(--small);text-decoration:underline;text-align:left}
.foot .quiet:first-child{margin-right:auto}
.few{display:grid;gap:10px}
.few.pairs{grid-template-columns:1fr 1fr}
.few .key{white-space:normal;overflow-wrap:anywhere;background:none;color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.few .key.first,.few .key:hover,.few .key:focus-visible{background:var(--accent);color:var(--on-accent);box-shadow:none}
.many{display:grid;border:1px solid var(--lines);border-radius:var(--round);max-height:46dvh;overflow:auto}
.many>*{display:flex;align-items:center;gap:12px;min-height:var(--press);padding:8px 14px;border:0;border-bottom:1px solid var(--lines);background:none;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.many>:last-child{border-bottom:0}
.many>:hover,.many>.first,.many>:focus-visible,.many>:has(:checked){background:var(--accent);color:var(--on-accent)}
.many :focus-visible,.many>:focus-visible{outline-offset:-3px}
.many input{flex:none;width:22px;height:22px;accent-color:var(--on-accent)}

.asks{scroll-padding:72px 0 80px;width:min(520px,calc(100vw - 24px))}
dialog.asks:not(.write){margin-top:auto;max-height:calc(100dvh - 48px)}
.asks .ask{padding:0;gap:0}
.asks header,.asks .foot{position:sticky;background:var(--paper);z-index:1;padding:14px 20px}
.asks header{top:0}
.asks header h2:focus{outline:0}
.asks .foot{bottom:0;flex-wrap:wrap}
.asks header h2[hidden]{display:block;visibility:hidden}
.entries{padding:4px 20px 8px}
.entries>div{padding:8px 0}
.entry{display:grid;gap:7px}
.entry .wrong{margin:0}
.asks>.ask>.wrong{margin:0;padding:4px 20px}
.called{font-weight:600}
.must{color:var(--soft);font-weight:400;font-size:var(--small);margin-left:8px}
.asks select{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--field);border-radius:var(--round);padding:7px 11px;width:100%;min-height:var(--press);margin:0}
.asks select:focus{outline:2px solid var(--ink);outline-offset:-1px}
.asks textarea{min-height:84px}
.asks select[aria-invalid=true]{border:2px solid var(--bad)}
.asks .text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.ticked{display:flex;align-items:center;gap:12px;min-height:var(--press);font-weight:600;cursor:pointer}
.ticked .must{margin-left:0}
.asks .ticked input{flex:none;width:24px;height:24px;margin:0;accent-color:var(--ink)}
.picks{display:flex;flex-wrap:wrap;gap:8px}
.picks label{position:relative;display:flex;align-items:center;min-height:var(--press);padding:8px 16px;border-radius:var(--round);box-shadow:inset 0 0 0 1px var(--soft);cursor:pointer;overflow-wrap:anywhere}
.picks input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}
.picks label:has(:checked){background:var(--accent);color:var(--on-accent);box-shadow:none;font-weight:600}
.picks label:has(:focus-visible){outline:2px solid var(--ink);outline-offset:2px}
.amiss .picks label{box-shadow:inset 0 0 0 2px var(--bad)}

@media (max-width:640px){
  dialog:not(.write){margin-top:12px;max-height:calc(100dvh - 24px)}
  dialog.asks:not(.write){margin:0;width:100vw;height:100dvh;max-height:none;border-radius:0}
  .asks .ask{min-height:100%;grid-template-rows:auto 1fr auto auto}
}
@media (forced-colors:active){.key,dialog{border:1px solid ButtonText}}
`;
