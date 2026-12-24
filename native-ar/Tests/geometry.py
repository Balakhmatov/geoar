"""Independent reference math and historical counterexamples. Requires NumPy."""
from pathlib import Path
import numpy as np
from math import *
from itertools import product
from numpy.polynomial import Legendre
def src(file):
 return (Path(__file__).resolve().parents[1]/'Sources'/(file+'.swift')).read_text()
rows=np.loadtxt(src('WorldMagneticModel').split('"""')[1].splitlines())
assert len(rows)==90
def wmm(lat,lon,h,year):
 p,l=map(radians,(lat,lon))
 a,b=6378.137,6356.7523142
 N=a/sqrt(1-(1-b*b/a**2)*sin(p)**2)
 pos=np.array([(N+h)*cos(p)*cos(l),(N+h)*cos(p)*sin(l),(N*b*b/a**2+h)*sin(p)])
 def potential(x,y,z):
  r=hypot(x,y,z)
  L=atan2(y,x)
  v=0
  for n,m,g,k,dg,dk in rows:
   n,m=int(n),int(m)
   P=Legendre.basis(n).deriv(m)(z/r)*(hypot(x,y)/r)**m
   P*=sqrt((1+(m>0))*factorial(n-m)/factorial(n+m))
   v+=6371.2*(6371.2/r)**(n+1)*P*((g+dg*(year-2025))*cos(m*L)+(k+dk*(year-2025))*sin(m*L))
  return v
 B=np.array([(potential(*(pos-d))-potential(*(pos+d)))/.002 for d in np.eye(3)*.001])
 return np.array([[-sin(p)*cos(l),-sin(p)*sin(l),cos(p)],[-sin(l),cos(l),0],[-cos(p)*cos(l),-cos(p)*sin(l),-sin(p)]])@B
for line in src('WorldMagneticModel').split('let cases:')[1].split('return cases')[0].splitlines():
 if line.strip().startswith('('):
  t=list(map(float,line.strip().strip('(),').split(',')))
  assert max(abs(wmm(*t[:4])-t[4:]))<.1
for year in [2025,2026.5,2026+356/365]:
 x,y,z=wmm(58.526,31.2316,0,year)
 print('WMM',year,degrees(atan2(y,x)),hypot(x,y)/1000,hypot(x,y,z)/1000,degrees(atan2(z,hypot(x,y))))
def R(a):
 c,s=cos(a),sin(a)
 return np.array([[c,-s],[s,c]])
def W(a):return atan2(sin(a),cos(a))
E,U,S=np.eye(3)
D=np.array([[0,-1,0],[1,0,0],[0,0,1]])
T=np.array([[0,0,-1],[-1,0,0],[0,1,0]])
count=0
for h,p,r,a in product(range(0,360,15),[-90,-70,-30,0,25,90],[-90,-10,0,34,90,180],[-179,-35,0,90,179]):
 h,p,r,a=map(radians,(h,p,r,a))
 # Physical directions in east, up, south. Camera axes = bottom, right, screen outward.
 def axes(b):
  f=sin(b)*E-cos(b)*S
  right=cos(b)*E+sin(b)*S
  top=cos(p)*U-sin(p)*f
  return cos(r)*right+sin(r)*top,cos(r)*top-sin(r)*right,-cos(p)*f-sin(p)*U
 A=np.array(axes(h))
 M=A@np.array([-S,-E,U]).T
 x,y,z=axes(h+a)
 C=np.array([-y,x,z]).T
 B=C@D@M@T
 assert abs(W(atan2(B[2,0]-B[0,2],B[0,0]+B[2,2])-a))<1e-8
 assert np.linalg.norm((C@D).T@(-U)-A@(-U))<1e-8
 count+=1
print('matrix poses',count)
# Same gravity, wrong horizontal north
for b in [28,35,39]:
 print('yaw/chord at 30 m',b,60*sin(radians(b/2)))
assert abs(degrees(W(radians(-179-179)))-2)<1e-9
# Valid GPS fit even for coherent drift
for k in [40,43,46]:
 ar=np.column_stack([np.arange(k+1)*1.005-23.115,np.zeros(k+1)])
 gps=ar@R(radians(30)).T
 assert max(np.linalg.norm(ar-gps,axis=1))<12
 ar-=ar.mean(axis=0); gps-=gps.mean(axis=0)
 c=(gps*ar).sum()
 s=(gps[:,0]*ar[:,1]-gps[:,1]*ar[:,0]).sum()
 ang=atan2(s,c)
 assert max(np.linalg.norm(ar-gps,axis=1))<15.54 and abs(degrees(ang)+30)<1e-7
 assert np.linalg.norm(gps@R(ang).T-ar)<1e-8
print('GPS three votes',degrees(ang))
# gyro coverage vs observed physical movement
dt=.033
g=[-.021,-.001]
assert g[0]>=-.035 and g[0]<=.015 and g[-1]>=dt-.035 and g[1]-g[0]<=.05
d=0.5*dt*510
assert d>8 and d>0*(dt+.02)+5
print('historical false rebase',d)
print('manual angle',degrees(atan2(12,20)),'drift',np.linalg.norm((np.eye(2)-R(pi/6))@[10,0]))
print('roots',30-20,30+20)
# Sensor-consistent biased seed and stale lock
for bias in (28,35,-39):
 angles=np.radians(np.full(10,bias))
 mean=atan2(np.sin(angles).sum(),np.cos(angles).sum())
 assert max(abs(angles-mean))<radians(5) and sum(abs(angles-mean)<radians(12))>=8
# yaw propagation, proportional rule at 60 Hz
for speed in (1,.7):
 t=0; err=35.
 while err>=.25:
  err-=min(speed,err/3)/60;t+=1/60
 print('time to .25 deg',speed,round(t,2))
# Conditioned tilt example, axis of tilt along horizontal magnetic north
print('transverse tilt 6 deg',degrees(atan(tan(radians(73))*sin(radians(6)))))
print('target separation',hypot(111132*.001069,111320*cos(radians(58.526))*.000043))
# Check the camera direction and WMM against the physical world
for a in np.radians([-179,-35,0,90,179]):
 d=radians(11.9)
 field=15*sin(d+a)*E-50*U-15*cos(d+a)*S
 assert abs(W(atan2(field[0],-field[2])-d-a))<1e-8
# Camera rolled in portrait, zero horizontal error but elevated target
assert isclose(degrees(atan2(6.5,10)),33.02386756,abs_tol=1e-5)
# Rebase with simultaneous motion
prev=np.array([5.,7.]); shift=np.array([1.,2.]); move=np.array([.15,0.])
Q=R(pi/6); now=Q@(prev+move)+[3,4]
new=Q@shift+now-Q@prev
assert np.allclose(Q.T@(now-new),prev-shift)
assert isclose(np.linalg.norm(Q.T@(now-new)-(prev-shift+move)),.15)

# Preserve the estimated geographic location while applying a yaw about the camera.
rng=np.random.default_rng(815)
for _ in range(1000):
 camera,offset,anchor,g=rng.normal(size=(4,2))*50
 yaw,step=rng.uniform(-pi,pi,size=2)
 pivot=R(-yaw)@(camera-offset)
 new_offset=camera-R(yaw+step)@pivot
 assert np.allclose(R(-yaw-step)@(camera-new_offset),pivot,atol=1e-9)
 manual=anchor-R(yaw)@g
 assert np.allclose(R(yaw)@g+manual,anchor)
assert degrees(atan2(1.5,33))<3
print('1000 pivot and anchor checks OK')
