import json, sys
p = sys.argv[1]
d = json.load(open(p))
cp = d["checkpoint"]
state = cp.get("state", {})
nodes = state.get("nodes", {})
for k, v in nodes.items():
    if isinstance(v, dict):
        err = v.get("error")
        print("node", k, "ok=", v.get("ok"), "error=", (str(err)[:500] if err else None))
steps = state.get("steps", [])
print("steps n=", len(steps))
for s in steps[-4:]:
    if isinstance(s, dict):
        print("step:", {kk: s.get(kk) for kk in ("nodeId", "kind", "status", "superstep")}, "error=", str(s.get("error"))[:300] if s.get("error") else None)
# top-level other fields of checkpoint
for k, v in cp.items():
    if k not in ("state",):
        print("cp", k, "=", str(v)[:200])
