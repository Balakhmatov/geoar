#pragma once
// Include through WalkingNorth.h. Time is AR uptime. Never mutate the base
// transform: both its translation and its rotation turn about continuous AR zero.
typedef struct {
    double previous, latest, stamp, lastFix, appliedAt, delta, duration;
    int count, applied, support;
} StartPivot;

typedef struct { double yaw,x,z; } PivotPose;

static inline PivotPose pivotPose(CityLock base, StartPivot state, double now) {
    double u = state.applied ? fmin(1,fmax(0,(now-state.appliedAt)/state.duration)) : 0;
    double d = state.delta*u*u*(3-2*u);
    return (PivotPose){walkWrap(base.yaw+d),cos(d)*base.x-sin(d)*base.z,
                       sin(d)*base.x+cos(d)*base.z};
}

static inline void pivotPause(StartPivot *s) { s->count=0; }

// One decision per session. Votes use overlapping windows, so also check
// displacement and the absolute position implied by rotating around launch.
static inline int pivotVote(StartPivot *s, CityLock base, const WalkPoint *p,
                            int n, double now, WalkDecision d,double lat,double lon) {
    const double deg=M_PI/180;
    if(s->applied)return 0;
    if(!base.fixed || n<10 || !isfinite(now) || !d.earlyOK || d.conflict ||
       !isfinite(d.earlyYaw) || !(now>=p[n-1].t && now-p[n-1].t<=2) ||
       (d.courseOK && fabs(walkWrap(d.courseYaw-d.earlyYaw))>8*deg)){
        pivotPause(s);return 0;
    }
    WalkPoint end=p[n-1];
    if(end.t<=s->lastFix || (s->count && now-s->stamp<2.5))return 0;
    s->lastFix=end.t;
    int i=n-1;
    while(i>0 && now-p[i-1].t<=45 && p[i].t-p[i-1].t<=5)i--;
    double length=hypot(end.ax-p[i].ax,end.az-p[i].az);
    double dt=end.t-p[i].t;
    if(!(length>=14 && dt>0 && length/dt<=2.8 && end.accuracy>0 &&
         end.accuracy<=12 && end.lag>=0 && end.lag<=.35)){
        pivotPause(s);return 0;
    }
    int recent=n-2;
    while(recent>i && end.t-p[recent].t<2)recent--;
    double elapsed=end.t-p[recent].t;
    double moved=hypot(end.ax-p[recent].ax,end.az-p[recent].az);
    if(!(elapsed>=1 && elapsed<=4 && moved>=.5*elapsed && moved<=2.8*elapsed)){
        pivotPause(s);return 0;
    }
    double v=walkWrap(d.earlyYaw-base.yaw);
    if(now-s->stamp>4.5)s->count=0;
    double a=s->previous,b=s->latest;
    s->previous=b;s->latest=v;s->stamp=now;
    if(s->count<2){s->count++;return 0;}
    double hi=fmax(v,fmax(a,b)),lo=fmin(v,fmin(a,b));
    if(hi-lo>4*deg)return 0;
    double delta=a+b+v-lo-hi;
    // A small angular discrepancy needs a longer baseline than a gross error.
    double minimum=fabs(delta)>=20*deg ? 20 : 24;
    if(fabs(delta)<8*deg || fabs(delta)>40*deg || length<minimum)return 0;
    // Reject a turn that would move the inferred camera far from recent GPS.
    double before[5],after[5];int k=0;
    for(int j=n-1;j>=i && k<5 && end.t-p[j].t<=7;j--){
        WalkPoint q=p[j];
        if(!(q.accuracy>0 && q.accuracy<=12 && q.lag>=0 && q.lag<=.35))continue;
        double x=base.x+cos(base.yaw)*q.x-sin(base.yaw)*q.z;
        double z=base.z+sin(base.yaw)*q.x+cos(base.yaw)*q.z;
        before[k]=hypot(q.ax-x,q.az-z);
        after[k]=hypot(q.ax-cos(delta)*x+sin(delta)*z,q.az-sin(delta)*x-cos(delta)*z);
        k++;
    }
    if(k<4)return 0;
    double error=cityMedian(after,k);
    if(!(error<=12 && error+1<cityMedian(before,k)))return 0;
    // A cross-track GPS bias can look exactly like a heading error. For
    // moderate changes require a corroborating course or mapped street.
    // A mapped street constrains angle only. Never copy its translation.
    int course=d.courseOK && fabs(walkWrap(d.courseYaw-base.yaw-delta))<=5*deg;
    StreetFit road={0};
    if(isfinite(lat) && isfinite(lon) && fabs(lat)<89)
        road=streetFitMinimum(p,n,lat,lon,24);
    // On a short baseline, only a very close street match can unlock an
    // earlier decision. Otherwise keep the normal course and distance rules.
    int needsRoad=fabs(delta)<20*deg && length<28;
    double gap=fabs(walkWrap(road.yaw-base.yaw-delta));
    if((road.span<36 || needsRoad) && gap>1.5*deg)road.valid=0;
    if(needsRoad && !road.valid)return 0;
    if(road.valid && gap>5*deg)return 0;
    if(!course && !road.valid && (fabs(delta)<25*deg || error+5>=cityMedian(before,k)))return 0;
    s->support=course?1:road.valid?2:3;
    s->delta=delta;s->appliedAt=now;s->duration=fmax(2, fabs(delta)/(6*deg));
    s->applied=1;s->count=0;
    return 1;
}
