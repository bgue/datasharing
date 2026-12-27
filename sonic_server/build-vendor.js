#!/usr/bin/env node
'use strict';
/* Puts every third-party file the suite uses into sonic_suite/vendor/, so pages load nothing
   from CDNs and the server can send a strict Content-Security-Policy.

     cd sonic_server/vendor && npm ci --ignore-scripts && cd .. && node build-vendor.js

   Versions are pinned in vendor/package.json and checked by vendor/package-lock.json.

   Committed to git (small, and needed when a page is opened straight from a file):
     vendor/suite.css      Tailwind 3.4.17, built from the classes the pages use
     vendor/fonts.css      Inter + JetBrains Mono (latin), and their .woff2 files
     vendor/qrcode.js      qrcode-generator 1.4.4
     vendor/three.min.js   three.js r128
     vendor/samples        recorded instruments: some of the files in @nice2dev/assets-audio-gm 1.0.0 (MIT), copied by hand
   Built at deploy time only (60 MB, see .gitignore and the Dockerfile):
     vendor/mediapipe/hands, vendor/mediapipe/face_mesh, vendor/mediapipe/pose (its smallest model only)

   Run it again after changing Tailwind classes in a page (or pass --css-only). */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const NM = path.join(__dirname, 'vendor', 'node_modules');
const SUITE = path.resolve(process.env.SUITE_DIR || path.join(__dirname, '..', 'sonic_suite'));
const OUT = path.join(SUITE, 'vendor');
const cssOnly = process.argv.includes('--css-only');
const noMediapipe = process.argv.includes('--no-mediapipe');

if (!fs.existsSync(NM)) { console.error('Run "npm ci --ignore-scripts" in sonic_server/vendor first.'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

// 1. Tailwind: the same version the pages used from the Play CDN, built from every page's classes.
const cfg = path.join(OUT, '.tailwind.config.js');
const input = path.join(OUT, '.tailwind.in.css');
fs.writeFileSync(cfg, `module.exports = { content: [${JSON.stringify(path.join(SUITE, '*.html'))}, ${JSON.stringify(path.join(SUITE, '*.js'))}] };\n`);
fs.writeFileSync(input, '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
execFileSync(process.execPath, [path.join(NM, 'tailwindcss', 'lib', 'cli.js'), '-c', cfg, '-i', input, '-o', path.join(OUT, 'suite.css'), '--minify'], { stdio: 'inherit' });
fs.rmSync(cfg); fs.rmSync(input);
if (cssOnly) process.exit(0);

// 2. Fonts (latin subset; the pages are in English).
const faces = [];
for (const [pkg, family, weights] of [['inter', 'Inter', [400, 500, 600, 700, 800, 900]], ['jetbrains-mono', 'JetBrains Mono', [400, 500, 600, 700]]]) {
  for (const w of weights) {
    const file = `${pkg}-latin-${w}-normal.woff2`;
    copy(path.join(NM, '@fontsource', pkg, 'files', file), path.join(OUT, 'fonts', file));
    faces.push(`@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${w};src:url(fonts/${file}) format('woff2')}`);
  }
}
fs.writeFileSync(path.join(OUT, 'fonts.css'), '/* Inter and JetBrains Mono (SIL Open Font License), from @fontsource */\n' + faces.join('\n') + '\n');

// 3. Scripts
copy(path.join(NM, 'qrcode-generator', 'qrcode.js'), path.join(OUT, 'qrcode.js'));
copy(path.join(NM, 'three', 'build', 'three.min.js'), path.join(OUT, 'three.min.js'));

// 4. MediaPipe (hand, face and body tracking): the script plus the wasm and model files it fetches.
if (!noMediapipe) {
  for (const pkg of ['hands', 'face_mesh', 'pose']) {
    const from = path.join(NM, '@mediapipe', pkg);
    for (const f of fs.readdirSync(from)) {
      if (/\.(js|wasm|data|binarypb|tflite)$/.test(f) && !/^pose_landmark_(full|heavy)/.test(f)) copy(path.join(from, f), path.join(OUT, 'mediapipe', pkg, f));
    }
    copy(path.join(from, 'package.json'), path.join(OUT, 'mediapipe', pkg, 'package.json'));
  }
}
console.log('vendor files written to ' + OUT);
