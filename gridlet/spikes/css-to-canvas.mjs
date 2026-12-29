// Spike: can ordinary host CSS style cells that are painted on a canvas?
// Idea: hidden probe elements in the shadow root expose ::part names; we read their computed style and paint with it.
// Run: node spikes/css-to-canvas.mjs   (needs Playwright + Chromium)
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
const b = await pw.chromium.launch(), p = await b.newPage();
await p.setContent(`<style id=s>grid-let{--accent:rgb(1,2,3)} grid-let::part(cell){font:italic 600 18px Georgia;color:rgb(10,20,30)} grid-let::part(money){color:rgb(0,99,0)}</style><grid-let></grid-let>`);
console.log(await p.evaluate(async () => {
  const el = document.querySelector('grid-let'), root = el.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>i{position:absolute;visibility:hidden;font:13px Arial;background:var(--accent);transition:color 1ms,font-size 1ms,background-color 1ms}</style>`;
  const probe = part => { const i = document.createElement('i'); i.setAttribute('part', part); root.append(i); return i; };
  const cell = probe('cell'), money = probe('cell money'), read = e => { const c = getComputedStyle(e); return [c.font, c.color, c.backgroundColor].join(' | '); };
  await new Promise(r => setTimeout(r, 50));
  const out = { cell: read(cell), money: read(money) };
  const ctx = document.createElement('canvas').getContext('2d'); ctx.font = getComputedStyle(cell).font; out.canvasFont = ctx.font;
  const seen = new Set(); root.addEventListener('transitionrun', e => seen.add(e.propertyName));
  document.getElementById('s').textContent += 'grid-let{--accent:rgb(9,9,9)} grid-let::part(cell){font-size:22px;color:red}';
  await new Promise(r => setTimeout(r, 100));
  out.changeNoticed = [...seen]; out.after = read(cell);
  // A host's ::part rule beats a normal inline style inside the component, so our own layers must be marked !important.
  const plain = probe('cell'); plain.style.cssText = 'color:rgb(1,1,1);transition:none'; out.ownStyleWins = getComputedStyle(plain).color === 'rgb(1, 1, 1)';
  plain.style.cssText = 'color:rgb(1,1,1)!important;transition:none!important'; out.ownStyleWinsWithImportant = getComputedStyle(plain).color === 'rgb(1, 1, 1)';
  const make = i => { const e = probe('cell'); e.style.cssText = `font-size:${10 + i % 30}px!important;color:rgb(${i % 256},${i >> 2},9)!important;font-weight:${100 + i % 9 * 100}!important;transition:none!important`; return e; };
  const t = performance.now(), many = Array.from({ length: 1000 }, (_, i) => make(i)), seenStyles = new Set(many.map(read)); out.msToMakeAndRead1000 = +(performance.now() - t).toFixed(1); out.distinctStyles = seenStyles.size;
  return out;
}));
await b.close();
