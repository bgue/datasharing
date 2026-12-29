/** Buttons in the line, questions, and the script editor. Colours and sizes are the grid's own: see grid/look.ts. */
export const css = `
.buttons{flex:none;display:flex;align-items:center;gap:8px;max-width:55%;overflow-x:auto;scrollbar-width:none;padding:3px;margin:-3px}
.key{flex:none;border:0;border-radius:7px;padding:7px 14px;font-weight:600;white-space:nowrap;background:var(--accent);color:var(--on-accent)}
.key[aria-disabled=true]{opacity:.45;cursor:default}
.key.plain{background:none;color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.key.stop{background:var(--ink);color:var(--paper)}
.key.stop::before{content:"";display:inline-block;width:.7em;height:.7em;margin-right:.5em;border-radius:2px;background:currentColor}
.busy{color:var(--soft);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.narrow .line{flex-wrap:wrap}
.narrow .buttons{order:1;flex:1 0 100%;max-width:100%}
.narrow .busy{flex:1}
@media (pointer:coarse){.key{min-height:44px}}

dialog{border:0;border-radius:14px;padding:0;background:var(--paper);color:var(--ink);width:min(440px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);box-shadow:0 24px 70px #0006;font-size:17px;line-height:1.4;overflow:auto}
dialog:not(.write){margin-top:18dvh;max-height:80dvh} /* it may grow by a line, and then what is in it mustn't move */
dialog::backdrop{background:#0005}
dialog input,dialog textarea{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--soft);border-radius:7px;padding:10px 12px;width:100%;margin:0}
dialog input:focus,dialog textarea:focus{outline:2px solid var(--ink);outline-offset:-1px}
.ask{padding:20px;display:grid;gap:16px}
.ask h2{margin:0;font-size:20px;font-weight:600;line-height:1.3;white-space:pre-wrap;overflow-wrap:anywhere;max-height:50dvh;overflow:auto}
.ask header{display:flex;align-items:flex-start;gap:12px}
.ask h2{flex:1}
.x{flex:none;width:44px;height:44px;margin:-10px -12px -8px 0;border:0;border-radius:50%;background:none;color:var(--soft);padding:12px}
.x svg{display:block;width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
dialog .key{min-height:44px;padding:9px 20px;font-size:17px}
.ask input[aria-invalid=true],.ask textarea[aria-invalid=true]{border:2px solid var(--bad)}
.ask textarea{min-height:120px;resize:vertical}
.wrong{color:var(--bad);margin:-8px 0 0;font-size:16px}
.foot{display:flex;align-items:center;justify-content:flex-end;gap:12px;min-height:44px}
.foot .key{min-width:96px}
.foot:not(:has(>:not([hidden]))){display:none}
.quiet{border:0;background:none;color:var(--soft);padding:0;min-height:44px;font-size:15px;text-decoration:underline;text-align:left}
.foot .quiet:first-child{margin-right:auto}
.few{display:grid;gap:10px}
.few.pairs{grid-template-columns:1fr 1fr}
.few .key{white-space:normal;overflow-wrap:anywhere;background:none;color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.few .key.first,.few .key:hover,.few .key:focus-visible{background:var(--accent);color:var(--on-accent);box-shadow:none}
.many{display:grid;border:1px solid var(--lines);border-radius:9px;max-height:46dvh;overflow:auto}
.many>*{display:flex;align-items:center;gap:12px;min-height:44px;padding:8px 14px;border:0;border-bottom:1px solid var(--lines);background:none;text-align:left;cursor:pointer;overflow-wrap:anywhere}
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
.must{color:var(--soft);font-weight:400;font-size:14px;margin-left:8px}
.asks select{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--soft);border-radius:7px;padding:10px 12px;width:100%;min-height:46px;margin:0}
.asks select:focus{outline:2px solid var(--ink);outline-offset:-1px}
.asks textarea{min-height:84px}
.asks select[aria-invalid=true]{border:2px solid var(--bad)}
.asks .text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.ticked{display:flex;align-items:center;gap:12px;min-height:44px;font-weight:600;cursor:pointer}
.ticked .must{margin-left:0}
.asks .ticked input{flex:none;width:24px;height:24px;margin:0;accent-color:var(--ink)}
.picks{display:flex;flex-wrap:wrap;gap:8px}
.picks label{position:relative;display:flex;align-items:center;min-height:44px;padding:8px 16px;border-radius:7px;box-shadow:inset 0 0 0 1px var(--soft);cursor:pointer;overflow-wrap:anywhere}
.picks input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}
.picks label:has(:checked){background:var(--accent);color:var(--on-accent);box-shadow:none;font-weight:600}
.picks label:has(:focus-visible){outline:2px solid var(--ink);outline-offset:2px}
.amiss .picks label{box-shadow:inset 0 0 0 2px var(--bad)}

.write{width:min(860px,calc(100vw - 24px));height:min(620px,calc(100dvh - 24px));overflow:hidden}
.write[open]{display:grid;grid-template:auto minmax(0,1fr) auto/190px minmax(0,1fr)}
.write header{grid-column:1/-1;display:flex;align-items:center;padding:14px 20px 10px}
.write h2{flex:1;margin:0;font-size:20px;font-weight:600}
.write .x{margin:-6px -10px -6px 0}
.write nav{overflow:auto;padding:4px 8px 8px;font-size:15px}
.write nav button{display:block;width:100%;min-height:44px;border:0;border-radius:7px;padding:8px 12px;background:none;color:var(--soft);text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.write nav [aria-current]{color:var(--ink);font-weight:600;box-shadow:inset 0 0 0 1px var(--ink)}
.code{position:relative;overflow:hidden;border:1px solid var(--lines);border-width:1px 0 1px 1px;font-size:16px;line-height:26px}
.code textarea{position:absolute;inset:0;height:100%;border:0;border-radius:0;padding:10px 12px 10px 60px;line-height:inherit;font-size:16px;background:none;resize:none;white-space:pre;overflow:auto;tab-size:2}
.code textarea:focus{outline:0;box-shadow:inset 0 -2px 0 var(--ink)}
.side{position:absolute;left:0;top:0;width:100%;padding:10px 0;pointer-events:none}
.side span{display:block;height:26px;padding-right:calc(100% - 44px);text-align:right;color:var(--soft);font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
.side .bad{font-weight:600;background:linear-gradient(currentColor,currentColor) 0/4px 100% no-repeat}
@supports (color:color-mix(in srgb,red,blue)){.side .bad{background-color:color-mix(in srgb,var(--bad) 10%,transparent)}}
.oops{position:absolute;left:60px;top:0;max-width:calc(100% - 76px);background:var(--ink);color:var(--paper);border-radius:7px;padding:7px 12px;font-size:15px;line-height:1.35;pointer-events:none;z-index:1}
.write .foot{grid-column:1/-1;padding:8px 20px 12px;flex-wrap:wrap}
.write .say{flex:1 1 0;min-width:120px;font-size:15px;color:var(--soft)}
.write .foot .quiet{margin:0}
@media (max-width:640px){
  .write{width:100vw;height:100dvh;max-height:none;border-radius:0}
  .write[open]{grid-template:auto auto minmax(0,1fr) auto/minmax(0,1fr)}
  .write nav{display:flex;gap:4px;padding:0 12px 10px}
  .write nav button{flex:none;width:auto;max-width:200px}
  .code{border-left:0}
  .write .foot{padding:8px 12px 12px}
  .write .say{flex-basis:100%}
  .write .say:empty{display:none}
  dialog:not(.write){margin-top:12px;max-height:calc(100dvh - 24px)}
  dialog.asks:not(.write){margin:0;width:100vw;height:100dvh;max-height:none;border-radius:0}
  .asks .ask{min-height:100%;grid-template-rows:auto 1fr auto auto}
}
@media (forced-colors:active){.key,dialog,.oops{border:1px solid ButtonText}.side .bad{color:Highlight}}
`;
