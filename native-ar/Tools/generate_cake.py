"""Deterministic, textured cake asset. Standard library only, Y up, metres."""
import base64, math, random, struct, sys, zipfile, zlib
from pathlib import Path
from math import sin, cos, pi, sqrt, exp
R=random.Random(58273)
OUT=Path(sys.argv[1]) if len(sys.argv)>1 else Path('PullUp_Cake_v3.usdz')
raw=zlib.decompress(base64.b64decode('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'))
assert len(raw)==96+128*48
palette=[tuple(raw[i:i+3]) for i in range(0,96,3)]
photo=[palette[i] for i in raw[96:]]
materials={}; meshes={}; textures={}
def clamp(v,a=0,b=1):return max(a,min(b,v))
def photo_rgb(u,v):
    x=clamp(u)*127; y=(1-clamp(v))*47; a=int(x); b=int(y); s=x-a;t=y-b
    c=[photo[b*128+a],photo[b*128+min(127,a+1)],photo[min(47,b+1)*128+a],photo[min(47,b+1)*128+min(127,a+1)]]
    return tuple((1-t)*((1-s)*c[0][i]+s*c[1][i])+t*((1-s)*c[2][i]+s*c[3][i]) for i in range(3))
def noise(u,v):return sin(83*u+27*v)*cos(71*v-19*u)*.55+sin(193*u-111*v)*.26+sin(313*v+47*u)*.19
def rgb(c):return bytes(int(clamp(x,0,255)) for x in c)
def png(name,w,h,fn):
    def chunk(t,d):return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    buf=bytearray()
    for j in range(h):
        buf.append(0)
        for i in range(w):buf.extend(rgb(fn(i/max(1,w-1),1-j/max(1,h-1))))
    textures['textures/'+name+'.png']=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(buf,6))+chunk(b'IEND',b'')
def material(name,color,rough,texture=False):materials[name]=(color,rough,texture)
def cut_tex(u,v):
    c=photo_rgb(u,v);r,g,b=c
    is_berry=r>g*1.38 and r>b*1.30
    is_cream=r-g<36 and g>110 and b>90
    n=R.gauss(0,4 if is_cream else 9)+noise(u,v)*(3 if is_cream else 8)
    if is_cream:c=(r+8,g+10,b+12)
    if is_berry:c=(r+8,g-3,b-3)
    return tuple(x+n for x in c)
png('cut',768,288,cut_tex)
png('cream',256,256,lambda u,v:(249+noise(u,v)*3+R.gauss(0,1.3),246+noise(u,v)*3,236+noise(u,v)*3))
png('sponge',256,256,lambda u,v:tuple(c+noise(u,v)*10+R.gauss(0,11) for c in (210,153,76)))
def skin_tex(u,v):
    n=sin(23*u+8*v)*sin(19*v-4*u)*15+noise(u,v)*9+R.gauss(0,3)
    pale=exp(-((v-.93)/.09)**2)*22
    return (218+n+pale,28+n*.40+pale,31+n*.32+pale*.35)
png('skin',512,384,skin_tex)
def flesh_tex(u,v):
    x=(u-.5)*2;y=v;center=exp(-((x/.22)**2+((y-.55)/.42)**2))
    veins=max(0,cos(34*math.atan2(x,y-.56)+6*y))**12 * exp(-abs(x)*.8)
    return (233+15*center,47+119*center+30*veins,51+112*center+25*veins)
png('flesh',384,384,flesh_tex)
png('pistachio',128,128,lambda u,v:(164+23*noise(u,v)+R.gauss(0,5),157+22*noise(u,v),69+12*noise(u,v)))
png('nut_skin',128,128,lambda u,v:(142+26*noise(u,v),99+20*noise(u,v),55+12*noise(u,v)))
png('almond',128,128,lambda u,v:(220+14*noise(u,v),174+13*noise(u,v),108+8*noise(u,v)))
png('leaf',128,128,lambda u,v:(49+noise(u,v)*12+26*exp(-abs(u-.5)*35),104+noise(u,v)*16+25*exp(-abs(u-.5)*35),28+noise(u,v)*8))
for n,r in [('cut',.83),('cream',.51),('sponge',.91),('skin',.35),('flesh',.45),('pistachio',.8),('nut_skin',.77),('almond',.7),('leaf',.58)]:material(n,(1,1,1),r,True)
material('seed',(0.56,.35,.10),.54);material('almond_edge',(.64,.36,.13),.71)
# Each grid contributes proper indexed triangles; compute smooth vertex normals.
def grid(mat,nu,nv,fn,reverse=False):
    p,uv,f=meshes.setdefault(mat,([],[],[]));k=len(p)
    for i in range(nu+1):
        for j in range(nv+1):
            x,st=fn(i/nu,j/nv);p.append(x);uv.append(st)
    for i in range(nu):
        for j in range(nv):
            a=k+i*(nv+1)+j;b=a+nv+1;c=a+1;d=b+1
            f.extend(((a,c,b),(c,d,b)) if reverse else ((a,b,c),(c,b,d)))
def ellipsoid(mat,center,scale,nu=12,nv=8,angle=0,rough=0,seed=0,xf=None):
    cx,cy,cz=center;sx,sy,sz=scale
    def fn(u,v):
        a=2*pi*u;t=pi*v;rr=1+rough*(sin(5*a+seed)*sin(3*t)+.42*cos(9*a-2*t+seed))
        x=sx*sin(t)*cos(a)*rr;y=sy*cos(t)*rr;z=sz*sin(t)*sin(a)*rr
        p=(cx+x*cos(angle)+z*sin(angle),cy+y,cz-x*sin(angle)+z*cos(angle))
        return (xf(p) if xf else p),(u,1-v)
    grid(mat,nu,nv,fn)
A=.365;BOTTOM=-.30
# Round sector: all shell edges meet; variation is gentle, not gross distortion.
def top(t,a):return .112+.006*sin(11*t+3*a)+.003*cos(33*t-8*a)+.002*noise(t,a)
def radial(t,a):return t*(1+.004*sin(21*a+9*t)+.003*cos(34*a-13*t))
def loc(t,a,y):
    q=radial(t,a);return (-.5+q*cos(a),y,q*sin(a))
def cut_face(side):
    def fn(u,v):
        a=side*A;y=BOTTOM+(top(u,a)-BOTTOM)*v
        x,y,z=loc(u,a,y);r,g,b=photo_rgb(u,v)
        berry=clamp((r-g*1.24-9)/55);cream=clamp((44-(r-g))/35)*clamp((b-85)/70)
        edge=min(1,u*19,(1-u)*19,v*20,(1-v)*20)
        relief=edge*(.0028*noise(u,v)+.004*sin(18*u+11*v)*cos(14*v)+.010*berry+.006*cream)
        # Preserve the plane's nominal height but allow genuine relief along its outward normal.
        return ((x-relief*sin(A),y+.0017*edge*sin(32*u+31*v),z+side*relief*cos(A)),(u,v))
    grid('cut',190,86,fn,side<0)
cut_face(1);cut_face(-1)
def rear(u,v):
    a=(2*u-1)*A;y=BOTTOM+(top(1,a)-BOTTOM)*v
    x,y,z=loc(1,a,y);d=sin(pi*u)*sin(pi*v)*(.006*sin(23*u+11*v)+.003*noise(u,v))
    return (x+d*cos(a),y,z+d*sin(a)),(u*2,v)
grid('cream',90,62,rear,True)
def lid(u,v):
    a=(2*v-1)*A;y=top(u,a)+.005*sin(pi*u)*sin(pi*v)*(1+noise(u,v))
    return loc(u,a,y),(u,v)
grid('cream',100,64,lid,True)
grid('sponge',70,46,lambda u,v:(loc(u,(2*v-1)*A,BOTTOM),(u,v)))
# Local cream overhangs at top edge and at the real cream/berry bands.
for side in [-1,1]:
    for j in range(9):
        t=.13+j*.092+R.uniform(-.026,.026);a=side*A;x,y,z=loc(t,a,top(t,a)-.010)
        ellipsoid('cream',(x,y-.006,z+side*.0025),(.029+R.random()*.022,.008+R.random()*.009,.008+R.random()*.008),18,10,side*A,0.12,j)
        if j in (2,6):
            ellipsoid('cream',(x+.009,y-.020,z+side*.004),(.012,.019,.012),16,12,side*A,.13,j)
    for j in range(18):
        t=R.uniform(.10,.94);v=(.30 if j%2==0 else .67)+R.uniform(-.022,.026)
        r,g,b=photo_rgb(t,v)
        if r-g>60:continue
        x,y,z=loc(t,side*A,BOTTOM+(top(t,side*A)-BOTTOM)*v)
        ellipsoid('cream',(x,y,z+side*.004),(.015+R.random()*.016,.006+R.random()*.008,.009+R.random()*.009),12,8,side*A,.16,j)
# Tapered ridged piped cream with slight asymmetry, not a cone or stacked rings.
def swirl(u,v):
    a=2*pi*u;h=v;rad=.117*(1-h)**.74*(.92+.08*cos(4*pi*h))
    rad*=1+.21*cos(7*a-12*h)+.035*sin(3*a+9*h)
    return (.365+.032*h+rad*cos(a),.105+.218*h,-.005+.015*h+rad*sin(a)),(u,v)
grid('cream',88,66,swirl,True)
# Natural berry shape, depressions under each achene, separate fleshy cut surface.
def berry_radius(t):return .102*max(0,sin(pi*t))**.61*(.62+.64*t)
def berry(cx,cy,cz,tilt,half=False):
    def transform(p):
        x,y,z=p;return (cx+x*cos(tilt)-y*sin(tilt),cy+x*sin(tilt)+y*cos(tilt),cz+z)
    seeds=[]
    for k in range(1,10):
        t=.10+k*.079;n=max(5,int(19*sin(pi*t)))
        for j in range(n):
            a=2*pi*(j+(k%2)*.5)/n
            if half and a<pi:continue
            seeds.append((a,t))
    def surface(a,t):
        r=berry_radius(t)*(1+.035*sin(3*a+5*t)+.022*cos(7*a-3*t))
        k=max(1,min(9,round((t-.10)/.079)));tt=.10+k*.079;n=max(5,int(19*sin(pi*tt)))
        da=(a*n/(2*pi)-(k%2)*.5+.5)%1-.5
        d=exp(-(da/.19)**2-((t-tt)/.016)**2)
        r=max(0,r-.0038*d)
        return (r*cos(a),.225*t,r*sin(a))
    start=pi if half else 0;span=pi if half else 2*pi
    grid('skin',96 if not half else 64,68,lambda u,v:(transform(surface(start+span*u,v)),(u,v)),True)
    if half:
        def slice_face(u,v):
            r=berry_radius(v);x=(2*u-1)*r;z=.009*max(0,1-(2*u-1)**2)*sin(pi*v)
            return transform((x,.225*v,z)),(u,v)
        grid('flesh',54,64,slice_face)
    for a,t in seeds:
        p=surface(a,t);rr=berry_radius(t);x,y,z=p
        # Thin, partially seated seeds, longer vertically than radially.
        ellipsoid('seed',(x+.0008*cos(a),y,z+.0008*sin(a)),(.0033,.005,.0019),8,5,pi/2-a,.09,0,transform)
    # Crown foliage with a raised centre vein and irregular pointed outline.
    for j in range(6):
        a=j*2*pi/6+R.uniform(-.15,.15)
        def leaflet(u,v,a=a):
            w=(2*v-1)*.025*sin(pi*u);l=.063*u;h=.205+.018*sin(pi*u)-.015*u+.007*(1-(2*v-1)**2)*sin(pi*u)
            return transform((l*cos(a)-w*sin(a),h,l*sin(a)+w*cos(a))),(v,u)
        grid('leaf',16,10,leaflet,True)
# Set berries into frosting; neither decoration starts above the cake surface.
berry(.205,.078,-.065,.28)
berry(.183,.072,.075,-.70,True)
# Two mint leaves with curved, ridged surfaces behind the fruit.
for angle in [-.7,.45]:
    def mint(u,v,angle=angle):
        w=(2*v-1)*.037*sin(pi*u)*(1+.09*sin(17*pi*u));length=.158*u
        return (.235+length*sin(angle)+w*cos(angle),.285+.86*length+.012*sin(pi*u)*(1-(2*v-1)**2),-.105-length*.5+w*sin(angle)),(v,u)
    grid('leaf',25,14,mint,True)
# Chopped pistachio kernels: thick, irregular solid fragments, not flat discs.
for i in range(48):
    t=R.uniform(.19,.74);a=R.uniform(-A*.70,A*.70);x,y,z=loc(t,a,top(t,a));size=R.uniform(.010,.022)
    if (x>.09 and abs(z)<.13):continue
    ellipsoid('pistachio' if i%5 else 'nut_skin',(x,y+.006,z),(size,size*R.uniform(.43,.88),size*R.uniform(.55,.95)),11,8,R.random()*2*pi,.23,i)
# Almond flakes follow the outside arc and have actual thickness and curled ends.
for j in range(5):
    for i in range(10):
        a=-A+.035+(2*A-.07)*(i+.5*(j%2))/10+R.uniform(-.012,.012)
        y=BOTTOM+.035+j*.074+R.uniform(-.016,.016);x,y,z=loc(1,a,y)
        size=R.uniform(.025,.038);angle=R.uniform(-.7,.7)
        def flake(u,v):
            th=2*pi*u;t=pi*v;xx=size*sin(t)*cos(th);yy=size*.61*sin(t)*sin(th);d=.008*cos(t)+.008*(xx/size)**2
            aa=xx*cos(angle)-yy*sin(angle);bb=xx*sin(angle)+yy*cos(angle)
            return (x+(d+.009)*cos(a)-bb*sin(a),y+aa,z+(d+.009)*sin(a)+bb*cos(a)),(u,1-v)
        grid('almond',14,9,flake,True)
# Split by max faces per mesh; build per-chunk vertex arrays, normals and extents.
def fmt(a):return ('%.6f'%a).rstrip('0').rstrip('.') or '0'
def vector(p):return '('+', '.join(fmt(v) for v in p)+')'
def lines(vals,n=6):return ',\n            '.join(', '.join(vals[i:i+n]) for i in range(0,len(vals),n))
def normals(p,f):
    n=[[0.,0.,0.] for _ in p]
    for a,b,c in f:
        x=[p[b][i]-p[a][i] for i in range(3)];y=[p[c][i]-p[a][i] for i in range(3)]
        cross=(x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0])
        for j in (a,b,c):
            for i in range(3):n[j][i]+=cross[i]
    return [tuple(x/max(1e-12,sqrt(sum(v*v for v in a))) for x in a) if any(a) else (0,1,0) for a in n]
def write_mesh(name,mat,p,uv,n,f):
    lo=[min(x[i] for x in p) for i in range(3)];hi=[max(x[i] for x in p) for i in range(3)]
    return f'''    def Mesh "{name}" (prepend apiSchemas = ["MaterialBindingAPI"]) {{
        uniform token subdivisionScheme = "none"
        uniform bool doubleSided = true
        float3[] extent = [{vector(lo)}, {vector(hi)}]
        point3f[] points = [\n            {lines(list(map(vector,p)))}\n        ]
        normal3f[] normals = [\n            {lines(list(map(vector,n)))}\n        ] (interpolation = "vertex")
        texCoord2f[] primvars:st = [\n            {lines(list(map(vector,uv)))}\n        ] (interpolation = "vertex")
        int[] faceVertexCounts = [\n            {lines(['3']*len(f),40)}\n        ]
        int[] faceVertexIndices = [\n            {lines([str(i) for t in f for i in t],24)}\n        ]
        rel material:binding = </Cake/Materials/{mat}>
    }}\n'''
scene=['#usda 1.0\n(\n    defaultPrim = "Cake"\n    metersPerUnit = 1\n    upAxis = "Y"\n)\ndef Xform "Cake" {\n    def Scope "Materials" {\n']
for name,(color,rough,tex) in materials.items():
    scene.append(f'''        def Material "{name}" {{
            token outputs:surface.connect = </Cake/Materials/{name}/Preview.outputs:surface>
            def Shader "Preview" {{
                uniform token info:id = "UsdPreviewSurface"
                float inputs:roughness = {rough}
                float inputs:metallic = 0
                token outputs:surface
                {'color3f inputs:diffuseColor.connect = </Cake/Materials/'+name+'/Texture.outputs:rgb>' if tex else 'color3f inputs:diffuseColor = '+vector(color)}
            }}\n''')
    if tex:scene.append(f'''            def Shader "UV" {{
                uniform token info:id = "UsdPrimvarReader_float2"
                token inputs:varname = "st"
                float2 outputs:result
            }}
            def Shader "Texture" {{
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @textures/{name}.png@
                float2 inputs:st.connect = </Cake/Materials/{name}/UV.outputs:result>
                token inputs:wrapS = "repeat"
                token inputs:wrapT = "repeat"
                token inputs:sourceColorSpace = "sRGB"
                float3 outputs:rgb
            }}\n''')
    scene.append('        }\n')
scene.append('    }\n');count=0;chunks=0
for mat,(p,uv,f) in meshes.items():
    # Remove zero-area triangles at poles; normals before chunking keep seam smooth.
    f=[t for t in f if len({tuple(round(v,7) for v in p[j]) for j in t})==3]
    n=normals(p,f);count+=len(f)
    for j in range(0,len(f),7500):
        sub=f[j:j+7500];ids=sorted(set(k for t in sub for k in t));mapping={k:i for i,k in enumerate(ids)}
        scene.append(write_mesh(mat+'_'+str(j//7500),mat,[p[k] for k in ids],[uv[k] for k in ids],[n[k] for k in ids],[tuple(mapping[k] for k in t) for t in sub]));chunks+=1
scene.append('}\n')
assert 80000<count<220000,(count,chunks)
OUT.parent.mkdir(parents=True,exist_ok=True)
# USDZ is a ZIP of uncompressed members, each payload aligned to 64 bytes.
with zipfile.ZipFile(OUT,'w',compression=zipfile.ZIP_STORED) as z:
    for name,data in [('Cake.usda',''.join(scene).encode()),*textures.items()]:
        offset=z.fp.tell()+30+len(name.encode());pad=(-offset-4)%64
        info=zipfile.ZipInfo(name);info.compress_type=zipfile.ZIP_STORED;info.extra=struct.pack('<HH',0xcafe,pad)+bytes(pad)
        z.writestr(info,data)
with zipfile.ZipFile(OUT) as z:
    assert z.testzip() is None
    for i in z.infolist():assert (i.header_offset+30+len(i.filename.encode())+len(i.extra))%64==0
print(f'cake: {count} triangles, {chunks} meshes, {len(textures)} textures, {OUT.stat().st_size} bytes')
