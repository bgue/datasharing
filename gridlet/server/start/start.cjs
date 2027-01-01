#!/usr/bin/env node
// Starts the server. In the old way of writing modules, so that an old Node can say that it is too old.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) { console.error('This needs Node 22.13 or later, and here is ' + process.versions.node + '. Get it from https://nodejs.org'); process.exit(1); }
const warn = process.emitWarning; // Node says each time that its database is new
process.emitWarning = function (w) { if (!/SQLite is an experimental/.test(String(w && w.message || w))) warn.apply(process, arguments); };
import('./main.mjs').catch(function (e) { console.error(e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? e.message + '\nTry --help.' : e); process.exit(1); });
