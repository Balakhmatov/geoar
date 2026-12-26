#pragma once
#include <stdlib.h>
#include <math.h>
typedef struct { double a,b,c,d; long long id; } HouseEdge;
#include "FacadeMap.h"
typedef struct { double x,z,h; } HousePoint;
typedef struct { double dx,dz,yaw,score,other; int count,valid; long long first,second; } HouseResult;
typedef struct { unsigned char weight; int wall; } HouseCell;
// Coordinate frame is east/south, metres relative to the GPS search centre.
// Rotation maps AR offsets back to the map. No GPS term in the score.
static inline HouseResult houseSearch(const HousePoint *p,int n,double lat,double lon,double north,
                                      const HouseEdge *edges,int m){
    HouseResult best={0};
    if(!p||!edges||n<32||n>320||!isfinite(lat+lon+north)||m<=0)return best;
    // v10.10 (2026-12-26): widen geometric house observations from 48/55/59 m
    // to 100 m end-to-end. Keep POINT_RANGE, Swift collection/batch filters,
    // and Novgorod.match map radius synchronized. Preserve 1 m grid, +/-50 m
    // translation, +/-10 deg heading search and existing lock quality gates.
    // This experiment measures extra geometry coverage, not absolute north accuracy.
    // 100 m observation radius + 50 m translation search + rounding margin.
    // Keep every rotated point and candidate inside the allocated grid.
    enum { POINT_RANGE=100, R=50, H=POINT_RANGE+R+2, W=2*H+1, D=2*R+1 };
    HouseCell *grid=calloc(W*W,sizeof(*grid));
    int *scores=calloc(D*D,sizeof(int));
    if(!grid||!scores){free(grid);free(scores);return best;}
    double k=111320*cos(lat*M_PI/180);
    for(int i=0;i<m;i++){
        HouseEdge e=edges[i];
        double x=(e.b-lon)*k,z=(lat-e.a)*111132,u=(e.d-e.b)*k,v=(e.a-e.c)*111132;
        double l=u*u+v*v;
        if(l<.25)continue;
        int x0=fmax(-H,floor(x+fmin(0,u)-2)),x1=fmin(H,ceil(x+fmax(0,u)+2));
        int z0=fmax(-H,floor(z+fmin(0,v)-2)),z1=fmin(H,ceil(z+fmax(0,v)+2));
        for(int a=x0;a<=x1;a++)for(int b=z0;b<=z1;b++){
            double t=fmin(1,fmax(0,((a-x)*u+(b-z)*v)/l));
            double r=hypot(a-x-t*u,b-z-t*v);
            HouseCell *cell=&grid[(b+H)*W+a+H];
            int weight=r<.65?4:r<1.25?3:r<2?1:0;
            if(weight>cell->weight)*cell=(HouseCell){weight,i};
        }
    }
    int index[320],peak=0;
    for(int turn=-10;turn<=10;turn+=2){
        double y=north+turn*M_PI/180,c=cos(y),s=sin(y);
        for(int j=0;j<n;j++){
            if(!isfinite(p[j].h)||!(hypot(p[j].x,p[j].z)<=POINT_RANGE))goto release;
            index[j]=(H+(int)round(c*p[j].z-s*p[j].x))*W+H+(int)round(c*p[j].x+s*p[j].z);
        }
        for(int b=-R;b<=R;b++)for(int a=-R;a<=R;a++){
            if(a*a+b*b>R*R)continue;
            int total=0,base=b*W+a;
            for(int j=0;j<n;j++)total+=grid[index[j]+base].weight;
            int *prev=&scores[(b+R)*D+a+R];
            if(total>*prev)*prev=total;
            if(total>peak){peak=total;best.dx=a;best.dz=b;best.yaw=y;}
        }
    }
    best.score=peak/(4.*n);
    for(int b=-R;b<=R;b++)for(int a=-R;a<=R;a++){
        if(hypot(a-best.dx,b-best.dz)>6)
            best.other=fmax(best.other,scores[(b+R)*D+a+R]/(4.*n));
    }
    // Require two distinct buildings, extended vertical support, and
    // different wall directions so a single long street cannot lock us.
    double dirs[320],span[320],c=cos(best.yaw),s=sin(best.yaw);
    long long ids[320];
    for(int j=0;j<n;j++){
        int a=H+(int)best.dx+(int)round(c*p[j].x+s*p[j].z);
        int b=H+(int)best.dz+(int)round(c*p[j].z-s*p[j].x);
        HouseCell cell=grid[b*W+a];
        HouseEdge e=edges[cell.wall];
        ids[j]=cell.weight>=3?e.id:0;
        dirs[j]=atan2((e.a-e.c)*111132,(e.d-e.b)*k);
        if(ids[j])best.count++;
    }
    for(int i=0;i<n;i++){
        span[i]=0;
        if(!ids[i])continue;
        int hits=0;double lo=p[i].h,hi=lo,width=0;
        for(int j=0;j<n;j++)if(ids[i]==ids[j]&&fabs(sin(dirs[i]-dirs[j]))<.15){
            hits++;lo=fmin(lo,p[j].h);hi=fmax(hi,p[j].h);
            width=fmax(width,hypot(p[i].x-p[j].x,p[i].z-p[j].z));
        }
        if(hits>=8&&hi-lo>=1.5&&width>=4)span[i]=width;
        if(!span[i])continue;
        for(int j=0;j<i;j++)if(span[j]&&ids[j]!=ids[i]&&fabs(sin(dirs[i]-dirs[j]))>.4){
            best.first=ids[j];best.second=ids[i];
        }
    }
    best.valid=best.second!=0&&best.score>=.48&&best.score-best.other>=.085&&
        best.count>=n*.45&&fabs(best.yaw-north)<.17&&hypot(best.dx,best.dz)<49;
release:
    free(grid);free(scores);return best;
}
static inline HouseResult houseMatch(const HousePoint *p,int n,double lat,double lon,double north){
    return houseSearch(p,n,lat,lon,north,houseMap,sizeof(houseMap)/sizeof(*houseMap));
}
