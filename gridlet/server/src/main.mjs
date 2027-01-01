#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { Google } from './google.mjs';
import { mailer } from './passing.mjs';
import { start } from './server.mjs';
import { Store } from './store.mjs';
import { join, resolve } from 'node:path';
const HELP = `Shares Gridlet forms by link, and keeps what people hand in.

  gridlet-server [--data ./data] [--port 8080] [--host 127.0.0.1] [--proxy] [--google key.json] [--mail mail.json]

  --data      the folder for everything it keeps
  --host      0.0.0.0 to be reached from other machines
  --proxy     it stands behind a proxy that brings https and sets X-Forwarded-For
  --google    the key file of a Google service account, to pass entries on to Google Sheets
  --mail      a file with your mail server, to tell you by mail when entries come: { "host", "port", "user", "password", "from" }
  --new-key   makes a new key for the owner. The old one stops working`;
const { values: v } = parseArgs({ options: { data: { type: 'string', default: './data' }, port: { type: 'string', default: '8080' }, host: { type: 'string', default: '127.0.0.1' }, proxy: { type: 'boolean', default: false }, google: { type: 'string' }, mail: { type: 'string' }, 'new-key': { type: 'boolean' }, help: { type: 'boolean' } } });
if (v.help) console.log(HELP);
else if (v['new-key']) { const s = new Store(join(v.data, 'gridlet.db')); console.log(`Your new key, shown only now:\n\n    ${s.newKey()}\n`); s.close(); }
else {
  const file = async (name, f) => { if (!name) return null; try { return await f(JSON.parse(await readFile(name, 'utf8'))); } catch (e) { console.error(`${name}: ${e instanceof SyntaxError ? 'This isn\'t JSON.' : e.message}`); process.exit(1); } }; // never shows what is in it
  const s = await start({ data: v.data, port: +v.port, host: v.host, proxy: v.proxy, google: await file(v.google, k => new Google(k)), mail: await file(v.mail, mailer) }).catch(e => {
    console.error(e.code === 'EADDRINUSE' ? `Something else uses port ${v.port} already. Try another, such as --port ${+v.port + 1}.` : e.code === 'EACCES' ? `This isn't allowed: ${e.message}` : e.message); process.exit(1);
  });
  console.log(`Ready. Open this in a browser on this computer, and give your key:\n\n    http://${v.host === '0.0.0.0' ? '127.0.0.1' : v.host}:${s.port}/\n\nEverything is kept in ${resolve(v.data)}. To stop, press Ctrl C.`);
  for (const sign of ['SIGINT', 'SIGTERM']) process.once(sign, () => { void s.close().then(() => process.exit(0)); });
}
