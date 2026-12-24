"""Optional: turns a problem and its solution into one HTML page that plays the plan. The solver neither needs nor calls this.

    python viewer/animate.py problem.json solution.json plan.html
    python viewer/animate.py problem.json solution.json [problem.json solution.json ...] plan.html [--site site.json] [--title "..."]

Several pairs become phases to switch between. A site file (see sites/process_plant.py) draws the real place, and people keep to its walkways."""
import argparse
import json
import pathlib


def drop(v):
    if isinstance(v, dict):
        return {k: drop(x) for k, x in v.items() if x is not None and k not in ("backdrops", "excluded", "outline", "matrix")}
    return [drop(x) for x in v] if isinstance(v, list) else v


a = argparse.ArgumentParser()
a.add_argument("files", nargs="+")
a.add_argument("--site")
a.add_argument("--title")
o = a.parse_args()
*pairs, out = o.files
if not pairs or len(pairs) % 2:
    a.error("give a solution for every problem, then the page to write")
read = lambda p: json.loads(pathlib.Path(p).read_text("utf8"))
phases = []
for p, s in zip(pairs[::2], pairs[1::2]):
    problem, solution = drop(read(p)), drop(read(s))
    if solution["problem_id"] != problem["id"]:
        a.error(f"{s} is for another problem")
    phases.append({"name": problem.get("title", problem["id"]).split(". ")[-1], "problem": problem, "solution": solution})
data = {**(phases[0] if len(phases) == 1 else {"phases": phases}), **({"site": read(o.site)} if o.site else {}), **({"title": o.title} if o.title else {})}
page = (pathlib.Path(__file__).parent / "viewer.html").read_text("utf8")
if o.title:
    page = page.replace("<title>Dispatch plan player</title>", "<title>" + o.title.replace("&", "&amp;").replace("<", "&lt;") + "</title>")
pathlib.Path(out).write_text(page.replace("__DATA__", json.dumps(data, separators=(",", ":")).replace("<", "\\u003c")), "utf8")
