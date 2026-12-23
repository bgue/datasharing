"""Problems to tune on (train) and to check the result on (valid). Like the kit's nine in kind, never the same: other seeds, other sizes."""
import json
import random

from metrics import ROOT
from make_bench import BEST, T, every_rule, problem

GOALS5 = [T("unserved_value", 1), T("walk_minutes"), T("imbalance_minutes"), T("longest_minutes"), T("zone_changes"), T("value_delay")]
KINDS = {
    "plant": lambda n, s: problem(n, 27, 1, 4, 6, seed=s, levels=2),                                           # room for all; walking against evenness
    "tight": lambda n, s: problem(n, 60, 2, 3, 3, seed=s, angle=15.0),                                         # more work than time
    "tiers": lambda n, s: problem(n, 120, 3, 4, 4, seed=s, terms=BEST, approach="tiers"),                      # one plan
    "rules": lambda n, s: problem(n, 40, 2, 3, 5, seed=s, change=every_rule, terms=[T("unserved_value", 1), T("walk_minutes"), T("imbalance_minutes"), T("late_minutes")]),
    "goals": lambda n, s: problem(n, 60, 2, 3, 5, seed=s, order="free", terms=GOALS5),                         # 5 free goals
    "team8": lambda n, s: problem(n, 120, 1, 8, 4, seed=s, site=(300, 200), levels=5),                         # one team of `large`
    "team20": lambda n, s: problem(n, 200, 1, 20, 4, seed=s, site=(600, 400), levels=8, zones=20),             # one team of `limit`
}


def files(which: str) -> dict:
    """name -> path; made when missing"""
    d = ROOT / "out/problems"
    d.mkdir(parents=True, exist_ok=True)
    out = {}
    for k, (kind, make) in enumerate(KINDS.items()):
        for s in {"train": (101,), "valid": (201, 202)}[which]:
            name = f"{which}-{kind}-{s}"
            f = d / f"{name}.json"
            if not f.exists():
                f.write_text(json.dumps(make(name, s + 7 * k)))
            out[name] = f
    return out
