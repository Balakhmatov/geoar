# Export city + outskirts, one point inside each addressed or residential outline.
from shapely.geometry import Polygon
import sys,json,collections
rows=[];seen=set()
for line in open(sys.argv[1]):
 i,j,t,p,h=json.loads(line)
 kind=t.get('building')
 if not kind or kind in {'no','roof','ruins'}:continue
 if not (31.16<p[0][0]<31.46 and 58.45<p[0][1]<58.67):continue
 poly=Polygon(p,h)
 if not poly.is_valid:poly=poly.buffer(0)
 if poly.is_empty:continue
 c=poly.centroid
 if not poly.contains(c):c=poly.representative_point()
 nr=t.get('addr:housenumber','').strip()
 street=t.get('addr:street',t.get('addr:place',''))
 if kind in {'garage','garages','shed','greenhouse','service','construction'}:nr=''
 if not nr and kind in {'apartments','residential','dormitory','house','detached','terrace'}:nr='·'+str(abs(i))[-4:]
 if i in seen:nr=''
 seen.add(i)
 edges=[]
 for ring in [p]+h:
  for (x,y),(u,v) in zip(ring,ring[1:]):
   if (x-u)**2+(y-v)**2>1e-12:edges.extend((y,x,v,u))
 if edges:rows.append(dict(id=i,part=j,lat=round(c.y,7),lon=round(c.x,7),street=street if nr else '',number=nr,edges=edges))
with open(sys.argv[2],'w') as f:json.dump(rows,f,separators=(',',':'),ensure_ascii=False)
print(len(rows),sum(len(b['edges'])//4 for b in rows),sum(bool(b['number']) for b in rows),sum(b['number'].startswith('·') for b in rows))
print(collections.Counter(b['street'] for b in rows if b['number']).most_common(14))
