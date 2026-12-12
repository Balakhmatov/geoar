#!/usr/bin/env python3
"""Dependency-free supersampled PNG icons matching favicon.svg."""
import math, struct, zlib
from pathlib import Path
ROOT=Path(__file__).resolve().parent
BG=(248,61,66)
FACE=(255,253,251)
INK=(41,39,44)
PINK=(255,175,184)
HEAD=[[42,76,39,63,41,43,52,42],[52,42,61,40,73,53,78,58],[78,58,86,56,94,56,102,58],[102,58,109,49,121,39,128,42],[128,42,139,44,138,63,135,76],[135,76,145,86,151,98,148,111],[148,111,144,131,123,141,90,141],[90,141,57,141,36,131,32,111],[32,111,29,98,33,86,42,76]]
NOSE=[[84.6,103,84.6,99.3,95.4,99.3,95.4,103],[95.4,103,95.4,106,92.4,109,90,109],[90,109,87.6,109,84.6,106,84.6,103]]

def bezier(curves):
    out=[]
    for a,b,c,d,e,f,g,h in curves:
        for i in range(25):
            t=i/25; u=1-t
            out.append((u**3*a+3*u*u*t*c+3*u*t*t*e+t**3*g,u**3*b+3*u*u*t*d+3*u*t*t*f+t**3*h))
    return out

def ellipse(cx,cy,rx,ry):
    return [(cx+rx*math.cos(i*math.tau/96),cy+ry*math.sin(i*math.tau/96)) for i in range(96)]

def chunk(tag,data):
    return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data)&0xffffffff)

def generate(size,name):
    n=size*2
    canvas=bytearray(bytes(BG)*(n*n))
    def fill(poly,color):
        pts=[(x*n/180,y*n/180) for x,y in poly]
        edges=list(zip(pts,pts[1:]+pts[:1]))
        for y in range(max(0,int(min(p[1] for p in pts))),min(n,math.ceil(max(p[1] for p in pts)))):
            yy=y+.5
            xs=sorted(a[0]+(yy-a[1])*(b[0]-a[0])/(b[1]-a[1]) for a,b in edges if min(a[1],b[1])<=yy<max(a[1],b[1]))
            for l,r in zip(xs[::2],xs[1::2]):
                l=max(0,math.ceil(l-.5));r=min(n,math.ceil(r-.5))
                if r>l:
                    start=(y*n+l)*3
                    canvas[start:start+(r-l)*3]=bytes(color)*(r-l)
    fill(bezier(HEAD),FACE)
    for cx in (56,124):fill(ellipse(cx,107,6.8,5.4),PINK)
    for cx in (69,111):fill(ellipse(cx,96,5.4,5.9),INK)
    fill(bezier(NOSE),INK)
    pixels=bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            a=(2*y*n+2*x)*3;b=a+n*3
            pixels.extend((canvas[a+c]+canvas[a+3+c]+canvas[b+c]+canvas[b+3+c]+2)//4 for c in range(3))
    png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(pixels,9))+chunk(b'IEND',b'')
    (ROOT/name).write_bytes(png)
    print(name,size,'px')

if __name__=='__main__':
    for size,name in [(180,'apple-touch-icon.png'),(192,'icon-192.png'),(512,'icon-512.png')]:
        generate(size,name)
