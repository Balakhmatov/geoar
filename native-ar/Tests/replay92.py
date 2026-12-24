"""Chronological replay of the city lock on v9.1 telemetry. No ground truth."""
import sys,math,re,tempfile,subprocess,pathlib
from pathlib import Path
src=Path(__file__).resolve().parents[1]/'Sources'
code=r'''
#include "WalkingNorth.h"
#include <stdio.h>
int main(void){
 WalkPoint p[300],q;
 CityLock city={0}; int n=0; double t,yaw;
 char type;
 while(scanf(" %c%lf%lf",&type,&t,&yaw)==3){
  if(type=='R'){n=0;cityPause(&city);continue;}
  if(type=='F'){
   WalkFit f=walkingNorth(p,n,t);
   if(f.accepted)printf("eligible %.2f %.2f\n",t,f.yaw*180/M_PI);
   continue;
  }
  if(scanf("%lf%lf%lf%lf%lf%lf%lf",&q.t,&q.x,&q.z,&q.ax,&q.az,&q.accuracy,&q.lag)!=7)return 1;
  if(n>=300)return 2;
  p[n++]=q;
  if(type=='P' && cityObserve(&city,p,n,t,yaw,0,0))
    printf("lock %.2f %.3f %.3f %.2f\n",t,city.x,city.z,city.quality);
 }
}
'''
def run(file,exe):
 lines=Path(file).read_text().splitlines()
 start=float(lines[0].split()[0])
 yaw=0; ready=False; fixes={}; stream=[]; offsets=[]
 for line in lines:
  if not line.startswith('17'):continue
  t=float(line.split()[0])-start
  d={k:float(v) for k,v in re.findall(r'(\w+)=(-?\d+(?:\.\d+)?)',line)}
  if 'GRAVITY matrix seed' in line:yaw=math.radians(d['yawDeg'])
  if 'GRAVITY position seed' in line:ready=True
  if 'V9 fix ' in line:fixes[d['stamp']]=d['acc']
  if 'STABLE pause' in line:stream.append(['R',t,yaw])
  if 'V9 compare ' in line:stream.append(['F',t,yaw])
  if 'V9 pair ' in line:
   stream.append(['P' if ready else 'I',t,yaw,d['stamp']-start,d['geoX'],d['geoZ'],d['arX'],d['arZ'],fixes[d['stamp']],d['lag']])
  if 'FUSION frame' in line and ready:
   offsets.append((t,complex(*map(float,line.split(' offset=SIMD2<Double>(')[1].split(')')[0].split(',')))))
 result=subprocess.check_output([exe],input=''.join(' '.join(map(str,row))+'\n' for row in stream),text=True)
 print(Path(file).name,result)
 locks=[x.split() for x in result.splitlines() if x.startswith('lock')]
 if locks:
  t=float(locks[0][1]); old=[o for sec,o in offsets if sec>=t]
  new=[complex(float(x[2]),float(x[3])) for x in locks]
  print('max separation v91 / v92, m:',*[round(max(abs(x-y) for x in p for y in p),2) for p in (old,new)])
  print('distance to v91 final transform, m:',round(abs(new[-1]-old[-1]),2))
with tempfile.TemporaryDirectory() as tmp:
 exe=tmp+'/replay'
 subprocess.run(['cc','-I',str(src),'-x','c','-','-lm','-o',exe],input=code,text=True,check=True)
 for file in sys.argv[1:]:run(file,exe)
