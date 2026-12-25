#pragma once
#include <math.h>

// The estimator can keep moving while the rendered city stays fixed.
// Offsets are east/south in continuous AR metres, rotations in radians.
typedef struct {
    double yaw,x,z,last,px,pz,pyaw,since,quality;
    int fixed,pending,updates;
} CityLock;

static inline void cityPause(CityLock *s) { s->pending=0; }

static inline double cityMedian(double *v,int n) {
    for(int i=1;i<n;i++){
        double t=v[i]; int j=i;
        while(j>0 && v[j-1]>t){v[j]=v[j-1];j--;}
        v[j]=t;
    }
    return (v[n/2]+v[(n-1)/2])/2;
}

// Run once per NEW time-matched observation. No averaging of stale callbacks.
// Before first lock the UI displays a provisional pose. Require two stable
// windows before correcting a locked transform, even during a tracking restart.
static inline int cityObserve(CityLock *s,const WalkPoint *p,int n,double now,
                              double yaw,int confirmed,int conflict) {
    if(n<1 || !isfinite(yaw) || !isfinite(now) || conflict ||
       now-p[n-1].t>3 || now<p[n-1].t){cityPause(s);return 0;}
    double t=p[n-1].t;
    if(t<=s->last)return 0;
    if(t-s->last>3)cityPause(s);
    s->last=t;
    double x[16],z[16],a[16],r[16],cx[16],cz[16],old=t+1;
    int k=0;
    for(int i=n-1;i>=0 && t-p[i].t<=10 && k<16;i--){
        WalkPoint q=p[i];
        if(!(q.accuracy>0 && q.accuracy<=12 && q.lag>=0 && q.lag<=.35 &&
             old-q.t>=.65 && isfinite(q.ax+q.az+q.x+q.z)))continue;
        if(!k && t-q.t>1.5)break;
        old=q.t;
        cx[k]=x[k]=q.ax-cos(yaw)*q.x+sin(yaw)*q.z;
        cz[k]=z[k]=q.az-sin(yaw)*q.x-cos(yaw)*q.z;
        a[k++]=q.accuracy;
    }
    if(k<6 || t-old<5){cityPause(s);return 0;}
    double mx=cityMedian(x,k),mz=cityMedian(z,k),acc=cityMedian(a,k);
    for(int i=0;i<k;i++)r[i]=hypot(cx[i]-mx,cz[i]-mz);
    if(acc>10 || cityMedian(r,k)>2.5){cityPause(s);return 0;}
    double angle=fabs(walkWrap(yaw-s->yaw));
    double dx=p[n-1].x,dz=p[n-1].z;
    double ex=mx-s->x+(cos(yaw)-cos(s->yaw))*dx-(sin(yaw)-sin(s->yaw))*dz;
    double ez=mz-s->z+(sin(yaw)-sin(s->yaw))*dx+(cos(yaw)-cos(s->yaw))*dz;
    if(s->fixed && !((confirmed && angle>4*M_PI/180) ||
       (hypot(ex,ez)>fmax(10,1.6*acc) && acc<=8))){
        cityPause(s);return 0;
    }
    if(!s->pending || hypot(mx-s->px,mz-s->pz)>3 ||
       fabs(walkWrap(yaw-s->pyaw))>2*M_PI/180){
        s->pending=1;s->since=t;s->px=mx;s->pz=mz;s->pyaw=yaw;
        return 0;
    }
    if(t-s->since<(s->fixed?15:4))return 0;
    s->x=mx;s->z=mz;s->yaw=yaw;s->quality=acc;
    s->fixed=1;s->updates++;cityPause(s);
    return 1;
}

// Provisional translation only. Never infer north from a stationary GPS cloud.
// Return diagnostic codes for the first failed condition.
static inline int stillCheck(const WalkPoint *p,int n,double now,double since,
                             double yaw,double baseline,double *out) {
    double x[16],z[16],a[16],r[16],old=now+1;
    int k=0;
    for(int i=n-1;i>=0 && k<16;i--){
        WalkPoint q=p[i];
        if(q.t<since || q.t>now || now-q.t>9 || old-q.t<0.7 ||
           !isfinite(q.t+q.x+q.z+q.ax+q.az+q.lag+q.accuracy) ||
           q.lag<0 || q.lag>0.35 || q.accuracy<=0 || q.accuracy>22)continue;
        if(!k && now-q.t>2)return -1;
        old=q.t;
        x[k]=q.ax-cos(yaw)*q.x+sin(yaw)*q.z;
        z[k]=q.az-sin(yaw)*q.x-cos(yaw)*q.z;
        a[k++]=q.accuracy;
    }
    if(k<5 || now-old<5)return -2;
    double quality=cityMedian(a,k);
    if(quality>19 || quality>baseline-2)return -3;
    double u[16],v[16];
    for(int i=0;i<k;i++){u[i]=x[i];v[i]=z[i];}
    double mx=cityMedian(u,k),mz=cityMedian(v,k);
    int good=0;
    for(int i=0;i<k;i++){
        r[i]=hypot(x[i]-mx,z[i]-mz);
        if(r[i]<=4)good++;
    }
    if(r[0]>4 || good*5<4*k || cityMedian(r,k)>2.5)return -4;
    out[0]=mx;out[1]=mz;out[2]=quality;
    return 1;
}
