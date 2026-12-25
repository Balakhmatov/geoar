// cc -O3 -std=gnu11 Tests/kb_route.c -lm -o /tmp/kb && /tmp/kb > results.csv
// Swift horizontal pipeline port, production C gates. Coordinates east + i*south.
#include "../Sources/WalkingNorth.h"
#include <complex.h>
#include <stdint.h>
#include <stdio.h>
#include <assert.h>
typedef double complex V;
static const double D=M_PI/180, lat=58.52656,lon=31.231618;
static V rot(double a){return cos(a)+I*sin(a);}
static uint32_t rng;
static double uniform(void){rng=1664525u*rng+1013904223u;return rng/4294967296.;}
// App.swift fusionTranslationTarget for walking, constant reported accuracy.
static V target(WalkPoint *p,int n,double t,double yaw,V off,double pending){
    double x[11],z[11],r[11],a=p[n-1].accuracy;
    V v[11],sum=0; int k=0,used=0;double total=0;
    for(int i=n-1;i>=0 && t-p[i].t<=9;i--){
        v[k]=p[i].ax+I*p[i].az-rot(yaw)*(p[i].x+I*p[i].z);
        x[k]=creal(v[k]);z[k]=cimag(v[k]);k++;
    }
    if(k<3 || fabs(walkWrap(pending-yaw))>2*D)return off;
    V mid=cityMedian(x,k)+I*cityMedian(z,k);
    for(int i=0;i<k;i++){
        r[i]=cabs(v[i]-mid);
        if(r[i]<=fmax(5,1.1*a)){
            double w=exp(-(t-p[n-1-i].t)/3.5);
            sum+=v[i]*w;total+=w;used++;
        }
    }
    if(used<3 || used*2<=k || cityMedian(r,k)>fmax(3,fmin(6,a*.45)))return off;
    return cabs(sum/total-off)>fmax(1.3,fmin(5,a*.25))?sum/total:off;
}
static void run(int group,int j,int trace){
    rng=20261225u+7919u*(j/8);
    double basis=(j%8)*45*D,clearance=2+uniform()*13,speed=1.1+.5*uniform();
    double bearing=2*M_PI*uniform(),phase=2*M_PI*uniform();
    double radius=(double[]){0,5,10,20,30,30,30,10,10,10,10,10,10,10,10,10}[group];
    double err=(double[]){0,0,0,0,0,0,0,6,20,35,60,90,-90,20,20,-45}[group]*D;
    double acc=group==6?18:6;
    double north=(58.527237-lat)*111132+clearance;
    double corner=(31.2317269-lon)*111320*cos(lat*D);
    V start=corner-65-I*north, bias=radius*rot(bearing);
    V origin=start+bias;
    double olat=lat-cimag(origin)/111132, olon=lon+creal(origin)/(111320*cos(lat*D));
    V kb=(lon-olon)*111320*cos(olat*D)-I*(lat-olat)*111132;
    WalkPoint p[120];WalkMotion m[120];CityLock city={0};StartPivot pivot={0};WalkConsensus votes={0};
    V off=0,goal=0,from=0,prev=0;double yaw=basis+err,transition=0,duration=0;
    double peak=0,drift=0,rangeErr=0,step=0,liveEnd=0,end=0,first=0;
    int fixedRight=0,fixedCross=0;
    int n=0,conflict=0,left=0,cross=0,frontLeft=0,seenRight=0,aimCross=0,aimRight=0;
    double pivotAt=-1,lockAt=-1;
    // 1 Hz GPS, 20 Hz synthetic poses. Start clock above all debounce windows.
    for(int tick=0;tick*speed/20<=85;tick++){
        double t=100+tick/20.,dist=(t-100)*speed;
        V camera=dist*rot(basis),truth=-start-dist;
        if(tick%20==0){
            V b=bias;
            if(group==5 || group==6)b=bias*rot(2*sin(dist/24+phase)-2*sin(phase));
            V gps=dist+b-bias;
            p[n]=(WalkPoint){t,creal(gps),cimag(gps),creal(camera),cimag(camera),acc,0};
            m[n]=(WalkMotion){j/8%2?90:-1,4,speed,.1};n++;
            if(tick%60==0){
                WalkFit fit=walkingNorth(p,n,t);
                WalkDecision d=walkCompare(p,m,n,t,fit,NAN);
                conflict=d.conflict;
                if(group!=13 && group!=14 && city.fixed && t>=transition+duration && !pivot.applied)
                    if(pivotVote(&pivot,city,p,n,t,d,olat,olon))pivotAt=t-100;
                walkVote(&votes,d,d.source==2?d.lastTime:t,yaw);
                if(group!=13 && group!=14 && t>=transition+duration && recoveryVote(&pivot,city,p,n,t,fit,d,votes))pivotAt=t-100;
            }
        }
        double pending=votes.locked?votes.goal:yaw;
        double dy=walkingStep(yaw,pending,.05);
        if(fabs(dy)>1e-6){off=camera-rot(dy)*(camera-off);yaw+=dy;}
        if(!city.fixed){
            if(tick%5==0 || fabs(dy)>1e-6)goal=target(p,n,t,yaw,off,pending);
            double len=cabs(goal-off);
            if(len>.001)off+=(goal-off)*fmin(.15/len,1-exp(-.05/2.5));
            if(group!=13 && tick%20==0 && cityObserve(&city,p,n,t,yaw,0,conflict||fabs(walkWrap(pending-yaw))>D)){
                from=off;transition=t;lockAt=t-100;
                duration=fmin(8,fmax(1.5,cabs(city.x+I*city.z-off)/2));
            }
        }
        V world=off+rot(yaw)*kb;
        if(city.fixed){
            PivotPose pose=pivotPose(city,pivot,t);
            double u=fmin(1,(t-transition)/duration);u=u*u*(3-2*u);
            world=from*(1-u)+u*(pose.x+I*pose.z)+rot(pose.yaw)*kb;
        }
        V ray=(world-camera)*rot(-basis);
        double angle=carg(ray)/D,delta=carg(ray/truth)/D;
        // Fixed camera bearing 140 degrees, and a camera aimed at the real shop.
        double side=walkWrap((angle-50)*D)/D;
        if(side>3 && side<25)fixedRight=1;
        if(fixedRight && side< -3 && side> -25)fixedCross=1;
        if(tick==0)first=angle;
        if(tick>0)step=fmax(step,cabs(world-prev));
        prev=world;peak=fmax(peak,fabs(delta));drift=fmax(drift,cabs(ray-truth));
        rangeErr=fmax(rangeErr,fabs(cabs(ray)-cabs(truth)));
        if(angle>1)seenRight=1;
        if(angle< -1){left=1;if(seenRight)cross=1;if(angle> -25)frontLeft=1;}
        if(delta>3 && delta<25)aimRight=1;
        if(aimRight && delta< -3 && delta> -25)aimCross=1;
        liveEnd=walkWrap(yaw-basis)/D;end=walkWrap((city.fixed?pivotPose(city,pivot,t).yaw:yaw)-basis)/D;
        if(trace && tick%20==0)fprintf(stderr,"%d,%d,%.0f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f\n",group,j,t-100,dist,carg(truth)/D,angle,delta,cabs(ray),liveEnd,end);
    }
    if(group==0)assert(drift<.005 && !left && !pivot.applied);
    printf("%d,%d,%d,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%d,%d,%d,%d,%.2f,%.2f,%.2f,%d\n",
       group,j,j%8*45,clearance,speed,bearing/D,first,lockAt,pivotAt,pivot.delta/D,peak,drift,rangeErr,left,cross,frontLeft,aimCross,liveEnd,end,step,fixedCross);
}
int main(void){
    puts("group,id,ar_deg,clearance,speed,bias_deg,first,lock_s,pivot_s,pivot_deg,peak_deg,peak_m,range_error,left,right_to_left,left_in_cone,aim_cross,live_end,display_end,max_step,fixed_cross");
    for(int g=0;g<16;g++)for(int j=0;j<1600;j++)run(g,j,j%8==0);
}
