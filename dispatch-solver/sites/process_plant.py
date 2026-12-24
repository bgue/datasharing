"""A made-up but realistic process plant: 240 x 120 m, low, with a pipe rack, decks at +6 and +12, tanks and buildings.

    python sites/process_plant.py        writes sites/process-plant/*.json (problems) and site.json (for the player only)

Disciplines are never mixed: every one has a phase, a day and inspectors of its own, in the usual order of construction.
  structural -> mechanical (equipment is set on finished foundations) -> piping (connects to set equipment)
  -> architectural (rooms must be closed, dry and clean first) -> electrical and instrumentation (goes into those rooms, onto finished pipework)
Every job is a point of an inspection and test plan:
  H hold point      work stops until it is released, so it may not be left out
  W witness point   the inspector is invited; some have an appointment, because a crew or a concrete truck is waiting
  S surveillance    a check on the way
  P punch           something small to close
People walk along walkways and stairs. The distances are in the problem as a table, so the format is unchanged."""
import hashlib
import heapq
import json
import math
import pathlib

HERE = pathlib.Path(__file__).resolve().parent / "process-plant"
POINT = {"H": (1, 1000.0, "Hold point"), "W": (2, 100.0, "Witness point"), "S": (3, 10.0, "Surveillance"), "P": (4, 1.0, "Punch")}
W, D, STAIR = 240, 120, 30.0  # a stair of one level costs as much time as 30 m on the flat, as in the kit
LEVELS = [("grade", "Grade +0.0", 0), ("deck-6", "Deck +6.0", 6), ("deck-12", "Deck +12.0", 12)]

# ---------------------------------------------------------------- what stands there: kind, label, x, y, width, depth, height, foot, phase in which it is there
ITEMS = [("box", "Site office", 2, 50, 12, 20, 4, 0, 1), ("box", "Workshop", 24, 70, 18, 24, 6, 0, 1), ("box", "Laboratory", 24, 20, 18, 22, 4, 0, 1), ("deck", "Pipe rack", 50, 56, 150, 8, 6, 6, 1),
         ("deck", "", 100, 28, 30, 14, 6, 6, 1), ("deck", "Reactor structure", 100, 28, 30, 14, 12, 12, 1), ("deck", "", 58, 75, 50, 4, 6, 6, 1), ("deck", "", 58, 75, 50, 4, 12, 12, 1),
         ("box", "Compressor house", 140, 22, 30, 24, 8, 0, 1), ("box", "Cooling tower", 182, 20, 30, 20, 8, 0, 1), ("deck", "Loading bay", 222, 20, 16, 26, 6, 6, 1),
         ("box", "Heater H-101", 114, 80, 14, 12, 15, 0, 2), ("box", "Substation", 142, 80, 14, 14, 5, 0, 1), ("box", "Control", 160, 80, 13, 14, 5, 0, 1), ("pipes", "", 50, 56, 150, 8, 6.8, 6, 3)]
PUMPS = {f"P-{101 + k // 2}{'AB'[k % 2]}": (54 + 5 * k, 48) for k in range(9)}
EXCH = {f"E-{101 + k}": (56 + 12 * k, 30) for k in range(4)}
REACT = {"R-201": (107, 32), "V-201": (115, 32), "R-202": (123, 32)}
COLS = {"T-101": (64, 83, 26), "T-102": (82, 83, 22), "T-103": (100, 83, 18)}
COMP = {"K-301A": (148, 33), "K-301B": (162, 33)}
CWP = {"P-401A": (187, 45), "P-401B": (197, 45), "P-401C": (207, 45)}
TANKS = {"TK-501": (203, 77), "TK-502": (229, 77), "TK-503": (203, 105), "TK-504": (229, 105)}
ITEMS += [("box", "", x - 1.5, y - 1, 3, 2, 1.5, 0, 2) for x, y in [*PUMPS.values(), *CWP.values()]]
ITEMS += [("box", "Exchangers" if t == "E-102" else "", x - 2, y - 5, 4, 10, 3, 0, 2) for t, (x, y) in EXCH.items()] + [("tank", "", x, y, 2.2, 0, 15, 0, 2) for x, y in REACT.values()]
ITEMS += [("tank", t, x, y, 2.4, 0, h, 0, 2) for t, (x, y, h) in COLS.items()] + [("tank", t, x, y, 8, 0, 9, 0, 2) for t, (x, y) in TANKS.items()]

ZONES = [("rack", "Pipe rack"), ("pumps", "Pumps and exchangers"), ("reaction", "Reactor structure"), ("distillation", "Distillation"), ("heater", "Heater"), ("compressor", "Compressor house"),
         ("cooling", "Cooling water"), ("buildings", "Substation and control room"), ("tanks", "Tank farm"), ("loading", "Loading bay"), ("workshop", "Workshop and laboratory"), ("office", "Site office")]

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


# ---------------------------------------------------------------- the work: zone, point, title, minutes, place, and an appointment (from, done by) in minutes after 07:00
side = lambda x: x + (9 if x < 216 else -9)


def structural():
    for k, (x, y) in PUMPS.items():
        if k[-1] == "A":
            yield "pumps", "S", f"Foundations {k[:-1]}A/B: anchor bolt position and level", 15, (x, y - 3, 0)
    for k, (x, y) in EXCH.items():
        yield "pumps", "S", f"Foundation {k}: sliding plate and anchor bolts", 15, (x, y + 7, 0)
    yield "compressor", "H", "Foundation K-301B: rebar and embedded bolts before the pour", 40, (162, 36, 0), (0, 120)
    yield "compressor", "W", "Foundation K-301A: concrete surface after stripping", 20, (148, 36, 0)
    yield "compressor", "S", "Compressor house: crane beam alignment survey", 25, (155, 40, 0)
    for k, (x, y, _) in COLS.items():
        yield "distillation", "H", f"Foundation {k}: anchor bolt survey, release for column setting", 25, (x, y - 4, 0)
    for k, (x, y) in REACT.items():
        yield "reaction", "W", f"Foundation {k}: anchor bolt template and concrete strength", 20, (x, y + 4, 0)
    for z in (6, 12):
        yield "reaction", "W", f"Reactor structure +{z}: bolt tension of main connections", 30, (112, 40, z)
        yield "reaction", "S", f"Reactor structure +{z}: grating clips and handrail", 15, (124, 39, z)
        yield "distillation", "S", f"Access platform +{z}: grating clips and handrail", 15, (90 - z, 78, z)
    yield "reaction", "H", "Reactor structure: plumb survey, release for grouting", 30, (104, 40, 0)
    for n, x in enumerate(range(55, 200, 24), 1):
        yield "rack", "S", f"Pipe rack bent {n}: base plate shims and grout", 15, (x, 57, 0)
    for n, x in enumerate((80, 150), 1):
        yield "rack", "W", f"Pipe rack part {n}: column splice and bracing bolts", 25, (x, 61, 6)
    yield "rack", "S", "Pipe rack: fireproofing thickness, bents 1 to 3", 20, (92, 63, 0)
    yield "heater", "W", "Foundation H-101: pier levels", 20, (121, 77, 0)
    yield "cooling", "H", "Cooling tower basin: water tightness test", 30, (190, 42, 0), (60, 180)
    for k, (x, y) in TANKS.items():
        yield "tanks", "W", f"Tank {k}: ring wall level survey", 20, (side(x), y, 0)
    yield "tanks", "P", "Tank farm: bund wall joint sealant", 15, (236, 93, 0)
    yield "loading", "S", "Loading bay: canopy column bases", 15, (235, 38, 0)
    yield "buildings", "W", "Substation: cable trench and floor openings", 20, (149, 83, 0)
    yield "buildings", "S", "Control room: roof slab cores and cracks", 15, (166, 83, 0)
    yield "workshop", "P", "Workshop: slab joint repair", 15, (40, 82, 0)


def mechanical():
    for k, (x, y) in {**PUMPS, **CWP}.items():
        z = "pumps" if k in PUMPS else "cooling"
        yield z, "S", f"Pump {k}: baseplate level before grout", 15, (x, y - 3 if k in PUMPS else y + 3, 0)
    for k, (x, y) in EXCH.items():
        yield "pumps", "S", f"Exchanger {k}: position, slope and saddle bolts", 15, (x, y + 7, 0)
    for k, (x, y) in COMP.items():
        yield "compressor", "H", f"Compressor {k}: soleplate level, release for grouting", 35, (x, y + 3, 0)
        yield "compressor", "S", f"Compressor {k}: lube oil tank cleanliness", 20, (x + 4, y + 7, 0)
    for k, (x, y, _) in COLS.items():
        yield "distillation", "H", f"Column {k}: tray levels and internals before closing", 40, (x, 78, 12)
        yield "distillation", "W", f"Column {k}: verticality and anchor bolt tension", 20, (x, y - 4, 0)
    for k, (x, y) in REACT.items():
        yield "reaction", "H" if k[0] == "R" else "W", f"{k}: internal cleanliness before closing the manway", 30, (x, 37, 12)
    yield "heater", "W", "Heater H-101: refractory anchors and burner tiles", 30, (121, 77, 0)
    yield "cooling", "S", "Cooling tower: fan blade angle and gearbox", 25, (194, 42, 0)
    for k, (x, y) in TANKS.items():
        yield "tanks", "W", f"Tank {k}: floor weld vacuum box test", 30, (side(x), y, 0)
    yield "loading", "P", "Loading bay: hoist nameplate and guard", 10, (229, 36, 0)
    yield "workshop", "P", "Workshop: overhead crane load plate", 10, (40, 78, 0)


def piping():
    for k, (x, y) in {**PUMPS, **CWP}.items():
        if k[-1] == "A":
            yield "pumps" if k in PUMPS else "cooling", "W", f"Pumps {k[:-1]}A/B: flange alignment without strain on the nozzles", 20, (x + 2, y - 4 if k in PUMPS else y + 4, 0)
    for k, (x, y) in EXCH.items():
        yield "pumps", "S", f"Exchanger {k}: vent, drain and valve orientation", 10, (x + 3, y + 6, 0)
    for n, x in enumerate(range(58, 200, 14), 1):
        yield "rack", "S", f"Pipe rack bay {n}: line supports, guides and shoes", 15, (x, 61 if n % 2 else 59, 6)
    yield "rack", "H", "Test pack TP-014, rack lines: pressure test witness", 45, (120, 61, 0), (90, 210)
    yield "distillation", "H", "Test pack TP-021, column overheads: pressure test witness", 45, (92, 74, 0), (60, 180)
    yield "reaction", "H", "Test pack TP-032, reactor feed: line check before the test", 40, (110, 40, 0)
    yield "reaction", "W", "Reactor feed line: weld map and X-ray film review", 30, (126, 40, 0)
    for k, (x, y) in REACT.items():
        yield "reaction", "W", f"{k}: inlet flange bolt tension record", 20, (x + 2, 39, 6)
    for k, (x, y, _) in COLS.items():
        yield "distillation", "S", f"Column {k}: spring support travel stops", 15, (x + 3, 78, 12)
        yield "distillation", "S", f"Column {k}: reboiler return line slope", 10, (x + 2, 78, 0)
    for k, (x, y) in COMP.items():
        yield "compressor", "H", f"Compressor {k}: suction line cleanliness before closing", 30, (x + 4, y + 7, 0)
    yield "heater", "W", "Heater H-101: fuel gas skid leak test", 25, (126, 76, 0)
    for k, (x, y) in TANKS.items():
        yield "tanks", "S", f"Tank {k}: nozzle flanges and bellows", 15, (side(x), y, 0)
    for k, x in (("LA-601", 226), ("LA-602", 233)):
        yield "loading", "W", f"Loading arm {k}: swivel and emergency release", 20, (x, 33, 0)
    yield "cooling", "P", "Cooling water header: missing line label", 10, (190, 48, 0)


def architectural():
    for title, x in (("Substation", 146), ("Control room", 164)):
        yield "buildings", "H", f"{title}: fire wall and fire door rating", 25, (x, 82, 0)
        yield "buildings", "W", f"{title}: roof membrane flood test", 25, (x + 4, 82, 0), (30, 150) if x < 150 else (120, 230)
        yield "buildings", "S", f"{title}: raised floor level and pedestals", 20, (x, 88, 0)
        yield "buildings", "S", f"{title}: wall and ceiling finish, dust free", 15, (x + 4, 88, 0)
    yield "buildings", "S", "Control room: acoustic ceiling and glazing", 15, (170, 92, 0)
    for n, y in enumerate((26, 42), 1):
        yield "compressor", "S", f"Compressor house: cladding and acoustic louvres, side {n}", 20, (157, y, 0)
    yield "compressor", "W", "Compressor house: roof ventilators and flashing", 20, (165, 38, 0)
    yield "compressor", "P", "Compressor house: door closer missing", 10, (142, 38, 0)
    yield "workshop", "W", "Workshop: roof and gutter water test", 25, (40, 76, 0)
    yield "workshop", "S", "Workshop: roller doors and floor hardener", 15, (40, 88, 0)
    yield "workshop", "H", "Laboratory: chemical resistant floor adhesion test", 25, (40, 26, 0)
    yield "workshop", "S", "Laboratory: benches and fume cupboard openings", 20, (40, 32, 0)
    yield "workshop", "S", "Laboratory: door hardware and panic bars", 15, (40, 38, 0)
    yield "office", "W", "Site office: accessible toilet and ramp", 20, (13, 54, 0)
    yield "office", "S", "Site office: window seals and plaster", 15, (13, 64, 0)
    yield "office", "P", "Site office: paint touch-up", 10, (13, 68, 0)
    yield "loading", "S", "Loading bay: canopy sheeting and gutter", 15, (228, 32, 0)


def electrical():
    for k, (x, y) in {**PUMPS, **CWP}.items():
        z = "pumps" if k in PUMPS else "cooling"
        yield z, "S", f"Motor {k}: terminations, gland and earthing", 15, (x, y - 3 if k in PUMPS else y + 3, 0)
    for k, (x, y) in COMP.items():
        yield "compressor", "W", f"Motor {k}: high-voltage termination before closing the box", 30, (x, y + 3, 0)
        yield "compressor", "S", f"Compressor {k}: vibration probe loop", 20, (x + 3, y + 6, 0)
    yield "buildings", "H", "Substation: switchgear insulation test", 45, (146, 84, 0), (60, 180)
    yield "buildings", "S", "Substation: battery room ventilation and gas alarm", 20, (152, 84, 0)
    yield "buildings", "H", "Control room: emergency shutdown loop checks", 45, (168, 87, 0)
    yield "buildings", "W", "Control room: marshalling cabinet wiring", 35, (164, 84, 0)
    for n, x in enumerate(range(62, 200, 24), 1):
        yield "rack", "S", f"Pipe rack tray section {n}: fill, covers and bonding", 15, (x, 61, 6)
    for k, (x, y) in EXCH.items():
        yield "pumps", "S", f"Exchanger {k}: temperature transmitters", 10, (x, y + 7, 0)
    for k, (x, y) in REACT.items():
        yield "reaction", "W", f"{k}: pressure and temperature loop check", 25, (x, 37, 6)
    yield "reaction", "S", "Reactor structure +12: lighting and earthing", 15, (118, 39, 12)
    for k, (x, y, _) in COLS.items():
        yield "distillation", "W", f"Column {k}: level transmitter loop check", 20, (x, 78, 6)
    yield "heater", "H", "Heater H-101: flame detector and burner trip test", 35, (121, 77, 0)
    for k, (x, y) in TANKS.items():
        yield "tanks", "W", f"Tank {k}: overfill switch function test", 20, (side(x), y, 0)
    yield "tanks", "S", "Tank farm: earthing ring resistance", 20, (226, 89, 0)
    yield "loading", "W", "Loading bay: truck earthing interlock and gas detectors", 25, (229, 36, 0)
    yield "office", "P", "Road lighting: column labels", 10, (30, 12, 0)


PHASES = [("1-structural", "Structural", "2027-01-18", structural, 4), ("2-mechanical", "Mechanical", "2027-03-15", mechanical, 4), ("3-piping", "Piping", "2027-05-10", piping, 4),
          ("4-architectural", "Architectural", "2027-06-21", architectural, 2), ("5-electrical", "E&I", "2027-08-02", electrical, 5)]


def main():
    HERE.mkdir(exist_ok=True)
    work = {name: [(*j, None)[:6] for j in make()] for name, _, _, make, _ in PHASES}
    places = {"gate": (18, 60, 0)} | {f"at-{name[0]}-{k:02d}": j[4] for name, jobs in work.items() for k, j in enumerate(jobs, 1)}
    net = Net(places)
    level = {z: k for k, _, z in LEVELS}
    for name, label, day, _, people in PHASES:
        jobs = work[name]
        ids = ["gate"] + [f"at-{name[0]}-{k:02d}" for k in range(1, len(jobs) + 1)]
        P = {"format": "xray-dispatch-problem/1", "id": "", "title": f"Process plant. {name[0]} {label}", "made": "2026-12-24T03:00:00Z", "horizon_start": f"{day}T07:00:00+00:00", "mode": "assignees", "model": {"name": "process-plant (made up)"},
             "levels": [{"id": k, "label": l, "index": n, "elevation": float(z)} for n, (k, l, z) in enumerate(LEVELS)],
             "zones": [{"id": k, "label": l} for k, l in ZONES if any(j[0] == k for j in jobs)], "teams": [{"id": name[2:], "label": label}],
             "locations": [{"id": k, "x": float(places[k][0]), "y": float(places[k][1]), "z": float(places[k][2]), "level": level[places[k][2]]} for k in ids], "jobs": [], "slots": []}
        for k, (zone, point, text, minutes, at, window) in enumerate(jobs, 1):
            pr, value, kind = POINT[point]
            P["jobs"].append({"id": f"{name}:{k:02d}", "number": k, "title": text, "kind": kind, "discipline": label, "team": name[2:], "location": ids[k], "zone": zone, "work_minutes": float(minutes), "work_basis": "standard",
                              "priority": pr, "value": value, **({"skills": ["height"]} if at[2] == 12 else {}), **({"earliest": float(window[0]), "latest": float(window[1])} if window else {}), **({"mandatory": True} if point == "H" else {})})
        P["slots"] = [{"id": f"{name[2:]}-{n}", "label": f"{label} {n}", "teams": [name[2:]], **({"skills": ["height"]} if n <= 2 else {}), "start": "gate", "end": "gate", "from_minute": 0.0, "to_minute": 240.0, "balance_group": name[2:]} for n in range(1, people + 1)]
        P["travel"] = {"method": "matrix", "walk_speed": 1.0, "matrix": [{"from_location": k, "metres": row} for k, row in zip(ids, net.table(ids))]}
        P["rules"] = {"priority_order": "free", "one_zone_per_slot": False}
        P["goals"] = {"approach": "pareto", "max_plans": 5, "max_seconds": 60, "seed": 1, "terms": [{"goal": "unserved_value", "tier": 1}, {"goal": "walk_minutes"}, {"goal": "imbalance_minutes"}]}
        P["id"] = "XDP-" + hashlib.sha256(json.dumps({**P, "id": "", "made": ""}, sort_keys=True).encode()).hexdigest()[:16]
        (HERE / f"{name}.json").write_text(json.dumps(P, indent=1) + "\n")
        print(f"{name}: {len(jobs)} jobs, {sum(j[1] == 'H' for j in jobs)} hold points, {sum(j[3] for j in jobs)} min of work for {people} x 240 min")
    (HERE / "site.json").write_text(json.dumps({"width": W, "depth": D, "items": ITEMS, "ways": WAYS, "nodes": list(net.node), "edges": [[i, j, m] for (i, j), m in net.edges.items()], "at": net.at}, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
