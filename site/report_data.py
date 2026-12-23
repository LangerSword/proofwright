"""Rebuild the public shift ledger from tracked data and merged GitHub PRs."""
from pathlib import Path
from collections import Counter
import json,subprocess
root=Path(__file__).resolve().parents[1]
def read(path):return json.loads((root/path).read_text())
prs=json.loads(subprocess.check_output(['gh','pr','list','-R','LangerSword/proofwright-target','--state','merged','--limit','1000','--json','number,title,mergedAt']))
merges={p['title'].split()[-1]:p for p in prs if p['mergedAt'] <= '2026-12-23T04:01:00Z' and p['number']<=283 and 'np-src-' in p['title']}
a,b=[read(f'runs-shift-{i}/state.json')['units'] for i in (1,2)]
rows=[]
for unit in read('runs-shift-1/queue.json'):
 k=unit['unitId'];record=b.get(k,a[k]);pr=merges.get(k);note=record['history'][-1].get('note','')
 if pr:category='Merged'
 elif 'no mutable' in note:category='No mutation'
 elif 'survived' in note:category='Survived'
 elif 'SonarQube' in note:category='Gate timeout'
 elif 'workflow ended failed' in note:category='Author failed'
 else:raise ValueError(k)
 rows.append([unit['file'],unit['startLine'],unit['endLine'],category,pr['number'] if pr else None,pr['mergedAt'] if pr else None])
counts=Counter(row[3] for row in rows);print(counts)
assert counts=={'Merged':264,'Survived':17,'No mutation':83,'Gate timeout':1,'Author failed':2}
assert len(set(x[4] for x in rows if x[4]))==264
(root/'site/dist/morning-report/ledger.json').write_text(json.dumps(rows,separators=(',',':'))+'\n')
