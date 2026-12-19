#!/usr/bin/env bash
# Runs the full browser matrix sequentially (one fresh Chromium per run, nothing else in parallel).
set -u
cd "$(dirname "$0")/.."
REAL="Ifc4_Revit_ARC Ifc4_Revit_MEP Ifc2x3_Duplex_Plumbing Ifc2x3_SampleCastle"
SYNTH="Synth_S Synth_M Synth_L"
VIEWERS="legacy webifc frag-ifc frag frag-full"
for m in $REAL; do for rep in 1 2 3; do for v in $VIEWERS; do
  node scripts/run-browser-bench.mjs "$v" "$m" 120 | cut -c1-160
done; done; done
for m in $SYNTH; do for v in $VIEWERS; do
  [ "$v" != "legacy" ] && [ "$v" != "webifc" ] && [ "$v" != "frag-ifc" ] && [ ! -f "frag/$m.frag" ] && { echo "skip $v $m (no .frag)"; continue; }
  node scripts/run-browser-bench.mjs "$v" "$m" 60 | cut -c1-160
done; done
