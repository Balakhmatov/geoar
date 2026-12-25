#include "../Sources/WalkingNorth.h"
#include <stdio.h>
int main(void){
    StartPivot s={0}; CityLock base={0};
    WalkPoint p[300]; WalkMotion m[300]; int n=0;
    char op; double now,lat=NAN,lon=NAN;
    while(scanf(" %c%lf",&op,&now)==2){
        if(op=='O'){if(scanf("%lf%lf",&lat,&lon)!=2)return 1;continue;}
        if(op=='R'){pivotPause(&s);n=0;cityPause(&base);continue;}
        if(op=='S'){pivotPause(&s);continue;}
        if(op=='B'){double y;if(scanf("%lf",&y)!=1)return 1;if(!base.fixed && cityObserve(&base,p,n,now,y,0,0))printf("lock %.3f %.10f %.10f %.10f\n",now,base.yaw,base.x,base.z);continue;}
        if(op=='L'){
            if(scanf("%lf%lf%lf",&base.yaw,&base.x,&base.z)!=3)return 1;
            base.fixed=1;continue;
        }
        if(op=='P'){
            if(n>=300)return 1;
            WalkPoint *q=p+n;WalkMotion *u=m+n++;
            q->t=now;
            if(scanf("%lf%lf%lf%lf%lf%lf%lf%lf%lf%lf",&q->x,&q->z,&q->ax,&q->az,
                &q->accuracy,&q->lag,&u->course,&u->courseError,&u->speed,&u->speedError)!=10)return 1;
        }else if(op=='F'){
            WalkDecision d=walkCompare(p,m,n,now,walkingNorth(p,n,now),NAN);
            if(pivotVote(&s,base,p,n,now,d,lat,lon))
                printf("turn %.3f %.3f %.3f %d\n",now,s.delta*180/M_PI,s.duration,s.support);
        }else if(op=='V'){
            PivotPose pose=pivotPose(base,s,now);
            printf("pose %.1f %.10f %.10f %.10f\n",now,pose.yaw,pose.x,pose.z);
        }else return 1;
    }
}
