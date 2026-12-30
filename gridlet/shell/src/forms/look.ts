/** The form covers the sheet. Colours and sizes are the grid's own (grid/look.ts), and buttons are script/look.ts's. */
export const css = `
.form{position:absolute;inset:0;z-index:20;overflow:auto;scroll-padding:24px 0 96px;background:var(--paper);color:var(--ink);font-family:var(--font,inherit);font-size:17px;line-height:1.4;border-radius:var(--corner)}
.form form{max-width:600px;min-height:100%;margin:0 auto;padding:24px 20px 0;display:flex;flex-direction:column;gap:20px}
.form header{display:flex;align-items:center;gap:4px}
.form h2{flex:1;margin:0;font-size:24px;font-weight:600;line-height:1.25;overflow-wrap:anywhere}
.form h2:focus{outline:0}
.form .where{color:var(--soft);font-size:15px;white-space:nowrap;padding:0 4px}
.form .x{margin:0 -12px 0 0}.form .go{margin:0;width:44px;padding:0 0 4px;font-size:28px;line-height:1}
.form .go[disabled]{opacity:.3;cursor:default}
.fields{display:grid;gap:20px}
.field{display:grid;gap:6px}
.field label,.field .label{font-weight:600}
.field input:not([type=checkbox]),.field select,.field textarea{font:inherit;color:inherit;width:100%;min-height:48px;margin:0;padding:10px 12px;border:1px solid var(--soft);border-radius:8px;background:var(--paper)}
.field textarea{resize:vertical}
.ticks{display:grid}.field .ticks[hidden]{display:none}.field .ticks .tick{display:flex;align-items:center;gap:12px;min-height:44px;font-weight:400;cursor:pointer}
.ticks input{flex:none;width:22px;height:22px;margin:0;accent-color:var(--ink)}
.photo{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}.photo .look{flex-basis:100%}.photo .look:empty{display:none}
.photo canvas{display:block;max-width:100%;max-height:260px;border-radius:8px}
.photo .pick{position:relative;display:flex;align-items:center;min-height:48px;padding:0 16px;border:1px solid var(--soft);border-radius:8px;cursor:pointer;overflow:hidden}
.field .photo input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}.pick:focus-within{outline:2px solid var(--ink);outline-offset:-1px}
.field :is(input:not([type=checkbox]),select,textarea):focus{outline:2px solid var(--ink);outline-offset:-1px}
.field [aria-invalid=true]{border:2px solid var(--bad)}
.field output{min-height:28px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.field .wrong,.field .hint{margin:0}
.form .foot{position:sticky;bottom:0;margin:auto -4px 0;padding:12px 4px max(16px,env(safe-area-inset-bottom));background:var(--paper);flex-wrap:wrap;border-top:1px solid var(--lines)}
.form .key{min-height:48px;font-size:17px}
.form .key[aria-disabled=true]{opacity:.45}
.state{flex:1 1 220px;margin:0;font-size:15px}
.state.bad{color:var(--bad)}
.two{width:100%;border-collapse:collapse;font-size:16px}
.two th,.two td{padding:8px 10px 8px 0;text-align:left;border-bottom:1px solid var(--lines);overflow-wrap:anywhere;vertical-align:top}
.two thead th{color:var(--soft);font-weight:400;font-size:14px}
.queue{list-style:none;margin:0;padding:0}
.queue li{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px;padding:8px 0;border-bottom:1px solid var(--lines)}
.queue li>span{flex:1 1 160px;min-width:0;overflow-wrap:anywhere}
.queue small{display:block;color:var(--soft);font-size:14px}.queue small.bad{color:var(--bad)}
.out{flex:none;border:0;border-radius:7px;padding:7px 12px;background:none;box-shadow:inset 0 0 0 1px var(--soft);font-size:14px;white-space:nowrap}
.out.bad{color:var(--bad);box-shadow:inset 0 0 0 1px var(--bad);font-weight:600}
@media (pointer:coarse){.out{min-height:44px}}
.narrow .out{order:2}
.checks summary{min-height:44px;display:list-item;padding:10px 0;font-weight:600;cursor:pointer}
.checks details>div{display:grid;gap:14px}
.checks .hint{margin:0}
.checks .pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.checks label{display:grid;gap:6px}
.checks .tick{display:flex;align-items:center;gap:12px;min-height:44px}
.checks .tick input{flex:none;width:22px;height:22px;accent-color:var(--ink)}
@media (forced-colors:active){.out{border:1px solid ButtonText}}
`;
