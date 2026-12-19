#!/usr/bin/env bash
# Close-up (interior) orbit test: short overview orbit, then 60 frames close to the model centre.
cd "$(dirname "$0")/.."
for m in Ifc2x3_SampleCastle Synth_M Synth_L; do for v in legacy webifc frag frag-full; do
  CLOSE_FRAMES=60 OUT_FILE=results/closeup.jsonl node scripts/run-browser-bench.mjs "$v" "$m" 10 > /dev/null
done; done
