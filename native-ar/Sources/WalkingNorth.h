#pragma once
#include "FusionNorth.h"
#include "MapStart.h"
#include <math.h>

// Matched horizontal GPS and continuous AR positions in metres, east/south axes.
typedef struct { double t, x, z, ax, az, accuracy, lag; } WalkPoint;
typedef struct { double yaw, scale, rms, span; int accepted; } WalkFit;

static inline WalkFit walkSegment(const WalkPoint *p, int n) {
    double w = 0, x = 0, z = 0, ax = 0, az = 0;
    for (int i = 0; i < n; ++i) {
        double k = 1 / pow(fmax(4, p[i].accuracy), 2);
        w += k;
        x += k*p[i].x; z += k*p[i].z;
        ax += k*p[i].ax; az += k*p[i].az;
    }
    x /= w; z /= w; ax /= w; az /= w;
    double dot = 0, cross = 0, geo = 0, ar = 0;
    for (int i = 0; i < n; ++i) {
        double k = 1 / pow(fmax(4, p[i].accuracy), 2);
        double u = p[i].x-x, v = p[i].z-z;
        double a = p[i].ax-ax, b = p[i].az-az;
        dot += k*(u*a+v*b);
        cross += k*(u*b-v*a);
        geo += k*(u*u+v*v);
        ar += k*(a*a+b*b);
    }
    // Equivalent length of a uniformly sampled straight walk. Unlike
    // endpoint distance it retains information when the walker turns back.
    WalkFit fit = {0};
    fit.span = sqrt(12*fmin(geo,ar)/w);
    if (geo <= 0 || ar <= 0) return fit;
    fit.yaw = atan2(cross,dot);
    fit.scale = hypot(dot,cross)/geo;
    // Unit scale: a GPS stretch must count towards the residual.
    fit.rms = sqrt(fmax(0,(geo+ar-2*hypot(dot,cross))/w));
    fit.accepted = fit.scale >= .85 && fit.scale <= 1.15 && fit.rms <= 4;
    return fit;
}

static inline WalkFit walkingNorth(const WalkPoint *input, int count, double now) {
    WalkPoint p[180];
    int n = 0;
    double accuracy = 0;
    WalkFit empty = {0};
    double best=25;
    for(int i=0;i<count;i++)if(input[i].accuracy>0 && now-input[i].t<=150 && input[i].t<=now)
        best=fmin(best,input[i].accuracy);
    double lastFix=-INFINITY;
    for (int i = 0; i < count; ++i) {
        WalkPoint q = input[i];
        if (!(q.accuracy > 0 && q.accuracy <= fmin(25,fmax(10,best*1.65)) && q.lag >= 0 && q.lag <= .65
              && now >= q.t && now-q.t <= 150)) continue;
        if (n && q.t-p[n-1].t < .7) continue;
        if (q.t-lastFix>6) { n=0; accuracy=0; }
        lastFix=q.t;
        if(n && hypot(q.ax-p[n-1].ax,q.az-p[n-1].az)<1.25)continue;
        if (n == 180) return empty;
        p[n++] = q;
        accuracy += q.accuracy;
    }
    if (n < 16 || now-p[n-1].t > 4) return empty;
    WalkFit full = walkSegment(p,n);
    double required = fmax(40, 5*accuracy/n);
    if (!full.accepted || full.span < required || full.rms > .05*full.span) {
        full.accepted = 0;
        return full;
    }
    double distance[180]={0};
    for(int i=1;i<n;i++) distance[i]=distance[i-1]+hypot(p[i].ax-p[i-1].ax,p[i].az-p[i-1].az);
    int split=1;
    while(split<n-1 && distance[split]<distance[n-1]*.5)split++;
    if(split<5 || n-split<5){full.accepted=0;return full;}
    WalkFit left=walkSegment(p,split),right=walkSegment(p+split,n-split);
    full.accepted = left.accepted && right.accepted &&
        fmin(left.span,right.span) >= .35*required &&
        fabs(remainder(left.yaw-right.yaw, 2*M_PI)) <= 5*M_PI/180 &&
        fabs(remainder(left.yaw-full.yaw, 2*M_PI)) <= 4*M_PI/180 &&
        fabs(remainder(right.yaw-full.yaw, 2*M_PI)) <= 4*M_PI/180;
    return full;
}

// Shortest arc, including crossings of the ±180 degree boundary.
static inline double walkingStep(double current, double target, double dt) {
    double delta = remainder(target-current, 2*M_PI);
    // Bound large corrections at 6 degrees per second, ease in near target.
    return copysign(fmin(6*M_PI/180*dt, fabs(delta)*(1-exp(-dt/2))), delta);
}

// v9. Core Location course is clockwise from true north, in degrees.
// AR positions are continuous x/z. +z points south, so north is -pi/2.
typedef struct { double course, courseError, speed, speedError; } WalkMotion;
typedef struct {
    double courseYaw, earlyYaw, blendYaw, selectedYaw, spread, lastTime;
    int samples, earlyOK, courseOK, source, conflict;
} WalkDecision;

static inline double walkWrap(double angle) { return remainder(angle,2*M_PI); }

static inline WalkDecision walkCompare(const WalkPoint *p, const WalkMotion *m,
                                        int count, double now, WalkFit baseline,
                                        double magnetic) {
    WalkDecision d = {0};
    const double deg = M_PI/180;
    if (count < 2 || count > 300 || !isfinite(now)) return d;
    for (int i=0;i<count;i++) {
        if (!(isfinite(p[i].t) && p[i].t<=now && isfinite(p[i].ax) && isfinite(p[i].az) &&
              isfinite(p[i].x) && isfinite(p[i].z) && p[i].accuracy>0 && p[i].lag>=0) ||
            (i && p[i].t<=p[i-1].t)) return d;
    }
    if (now-p[count-1].t>3) return d;
    int start = count-1;
    while (start && now-p[start-1].t <= 45 &&
           p[start].t-p[start-1].t <= 5 && p[start].t>p[start-1].t) --start;
    if (count-start >= 10) {
        WalkFit early = walkSegment(p+start,count-start);
        d.earlyYaw = early.yaw;
        d.earlyOK = early.accepted && early.span >= 14 && early.rms <= .14*early.span;
    }
    double angles[300], weights[300], times[300];
    double x = 0, z = 0;
    for (int i=start+1;i<count;i++) {
        WalkMotion a = m[i];
        if (!(a.course>=0 && a.course<360 && a.courseError>=0 && a.courseError<=18 &&
              a.speed>=.7 && a.speed<=2.6 && a.speedError>=0 && a.speedError<=.8 &&
              a.speed>a.speedError && p[i].lag<=.35 && p[i].accuracy<=25)) continue;
        int j = i-1;
        while (j>start && p[i].t-p[j].t<1.8) --j;
        double dt = p[i].t-p[j].t;
        if (dt<1.5 || dt>3 || p[j].lag>.35) continue;
        double dx=p[i].ax-p[j].ax, dz=p[i].az-p[j].az;
        double speed=hypot(dx,dz)/dt;
        if (!(speed>=.7 && speed<=2.6 && fabs(speed-a.speed)<=.65)) continue;
        // Suppress intervals that straddle a turn or a stop.
        double sx=p[i].ax-p[i-1].ax, sz=p[i].az-p[i-1].az;
        if (sx*dx+sz*dz < .92*hypot(sx,sz)*hypot(dx,dz) ||
            hypot(sx,sz)<.5*(p[i].t-p[i-1].t)) continue;
        if (d.samples && p[i].t-d.lastTime<.75) continue;
        if (d.samples && p[i].t-d.lastTime>4) { d.samples=0; x=z=0; }
        int k=d.samples++;
        angles[k]=walkWrap(atan2(dx,-dz)-a.course*deg);
        weights[k]=1/pow(fmax(5,a.courseError),2);
        times[k]=d.lastTime=p[i].t;
        x+=weights[k]*cos(angles[k]); z+=weights[k]*sin(angles[k]);
    }
    if (baseline.accepted) { d.source=1; d.selectedYaw=baseline.yaw; }
    if (d.samples<8 || now-d.lastTime>2 || d.lastTime-times[0]<7) return d;
    double center=atan2(z,x), sum[2]={0}, w[2]={0}, square=0;
    int used[2]={0};
    for (int i=0;i<d.samples;i++) {
        double diff=walkWrap(angles[i]-center);
        if (fabs(diff)>24*deg) continue;
        int h=i>=d.samples/2;
        sum[h]+=weights[i]*diff; w[h]+=weights[i]; used[h]++;
        square+=weights[i]*diff*diff;
    }
    if (used[0]<3 || used[1]<3 || (used[0]+used[1])*4<3*d.samples) return d;
    d.spread=sqrt(square/(w[0]+w[1]));
    d.courseYaw=walkWrap(center+(sum[0]+sum[1])/(w[0]+w[1]));
    if (d.spread>12*deg || fabs(sum[0]/w[0]-sum[1]/w[1])>7*deg) return d;
    d.courseOK=1;
    double path=baseline.accepted?baseline.yaw:d.earlyYaw;
    double gap=walkWrap(path-d.courseYaw);
    d.blendYaw=d.courseYaw;
    if (baseline.accepted || d.earlyOK) {
        d.blendYaw+=.35*gap;
        if (fabs(gap)>8*deg) {
            d.conflict=1; d.source=0; return d;
        }
    }
    if (isfinite(magnetic) && fabs(walkWrap(magnetic-d.courseYaw))<6*deg)
        d.blendYaw+=.1*walkWrap(magnetic-d.blendYaw);
    d.source=2;
    d.selectedYaw=fabs(gap)<=3*deg?d.blendYaw:d.courseYaw;
    return d;
}

// Shared by the iOS app and the replay runner. All angles in radians.
// Keep the accepted orientation across pauses but never reuse pending votes.
typedef struct {
    double last, a, b, goal;
    int pending, count, locked;
} WalkConsensus;

static inline void walkPause(WalkConsensus *s) {
    s->count=0;
    s->pending=0;
}

static inline int walkVote(WalkConsensus *s, WalkDecision d, double stamp, double shown) {
    const double deg=M_PI/180;
    if (!d.source || d.conflict || !isfinite(stamp) || !isfinite(d.selectedYaw) ||
        !isfinite(shown)) { walkPause(s); return 0; }
    if (stamp<=s->last) return 0;
    double y=d.selectedYaw;
    if (s->pending!=d.source || stamp-s->last>5 ||
        (s->count && fabs(walkWrap(y-s->b))>3*deg) ||
        (s->count>=2 && fabs(walkWrap(y-s->a))>3*deg)) walkPause(s);
    s->last=stamp;
    s->pending=d.source;
    double a=walkWrap(s->a-y), b=walkWrap(s->b-y);
    s->a=s->b; s->b=y;
    if (s->count<2) { s->count++; return 0; }
    double target=y+fmax(fmin(a,b),fmin(0,fmax(a,b)));
    double change=fabs(walkWrap(target-(s->locked?s->goal:shown)));
    if (s->locked==2 && d.source==1 && change>3*deg) return 0;
    if (s->locked && change>8*deg && d.samples<20 && d.source==2) return 0;
    if (s->locked && change<=deg) {
        if (d.source==2) s->locked=2;
        return 0;
    }
    s->goal=(!s->locked && change<3*deg)?shown:walkWrap(target);
    s->locked=d.source;
    return 1;
}

// Gyro samples must cover both ends of a short AR interval. A stale
// pre-turn sample alone cannot justify changing the world frame.
static inline int walkRebase(double dt,double first,double last,double maxGap,
                             double rate,double yaw,double tilt) {
    if (!(dt>=.005 && dt<=.075 && first<=.008 && first>=-.036 &&
          last>=dt-.010 && last<=dt+.036 && maxGap<=.030 &&
          rate>=0 && tilt>=0 && tilt<.05)) return 0;
    return fabs(yaw)>fmax(8*M_PI/180,rate*(dt+.02)+5*M_PI/180);
}
#include "CityLock.h"

// Stationary observer. Coordinates east/south, bearings clockwise from
// local north. Eliminate translation using range to the first point.
typedef struct { double x,z,yaw; int valid; } SightPose;
static inline SightPose sightPose(double x,double z,double a,
                                  double x1,double z1,double b,
                                  double x2,double z2,double c) {
    SightPose bad={0};
    // Require landmarks around the observer. Narrow fans amplify tap errors.
    double ab=walkWrap(b-a),bc=walkWrap(c-b),ca=walkWrap(a-c);
    if(ab*bc<=0 || ab*ca<=0 ||
       fmax(fabs(ab),fmax(fabs(bc),fabs(ca)))>165*M_PI/180)return bad;
    x1-=x;z1-=z;x2-=x;z2-=z;
    double d=hypot(x1,z1),e=hypot(x2,z2);
    if(d<8 || e<8 || hypot(x1-x2,z1-z2)<8)return bad;
    // Each subsequent ray gives a linear constraint on cos, sin, range.
    double A=x1*cos(b)+z1*sin(b), B=x1*sin(b)-z1*cos(b), C=sin(a-b);
    double D=x2*cos(c)+z2*sin(c), E=x2*sin(c)-z2*cos(c), F=sin(a-c);
    double u=B*F-C*E,v=C*D-A*F,r=A*E-B*D;
    if(fabs(r)<.15*d*e)return bad; // near the danger circle
    double scale=copysign(hypot(u,v),r);
    if(!(fabs(scale)>1e-8))return bad;
    u/=scale;v/=scale;r/=scale;
    double s=r*cos(a-b)+u*B-v*A,t=r*cos(a-c)+u*E-v*D;
    if(!(r>=8 && s>=8 && t>=8 && r<=500 && s<=500 && t<=500))return bad;
    double yaw=atan2(v,u);
    return (SightPose){x-r*sin(a-yaw),z+r*cos(a-yaw),yaw,1};
}
#include "StreetFit.h"
#include "StartPivot.h"
#include "Isolation.h"
#include "HouseFit.h"
