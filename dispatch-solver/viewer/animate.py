"""Optional: turns a problem and its solution into one HTML page that plays the plan. The solver neither needs nor calls this.

    python viewer/animate.py problem.json solution.json plan.html"""
import json
import pathlib
import sys


def drop(v):
    if isinstance(v, dict):
        return {k: drop(x) for k, x in v.items() if x is not None and k not in ("backdrops", "excluded", "outline", "matrix")}
    return [drop(x) for x in v] if isinstance(v, list) else v


problem, solution = (drop(json.loads(pathlib.Path(p).read_text("utf8"))) for p in sys.argv[1:3])
if solution["problem_id"] != problem["id"]:
    sys.exit("the solution is for another problem")
data = json.dumps({"problem": problem, "solution": solution}, separators=(",", ":")).replace("<", "\\u003c")
page = (pathlib.Path(__file__).parent / "viewer.html").read_text("utf8")
pathlib.Path(sys.argv[3]).write_text(page.replace("__DATA__", data), "utf8")
