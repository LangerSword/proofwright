import json, sys
p = sys.argv[1]
d = json.load(open(p))
cp = d["checkpoint"]
steps = cp.get("state", {}).get("steps", [])
for s in steps:
    if s.get("status") == "failed":
        print("FAILED STEP:", s.get("nodeId"), s.get("superstep"))
        print(str(s.get("error"))[:3000])
nodes = cp.get("state", {}).get("nodes", {})
for k, v in nodes.items():
    if isinstance(v, dict) and v.get("error"):
        print("NODE", k, str(v.get("error"))[:3000])
