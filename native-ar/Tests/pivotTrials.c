// Fixed seed. One 90 s walk per trial. All distances in metres, angles in radians.
#include "../Sources/WalkingNorth.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <assert.h>

#define N 1000
static uint32_t seed=95;
static double uniform(void){
    seed=1664525u*seed+1013904223u;
    return (seed+.5)/4294967296.;
}
static double normal(void){
    return sqrt(-2*log(uniform()))*cos(2*M_PI*uniform());
}
static int cmp(const void *a,const void *b){
    double x=*(const double*)a, y=*(const double*)b;
    return (x>y)-(x<y);
}
static double distanceError(PivotPose a,double x,double z,double ax,double az){
    return hypot(a.x+cos(a.yaw)*x-sin(a.yaw)*z-ax,
                 a.z+sin(a.yaw)*x+cos(a.yaw)*z-az);
}
int main(void){
    const char *names[]={"straight","start_5m","start_10m","pause","return","right_angle",
                         "noisy","gps_drift","good_heading","stationary","short","bad_accuracy",
                         "good_heading_drift","good_heading_start_10m","mixed","drift_30pct",
                         "course","street","street_drift","street_start_5m","street_good_drift",
                         "street_oblique","course_drift","street_turn"};
    double rad=M_PI/180;
    puts("scenario,trials,turned,median_yaw_before,median_yaw_after,p90_yaw_after,median_marker_before_m,median_marker_after_m,worse_over_1m,median_turn_s");
    for(int scenario=0;scenario<24;scenario++){
        double e[N],init[N],prev[N],next[N],times[N];
        int turns=0,worse=0;
        for(int i=0;i<N;i++){
            // Random AR axes and walking direction. True geographic origin
            // deliberately differs from the AR origin. The marker is 50m away.
            double yaw=(uniform()*2-1)*M_PI, heading=uniform()*2*M_PI;
            int mapped=(scenario>=17 && scenario<=21) || scenario==23;
            int course=scenario==16 || scenario==22;
            if(mapped)heading=atan2(.99,-.136)+(scenario==21?16*rad:0);
            double initial=(uniform()<.5?1:-1)*(8+uniform()*24)*rad;
            if(scenario==14)initial=normal()*12*rad;
            if(scenario==8 || scenario==12 || scenario==13 || scenario==15 || scenario==20 || scenario==21)initial=(uniform()*6-3)*rad;
            double radius=(scenario==1 || scenario==19)?5:(scenario==2 || scenario==13)?10:0;
            if(scenario==14)radius=10*uniform();
            double a=uniform()*2*M_PI, dx=radius*cos(a), dz=radius*sin(a);
            double ox=25,oz=-12;
            CityLock b={.fixed=1,.yaw=walkWrap(yaw+initial)};
            b.x=-cos(b.yaw)*(ox+dx)+sin(b.yaw)*(oz+dz);
            b.z=-sin(b.yaw)*(ox+dx)-cos(b.yaw)*(oz+dz);
            StartPivot s={0}; WalkConsensus votes={0};
            WalkPoint p[91];WalkMotion m[91];
            double x=0,z=0,gx=0,gz=0,path=0,velocity=1.1+.5*uniform();
            double drift=uniform()<.5?-.18:.18;
            for(int t=0;t<=90;t++){
                int moving=t>10 && scenario!=9 && !(scenario==10 && t>17)
                    && !(scenario==3 && t>=25 && t<45);
                double h=heading;
                if(t>35 && scenario==4)h+=M_PI;
                if(t>35 && scenario==5)h+=M_PI/2;
                if(scenario==23 && t>26)h+=M_PI/2;
                double step=moving?velocity:0;
                x+=step*cos(h);z+=step*sin(h);path+=step;
                double noise=scenario==6?3:.8;
                gx=.85*gx+.527*noise*normal();gz=.85*gz+.527*noise*normal();
                double bias=(scenario==7 || scenario==12 || scenario==18 || scenario==20 || scenario==22)?drift*path:0;
                if(scenario==14)bias=.6*drift*path;
                if(scenario==15)bias=drift*path*(.30/.18);
                p[t]=(WalkPoint){t,ox+x+gx-bias*sin(heading),oz+z+gz+bias*cos(heading),
                    cos(yaw)*x-sin(yaw)*z+.03*normal(),sin(yaw)*x+cos(yaw)*z+.03*normal(),
                    scenario==11?20:7,.05};
                m[t]=(WalkMotion){-1,-1,step,-1};
                if(course && moving)m[t]=(WalkMotion){fmod(450+h/rad+normal()*3,360),6,step,.2};
                if(t%3==0){
                    WalkFit f=walkingNorth(p,t+1,t);
                    WalkDecision d=walkCompare(p,m,t+1,t,f,NAN);
                    if(!s.applied)pivotVote(&s,b,p,t+1,t,d,
                       mapped?58.5264578+oz/111132:NAN,
                       mapped?31.2313938-ox/(111320*cos(58.5264578*rad)):NAN);
                    walkVote(&votes,d,d.source==2?d.lastTime:t,b.yaw);
                    recoveryVote(&s,b,p,t+1,t,f,d,votes);
                }
            }
            if(s.applied)times[turns++]=s.appliedAt;
            if(scenario>=9 && scenario<=11)assert(!s.applied);
            PivotPose before={b.yaw,b.x,b.z},after=pivotPose(b,s,90);
            double px=50*cos(heading),pz=50*sin(heading);
            double ax=cos(yaw)*px-sin(yaw)*pz,az=sin(yaw)*px+cos(yaw)*pz;
            prev[i]=distanceError(before,ox+px,oz+pz,ax,az);
            next[i]=distanceError(after,ox+px,oz+pz,ax,az);
            worse+=next[i]>prev[i]+1;
            init[i]=fabs(initial)/rad;e[i]=fabs(walkWrap(after.yaw-yaw))/rad;
        }
        qsort(times,turns,sizeof(double),cmp);
        qsort(prev,N,sizeof(double),cmp);qsort(next,N,sizeof(double),cmp);
        qsort(e,N,sizeof(double),cmp);qsort(init,N,sizeof(double),cmp);
        printf("%s,%d,%d,%.2f,%.2f,%.2f,%.2f,%.2f,%d,%.1f\n",names[scenario],N,turns,
            init[N/2],e[N/2],e[9*N/10],prev[N/2],next[N/2],worse,turns?times[turns/2]:0);
    }
}
