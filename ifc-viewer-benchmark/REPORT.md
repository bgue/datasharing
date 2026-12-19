# That Open Fragments vs web-ifc viewer for large IFC models

**Date:** 2026-12-19 · **Raw tables:** [`results/summary.md`](results/summary.md) · **Raw data:** `results/*.jsonl` · **Charts:** [`results/charts.png`](results/charts.png)

## What was compared

| Key | Stack | What it represents |
|---|---|---|
| `legacy` | **web-ifc-viewer 1.0.218** (web-ifc 0.0.39, web-ifc-three, three r135) | The "web-ifc viewer" as published on npm. It was last released in July 2023 and is deprecated. |
| `webifc` | **web-ifc 0.0.81 + three r187**, geometry streamed and merged per colour on the main thread | A control: the same approach as the legacy viewer, built on the current engine. It separates "newer web-ifc" from "the Fragments architecture". |
| `frag-ifc` | **@thatopen/fragments 3.6.2**, IFC → Fragments conversion in the browser, then load | The first-open path: a user drops a raw IFC into a Fragments app. |
| `frag` | **@thatopen/fragments 3.6.2**, pre-converted `.frag`, default settings | The production path: convert once on a server, then serve the `.frag`. |
| `frag-full` | Same as `frag` with `LodMode.ALL_VISIBLE` | Apples-to-apples rendering. LOD and culling are off, so it draws the same triangles as the web-ifc viewers. |

### Models

- **Real exports** from [youshengCode/IfcSampleFiles](https://github.com/youshengCode/IfcSampleFiles): Revit ARC (13 MB), Revit MEP (28 MB), Duplex Plumbing (30 MB) and Sample Castle (ArchiCAD, 47 MB).
- **Synthetic towers** for scale: S = 99 MB, M = 248 MB, L = 556 MB, with up to 117k elements, 1.75M IFC entities and 18.2M triangles.
  - They were made by `scripts/gen_synthetic_ifc.py`. Each one mixes unique extrusions (walls and slabs), instanced `IfcMappedItem` (columns and windows), unique tessellated meshes (furniture) and one property set per element.
  - No public IFC larger than about 50 MB could be downloaded here, so the synthetic models stand in for big real projects.

### How it was measured

- Every run used a fresh headless Chromium (1280×720) driven by Playwright. Runs were sequential, with nothing else running.
- Real models were run 3 times and the median is reported. Synthetic models were run once.
- **Load time:** from the start of the call until the model is fully on screen. For Fragments this includes `update(true)` until the tiles stop loading.
- **Memory:** the peak RSS of the whole Chromium process tree, sampled every 100 ms, minus idle. The JS heap is reported separately.
- **FPS:** a 120-frame camera orbit around the whole model. A second test orbits close to the centre of the model, inside the building.
- ⚠️ **No GPU was available.** WebGL ran on SwiftShader, which is software rendering. Treat the FPS values as relative, not absolute. GPU buffers also live in system RAM here, so the memory figures include geometry that a real GPU would keep in VRAM.
- Every viewer was checked to show the same model. Elements with geometry match exactly between web-ifc and Fragments (for example 446/446 and 116,821/116,821). Screenshots are in `results/shots/`.

![charts](results/charts.png)

## Headline results

### 1. Load time: pre-converted `.frag` loads 1.6–2.6× faster than web-ifc on real models. On very large models, current web-ifc is still slightly faster to first frame.

| Model | web-ifc-viewer (legacy) | web-ifc 0.0.81 (control) | **Fragments .frag** | Fragments IFC→frag in browser |
|---|---|---|---|---|
| Revit MEP 28 MB | 2.0 s | 1.6 s | **0.62 s** | 6.3 s |
| Castle 47 MB | 1.4 s | 1.3 s | **0.80 s** | 7.6 s |
| Synth S 99 MB | 38.1 s | **3.8 s** | 5.6 s | 54 s |
| Synth M 248 MB | 94.7 s | **9.3 s** | 13.8 s | 142 s |
| Synth L 556 MB | 220 s | **19.1 s** | 24.2 s | 315 s |

- **The legacy web-ifc-viewer is 10–11× slower than current web-ifc on the 99–556 MB models.** On the real 13–47 MB files it is only 1.1–1.3× slower. Most of the gap is the old engine (web-ifc 0.0.39), not the viewer's design. It did not crash: it loaded the 556 MB model in 3.7 minutes.
- **Opening a raw IFC in a Fragments app is the slowest path**, at about 3–16× the time of plain web-ifc. This is because the importer does geometry and properties conversion before anything is shown. Fragments is meant to be used with an offline conversion step.
- In this test, files were served from localhost, so the time is compute only. On a real network, `.frag` also wins on bytes for real models: it is 1.5–4.5× smaller than gzipped IFC and 7–21× smaller than raw IFC. The synthetic IFCs are unrealistically repetitive, so they gzip better than their `.frag` (87 MB vs 115 MB for L). Treat the synthetic transfer numbers as a worst case for Fragments.

### 2. Rendering: Fragments' LOD and culling roughly double the frame rate on large models, and give up to 3× in interior views

Overview orbit FPS (SwiftShader, relative):

| Model | legacy | web-ifc | **Fragments** | Fragments LOD off |
|---|---|---|---|---|
| Revit MEP | 6.2 | 10.6 | **28.8** | 12.4 |
| Synth M | 0.6 | 0.9 | **1.8** | 1.2 |
| Synth L | 0.3 | 0.5 | **1.2** | 0.6 |

Close-up orbit inside the building:

| Model | legacy | web-ifc | **Fragments** | Fragments LOD off |
|---|---|---|---|---|
| Synth M | 0.8 fps, 8.2 M tris | 1.4 fps, 8.2 M tris | **3.2 fps, 0.97 M tris** | 1.6 fps |
| Synth L | 0.4 fps, 18.2 M tris | 0.7 fps, 18.4 M tris | **1.6 fps, 2.2 M tris** | 0.7 fps |

- With LOD off, Fragments renders at about the same speed as the merged web-ifc mesh. The win comes from **drawing 2–8× fewer triangles**: frustum culling, dropping small or far objects, and wireframe or box LODs. The renderer itself is not faster per triangle.
- The trade-off is draw calls. Fragments issued about 3,000 for Synth L, against 10–11 for the merged meshes. On a real GPU with a fast fragment pipeline this matters more than it does on SwiftShader. Re-check this on target hardware.
- In return, Fragments keeps **per-element identity** (highlight, hide, raycast and properties per item). Merged meshes give that up unless you add extra bookkeeping.

### 3. Memory: Fragments uses much less JS heap, and peak process memory is similar or lower

| Model | legacy heap / peak | web-ifc heap / peak | **Fragments .frag** heap / peak |
|---|---|---|---|
| Revit MEP | 279 MB / 882 MB | 238 MB / 785 MB | **38 MB / 537 MB** |
| Synth M | 3,366 MB / 5,260 MB | 1,629 MB / 3,425 MB | **879 MB / 3,539 MB** |
| Synth L | 4,079 MB / 8,424 MB | 3,797 MB / 7,055 MB | **1,405 MB / 5,971 MB** |

- The JS heap on the main thread is **2–6× smaller** with Fragments, because geometry is held and processed in a worker.
- Peak process memory is closer between the two. With software GL it includes every GPU buffer. Fragments was 15% lower than web-ifc on L and roughly equal on M.
- The legacy viewer used the most memory everywhere: 8.4 GB peak for the 556 MB model.

### 4. Conversion cost (the price of Fragments)

| Model | IFC | .frag | Node convert time | Node peak RSS | In-browser convert |
|---|---|---|---|---|---|
| Revit MEP | 28 MB | 3.1 MB | 6.7 s | 0.6 GB | 5.6 s |
| Castle | 47 MB | 6.1 MB | 6.7 s | 0.6 GB | 6.6 s |
| Synth S | 99 MB | 26.6 MB | 79 s | 2.1 GB | 48 s |
| Synth M | 248 MB | 66.6 MB | 258 s | 4.1 GB | 126 s |
| Synth L | 556 MB | 148 MB | **917 s** | **6.2 GB** | 288 s |

- Conversion time grows faster than file size: 79 s → 917 s for 5.6× the bytes. It took about 2–3× longer under Node than in Chromium.
- Plan for a converter that has **≥ 8 GB RAM** for models above 500 MB, and plan to run it as a background job.

## Conclusions

1. **For large models, Fragments with offline conversion is the better architecture.** You convert once (minutes), and every later open is fast, small on the wire, low on main-thread memory and roughly 2× smoother to orbit, with element identity kept.
2. **Do not compare against the legacy `web-ifc-viewer`.** It is deprecated (pinned to web-ifc 0.0.39 and three r135) and 10–11× slower than current web-ifc on files of 100 MB and up. A fair comparison is Fragments vs current web-ifc.
3. **Opening raw IFC directly with current web-ifc is the fastest one-off path.** It beat Fragments' in-browser import by 3–16× and loading a `.frag` by about 1.3–1.5× on the synthetic models. If users mostly open a file once and never again, Fragments' conversion cost may not pay off.
4. **Things to validate on real hardware before deciding:** absolute FPS on a GPU (draw-call heavy Fragments vs few big merged meshes), and real 200 MB–1 GB+ project exports, which have more boolean openings and complex BReps than the synthetic towers.

## Reproduce

```bash
scripts/setup.sh          # install both stacks, fetch and generate models, bundle pages, convert to .frag
scripts/run-all.sh        # main matrix → results/browser.jsonl   (~1 h on 4 vCPU)
scripts/run-closeup.sh    # interior-orbit test → results/closeup.jsonl
python3 scripts/report.py # → results/summary.md, summary.json, charts.png
```

Environment: 4 vCPU and 15 GB RAM, Linux, Node 22, headless Chromium (Playwright) with SwiftShader WebGL. The Fragments worker pool used its default, max(2, cores − 3) = 2 workers.
