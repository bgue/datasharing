import { Grid, type GridOptions } from '../../src/grid/grid';
import { pretendCore, type Setup } from './core';

const STALL = [['Lemonade', '1.5', '12'], ['Cookies', '.75', '20'], ['Muffins', '2', 'lots'], ['Juice', '1.25', '6']];
const stall = (): Setup => ({
  rows: 4, given: (r, c) => STALL[r]?.[c] ?? '', rules: {}, styles: { 1: { format: '0.00' }, 3: { format: '0.00' } },
  columns: [{ col: 0, name: 'item', px: 140 }, { col: 1, name: 'price' }, { col: 2, name: 'quantity' }],
});
function start(sheet: 'stall' | 'million', setup: Setup = {}, options: GridOptions = {}) {
  const old = document.querySelector('grid-let')!, el = document.createElement('grid-let'); old.replaceWith(el);
  const core = pretendCore({ ...(sheet === 'stall' ? stall() : {}), ...setup });
  const grid = new Grid(el, core, { onDo: () => { done.push('do'); }, onMenu: () => { done.push('menu'); }, ...options });
  return Object.assign(window, { core, grid, done })
}
const done: string[] = [];
Object.assign(window, { start });
start(location.search.includes('stall') ? 'stall' : 'million');
