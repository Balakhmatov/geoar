"""Stationary camera, three targets at 60 m. Independent Gaussian errors."""
import ctypes as c
import math
from pathlib import Path
import random
import subprocess
import tempfile

class Pose(c.Structure):
    _fields_ = [('x', c.c_double), ('z', c.c_double), ('yaw', c.c_double), ('valid', c.c_int)]

with tempfile.TemporaryDirectory() as tmp:
    lib = tmp + '/pose.so'
    subprocess.run(['cc','-shared','-fPIC','-I',str(Path(__file__).resolve().parents[1]/'Sources'),
                    '-x','c','-','-lm','-o',lib], check=True, text=True, input='''
#include "WalkingNorth.h"
SightPose solve(double *p){
    return sightPose(p[0],p[1],p[2],p[3],p[4],p[5],p[6],p[7],p[8]);
}''')
    solve = c.CDLL(lib).solve
    solve.restype = Pose
    rng = random.Random(92)
    for spread in (120, 30, 10):
        for meters, degrees in ((1,1),(2,2)):
            errors, shifts = [], []
            for _ in range(10000):
                args = []
                for i in (-1,0,1):
                    a = math.radians(i*spread)
                    args.extend([60*math.sin(a)+rng.gauss(0,meters),
                                 -60*math.cos(a)+rng.gauss(0,meters),
                                 a+math.radians(rng.gauss(0,degrees))])
                q = solve((c.c_double*9)(*args))
                shift = math.hypot(q.x,q.z)
                if q.valid and shift<50:
                    errors.append(abs(math.degrees(q.yaw)))
                    shifts.append(shift)
            print(spread, meters, degrees, 'accepted', len(errors), 'of 10000')
            for data in (errors,shifts):
                if data:
                    data.sort()
                    print('median / p90', *(round(data[int(len(data)*p)],2) for p in (.5,.9)))
