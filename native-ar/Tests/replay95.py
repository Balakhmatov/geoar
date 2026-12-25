"""Use original GPS/AR pairs, sensor timings and manually measured 440px frames.
Usage: python3 Tests/replay95.py /path/to/logs > results.csv
"""
import cmath
import csv
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

# Seconds since AR start, recorded bubble X, sign X. No image data in the app.
frames = {
    '4784': [(70,337,70),(98,163,247),(180,118,124),(182,168,135),
             (184,368,339),(186,249,175),(188,397,261),(198,405,223)],
    '4170': [(43,244,350),(52,213,328),(155,279,216),(158,300,237)],
    '5022': [(35,218,250),(61,141,212)],
    '5138': [(60,45,66),(64,138,143),(76,90,81)],
    '4926': [], '8032': []
}


def xy(line,key):
    return complex(*map(float,line.split(key+'=SIMD2<Double>(')[1].split(')')[0].split(',')))


def replay(file,exe,out):
    suffix=file.stem[-4:]
    lines=file.read_text().splitlines()
    start=max(float(l.split()[0]) for l in lines if ' AR session start ' in l)
    stream,fixes,maps=[],{},{}
    lock=None
    ready=False
    for line in lines:
        if not re.match(r'^\d{10}\.',line):
            continue
        t=float(line.split()[0])-start
        d={k:float(v) for k,v in re.findall(r'(\w+)=(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)',line)}
        if ' V9 fix ' in line:
            fixes[d['stamp']]=d
        if t<0:
            continue
        if ' GRAVITY matrix seed ' in line:
            seed=math.radians(d['yawDeg'])
        if ' GRAVITY position seed ' in line:
            ready=True
        if ' STABLE pause ' in line:
            stream.append((t,'R'))
        if ' STABLE stationary=true' in line:
            stream.append((t,'S'))
        if ' CITY ' in line and d['changed'] and not lock:
            lock=(d['yaw'],complex(d['x'],d['z']))
            stream.append((t,'L',d['yaw'],d['x'],d['z']))
        if ' V9 pair ' in line:
            f=fixes[d['stamp']]
            stream.append((t,'P',d['stamp']-start,d['geoX'],d['geoZ'],d['arX'],d['arZ'],
                           f['acc'],d['lag'],f['course'],f['courseAccuracy'],f['speed'],f['speedAccuracy']))
            if ready and 'v9.1' in file.name:
                stream.append((t,'B',seed))
        if ' V9 compare ' in line:
            stream.append((t,'F'))
        if ' MAP sample ' in line and 'КБ target=' in line:
            if not maps:
                stream.append((t,'O',*line.split('origin=')[1].split()[0].split(',')))
            cam=xy(line,'refCamera')*cmath.exp(1j*math.radians(d['refYaw']))+xy(line,'refOffset')
            coords=line.split('nodeRaw=SIMD3<Float>(')[1].split(')')[0].split(',')
            maps[t]=cam,complex(float(coords[0]),float(coords[2])),xy(line,'КБ target')
    bias=float(os.getenv("TIME_BIAS","0"))
    stream.extend((t+bias,'V') for t,_,_ in frames[suffix])
    stream.sort(key=lambda row:row[0])
    data=''.join(' '.join(map(str,[op]+(args if op=='P' else [time]+args)))+'\n'
                 for time,op,*args in stream)
    result=subprocess.check_output([exe],input=data,text=True)
    poses={}
    print(suffix,file=sys.stderr)
    for line in result.splitlines():
        op,*values=line.split()
        v=list(map(float,values))
        if op=='pose':
            poses[v[0]]=v[1],complex(v[2],v[3])
        else:
            print(line,file=sys.stderr)
            if op=='lock':
                lock=(v[1],complex(v[2],v[3]))
    for t,x,h in frames[suffix]:
        cam,node,target=maps[min(maps,key=lambda k:abs(k-t-bias))]
        def error(transform):
            yaw,offset=transform
            prediction=target*cmath.exp(1j*yaw)+offset-cam
            shift=cmath.phase(prediction/(node-cam))
            f=float(os.getenv("FOCAL","750"))
            theta=shift+math.atan((x-220)/f)-math.atan((h-220)/f)
            return round(math.degrees(math.remainder(theta,math.tau)),2)
        out.writerow([suffix,t,error(lock),error(poses[round(t+bias,1)])])


if __name__=='__main__':
    writer=csv.writer(sys.stdout)
    writer.writerow(['log','time','frozen','pivot'])
    with tempfile.TemporaryDirectory() as tmp:
        exe=tmp+'/replay'
        subprocess.run(['cc','-Wall','-Wextra','-Werror',str(Path(__file__).with_name('pivotReplay.c')),
                        '-lm','-o',exe],check=True)
        for file in sorted(Path(sys.argv[1]).rglob('PullUpAR-v9*.txt')):
            if file.stem[-4:] in frames:
                replay(file,exe,writer)
