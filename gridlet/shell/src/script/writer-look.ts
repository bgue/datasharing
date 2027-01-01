// How the script editor looks, on top of look.ts.
export const css = `
.write{width:min(860px,calc(100vw - 24px));height:min(620px,calc(100dvh - 24px));overflow:hidden}
.write[open]{display:grid;grid-template:auto minmax(0,1fr) auto/190px minmax(0,1fr)}
.write header{grid-column:1/-1;display:flex;align-items:center;padding:14px 20px 10px}
.write h2{flex:1;margin:0;font-size:var(--title);font-weight:600}
.write .x{margin:-6px -10px -6px 0}
.write nav{overflow:auto;padding:4px 8px 8px;font-size:var(--small)}
.write nav button{display:block;width:100%;min-height:var(--press);border:0;border-radius:var(--round);padding:8px 12px;background:none;color:var(--soft);text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.write nav [aria-current]{color:var(--ink);font-weight:600;background:var(--tint)}
.code{position:relative;overflow:hidden;border:1px solid var(--lines);border-width:1px 0 1px 1px;font-size:var(--say);line-height:26px;font-family:var(--code,inherit)}
.code textarea{position:absolute;inset:0;height:100%;border:0;border-radius:0;padding:10px 12px 10px 60px;line-height:inherit;font-size:var(--say);background:none;resize:none;white-space:pre;overflow:auto;tab-size:2}
.code textarea:focus{outline:0;box-shadow:inset 0 -2px 0 var(--ink)}
.side{position:absolute;left:0;top:0;width:100%;padding:10px 0;pointer-events:none}
.side span{display:block;height:26px;padding-right:calc(100% - 44px);text-align:right;color:var(--soft);font-size:var(--small);font-variant-numeric:tabular-nums;white-space:nowrap}
.side .bad{font-weight:600;background:linear-gradient(currentColor,currentColor) 0/4px 100% no-repeat}
@supports (color:color-mix(in srgb,red,blue)){.side .bad{background-color:color-mix(in srgb,var(--bad) 10%,transparent)}}
.oops{position:absolute;left:60px;top:0;max-width:calc(100% - 76px);background:var(--ink);color:var(--paper);border-radius:var(--round);padding:7px 12px;font-size:var(--small);line-height:1.35;pointer-events:none;z-index:1}
.write .foot{grid-column:1/-1;padding:8px 20px 12px;flex-wrap:wrap}
.write .say{flex:1 1 0;min-width:120px;font-size:var(--small);color:var(--soft)}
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
}
@media (forced-colors:active){.oops{border:1px solid ButtonText}.side .bad{color:Highlight}}
`;
