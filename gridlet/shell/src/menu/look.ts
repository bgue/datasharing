/** The menus. What they share with other dialogs is in script/look.ts. */
export const css = `
dialog.pop:not(.write){position:fixed;margin:0;width:max-content;min-width:230px;max-width:min(340px,calc(100vw - 16px));max-height:calc(100dvh - 16px);border-radius:var(--wide);padding:6px;font-size:var(--say);box-shadow:var(--lift)}
dialog.pop::backdrop{background:none}
.clip{display:flex;border-bottom:1px solid var(--lines);margin-bottom:6px;padding-bottom:6px}
.clip button{flex:1;text-align:center!important;font-weight:600}
.pop button,.acts button{display:flex;gap:18px;justify-content:space-between;align-items:center;width:100%;min-height:var(--press);border:0;border-radius:var(--round);padding:6px 12px;background:none;text-align:left;overflow-wrap:anywhere}
.clip button{justify-content:center}
.pop button:hover,.pop button:focus-visible,.acts button:hover,.acts button:focus-visible,.acts .first{background:var(--accent);color:var(--on-accent);outline-offset:-2px}
.acts kbd{flex:none;font:inherit;font-size:var(--small);opacity:.75}
dialog.find:not(.write){margin-top:9dvh;max-height:82dvh}
.find[open]{display:flex;flex-direction:column;overflow:hidden}
.find header{display:flex;align-items:center;gap:12px;padding:12px 12px 8px}
.find .x{margin:0}
.acts{overflow:auto;padding:0 8px 8px;min-height:0}
.acts h3{margin:12px 12px 2px;font-size:var(--small);font-weight:400;color:var(--soft)}
.acts p{margin:8px 12px;color:var(--soft)}
dialog.dress:not(.write){margin-top:auto;margin-bottom:12px;width:min(520px,calc(100vw - 24px))}
.dress::backdrop{background:none}
.dress[open]{box-shadow:0 12px 40px #0005,0 0 0 1px var(--lines)}
.dress .ask{gap:12px}
.opts{display:grid;grid-template-columns:92px 1fr;gap:10px 12px;align-items:center}
.opts>span{color:var(--soft);font-size:var(--small)}
.opts>div{display:flex;flex-wrap:wrap;gap:6px}
.opts button{min-width:44px;min-height:var(--press);border:0;border-radius:var(--round);padding:4px 12px;background:none;box-shadow:inset 0 0 0 1px var(--soft);font-size:var(--say)}
.opts [aria-pressed=true]{box-shadow:inset 0 0 0 3px var(--ink);font-weight:600}
.opts .none{background:linear-gradient(to top right,transparent 47%,var(--bad) 47% 53%,transparent 53%)}
.hint{margin:-8px 0 0;color:var(--soft);font-size:var(--small)}
[role=menu]:focus{outline:0}
.app:has(.tots:not([hidden])){--tots:calc(var(--h) - 10px)}
.app:has(.tabs:not([hidden])){--tabs:41px}
.note{bottom:calc(24px + var(--tots,0px) + var(--tabs,0px))}
.tabs{flex:none;display:flex;border-top:1px solid var(--lines);background:var(--paper)}
.tablist{display:flex;overflow-x:auto;scrollbar-width:none}
.tab{flex:none;height:40px;max-width:220px;padding:0 16px;border:0;border-right:1px solid var(--lines);background:none;color:var(--soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--small)}
.tab:focus-visible{outline-offset:-3px}
.tab[aria-selected=true]{color:var(--ink);font-weight:600;box-shadow:inset 0 3px 0 var(--accent),inset 0 4px 0 var(--ink)}
.tab[aria-selected=true]::after{content:"";display:inline-block;margin:0 0 3px 8px;border:solid currentColor;border-width:0 1.5px 1.5px 0;width:5px;height:5px;transform:rotate(45deg)}
.plus{border:0;font-size:calc(20px*var(--times));min-width:44px}
.strip{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;padding:4px 12px;border-bottom:1px solid var(--lines);font-size:var(--small)}
.strip button{border:0;background:none;padding:4px 0;font-weight:600;text-decoration:underline}
.more{position:absolute;top:0;right:9px;width:26px;height:100%;opacity:0;background:var(--paper)}
.num>.more{right:auto;left:0}
.more::after{content:"";position:absolute;left:9px;top:50%;margin-top:-5px;width:6px;height:6px;border:solid var(--ink);border-width:0 2px 2px 0;transform:rotate(45deg)}
.in>.more{background:none}
.heading:hover>.more,.in>.more,.kept>.more{opacity:1}
.kept{box-shadow:inset 0 -3px 0 var(--ink)}
.told h3{margin:0;font:inherit;font-weight:600}.told ul{margin:4px 0 0;padding-left:20px;max-height:34dvh;overflow:auto;max-width:52ch}.told li{margin:5px 0}
dialog select{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--field);border-radius:var(--round);padding:7px 11px;width:100%;min-height:var(--press)}
.ticks{max-height:34dvh}
.ticks>:has(:checked):not(:hover){background:none;color:inherit}
.ticks input{accent-color:var(--ink)}
dialog:has(>.search):not(.write){width:min(680px,calc(100vw - 16px));margin-top:8dvh;max-height:88dvh}
.rules{display:grid;gap:8px;margin:8px 0}
.rule{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.2fr) var(--press);gap:6px;align-items:center}
.search .rule .x,.search .which .x{margin:0}
.which{display:flex;align-items:center;gap:8px}.which select{width:auto;padding:6px 10px;min-height:var(--press);font-weight:600}.which .x{margin-left:auto}
.inner{border:1px solid var(--lines);border-left:4px solid var(--ink);border-radius:var(--round);padding:10px 6px 4px 12px}
.adds{display:flex;gap:18px}.adds .quiet{min-height:var(--press);color:var(--ink)}
.formula summary{cursor:pointer;color:var(--soft);font-size:var(--small);min-height:30px}
.search .formula textarea{min-height:64px;font-size:var(--say)}
@media (max-width:560px){.rule{grid-template-columns:minmax(0,1fr) minmax(0,1fr) var(--press);padding-bottom:8px}.rule>:nth-child(3){grid-column:1/3}.rule>.x{grid-row:1;grid-column:3}.rule+.rule{border-top:1px solid var(--lines);padding-top:10px}.which{flex-wrap:wrap}}
@media (pointer:coarse){.tab{height:44px}.app:has(.tabs:not([hidden])){--tabs:45px}.strip button{min-height:var(--press)}.more{right:22px;width:32px}.num>.more{width:26px}.heading[title]:not(.in,.kept)>.more{opacity:.4}.acts kbd{display:none}.pop button,.acts button,.opts button{min-height:var(--press)}}
@media (max-width:480px){.opts{grid-template-columns:1fr;gap:4px}}
@media (forced-colors:active){.opts button{border:1px solid ButtonText;forced-color-adjust:none}.opts [aria-pressed=true]{outline:3px solid Highlight}}
`;
