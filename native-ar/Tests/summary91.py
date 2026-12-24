import csv, sys, statistics
from collections import defaultdict
groups=defaultdict(list)
with open(sys.argv[1]) as f:
    reader=csv.reader(f)
    next(reader)
    for name,run,method,t,*vals in reader:
        assert int(run)==len(groups[name,t])+1
        groups[name,t].append(tuple(map(float,vals)))
assert len(groups)==120 and all(len(g)==4000 for g in groups.values())
out=csv.writer(sys.stdout)
out.writerow('scenario seconds accepted_pct within3_pct last10_within3_pct over6_pct median_error_deg median_first_if_accepted_s'.split())
for (name,t),g in groups.items():
    first=[r[0] for r in g if r[0]]
    out.writerow([name,t,len(first)/40,sum(r[3]<=3 for r in g)/40,sum(r[4]>=10 for r in g)/40,sum(r[3]>6 for r in g)/40,round(statistics.median(r[3] for r in g),2),statistics.median(first) if first else ''])
