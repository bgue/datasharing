#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { parseArgs } from 'node:util';
import { start } from './server.mjs';
import { Store } from './store.mjs';
import { join } from 'node:path';
const HELP = `Shares Gridlet forms by link, and keeps what people hand in.

  node --disable-warning=ExperimentalWarning main.mjs [--data ./data] [--port 8080] [--host 127.0.0.1] [--proxy]

  --data      the folder for everything it keeps
  --host      0.0.0.0 to be reached from other machines
  --proxy     it stands behind a proxy that brings https and sets X-Forwarded-For
  --new-key   makes a new key for the owner. The old one stops working`;
const { values: v } = parseArgs({ options: { data: { type: 'string', default: './data' }, port: { type: 'string', default: '8080' }, host: { type: 'string', default: '127.0.0.1' }, proxy: { type: 'boolean', default: false }, 'new-key': { type: 'boolean' }, help: { type: 'boolean' } } });
if (v.help) console.log(HELP);
else if (v['new-key']) { const s = new Store(join(v.data, 'gridlet.db')); console.log(`Your new key, shown only now:\n\n    ${s.newKey()}\n`); s.close(); }
else {
  const s = await start({ data: v.data, port: +v.port, host: v.host, proxy: v.proxy }); console.log(`Ready: http://${v.host}:${s.port}/`);
  for (const sign of ['SIGINT', 'SIGTERM']) process.once(sign, () => { void s.close().then(() => process.exit(0)); });
}
