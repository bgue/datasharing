"""Long runs, to have something to measure against:  python tune/make_best.py train|valid [seconds]"""
import sys

from problems import files
from run import batch, yardstick

fs, sec = files(sys.argv[1]), float(sys.argv[2]) if len(sys.argv) > 2 else 60
runs = batch([(p, sec, seed) for p in fs.values() for seed in (11, 12)] )
for k, (n, p) in enumerate(fs.items()):
    yardstick(n, p, [runs[2 * k]["front"], runs[2 * k + 1]["front"]])
    print(n, [r["front"][0][0] for r in runs[2 * k:2 * k + 2]], [len(r["front"]) for r in runs[2 * k:2 * k + 2]], runs[2 * k]["steps"])
