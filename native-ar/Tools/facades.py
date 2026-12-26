"""Generate FacadeMap.h from api.openstreetmap.org/api/0.6/map.json?bbox=31.225,58.520,31.242,58.531"""
import json,sys,math
data=json.load(open(sys.argv[1]))['elements']
node={p['id']:(p['lat'],p['lon']) for p in data if p['type']=='node'}
print('// © OpenStreetMap contributors, ODbL 1.0 https://www.openstreetmap.org/copyright\n#pragma once\nstatic const HouseEdge houseMap[] = {')
for w in data:
 if w['type']!='way' or 'building' not in w.get('tags',{}):continue
 ids=w['nodes']
 if ids[0]!=ids[-1]:continue
 for i,j in zip(ids,ids[1:]):
  a,b=node[i];c,d=node[j]
  if math.hypot((a-c)*111132,(b-d)*58100)>0.5: print(f'{{{a},{b},{c},{d},{w["id"]}LL}},')
print('};')
