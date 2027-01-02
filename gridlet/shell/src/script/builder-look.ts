// How the dialog builder looks, on top of look.ts.
export const css = `
.build h3{margin:14px 0 4px;font-size:calc(15px*var(--times));font-weight:600;color:var(--soft)}
.build .hint{margin:0;font-size:calc(14px*var(--times));color:var(--soft)}
.build ol{list-style:none;margin:0;padding:0;border:1px solid var(--lines);border-radius:9px;overflow:clip}
.build li+li{border-top:1px solid var(--lines)}
.fold{display:flex;align-items:baseline;gap:12px;width:100%;min-height:48px;padding:12px 14px;border:0;background:none;color:inherit;font:inherit;text-align:left}
.fold b{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}
.fold span{flex:none;color:var(--soft);font-size:calc(14px*var(--times))}
.fold::after{content:"";flex:none;width:7px;height:7px;border:solid var(--soft);border-width:0 2px 2px 0;transform:translateY(-3px) rotate(45deg)}
.fold[aria-expanded=true]::after{transform:rotate(-135deg)}
.fold[aria-expanded=true]{box-shadow:inset 4px 0 0 var(--ink)}
.fold:focus-visible{outline-offset:-3px}
.unfold{display:grid;gap:14px;padding:4px 14px 10px;box-shadow:inset 4px 0 0 var(--ink)}
.unfold pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:calc(14px*var(--times));color:var(--soft)}
.moves,.adds{display:flex;flex-wrap:wrap;gap:4px 22px}
.build .quiet[aria-disabled=true]{opacity:.45;text-decoration:none;cursor:default}
.build .foot .say{flex:1 1 100%;color:var(--bad);font-size:calc(16px*var(--times))}
.build .foot .say:empty{display:none}
`;
