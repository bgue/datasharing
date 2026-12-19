#!/usr/bin/env bash
# Install both viewer stacks, fetch the public sample models, generate the synthetic ones, bundle the pages.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd modern && npm ci --no-audit --no-fund)
(cd legacy && npm ci --no-audit --no-fund)
mkdir -p models frag results/shots
BASE=https://raw.githubusercontent.com/youshengCode/IfcSampleFiles/main
for f in Ifc4_Revit_ARC Ifc4_Revit_MEP Ifc2x3_Duplex_Plumbing Ifc2x3_SampleCastle; do
  [ -f "models/$f.ifc" ] || curl -fL -o "models/$f.ifc" "$BASE/$f.ifc"
done
python3 scripts/gen_synthetic_ifc.py models/Synth_S.ifc --storeys 25 --bays 12
python3 scripts/gen_synthetic_ifc.py models/Synth_M.ifc --storeys 40 --bays 15
python3 scripts/gen_synthetic_ifc.py models/Synth_L.ifc --storeys 50 --bays 20
legacy/node_modules/.bin/esbuild src/legacy.js --bundle --format=iife --outfile=dist/legacy.js \
  --alias:three=./legacy/node_modules/three --alias:web-ifc-viewer=./legacy/node_modules/web-ifc-viewer
NODE_PATH=modern/node_modules modern/node_modules/.bin/esbuild src/webifc.js src/frag.js --bundle --format=iife --outdir=dist
for m in Ifc4_Revit_ARC Ifc4_Revit_MEP Ifc2x3_Duplex_Plumbing Ifc2x3_SampleCastle Synth_S Synth_M Synth_L; do
  node --max-old-space-size=12000 scripts/convert-frag.mjs "models/$m.ifc" "frag/$m.frag" | tee -a results/convert.log
done
