import osmium as o,json
with open('areas.ndjson','w') as f:
 for a in o.FileProcessor("vn.osm.pbf").with_areas().with_filter(o.filter.EntityFilter(o.osm.AREA)):
  if a.orig_id()==3396084 and not a.from_way() or 'building' in a.tags:
   for j,r in enumerate(a.outer_rings()):
    p=[(n.lon,n.lat) for n in r]
    if a.orig_id()==3396084:print(dict(a.tags),list(map(min,zip(*p))),list(map(max,zip(*p))),flush=True)
    if a.orig_id()==3396084 or 31.03<p[0][0]<31.55 and 58.36<p[0][1]<58.72:print(json.dumps([a.orig_id()*(1 if a.from_way() else -1),j,dict(a.tags),p,[[(n.lon,n.lat) for n in h] for h in a.inner_rings(r)]],ensure_ascii=False),file=f)
