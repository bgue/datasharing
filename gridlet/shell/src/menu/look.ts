/** The menus. What they share with other dialogs is in script/look.ts. */
export const css = `
dialog.pop:not(.write){position:fixed;margin:0;width:max-content;min-width:230px;max-width:min(340px,calc(100vw - 16px));max-height:calc(100dvh - 16px);border-radius:12px;padding:6px;font-size:16px;box-shadow:0 12px 40px #0005,0 0 0 1px var(--lines)}
dialog.pop::backdrop{background:none}
.clip{display:flex;border-bottom:1px solid var(--lines);margin-bottom:6px;padding-bottom:6px}
.clip button{flex:1;text-align:center!important;font-weight:600}
.pop button,.acts button{display:flex;gap:18px;justify-content:space-between;align-items:center;width:100%;min-height:38px;border:0;border-radius:7px;padding:6px 12px;background:none;text-align:left;overflow-wrap:anywhere}
.clip button{justify-content:center}
.pop button:hover,.pop button:focus-visible,.acts button:hover,.acts button:focus-visible,.acts .first{background:var(--accent);color:var(--on-accent);outline-offset:-2px}
.acts kbd{flex:none;font:inherit;font-size:13px;opacity:.75}
dialog.find:not(.write){margin-top:9dvh;max-height:82dvh}
.find[open]{display:flex;flex-direction:column;overflow:hidden}
.find header{display:flex;align-items:center;gap:12px;padding:12px 12px 8px}
.find .x{margin:0}
.acts{overflow:auto;padding:0 8px 8px;min-height:0}
.acts p{margin:8px 12px;color:var(--soft)}
dialog.dress:not(.write){margin-top:auto;margin-bottom:12px;width:min(520px,calc(100vw - 24px))}
.dress::backdrop{background:none}
.dress[open]{box-shadow:0 12px 40px #0005,0 0 0 1px var(--lines)}
.dress .ask{gap:12px}
.opts{display:grid;grid-template-columns:92px 1fr;gap:10px 12px;align-items:center}
.opts>span{color:var(--soft);font-size:15px}
.opts>div{display:flex;flex-wrap:wrap;gap:6px}
.opts button{min-width:44px;min-height:40px;border:0;border-radius:7px;padding:4px 12px;background:none;box-shadow:inset 0 0 0 1px var(--soft);font-size:16px}
.opts [aria-pressed=true]{box-shadow:inset 0 0 0 3px var(--ink);font-weight:600}
.opts .none{background:linear-gradient(to top right,transparent 47%,var(--bad) 47% 53%,transparent 53%)}
.hint{margin:-8px 0 0;color:var(--soft);font-size:15px}
[role=menu]:focus{outline:0}
.box:has(.tots:not([hidden]))~.note{bottom:calc(var(--h) + 14px)}
@media (pointer:coarse){.acts kbd{display:none}.pop button,.acts button,.opts button{min-height:44px}}
@media (max-width:480px){.opts{grid-template-columns:1fr;gap:4px}}
@media (forced-colors:active){.opts button{border:1px solid ButtonText;forced-color-adjust:none}.opts [aria-pressed=true]{outline:3px solid Highlight}}
`;
