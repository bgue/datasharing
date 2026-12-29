// The browser the tests run in. GRIDLET_BROWSER=webkit is Safari's engine, chromium (the default) is Chrome's.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export let pw; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }

export const engine = process.env.GRIDLET_BROWSER || 'chromium';
if (!['chromium', 'webkit'].includes(engine)) throw Error(`GRIDLET_BROWSER is chromium or webkit, not ${engine}`);
export const webkit = engine === 'webkit';
export const launch = () => pw[engine].launch();
/** For a test's options: skips it in Safari's engine, and says why. Only for what the test tool can't do there. */
export const notWebkit = why => ({ skip: webkit && why });
