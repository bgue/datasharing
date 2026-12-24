"""A made-up but realistic process plant: 240 x 120 m, low, with a pipe rack, decks at +6 and +12, tanks and buildings.

    python sites/process_plant.py        writes sites/process-plant/phase-*.json (problems) and site.json (for the player only)

Civil, mechanical and electrical work is never inspected in the same phase, so every phase is a problem of its own, on a day of its own.
People walk along walkways and stairs. The distances are in the problem as a table, so the format is unchanged."""
import hashlib
import heapq
import json
import math
import pathlib
import random

HERE = pathlib.Path(__file__).resolve().parent / "process-plant"
VALUE = {1: 1000, 2: 100, 3: 10, 4: 1}
W, D, STAIR = 240, 120, 30.0  # a stair of one level costs as much time as 30 m on the flat, as in the kit
LEVELS = [("grade", "Grade +0.0", 0), ("deck-6", "Deck +6.0", 6), ("deck-12", "Deck +12.0", 12)]

# ---------------------------------------------------------------- what stands there: kind, label, x, y, width, depth, height, foot
ITEMS = [("box", "Site office", 2, 50, 12, 20, 4, 0), ("deck", "Pipe rack", 50, 56, 150, 8, 6, 6),
         ("deck", "", 100, 28, 30, 14, 6, 6), ("deck", "Reactor structure", 100, 28, 30, 14, 12, 12), ("deck", "", 58, 75, 50, 4, 6, 6), ("deck", "", 58, 75, 50, 4, 12, 12),
         ("box", "Compressor house", 140, 22, 30, 24, 8, 0), ("box", "Cooling tower", 182, 20, 30, 20, 8, 0), ("deck", "Loading bay", 222, 20, 16, 26, 6, 6),
         ("box", "Heater H-101", 114, 80, 14, 12, 15, 0), ("box", "Substation", 142, 80, 14, 14, 5, 0), ("box", "Control", 160, 80, 13, 14, 5, 0)]
PUMPS = {f"P-{101 + k // 2}{'AB'[k % 2]}": (54 + 5 * k, 48) for k in range(9)}
EXCH = {f"E-{101 + k}": (56 + 12 * k, 30) for k in range(4)}
REACT = {"R-201": (107, 32), "V-201": (115, 32), "R-202": (123, 32)}
COLS = {"T-101": (64, 83, 26), "T-102": (82, 83, 22), "T-103": (100, 83, 18)}
COMP = {"K-301A": (148, 33), "K-301B": (162, 33)}
CWP = {"P-401A": (187, 45), "P-401B": (197, 45), "P-401C": (207, 45)}
TANKS = {"TK-501": (203, 77), "TK-502": (229, 77), "TK-503": (203, 105), "TK-504": (229, 105)}
ITEMS += [("box", "", x - 1.5, y - 1, 3, 2, 1.5, 0) for x, y in [*PUMPS.values(), *CWP.values()]]
ITEMS += [("box", "Exchangers" if t == "E-102" else "", x - 2, y - 5, 4, 10, 3, 0) for t, (x, y) in EXCH.items()] + [("tank", "", x, y, 2.2, 0, 15, 0) for x, y in REACT.values()]
ITEMS += [("tank", t, x, y, 2.4, 0, h, 0) for t, (x, y, h) in COLS.items()] + [("tank", t, x, y, 8, 0, 9, 0) for t, (x, y) in TANKS.items()]

ZONES = [("rack", "Pipe rack"), ("pumps", "Pumps and exchangers"), ("reaction", "Reactor structure"), ("distillation", "Distillation"), ("heater", "Heater"), ("compressor", "Compressor house"),
         ("cooling", "Cooling water"), ("buildings", "Substation and control room"), ("tanks", "Tank farm"), ("loading", "Loading bay"), ("roads", "Roads and drains")]

# ---------------------------------------------------------------- walkways: straight pieces between two points
WAYS = [((18, y, 0), (x, y, 0)) for y, x in ((10, 236), (60, 236), (104, 190))] + [((x, 10, 0), (x, 104, 0)) for x in (18, 48, 98, 135, 175, 216)]
WAYS += [((190, 60, 0), (190, 104, 0)), ((190, 91, 0), (238, 91, 0)), ((48, 43, 0), (98, 43, 0)), ((48, 72, 0), (135, 72, 0)), ((98, 38, 0), (135, 38, 0)), ((135, 38, 0), (175, 38, 0)),
         ((135, 76, 0), (175, 76, 0)), ((175, 50, 0), (216, 50, 0)), ((216, 34, 0), (236, 34, 0)),
         ((50, 60, 6), (200, 60, 6)), ((58, 77, 6), (108, 77, 6)), ((58, 77, 12), (108, 77, 12)), ((80, 60, 6), (80, 77, 6)), ((100, 38, 6), (130, 38, 6)), ((100, 38, 12), (130, 38, 12)), ((115, 38, 6), (115, 60, 6))]
STAIRS = [((50, 60), 0), ((135, 60), 0), ((200, 60), 0), ((58, 77), 6), ((108, 77), 6), ((100, 38), 0), ((130, 38), 6)]


class Net:
    """Walkways as a graph. Every job place is joined to the nearest walkway on its own deck."""

    def __init__(self, places):
        cuts = [[a, b] for a, b in WAYS]
        for i, (a, b) in enumerate(WAYS):  # crossings on the same deck are junctions
            for c, d in WAYS[i + 1:]:
                if a[2] == c[2] and (a[0] == b[0]) != (c[0] == d[0]):
                    v, h = ((a, b), (c, d)) if a[0] == b[0] else ((c, d), (a, b))
                    p = (v[0][0], h[0][1], a[2])
                    if h[0][0] <= p[0] <= h[1][0] and v[0][1] <= p[1] <= v[1][1]:
                        cuts[i].append(p), cuts[WAYS.index((c, d))].append(p)
        for (x, y), z in STAIRS:
            for zz in (z, z + 6):
                self._cut(cuts, (x, y, zz))
        spurs = [(p, self._cut(cuts, p)) for p in places.values()]
        self.node, self.edges = {}, {}
        for c in cuts:
            c = sorted(set(c))
            for a, b in zip(c, c[1:]):
                self._edge(a, b, math.dist(a, b))
        for (x, y), z in STAIRS:
            self._edge((x, y, z), (x, y, z + 6), STAIR)
        for p, q in spurs:
            self._edge(p, q, math.dist(p, q))
        self.at = {k: self.node[p] for k, p in places.items()}

    @staticmethod
    def _cut(cuts, p):
        best = None
        for i, (a, b) in enumerate(WAYS):
            if a[2] == p[2]:
                q = (min(max(p[0], a[0]), b[0]), min(max(p[1], a[1]), b[1]), a[2])
                if best is None or math.dist(p, q) < best[0]:
                    best = (math.dist(p, q), i, q)
        cuts[best[1]].append(best[2])
        return best[2]

    def _edge(self, a, b, metres):
        i, j = (self.node.setdefault(p, len(self.node)) for p in (a, b))
        if i != j:
            self.edges[min(i, j), max(i, j)] = round(metres, 2)

    def table(self, names):
        near = {}
        for (i, j), m in self.edges.items():
            near.setdefault(i, []).append((j, m)), near.setdefault(j, []).append((i, m))
        out = []
        for k in names:
            far, heap = {}, [(0.0, self.at[k])]
            while heap:
                d, i = heapq.heappop(heap)
                if i not in far:
                    far[i] = d
                    for j, m in near[i]:
                        heapq.heappush(heap, (d + m, j))
            out.append([round(far[self.at[q]], 1) for q in names])
        return out


# ---------------------------------------------------------------- the work: team, zone, title, minutes, place
def civil():
    t = "civil"
    for k, (x, y) in PUMPS.items():
        if k[-1] == "A":
            yield t, "pumps", f"Pump {k}: baseplate grout, check for voids", 15, (x, y - 3, 0)
    for k, (x, y) in EXCH.items():
        yield t, "pumps", f"Exchanger {k}: saddle foundation and anchor bolts", 15, (x, y + 7, 0)
    for n, x in enumerate(range(55, 200, 24), 1):
        yield t, "rack", f"Pipe rack bent {n}: column base and grout", 15, (x, 57, 0)
    for n in (2, 5):
        yield t, "rack", f"Pipe rack bay {n}: fireproofing damage", 20, (55 + 24 * n, 63, 0)
    for k, (x, y) in REACT.items():
        yield t, "reaction", f"{k}: foundation, anchor bolt tension", 25, (x, y + 4, 0)
    for z in (6, 12):
        yield t, "reaction", f"Reactor structure +{z}: bolted steel connections", 30, (112, 40, z)
        yield t, "distillation", f"Column platform +{z}: grating clips and handrail", 20, (90 - z, 78, z)
    for k, (x, y, _) in COLS.items():
        yield t, "distillation", f"Column {k}: ring foundation and grout", 20, (x, y - 4, 0)
    yield t, "heater", "Heater H-101: pier levels", 25, (121, 77, 0)
    for k, (x, y) in COMP.items():
        yield t, "compressor", f"Compressor {k}: block foundation, crack survey", 30, (x, y + 3, 0)
    yield t, "cooling", "Cooling tower: basin joints and waterstop", 30, (190, 42, 0)
    yield t, "cooling", "Cooling tower: pump pit covers", 15, (204, 48, 0)
    for k, (x, y) in TANKS.items():
        yield t, "tanks", f"Tank {k}: ring wall settlement survey", 20, (x + (9 if x < 216 else -9), y, 0)
    yield t, "tanks", "Tank farm: bund wall joint sealant", 20, (236, 93, 0)
    yield t, "loading", "Loading bay: slab slope to drain", 15, (228, 32, 0)
    yield t, "loading", "Loading bay: canopy column bases", 15, (235, 38, 0)
    for n, (x, y) in enumerate(((30, 12), (74, 12), (120, 12), (172, 14), (214, 14), (50, 100), (138, 102), (188, 98)), 1):
        yield t, "roads", f"Catch basin CB-{n:02d}: level and connection", 10, (x, y, 0)
    yield t, "buildings", "Substation: floor openings and trench edges", 20, (149, 83, 0)
    yield t, "buildings", "Control room: raised floor pedestals", 20, (166, 83, 0)


def mechanical():
    for k, (x, y) in {**PUMPS, **CWP}.items():
        z = "pumps" if k in PUMPS else "cooling"
        yield "mechanical", z, f"Pump {k}: coupling alignment and guard", 20, (x, y - 3 if k in PUMPS else y + 3, 0)
        if k[-1] == "A":
            yield "piping", z, f"Pump {k}: suction and discharge flange gaskets", 15, (x + 2, y - 4 if k in PUMPS else y + 4, 0)
    for k, (x, y) in EXCH.items():
        yield "mechanical", "pumps", f"Exchanger {k}: channel head bolting", 20, (x, y + 7, 0)
        yield "piping", "pumps", f"Exchanger {k}: vent and drain valves", 10, (x + 3, y + 6, 0)
    for k, (x, y) in REACT.items():
        yield "mechanical", "reaction", f"{k}: manway gasket and bolting", 25, (x, 37, 12)
        yield "piping", "reaction", f"{k}: inlet flange torque record", 20, (x + 2, 39, 6)
    for k, (x, y, _) in COLS.items():
        yield "mechanical", "distillation", f"Column {k}: manway and tray inspection", 30, (x, 78, 12)
        yield "piping", "distillation", f"Column {k}: overhead line spring support", 15, (x + 3, 78, 12)
        yield "piping", "distillation", f"Column {k}: reboiler return line", 15, (x + 2, 78, 0)
    for k, (x, y) in COMP.items():
        yield "mechanical", "compressor", f"Compressor {k}: lube oil skid check", 30, (x, y + 3, 0)
        yield "piping", "compressor", f"Compressor {k}: suction strainer and supports", 20, (x + 4, y + 7, 0)
    yield "mechanical", "heater", "Heater H-101: burner mounting", 30, (121, 77, 0)
    yield "piping", "heater", "Heater H-101: fuel gas valve skid", 20, (126, 76, 0)
    yield "mechanical", "cooling", "Cooling tower: fan gearbox and blade angle", 30, (194, 42, 0)
    for n, x in enumerate(range(58, 200, 15), 1):
        yield "piping", "rack", f"Pipe rack bay {n}: line supports and guides", 15, (x, 61 if n % 2 else 59, 6)
    for n, k in enumerate(TANKS):
        x, y = TANKS[k]
        yield "piping", "tanks", f"Tank {k}: nozzle flanges and foundation bellows", 15, (x + (9 if x < 216 else -9), y, 0)
    yield "mechanical", "tanks", "Tank TK-502: shell manway cover", 20, (227, 87, 0)
    yield "piping", "loading", "Loading arm LA-601: swivel and emergency release", 20, (226, 33, 0)
    yield "piping", "loading", "Loading arm LA-602: swivel and emergency release", 20, (233, 33, 0)


def electrical():
    for k, (x, y) in {**PUMPS, **CWP}.items():
        z = "pumps" if k in PUMPS else "cooling"
        yield "electrical", z, f"Motor {k}: terminations and earthing", 15, (x, y - 3 if k in PUMPS else y + 3, 0)
    for k, (x, y) in COMP.items():
        yield "electrical", "compressor", f"Motor {k}: high-voltage termination box", 30, (x, y + 3, 0)
        yield "instrument", "compressor", f"Compressor {k}: vibration probe loop", 25, (x + 3, y + 6, 0)
    for n, x in enumerate(range(62, 200, 24), 1):
        yield "electrical", "rack", f"Pipe rack tray section {n}: covers and bonding", 15, (x, 61, 6)
    for title, x, m in (("Substation: switchgear insulation test witness", 146, 40), ("Substation: battery room ventilation", 152, 20), ("Control room: earthing bar", 170, 15)):
        yield "electrical", "buildings", title, m, (x, 84, 0)
    yield "instrument", "buildings", "Control room: marshalling cabinet wiring", 40, (164, 84, 0)
    yield "instrument", "buildings", "Control room: shutdown system loop checks", 40, (168, 87, 0)
    for k, (x, y) in EXCH.items():
        yield "instrument", "pumps", f"Exchanger {k}: temperature transmitters", 15, (x, y + 7, 0)
    for k, (x, y) in REACT.items():
        yield "instrument", "reaction", f"{k}: pressure and temperature loop", 25, (x, 37, 6)
    yield "electrical", "reaction", "Reactor structure +12: lighting and earthing", 20, (118, 39, 12)
    for k, (x, y, _) in COLS.items():
        yield "instrument", "distillation", f"Column {k}: level transmitters", 20, (x, 78, 6)
        yield "electrical", "distillation", f"Column {k}: platform lighting", 15, (x + 2, 78, 12)
    yield "instrument", "heater", "Heater H-101: flame detectors", 25, (121, 77, 0)
    yield "electrical", "heater", "Heater H-101: ignition panel", 20, (117, 77, 0)
    for k, (x, y) in TANKS.items():
        yield "instrument", "tanks", f"Tank {k}: level gauge and overfill switch", 20, (x + (9 if x < 216 else -9), y, 0)
    yield "electrical", "tanks", "Tank farm: earthing ring continuity", 25, (226, 89, 0)
    yield "instrument", "loading", "Loading bay: gas detectors", 20, (229, 36, 0)
    yield "electrical", "loading", "Loading bay: truck earthing interlock", 20, (233, 33, 0)
    yield "instrument", "cooling", "Cooling tower: basin level switch", 15, (190, 42, 0)
    yield "electrical", "roads", "Road lighting: columns LC-04 to LC-06", 15, (120, 12, 0)
    yield "electrical", "roads", "Road lighting: columns LC-11 to LC-13", 15, (60, 102, 0)


PHASES = [("phase-1-civil", "Phase 1: civil and structural", "2027-01-18", civil, {"civil": ("Civil and structural", 4)}),
          ("phase-2-mechanical", "Phase 2: mechanical and piping", "2027-04-19", mechanical, {"mechanical": ("Mechanical", 3), "piping": ("Piping", 3)}),
          ("phase-3-electrical", "Phase 3: electrical and instrumentation", "2027-07-19", electrical, {"electrical": ("Electrical", 3), "instrument": ("Instrumentation", 2)})]


def main():
    HERE.mkdir(exist_ok=True)
    work = {name: list(make()) for name, _, _, make, _ in PHASES}
    places = {"gate": (18, 60, 0)} | {f"{name[:7]}-{k:02d}": j[4] for name, jobs in work.items() for k, j in enumerate(jobs, 1)}
    net = Net(places)
    for p, (name, title, day, _, teams) in enumerate(PHASES, 1):
        r, jobs = random.Random(p), work[name]
        ids = ["gate"] + [f"{name[:7]}-{k:02d}" for k in range(1, len(jobs) + 1)]
        level = {z: k for k, _, z in LEVELS}
        P = {"format": "xray-dispatch-problem/1", "id": "", "title": f"Process plant. {title}", "made": "2026-12-24T03:00:00Z", "horizon_start": f"{day}T07:00:00+00:00", "mode": "assignees", "model": {"name": "process-plant (made up)"},
             "levels": [{"id": k, "label": l, "index": n, "elevation": float(z)} for n, (k, l, z) in enumerate(LEVELS)],
             "zones": [{"id": k, "label": l} for k, l in ZONES if any(j[1] == k for j in jobs)], "teams": [{"id": k, "label": v[0]} for k, v in teams.items()],
             "locations": [{"id": k, "x": float(places[k][0]), "y": float(places[k][1]), "z": float(places[k][2]), "level": level[places[k][2]]} for k in ids], "jobs": [], "slots": []}
        for k, (team, zone, text, minutes, at) in enumerate(jobs, 1):
            pr = r.choices([1, 2, 3, 4], [1, 4, 5, 2])[0]
            P["jobs"].append({"id": f"{name}:{k:02d}", "number": k, "title": text, "kind": "Inspection", "discipline": teams[team][0], "team": team, "location": ids[k], "zone": zone, "work_minutes": float(minutes), "work_basis": "standard",
                              "priority": pr, "value": float(VALUE[pr]), **({"skills": ["height"]} if at[2] == 12 else {})})
        for t, (label, people) in teams.items():
            P["slots"] += [{"id": f"{t}-{n}", "label": f"{label} {n}", "teams": [t], **({"skills": ["height"]} if n <= 2 else {}), "start": "gate", "end": "gate", "from_minute": 0.0, "to_minute": 240.0, "balance_group": t} for n in range(1, people + 1)]
        P["travel"] = {"method": "matrix", "walk_speed": 1.0, "matrix": [{"from_location": k, "metres": row} for k, row in zip(ids, net.table(ids))]}
        P["rules"] = {"priority_order": "first", "one_zone_per_slot": False}
        P["goals"] = {"approach": "pareto", "max_plans": 5, "max_seconds": 60, "seed": 1, "terms": [{"goal": "unserved_value", "tier": 1}, {"goal": "walk_minutes"}, {"goal": "imbalance_minutes"}]}
        P["id"] = "XDP-" + hashlib.sha256(json.dumps({**P, "id": "", "made": ""}, sort_keys=True).encode()).hexdigest()[:16]
        (HERE / f"{name}.json").write_text(json.dumps(P, indent=1) + "\n")
        for t, (label, people) in teams.items():
            print(f"{name}: {label}, {sum(j[0] == t for j in jobs)} jobs, {sum(j[3] for j in jobs if j[0] == t)} min of work for {people} x 240 min")
    (HERE / "site.json").write_text(json.dumps({"width": W, "depth": D, "items": ITEMS, "ways": WAYS, "nodes": list(net.node), "edges": [[i, j, m] for (i, j), m in net.edges.items()], "at": net.at}, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
