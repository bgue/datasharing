#!/usr/bin/env python3
"""Aggregate results/browser.jsonl + results/convert.log into results/summary.md and charts."""
import json
import os
import statistics
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
R = os.path.join(ROOT, "results")
MODELS = ["Ifc4_Revit_ARC", "Ifc4_Revit_MEP", "Ifc2x3_Duplex_Plumbing", "Ifc2x3_SampleCastle", "Synth_S", "Synth_M", "Synth_L"]
VIEWERS = ["legacy", "webifc", "frag-ifc", "frag", "frag-full"]
LABEL = {
    "legacy": "web-ifc-viewer 1.0.218",
    "webifc": "web-ifc 0.0.81 + three (merged)",
    "frag-ifc": "Fragments: IFC→frag in browser",
    "frag": "Fragments: .frag (default LOD)",
    "frag-full": "Fragments: .frag (LOD off)",
}

runs = defaultdict(list)
for line in open(os.path.join(R, "browser.jsonl")):
    d = json.loads(line)
    runs[(d["model"], d["viewerKey"])].append(d)
conv = {}
for line in open(os.path.join(R, "convert.log")):
    line = line.strip()
    if line.startswith("{"):
        d = json.loads(line)
        conv[d["file"].removesuffix(".ifc")] = d


def med(rs, k):
    v = [r[k] for r in rs if r.get("ok") and r.get(k) is not None]
    return statistics.median(v) if v else None


def fmt_s(ms):
    return "—" if ms is None else (f"{ms/1000:.1f} s" if ms >= 1000 else f"{ms:.0f} ms")


def ifc_mb(m):
    return os.path.getsize(os.path.join(ROOT, "models", m + ".ifc")) / 2**20


summary = {}
out = ["# Results (median of runs; synthetic models: 1 run)\n"]
out.append("## Model inventory and offline IFC → .frag conversion (Node, @thatopen/fragments IfcImporter)\n")
out.append("| Model | IFC size | Elements w/ geometry | Triangles (full) | .frag size | Ratio | Convert time | Convert peak RSS |")
out.append("|---|---|---|---|---|---|---|---|")
for m in MODELS:
    c = conv.get(m)
    el = med(runs[(m, "webifc")], "elementsWithGeometry") or med(runs[(m, "frag")], "elementsWithGeometry")
    tri = med(runs[(m, "frag-full")], "triangles") or med(runs[(m, "webifc")], "triangles")
    if c:
        out.append(f"| {m} | {ifc_mb(m):.0f} MB | {el or '—':,} | {tri or 0:,.0f} | {c['fragBytes']/2**20:.1f} MB | {ifc_mb(m)/(c['fragBytes']/2**20):.1f}× | {fmt_s(c['convertMs'])} | {c['peakRssMB']:,} MB |"
                   if el else f"| {m} | {ifc_mb(m):.0f} MB | — | — | {c['fragBytes']/2**20:.1f} MB | {ifc_mb(m)/(c['fragBytes']/2**20):.1f}× | {fmt_s(c['convertMs'])} | {c['peakRssMB']:,} MB |")

metrics = [
    ("loadMs", "Time to model loaded & on screen", fmt_s),
    ("peakDeltaMB", "Peak browser memory (all Chromium processes, above idle)", lambda v: "—" if v is None else f"{v:,.0f} MB"),
    ("heapAfterLoadMB", "JS heap after load", lambda v: "—" if v is None else f"{v:,.0f} MB"),
    ("fps", "Orbit FPS (software GL, relative only)", lambda v: "—" if v is None else f"{v:.1f}"),
    ("triangles", "Triangles drawn in first frame", lambda v: "—" if v is None else f"{v:,.0f}"),
    ("drawCalls", "Draw calls in first frame", lambda v: "—" if v is None else f"{v:,.0f}"),
]
for rs in runs.values():
    for r in rs:
        if r.get("peakProcRssMB") is not None:
            r["peakDeltaMB"] = r["peakProcRssMB"] - r.get("baselineProcRssMB", 0)

for key, title, f in metrics:
    out.append(f"\n## {title}\n")
    out.append("| Model | " + " | ".join(LABEL[v] for v in VIEWERS) + " |")
    out.append("|---|" + "---|" * len(VIEWERS))
    for m in MODELS:
        cells = []
        for v in VIEWERS:
            rs = runs.get((m, v), [])
            if not rs:
                cells.append("n/a")
            elif not any(r.get("ok") for r in rs):
                cells.append("❌ " + rs[0]["error"][:60].replace("|", "/"))
            else:
                val = med(rs, key)
                cells.append(f(val))
                summary.setdefault(m, {}).setdefault(v, {})[key] = val
        out.append(f"| {m} ({ifc_mb(m):.0f} MB) | " + " | ".join(cells) + " |")

# Close-up (interior) orbit
cp = os.path.join(R, "closeup.jsonl")
if os.path.exists(cp):
    close = {}
    for line in open(cp):
        d = json.loads(line)
        close[(d["model"], d["viewerKey"])] = d
    cv = ["legacy", "webifc", "frag", "frag-full"]
    out.append("\n## Close-up orbit inside the model: FPS / p95 frame time / triangles drawn\n")
    out.append("| Model | " + " | ".join(LABEL[v] for v in cv) + " |")
    out.append("|---|" + "---|" * len(cv))
    for m in MODELS:
        if not any((m, v) in close for v in cv):
            continue
        cells = []
        for v in cv:
            d = close.get((m, v))
            cells.append("n/a" if not d else (f"{d['closeFps']:.1f} fps / {d['closeP95FrameMs']:.0f} ms / {d['closeTriangles']/1e6:.2f} M tris" if d.get("ok") else "❌"))
            if d and d.get("ok"):
                summary.setdefault(m, {}).setdefault(v, {}).update(closeFps=d["closeFps"], closeTriangles=d["closeTriangles"])
        out.append(f"| {m} ({ifc_mb(m):.0f} MB) | " + " | ".join(cells) + " |")

# Transfer sizes
gp = os.path.join(R, "gzip-sizes.txt")
if os.path.exists(gp):
    out.append("\n## Bytes over the wire\n")
    out.append("| Model | IFC | IFC gzip | .frag | .frag gzip |")
    out.append("|---|---|---|---|---|")
    for line in open(gp):
        m, gi, gf = line.split()
        out.append(f"| {m} | {ifc_mb(m):.1f} MB | {int(gi)/2**20:.1f} MB | {conv[m]['fragBytes']/2**20:.1f} MB | {int(gf)/2**20:.1f} MB |")

open(os.path.join(R, "summary.md"), "w").write("\n".join(out) + "\n")
json.dump({"browser": summary, "convert": conv}, open(os.path.join(R, "summary.json"), "w"), indent=1)

# Charts
try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colors = {"legacy": "#9a9a9a", "webifc": "#5b8bd9", "frag-ifc": "#f0b44c", "frag": "#2e9e6a", "frag-full": "#7fcfa6"}
    fig, axes = plt.subplots(1, 3, figsize=(18, 5.5))
    for ax, (key, title, ylab, logy) in zip(axes, [
        ("loadMs", "Time to model on screen", "seconds (log)", True),
        ("peakDeltaMB", "Peak browser memory", "MB (log)", True),
        ("fps", "Orbit FPS, overview (SwiftShader; relative)", "frames / s (log)", True),
    ]):
        xs = range(len(MODELS))
        w = 0.16
        for i, v in enumerate(VIEWERS):
            ys = []
            for m in MODELS:
                val = summary.get(m, {}).get(v, {}).get(key)
                ys.append((val / 1000 if key == "loadMs" else val) if val is not None else 0)
            ax.bar([x + (i - 2) * w for x in xs], ys, w, label=LABEL[v], color=colors[v])
            for x, y in zip(xs, ys):
                if y == 0:
                    ax.text(x + (i - 2) * w, ax.get_ylim()[0] if not logy else 0.1, "×", ha="center", color="#c0392b", fontsize=9)
        ax.set_xticks(list(xs))
        ax.set_xticklabels([f"{m}\n{ifc_mb(m):.0f} MB" for m in MODELS], rotation=35, ha="right", fontsize=8)
        ax.set_title(title)
        ax.set_ylabel(ylab)
        if logy:
            ax.set_yscale("log")
        ax.grid(axis="y", alpha=0.3)
    axes[0].legend(fontsize=8, loc="upper left")
    fig.tight_layout()
    fig.savefig(os.path.join(R, "charts.png"), dpi=110)
except ImportError:
    pass
print("\n".join(out))
