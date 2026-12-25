"""Replay v9.3 matched points, testing street votes against recorded city locks."""
from pathlib import Path
import tempfile,subprocess,re,sys,statistics
src=Path(__file__).resolve().parents[1]/'Sources'
code=r'''
#include "WalkingNorth.h"
#include <stdio.h>
int main(void){
 WalkPoint p[300]; int n=0; StreetState s={0};CityLock city={0},baseline={0};
 double lat,lon,t;char op;
 while(scanf(" %c%lf",&op,&t)==2){
  if(op=='R'){n=0;s.pending=0;continue;}
  if(op=='O'){if(scanf("%lf%lf",&lat,&lon)!=2)return 1;continue;}
  if(op=='L'){if(scanf("%lf%lf%lf",&city.yaw,&city.x,&city.z)!=3)return 1;city.fixed=1;baseline=city;continue;}
  if(n>=300)return 1;
  WalkPoint *q=p+n++;q->t=t;
  if(scanf("%lf%lf%lf%lf%lf%lf",&q->x,&q->z,&q->ax,&q->az,&q->accuracy,&q->lag)!=6)return 1;
  StreetFit f=streetFit(p,n,lat,lon);
  double old=city.yaw;
  if(streetVote(&s,&city,f,t))printf("applied %.1fs delta %.2f deg span %.1fm rms %.1fm\n",t,walkWrap(f.yaw-old)*180/M_PI,f.span,f.rms);
  if(city.fixed)printf("gap %.1f %.3f %.3f\n",t,
    hypot(q->ax-baseline.x-cos(baseline.yaw)*q->x+sin(baseline.yaw)*q->z,q->az-baseline.z-sin(baseline.yaw)*q->x-cos(baseline.yaw)*q->z),
    hypot(q->ax-city.x-cos(city.yaw)*q->x+sin(city.yaw)*q->z,q->az-city.z-sin(city.yaw)*q->x-cos(city.yaw)*q->z));
 }
}
'''
with tempfile.TemporaryDirectory() as tmp:
 exe=tmp+'/fit'
 subprocess.run(['cc','-I',str(src),'-x','c','-','-lm','-o',exe],input=code,text=True,check=True)
 for file in sorted(sys.argv[1:],key=lambda f:Path(f).name):
  lines=Path(file).read_text().splitlines()
  start=max(float(l.split()[0]) for l in lines if ' AR session start ' in l)
  origin=next(l.split('origin=')[1].split()[0].replace(',',' ') for l in lines if ' MAP sample ' in l and float(l.split()[0])>=start)
  stream=['O 0 '+origin]; fixes={}
  for l in lines:
   if not re.match(r'^\d{10}\.',l):continue
   t=float(l.split()[0])-start
   d={k:float(v) for k,v in re.findall(r'(\w+)=(-?\d+(?:\.\d+)?)',l)}
   if ' V9 fix ' in l:fixes[d['stamp']]=d['acc']
   if t<0:continue
   if ' LAB switch ' in l:break
   if ' STABLE pause ' in l:stream.append('R 0')
   if ' CITY ' in l and d['changed']:stream.append(f"L {t} {d['yaw']} {d['x']} {d['z']}")
   if ' V9 pair ' in l:stream.append(f"P {d['stamp']-start} {d['geoX']} {d['geoZ']} {d['arX']} {d['arZ']} {fixes[d['stamp']]} {d['lag']}")
  print(Path(file).name)
  result=subprocess.check_output([exe],input='\n'.join(stream),text=True)
  gaps=[]
  for line in result.splitlines():
   if line.startswith("gap "):
    gaps.append(list(map(float,line.split()[1:])))
   else:print(line)
  if gaps:
   print("median baseline / street (m)",*[round(statistics.median(row[i] for row in gaps),2) for i in [1,2]])
   print("samples improved / worse",sum(b<a for t,a,b in gaps),sum(b>a for t,a,b in gaps))
   print("last sample",gaps[-1])
