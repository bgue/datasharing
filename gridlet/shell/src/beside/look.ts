export const css = `
.beside{flex:none;display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--lines);background:var(--paper);outline-offset:-2px;font-size:var(--say);line-height:1.45}
.beside .pull{display:none;width:100%;min-height:max(48px,var(--press));align-items:center;justify-content:space-between;gap:12px;padding:8px 14px;border:0;background:var(--head);font-weight:600;text-align:left}
.beside .pull span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.beside .pull::after{content:"";flex:none;width:9px;height:9px;margin:5px 5px 0 0;border:solid;border-width:2px 0 0 2px;transform:rotate(45deg)}
.beside.open .pull::after{margin:-5px 5px 0 0;transform:rotate(225deg)}
.beside .about{flex:1;min-height:0;overflow:auto;padding:16px 18px;overscroll-behavior:contain}
.beside h3{margin:0 0 4px;font-size:var(--title);font-weight:600;line-height:1.3;overflow-wrap:anywhere}
.beside h4{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:14px 0 0;font-size:var(--small);font-weight:600;color:var(--soft)}
.beside p{margin:2px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.beside .bad{color:var(--bad)}.beside .none-yet{color:var(--soft)}
.beside a{color:inherit;text-underline-offset:3px}
.beside .quiet{flex:none;min-height:var(--press);padding:4px 8px;margin-right:-8px;border:0;border-radius:var(--round);background:none;font-weight:600;font-size:var(--small);color:var(--ink);text-decoration:underline;text-underline-offset:3px}
.beside .quiet[aria-disabled=true]{opacity:.45;cursor:default;text-decoration:none}
.beside .add{display:flex;flex-wrap:wrap;gap:0 14px;margin:14px 0 0 -8px}
.beside .edit{display:grid;gap:8px;margin-top:6px}
.beside textarea{width:100%;padding:8px 10px;border:1px solid var(--field);border-radius:var(--round);background:var(--paper);font-size:var(--type);line-height:1.45;resize:vertical}
.beside .edit div{display:flex;gap:8px;align-items:center}
.beside .edit .key{border:0;border-radius:var(--round);min-height:var(--press);padding:7px 18px;font-weight:600;background:var(--accent);color:var(--on-accent)}
.beside footer{flex:none;display:flex;align-items:center;justify-content:space-between;padding:6px 14px 6px 10px;border-top:1px solid var(--lines);color:var(--soft);font-size:var(--small);font-variant-numeric:tabular-nums}
.beside footer .quiet{margin:0}
.low .beside{border:0;border-top:1px solid var(--edge);max-height:72%}
.low .beside .pull{display:flex}.low .beside:not(.open) :is(.about,footer){display:none}.low .beside h3{display:none}.low .beside .about{padding-top:0}
@media (forced-colors:active){.beside .key{border:1px solid ButtonText}}
`;
