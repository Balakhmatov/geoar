#!/usr/bin/env python3
"""Generate home screen icons from the GEO AR mark, without dependencies."""
import math, struct, zlib
from pathlib import Path
ROOT = Path(__file__).resolve().parent
BG=(24,55,46)
FACE=(197,247,140)
SPARK=(228,255,196)

def color(x,y):
    # Same circular head, curved pin tail, oval eyes and sparkle as favicon.svg.
    head=(x-90)**2+(y-82)**2<=52**2
    # Invert the two quadratic Bezier sides of the tail at y.
    tail=False
    if 104<=y<=148:
        t=(64-math.sqrt(max(0,4096-80*(y-104))))/40
        left=56+20*t+13*t*t
        right=124-24*t-11*t*t
        tail=left<=x<=right
    if ((x-74)/5.6)**2+((y-82)/9)**2<=1 or ((x-106)/5.6)**2+((y-82)/9)**2<=1:
        return BG
    if (x-142)**2+(y-min(44,max(24,y)))**2<=4 or (y-34)**2+(x-min(152,max(132,x)))**2<=4:
        return SPARK
    return FACE if head or tail else BG

def chunk(tag, data):
    return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data)&0xffffffff)

def generate(size, name):
    pixels=bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            c=[color((x+dx)*180/size,(y+dy)*180/size) for dx,dy in ((.25,.25),(.75,.25),(.25,.75),(.75,.75))]
            pixels.extend(round(sum(v[i] for v in c)/4) for i in range(3))
    png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(pixels,9))+chunk(b'IEND',b'')
    (ROOT/name).write_bytes(png)
    print(name, size, 'px')

if __name__=='__main__':
    for size,name in [(180,'apple-touch-icon.png'),(192,'icon-192.png'),(512,'icon-512.png')]:
        generate(size,name)
