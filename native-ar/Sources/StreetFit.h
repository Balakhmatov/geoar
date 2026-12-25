#pragma once
#include "PilotEdges.h"
typedef struct { double angle, distance; int valid; } StreetMatch;
// Direction of the edge in east/south axes. Roads may run either way.
static inline StreetMatch streetEdge(double lat,double lon,double heading,int wall){
    StreetMatch best={0,wall?20:14,0};
    double score=1e6, second=1e6;
    for(unsigned i=0;i<sizeof(pilotEdges)/sizeof(*pilotEdges);i++){
        StreetEdge e=pilotEdges[i];
        if(e.wall!=wall)continue;
        double k=111320*cos(lat*M_PI/180);
        double x=(e.b-lon)*k,z=(lat-e.a)*111320,u=(e.d-e.b)*k,v=(e.a-e.c)*111320;
        double f=fmax(0,fmin(1,-(x*u+z*v)/(u*u+v*v)));
        double d=hypot(x+f*u,z+f*v),a=atan2(v,u);
        if(d>(wall?20:14))continue;
        if(cos(a-heading)<0)a=walkWrap(a+M_PI);
        double gap=fabs(walkWrap(a-heading));
        if(!wall && gap>12*M_PI/180)continue;
        double cost=d+(wall?0:gap*40);
        if(cost<score){
            if(best.valid && fabs(walkWrap(a-best.angle))>.10)second=score;
            best=(StreetMatch){a,d,1};score=cost;
        }else if(fabs(walkWrap(a-best.angle))>.10)second=fmin(second,cost);
    }
    if(!wall && second-score<3)best.valid=0;
    return best;
}
typedef struct { double yaw,x,z,span,rms; int valid; } StreetFit;
static inline StreetFit streetFitMinimum(const WalkPoint *p,int n,double lat,double lon,double minimum){
    StreetFit bad={0};
    if(n<15)return bad;
    WalkPoint q[70],end=p[n-1]; int m=0;
    for(int i=n-1;i>=0 && m<70;i--){
        WalkPoint s=p[i];
        if(end.t-s.t>75 || hypot(end.ax-s.ax,end.az-s.az)>65)break;
        if(!(s.accuracy>0 && s.accuracy<=12 && s.lag>=0 && s.lag<=.35))continue;
        if(m && q[m-1].t-s.t>5)break;
        if(m && hypot(s.ax-q[m-1].ax,s.az-q[m-1].az)<1)continue;
        q[m++]=s;
    }
    if(m<15 || end.t-q[0].t>1)return bad;
    WalkPoint first=q[m-1];
    double dx=end.ax-first.ax,dz=end.az-first.az,len=hypot(dx,dz);
    WalkFit fit=walkSegment(q,m);
    if(len<minimum || !fit.accepted || fit.rms>3 || len/(end.t-first.t)>2.8)return bad;
    double a=atan2(dz,dx),h=a-fit.yaw,cs=0,sn=0;
    int hits=0;
    for(int i=0;i<m;i++){
        WalkPoint s=q[i];
        if(fabs((s.ax-first.ax)*dz-(s.az-first.az)*dx)>2.0*len)return bad;
        StreetMatch road=streetEdge(lat-s.z/111132,lon+s.x/(111320*cos(lat*M_PI/180)),h,0);
        if(road.valid){cs+=cos(road.angle);sn+=sin(road.angle);hits++;}
    }
    if(hits<.75*m || hypot(cs,sn)<.998*hits)return bad;
    double yaw=walkWrap(a-atan2(sn,cs));
    if(fabs(walkWrap(yaw-fit.yaw))>8*M_PI/180)return bad;
    double x[70],z[70];
    for(int i=0;i<m;i++){
        x[i]=q[i].ax-cos(yaw)*q[i].x+sin(yaw)*q[i].z;
        z[i]=q[i].az-sin(yaw)*q[i].x-cos(yaw)*q[i].z;
    }
    return (StreetFit){yaw,cityMedian(x,m),cityMedian(z,m),len,fit.rms,1};
}
static inline StreetFit streetFit(const WalkPoint *p,int n,double lat,double lon){
    return streetFitMinimum(p,n,lat,lon,36);
}
typedef struct { double since,last,yaw,x,z; int pending,applied; } StreetState;
static inline int streetVote(StreetState *s,CityLock *city,StreetFit f,double t){
    if(!city->fixed || s->applied || !f.valid || fabs(walkWrap(f.yaw-city->yaw))>35*M_PI/180){
        s->pending=0;return 0;
    }
    if(!s->pending || t-s->last>3 || fabs(walkWrap(f.yaw-s->yaw))>2*M_PI/180 || hypot(f.x-s->x,f.z-s->z)>3){
        *s=(StreetState){t,t,f.yaw,f.x,f.z,1,0};return 0;
    }
    s->last=t;
    if(t-s->since<5 || fabs(walkWrap(f.yaw-city->yaw))<3*M_PI/180)return 0;
    city->yaw=f.yaw;city->x=f.x;city->z=f.z;city->updates++;cityPause(city);
    s->applied=1;s->pending=0;return 1;
}

// Hide only when the line of sight crosses two walls of another building.
// Ends of the ray and shallow cuts are too sensitive to position uncertainty.
static inline int streetBlocked(double lat,double lon,double east,double south){
    double range=hypot(east,south);
    if(range<30)return 0;
    int ids[32],count=0;double marks[32];
    double k=111320*cos(lat*M_PI/180);
    for(unsigned i=0;i<sizeof(pilotEdges)/sizeof(*pilotEdges);i++){
        StreetEdge e=pilotEdges[i];if(!e.wall)continue;
        double x=(e.b-lon)*k,z=(lat-e.a)*111132,u=(e.d-e.b)*k,v=(e.a-e.c)*111132;
        double det=east*v-south*u;
        if(fabs(det)<1e-6)continue;
        double t=(x*v-z*u)/det,r=(x*south-z*east)/det;
        if(t*range<8 || (1-t)*range<8 || r<0 || r>=1)continue;
        for(int j=0;j<count;j++)if(ids[j]==e.way && fabs(marks[j]-t)*range>6)return 1;
        if(count<32){ids[count]=e.way;marks[count++]=t;}
    }
    return 0;
}
