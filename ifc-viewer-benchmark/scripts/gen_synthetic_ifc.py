#!/usr/bin/env python3
"""Generate a synthetic, valid IFC4 building of arbitrary size for viewer stress tests.

The mix of geometry is chosen to resemble real authoring-tool exports:
  * slabs and walls      -> IfcExtrudedAreaSolid, unique per element
  * columns / windows    -> shared type geometry via IfcMappedItem (instancing)
  * furniture / MEP-ish  -> IfcTriangulatedFaceSet, unique per element (heavy, non-instanced)
  * every element        -> one IfcPropertySet with 4 properties (realistic data weight)

Usage: gen_synthetic_ifc.py OUT.ifc --storeys 20 --bays 12
Size scales roughly linearly with storeys * bays^2.
"""
import argparse
import math
import random
import string

GUID_CHARS = string.digits + string.ascii_uppercase + string.ascii_lowercase + "_$"


class W:
    def __init__(self, f):
        self.f = f
        self.n = 0

    def e(self, s):
        self.n += 1
        self.f.write(f"#{self.n}={s};\n")
        return f"#{self.n}"


def guid(rng):
    return "".join(rng.choice(GUID_CHARS) for _ in range(22))


def pt(w, x, y, z=None):
    if z is None:
        return w.e(f"IFCCARTESIANPOINT(({x:.4f},{y:.4f}))")
    return w.e(f"IFCCARTESIANPOINT(({x:.4f},{y:.4f},{z:.4f}))")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--storeys", type=int, default=10)
    ap.add_argument("--bays", type=int, default=10, help="grid bays per side")
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    rng = random.Random(a.seed)
    BAY, H = 6.0, 3.5

    with open(a.out, "w", buffering=1 << 20) as f:
        f.write("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');\n")
        f.write("FILE_NAME('synthetic.ifc','2026-12-19T00:00:00',(''),(''),'gen_synthetic_ifc','','');\n")
        f.write("FILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n")
        w = W(f)
        org = w.e("IFCORGANIZATION($,'Bench',$,$,$)")
        app = w.e(f"IFCAPPLICATION({org},'1.0','gen_synthetic_ifc','gen')")
        person = w.e("IFCPERSON($,'Bench',$,$,$,$,$,$)")
        po = w.e(f"IFCPERSONANDORGANIZATION({person},{org},$)")
        oh = w.e(f"IFCOWNERHISTORY({po},{app},$,.ADDED.,$,$,$,0)")
        origin = pt(w, 0.0, 0.0, 0.0)
        zdir = w.e("IFCDIRECTION((0.,0.,1.))")
        xdir = w.e("IFCDIRECTION((1.,0.,0.))")
        ydir = w.e("IFCDIRECTION((0.,1.,0.))")
        ax_id = w.e(f"IFCAXIS2PLACEMENT3D({origin},$,$)")
        ctx = w.e(f"IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,{ax_id},$)")
        body = w.e(f"IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,{ctx},$,.MODEL_VIEW.,$)")
        u1 = w.e("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)")
        u2 = w.e("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)")
        u3 = w.e("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)")
        u4 = w.e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)")
        units = w.e(f"IFCUNITASSIGNMENT(({u1},{u2},{u3},{u4}))")
        proj = w.e(f"IFCPROJECT('{guid(rng)}',{oh},'Synthetic',$,$,$,$,({ctx}),{units})")
        site_pl = w.e(f"IFCLOCALPLACEMENT($,{ax_id})")
        site = w.e(f"IFCSITE('{guid(rng)}',{oh},'Site',$,$,{site_pl},$,$,.ELEMENT.,$,$,$,$,$)")
        bldg_pl = w.e(f"IFCLOCALPLACEMENT({site_pl},{ax_id})")
        bldg = w.e(f"IFCBUILDING('{guid(rng)}',{oh},'Tower',$,$,{bldg_pl},$,$,.ELEMENT.,$,$,$)")
        w.e(f"IFCRELAGGREGATES('{guid(rng)}',{oh},$,$,{proj},({site}))")
        w.e(f"IFCRELAGGREGATES('{guid(rng)}',{oh},$,$,{site},({bldg}))")

        # Colours / styles
        def style(r, g, b, t=0.0):
            c = w.e(f"IFCCOLOURRGB($,{r},{g},{b})")
            ss = w.e(f"IFCSURFACESTYLESHADING({c},{t})")
            return w.e(f"IFCSURFACESTYLE($,.BOTH.,({ss}))")

        st_conc = style(0.7, 0.7, 0.68)
        st_wall = style(0.9, 0.88, 0.8)
        st_col = style(0.5, 0.5, 0.55)
        st_glass = style(0.4, 0.6, 0.8, 0.6)
        st_furn = [style(rng.random(), rng.random(), rng.random()) for _ in range(6)]

        def styled(item, st):
            w.e(f"IFCSTYLEDITEM({item},({st}),$)")

        def rect_extrusion(xd, yd, depth, cx=0.0, cy=0.0):
            p2 = pt(w, cx, cy)
            a2 = w.e(f"IFCAXIS2PLACEMENT2D({p2},$)")
            prof = w.e(f"IFCRECTANGLEPROFILEDEF(.AREA.,$,{a2},{xd:.4f},{yd:.4f})")
            return w.e(f"IFCEXTRUDEDAREASOLID({prof},{ax_id},{zdir},{depth:.4f})")

        def shape(items, kind="SweptSolid"):
            sr = w.e(f"IFCSHAPEREPRESENTATION({body},'Body','{kind}',({','.join(items)}))")
            return w.e(f"IFCPRODUCTDEFINITIONSHAPE($,$,({sr}))")

        # Shared (type) geometry for instancing
        def mapped_source(item):
            sr = w.e(f"IFCSHAPEREPRESENTATION({body},'Body','SweptSolid',({item}))")
            return w.e(f"IFCREPRESENTATIONMAP({ax_id},{sr})")

        col_item = rect_extrusion(0.5, 0.5, H - 0.25)
        styled(col_item, st_col)
        col_map = mapped_source(col_item)
        win_item = rect_extrusion(1.6, 0.08, 1.5)
        styled(win_item, st_glass)
        win_map = mapped_source(win_item)
        ident = w.e(f"IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,{origin},1.,$)")

        def mapped_shape(m):
            mi = w.e(f"IFCMAPPEDITEM({m},{ident})")
            sr = w.e(f"IFCSHAPEREPRESENTATION({body},'Body','MappedRepresentation',({mi}))")
            return w.e(f"IFCPRODUCTDEFINITIONSHAPE($,$,({sr}))")

        def placement(parent, x, y, z, rot=0.0):
            p = pt(w, x, y, z)
            if rot:
                d = w.e(f"IFCDIRECTION(({math.cos(rot):.6f},{math.sin(rot):.6f},0.))")
                a3 = w.e(f"IFCAXIS2PLACEMENT3D({p},{zdir},{d})")
            else:
                a3 = w.e(f"IFCAXIS2PLACEMENT3D({p},$,$)")
            return w.e(f"IFCLOCALPLACEMENT({parent},{a3})")

        def furniture_mesh(sx, sy, sz, seg):
            # A lathe-like blob: (seg x seg/2) vertices, unique random perturbation per element.
            rows = max(3, seg // 2)
            pts = []
            for i in range(rows + 1):
                v = i / rows
                rr = math.sin(math.pi * v) * (0.85 + 0.3 * rng.random())
                for j in range(seg):
                    u = 2 * math.pi * j / seg
                    pts.append(f"({sx*rr*math.cos(u):.3f},{sy*rr*math.sin(u):.3f},{sz*v:.3f})")
            idx = []
            for i in range(rows):
                for j in range(seg):
                    a0 = i * seg + j + 1
                    a1 = i * seg + (j + 1) % seg + 1
                    b0 = a0 + seg
                    b1 = a1 + seg
                    idx.append(f"({a0},{a1},{b1})")
                    idx.append(f"({a0},{b1},{b0})")
            pl = w.e(f"IFCCARTESIANPOINTLIST3D(({','.join(pts)}))")
            return w.e(f"IFCTRIANGULATEDFACESET({pl},$,$,({','.join(idx)}),$)")

        def pset(elem, i):
            props = [
                w.e(f"IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER('R-{i}'),$)"),
                w.e(f"IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.{'T' if i % 3 == 0 else 'F'}.),$)"),
                w.e(f"IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('EI{30 * (1 + i % 4)}'),$)"),
                w.e(f"IFCPROPERTYSINGLEVALUE('Cost',$,IFCREAL({rng.random()*1000:.2f}),$)"),
            ]
            ps = w.e(f"IFCPROPERTYSET('{guid(rng)}',{oh},'Pset_Bench',$,({','.join(props)}))")
            w.e(f"IFCRELDEFINESBYPROPERTIES('{guid(rng)}',{oh},$,$,({elem}),{ps})")

        counter = 0
        storeys = []
        n = a.bays
        for s in range(a.storeys):
            z = s * H
            st_pl = placement(bldg_pl, 0.0, 0.0, z)
            storey = w.e(f"IFCBUILDINGSTOREY('{guid(rng)}',{oh},'Level {s}',$,$,{st_pl},$,$,.ELEMENT.,{z:.3f})")
            storeys.append(storey)
            elems = []

            def add(cls, name, pl, rep, extra=".NOTDEFINED."):
                nonlocal counter
                counter += 1
                el = w.e(f"{cls}('{guid(rng)}',{oh},'{name} {counter}',$,$,{pl},{rep},$,{extra})")
                pset(el, counter)
                elems.append(el)

            # slab
            sl = rect_extrusion(n * BAY, n * BAY, 0.25, n * BAY / 2, n * BAY / 2)
            styled(sl, st_conc)
            add("IFCSLAB", "Slab", placement(st_pl, 0, 0, 0), shape([sl]), ".FLOOR.")
            for i in range(n + 1):
                for j in range(n + 1):
                    # columns (instanced)
                    add("IFCCOLUMN", "Column", placement(st_pl, i * BAY, j * BAY, 0.25), mapped_shape(col_map), ".COLUMN.")
                    # walls along x / y with unique extrusions
                    for horiz in (True, False):
                        if (horiz and i == n) or (not horiz and j == n):
                            continue
                        if rng.random() < 0.55:
                            L = BAY - 0.5
                            ex = rect_extrusion(L, 0.2, H - 0.25, L / 2, 0)
                            styled(ex, st_wall)
                            rot = 0.0 if horiz else math.pi / 2
                            add("IFCWALL", "Wall", placement(st_pl, i * BAY + 0.25 * horiz, j * BAY + 0.25 * (not horiz), 0.25, rot), shape([ex]), ".STANDARD.")
                            if rng.random() < 0.5:
                                add("IFCWINDOW", "Window", placement(st_pl, i * BAY + (2.2 if horiz else 0), j * BAY + (0 if horiz else 2.2), 1.2, rot), mapped_shape(win_map), "1.5,1.6,.WINDOW.,.NOTDEFINED.,$")
                    # furniture inside the bay (unique tessellated meshes)
                    if i < n and j < n:
                        for k in range(3):
                            m = furniture_mesh(0.3 + rng.random() * 0.4, 0.3 + rng.random() * 0.4, 0.5 + rng.random(), rng.choice([12, 16, 24]))
                            styled(m, rng.choice(st_furn))
                            add("IFCFURNITURE", "Furniture", placement(st_pl, i * BAY + 1 + rng.random() * 4, j * BAY + 1 + rng.random() * 4, 0.25), shape([m], "Tessellation"), "$")
            w.e(f"IFCRELCONTAINEDINSPATIALSTRUCTURE('{guid(rng)}',{oh},$,$,({','.join(elems)}),{storey})")
        w.e(f"IFCRELAGGREGATES('{guid(rng)}',{oh},$,$,{bldg},({','.join(storeys)}))")
        f.write("ENDSEC;\nEND-ISO-10303-21;\n")
    print(f"{a.out}: {counter} elements, {w.n} entities")


if __name__ == "__main__":
    main()
