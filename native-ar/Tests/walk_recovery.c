// cc -O3 -std=gnu11 Tests/walk_recovery.c -lm -o /tmp/recovery; /tmp/recovery >results.csv 2>trace.csv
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
// Inputs are post-seed. Keep the start of the KB route, vary walk direction.
static void recovery(double error,int pause,int course,int noise,int k){
    rng=20261225u+7919u*k;
    double basis=(double[]){0,45,179,-121}[(k/8)%4]*D;
    double heading=(k%8)*45,speed=(double[]){1.25,1.5,1.6}[k/32];
    V unit=rot(heading*D-M_PI/2);
    V start=(31.2317269-lon)*111320*cos(lat*D)-65-I*((58.527237-lat)*111132+5);
    double phase=2*M_PI*uniform(),az=2*M_PI*uniform();
    V bias=(noise==0?0:noise==1?10:4)*rot(az);
    V origin=start+bias;
    double olat=lat-cimag(origin)/111132,olon=lon+creal(origin)/(111320*cos(lat*D));
    V kb=(lon-olon)*111320*cos(olat*D)-I*(lat-olat)*111132;
    WalkPoint p[150];WalkMotion m[150];CityLock city={0};StartPivot pivot={0};WalkConsensus votes={0};
    V off=0,goal=0,from=0;
    double yaw=basis+error*D,transition=0,duration=0,acc=noise==3?15:6;
    int n=0,conflict=0;
    double lock=-1,turn=-1,vote=-1,live=0,shown=0,marker=0,bearing=0,liveOk=-1,showOk=-1;
    double live40=NAN,shown40=NAN,live80=NAN,shown80=NAN;
    for(int tick=-pause*20;tick*speed/20<=120.0001;tick++){
        double t=200+tick/20.,dist=fmax(0,tick*speed/20.);
        V move=dist*unit,camera=move*rot(basis);
        if(tick%20==0){
            V offset=0;
            if(noise>=2)offset=3*(rot(phase+dist/20)-rot(phase))+1.2*sqrt(uniform())*rot(2*M_PI*uniform());
            V gps=move+offset;
            p[n]=(WalkPoint){t,creal(gps),cimag(gps),creal(camera),cimag(camera),acc,0};
            double track=heading+(noise>=2?8*(uniform()-.5):0);
            m[n]=(WalkMotion){course && tick>0?fmod(track+360,360):-1,5,tick>0?speed:0,.1};n++;
            if(tick>0 && tick%60==0){
                WalkFit fit=walkingNorth(p,n,t);
                WalkDecision d=walkCompare(p,m,n,t,fit,NAN);
                conflict=d.conflict;
                if(city.fixed && t>=transition+duration && !pivot.applied &&
                    pivotVote(&pivot,city,p,n,t,d,olat,olon))turn=dist;
                if(walkVote(&votes,d,d.source==2?d.lastTime:t,yaw) && vote<0)vote=dist;
                if(t>=transition+duration && recoveryVote(&pivot,city,p,n,t,fit,d,votes))turn=dist;
            }
        }
        double pending=votes.locked?votes.goal:yaw;
        double dy=walkingStep(yaw,pending,.05);
        if(fabs(dy)>1e-6){off=camera-rot(dy)*(camera-off);yaw+=dy;}
        if(!city.fixed){
            if(tick>0 && (tick%5==0 || fabs(dy)>1e-6))goal=target(p,n,t,yaw,off,pending);
            double len=cabs(goal-off);
            if(len>.001)off+=(goal-off)*fmin(.15/len,1-exp(-.05/2.5));
            if(tick%20==0 && cityObserve(&city,p,n,t,yaw,0,conflict||fabs(walkWrap(pending-yaw))>D)){
                from=off;transition=t;lock=dist;
                duration=fmin(8,fmax(1.5,cabs(city.x+I*city.z-off)/2));
            }
        }
        PivotPose pose=pivotPose(city,pivot,t);
        double angle=city.fixed?pose.yaw:yaw;
        V base=off;
        if(city.fixed){
            double u=fmin(1,(t-transition)/duration);u=u*u*(3-2*u);
            base=from*(1-u)+u*(pose.x+I*pose.z);
        }
        V ray=(base+rot(angle)*kb-camera)*rot(-basis),truth=-start-move;
        marker=cabs(ray-truth);bearing=carg(ray/truth)/D;
        live=walkWrap(yaw-basis)/D;shown=walkWrap(angle-basis)/D;
        if(fabs(live)>3)liveOk=-1;else if(liveOk<0)liveOk=dist;
        if(fabs(shown)>3)showOk=-1;else if(showOk<0)showOk=dist;
        if(dist>=40 && isnan(live40)){live40=live;shown40=shown;}
        if(dist>=80 && isnan(live80)){live80=live;shown80=shown;}
        if(k==9 && noise==0 && error==90 && tick%100==0)
            fprintf(stderr,"%d,%d,%.1f,%.2f,%.2f,%.2f,%.2f\n",pause,course,dist,live,shown,marker,bearing);
    }
    if(!noise && fabs(error)>=30)assert(fabs(shown)<=3);
    if(!noise && !error)assert(marker<.005 && fabs(live)<1e-6 && fabs(shown)<1e-6);
    printf("%.2f,%d,%d,%d,%.0f,%.0f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f\n",error,pause,course,noise,heading,basis/D,speed,lock,turn,vote,liveOk,showOk,live40,shown40,live80,shown80,live,shown,marker,bearing);
}
int main(void){
    puts("error,pause,course,noise,heading,basis,speed,lock_m,pivot_m,vote_m,fusion_ok_m,shown_ok_m,fusion40,shown40,fusion80,shown80,fusion120,shown120,marker_error_m,marker_angle_deg");
    fprintf(stderr,"pause,course,distance,fusion,shown,marker_error_m,marker_angle_deg\n");
    double errors[]={0,15,-15,23.16,-23.16,30,-30,60,-60,90,-90};
    for(int k=0;k<96;k++)for(int n=0;n<4;n++)for(int p=0;p<=15;p+=15)
    for(int c=0;c<=1;c++)for(int j=0;j<11;j++)recovery(errors[j],p,c,n,k);
}
