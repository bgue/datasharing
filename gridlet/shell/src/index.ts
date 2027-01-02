// The package: `createGridlet` and `<grid-let>`, showing the grid unless the host names another view.
import { defaults } from './bridge/gridlet';
import { GridView } from './join/index';
defaults.view = ({ show, scripts, line, titles, addresses, style, textSize }) => new GridView({ show, scripts, line, titles, addresses, style, textSize });
export * from './bridge/index';
/** For a host that wants to add to the grid, as in `view: () => new GridView({ line: false })`. */
export { GridView };
