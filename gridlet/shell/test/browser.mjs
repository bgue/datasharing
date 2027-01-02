// The browser the tests run in. GRIDLET_BROWSER=webkit is Safari's engine, chromium (the default) is Chrome's.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

export const engine = process.env.GRIDLET_BROWSER || 'chromium';
if (!['chromium', 'webkit'].includes(engine)) throw Error(`GRIDLET_BROWSER is chromium or webkit, not ${engine}`);
export const webkit = engine === 'webkit';
/** On a Mac, Tab alone passes buttons by. */
export const mac = webkit && process.platform === 'darwin';
export const launch = () => pw[engine].launch();
/** How long to wait for something that should come. GitHub's Macs are sometimes many times slower than any real one; there GRIDLET_PATIENCE makes it longer. Nothing that comes in time waits for it. */
export const patient = ms => ms * (Number(process.env.GRIDLET_PATIENCE) || 1);
/** For a test's options: skips it in Safari's engine, and says why. Only for what the test tool can't do there. */
export const notWebkit = why => ({ skip: webkit && why });

/** The clipboard as another program sees it. Safari lets no page read it unasked, so there a text box is used, as a person would. */
export function clipboard(p) {
  if (!webkit) return { read: () => p.evaluate(() => navigator.clipboard.readText()), write: text => p.evaluate(text => navigator.clipboard.writeText(text), text) };
  const via = (text, keys) => p.evaluate(text => { const a = document.createElement('textarea'); a.id = 'clip'; a.style.cssText = 'position:fixed;top:0;left:0;z-index:99'; a.value = text; document.body.append(a); a.focus(); a.select(); }, text)
    .then(() => p.keyboard.press(keys)).then(() => p.evaluate(() => { const a = document.querySelector('#clip'), v = a.value; a.remove(); return v; }));
  return { read: () => via('', 'ControlOrMeta+v'), write: async text => { await via(text, 'ControlOrMeta+c'); } };
}
/** For newPage and newContext. */
export const mayCopy = webkit ? {} : { permissions: ['clipboard-read', 'clipboard-write'] };

/**
 * A finger that goes down, moves and lifts. In Chrome these are real touches. Safari's engine can only tap, so there the page is
 * sent the events that an iPad sends; that shows what we do with them, but not that an iPad really sends them.
 */
export async function finger(p) {
  if (!webkit) {
    const cdp = await p.context().newCDPSession(p), send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    return { down: (x, y) => send('touchStart', { x, y }), move: (x, y) => send('touchMove', { x, y }), up: () => send('touchEnd') };
  }
  await p.evaluate(() => {
    const capture = Element.prototype.setPointerCapture; // no real pointer has this number
    Element.prototype.setPointerCapture = function (id) { if (id !== 77) capture.call(this, id); };
    let on, at;
    globalThis.finger = (type, x, y) => {
      if (type === 'pointerdown') { on = document.elementFromPoint(x, y); for (let e; (e = on?.shadowRoot?.elementFromPoint(x, y)) && e !== on;) on = e; }
      if (type !== 'pointerup') at = { clientX: x, clientY: y };
      on.dispatchEvent(new PointerEvent(type, { ...at, pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, composed: true, buttons: type === 'pointerup' ? 0 : 1 }));
    };
  });
  const send = (...a) => p.evaluate(a => globalThis.finger(...a), a);
  return { down: (x, y) => send('pointerdown', x, y), move: (x, y) => send('pointermove', x, y), up: () => send('pointerup') };
}
