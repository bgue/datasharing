# Results (median of runs; synthetic models: 1 run)

## Model inventory and offline IFC → .frag conversion (Node, @thatopen/fragments IfcImporter)

| Model | IFC size | Elements w/ geometry | Triangles (full) | .frag size | Ratio | Convert time | Convert peak RSS |
|---|---|---|---|---|---|---|---|
| Ifc4_Revit_ARC | 13 MB | 446 | 361,958 | 1.9 MB | 6.8× | 2.5 s | 390 MB |
| Ifc4_Revit_MEP | 28 MB | 6,787 | 1,018,805 | 3.1 MB | 8.9× | 6.7 s | 587 MB |
| Ifc2x3_Duplex_Plumbing | 30 MB | 498 | 335,234 | 1.4 MB | 20.9× | 2.5 s | 449 MB |
| Ifc2x3_SampleCastle | 47 MB | 3,569 | 261,333 | 6.1 MB | 7.7× | 6.7 s | 578 MB |
| Synth_S | 99 MB | 21,561 | 3,254,852 | 26.6 MB | 3.7× | 79.4 s | 2,139 MB |
| Synth_M | 248 MB | 53,024 | 8,159,368 | 66.6 MB | 3.7× | 258.5 s | 4,118 MB |
| Synth_L | 556 MB | 116,821 | 18,222,404 | 148.4 MB | 3.7× | 917.3 s | 6,183 MB |

## Time to model loaded & on screen

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: IFC→frag in browser | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|---|
| Ifc4_Revit_ARC (13 MB) | 965 ms | 761 ms | 2.6 s | 421 ms | 559 ms |
| Ifc4_Revit_MEP (28 MB) | 2.0 s | 1.6 s | 6.3 s | 620 ms | 945 ms |
| Ifc2x3_Duplex_Plumbing (30 MB) | 1.0 s | 804 ms | 2.7 s | 355 ms | 462 ms |
| Ifc2x3_SampleCastle (47 MB) | 1.4 s | 1.3 s | 7.6 s | 800 ms | 813 ms |
| Synth_S (99 MB) | 38.1 s | 3.8 s | 54.3 s | 5.6 s | 5.8 s |
| Synth_M (248 MB) | 94.7 s | 9.3 s | 141.6 s | 13.8 s | 14.1 s |
| Synth_L (556 MB) | 219.7 s | 19.1 s | 314.9 s | 24.2 s | 31.1 s |

## Peak browser memory (all Chromium processes, above idle)

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: IFC→frag in browser | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|---|
| Ifc4_Revit_ARC (13 MB) | 657 MB | 582 MB | 706 MB | 493 MB | 538 MB |
| Ifc4_Revit_MEP (28 MB) | 882 MB | 785 MB | 876 MB | 537 MB | 697 MB |
| Ifc2x3_Duplex_Plumbing (30 MB) | 704 MB | 582 MB | 738 MB | 474 MB | 526 MB |
| Ifc2x3_SampleCastle (47 MB) | 644 MB | 572 MB | 908 MB | 590 MB | 580 MB |
| Synth_S (99 MB) | 1,999 MB | 1,625 MB | 1,989 MB | 1,695 MB | 1,697 MB |
| Synth_M (248 MB) | 5,260 MB | 3,425 MB | 5,156 MB | 3,539 MB | 3,518 MB |
| Synth_L (556 MB) | 8,424 MB | 7,055 MB | 7,170 MB | 5,971 MB | 7,318 MB |

## JS heap after load

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: IFC→frag in browser | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|---|
| Ifc4_Revit_ARC (13 MB) | 181 MB | 105 MB | 80 MB | 39 MB | 57 MB |
| Ifc4_Revit_MEP (28 MB) | 279 MB | 238 MB | 208 MB | 38 MB | 97 MB |
| Ifc2x3_Duplex_Plumbing (30 MB) | 207 MB | 113 MB | 100 MB | 38 MB | 58 MB |
| Ifc2x3_SampleCastle (47 MB) | 139 MB | 105 MB | 94 MB | 43 MB | 45 MB |
| Synth_S (99 MB) | 787 MB | 689 MB | 485 MB | 378 MB | 375 MB |
| Synth_M (248 MB) | 3,366 MB | 1,629 MB | 1,124 MB | 879 MB | 903 MB |
| Synth_L (556 MB) | 4,079 MB | 3,797 MB | 1,959 MB | 1,405 MB | 1,994 MB |

## Orbit FPS (software GL, relative only)

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: IFC→frag in browser | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|---|
| Ifc4_Revit_ARC (13 MB) | 13.7 | 22.1 | 39.2 | 41.1 | 27.0 |
| Ifc4_Revit_MEP (28 MB) | 6.2 | 10.6 | 27.4 | 28.8 | 12.4 |
| Ifc2x3_Duplex_Plumbing (30 MB) | 15.7 | 21.4 | 48.1 | 46.3 | 28.7 |
| Ifc2x3_SampleCastle (47 MB) | 7.1 | 7.2 | 11.9 | 12.1 | 11.8 |
| Synth_S (99 MB) | 1.3 | 1.8 | 2.6 | 2.6 | 2.5 |
| Synth_M (248 MB) | 0.6 | 0.9 | 1.8 | 1.8 | 1.2 |
| Synth_L (556 MB) | 0.3 | 0.5 | 1.2 | 1.2 | 0.6 |

## Triangles drawn in first frame

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: IFC→frag in browser | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|---|
| Ifc4_Revit_ARC (13 MB) | 362,149 | 361,977 | 145,734 | 145,734 | 361,958 |
| Ifc4_Revit_MEP (28 MB) | 1,020,639 | 997,567 | 144,068 | 144,068 | 1,018,805 |
| Ifc2x3_Duplex_Plumbing (30 MB) | 335,736 | 335,242 | 126,320 | 126,320 | 335,234 |
| Ifc2x3_SampleCastle (47 MB) | 268,121 | 269,384 | 201,855 | 201,855 | 261,333 |
| Synth_S (99 MB) | 3,254,852 | 3,281,324 | 3,003,394 | 3,003,394 | 3,254,852 |
| Synth_M (248 MB) | 8,159,368 | 8,222,404 | 4,261,324 | 4,261,324 | 8,159,368 |
| Synth_L (556 MB) | 18,222,404 | 18,361,448 | 6,089,758 | 6,089,758 | 18,222,404 |

## Draw calls in first frame

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: IFC→frag in browser | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|---|
| Ifc4_Revit_ARC (13 MB) | 1 | 1 | 15 | 15 | 37 |
| Ifc4_Revit_MEP (28 MB) | 1 | 1 | 30 | 30 | 92 |
| Ifc2x3_Duplex_Plumbing (30 MB) | 2 | 3 | 29 | 29 | 50 |
| Ifc2x3_SampleCastle (47 MB) | 44 | 44 | 116 | 116 | 91 |
| Synth_S (99 MB) | 10 | 11 | 617 | 617 | 458 |
| Synth_M (248 MB) | 10 | 11 | 1,493 | 1,493 | 1,137 |
| Synth_L (556 MB) | 10 | 11 | 2,867 | 2,867 | 2,531 |

## Close-up orbit inside the model: FPS / p95 frame time / triangles drawn

| Model | web-ifc-viewer 1.0.218 | web-ifc 0.0.81 + three (merged) | Fragments: .frag (default LOD) | Fragments: .frag (LOD off) |
|---|---|---|---|---|
| Ifc2x3_SampleCastle (47 MB) | 4.8 fps / 309 ms / 0.27 M tris | 5.1 fps / 225 ms / 0.27 M tris | 7.4 fps / 166 ms / 0.08 M tris | 7.5 fps / 180 ms / 0.24 M tris |
| Synth_M (248 MB) | 0.8 fps / 1554 ms / 8.16 M tris | 1.4 fps / 829 ms / 8.22 M tris | 3.2 fps / 450 ms / 0.97 M tris | 1.6 fps / 734 ms / 8.16 M tris |
| Synth_L (556 MB) | 0.4 fps / 3779 ms / 18.22 M tris | 0.7 fps / 1944 ms / 18.36 M tris | 1.6 fps / 836 ms / 2.18 M tris | 0.7 fps / 1915 ms / 18.22 M tris |

## Bytes over the wire

| Model | IFC | IFC gzip | .frag | .frag gzip |
|---|---|---|---|---|
| Ifc4_Revit_ARC | 13.0 MB | 3.2 MB | 1.9 MB | 1.8 MB |
| Ifc4_Revit_MEP | 27.8 MB | 6.3 MB | 3.1 MB | 2.7 MB |
| Ifc2x3_Duplex_Plumbing | 30.1 MB | 5.8 MB | 1.4 MB | 1.3 MB |
| Ifc2x3_SampleCastle | 47.0 MB | 9.0 MB | 6.1 MB | 4.8 MB |
| Synth_S | 99.2 MB | 15.6 MB | 26.6 MB | 20.7 MB |
| Synth_M | 248.4 MB | 39.2 MB | 66.6 MB | 51.9 MB |
| Synth_L | 555.6 MB | 87.0 MB | 148.4 MB | 115.4 MB |
