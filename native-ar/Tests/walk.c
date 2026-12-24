#include "../Sources/WalkingNorth.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static void testCourse(void) {
    WalkPoint p[120];
    WalkMotion m[120];
    const double deg=M_PI/180;
    for (int bearing=0;bearing<360;bearing+=45) {
        double yaw=179.8*deg;
        for (int i=0;i<120;i++) {
            double length=i*1.3, a=bearing*deg;
            p[i]=(WalkPoint){i,length*sin(a),-length*cos(a),
                             length*sin(a+yaw),-length*cos(a+yaw),18,0};
            m[i]=(WalkMotion){fmod(360+bearing+(i%2?1:-1),360),5,1.3,.25};
        }
        WalkFit gps=walkingNorth(p,120,119);
        WalkFit none={0};
        WalkDecision d=walkCompare(p,m,16,15,none,NAN);
        assert(d.source==2 && fabs(walkWrap(d.selectedYaw-yaw))<.2*deg);
        assert(!walkCompare(p,m,9,8,none,NAN).source);
        assert(!walkCompare(p,m,16,22,none,NAN).source);
        assert(gps.accepted);
        for(int i=0;i<120;i++) m[i].course=bearing+20;
        d=walkCompare(p,m,120,119,gps,NAN);
        assert(d.conflict && !d.source);
        for(int i=0;i<120;i++) m[i].courseError=-1;
        assert(walkCompare(p,m,120,119,gps,NAN).source==1);
        assert(!walkCompare(p,m,16,15,none,NAN).source);
        for(int i=0;i<120;i++) m[i]=(WalkMotion){bearing,4,1.3,-1};
        assert(!walkCompare(p,m,16,15,none,NAN).source);
        for(int i=0;i<120;i++) {
            m[i].speedError=.1;
            p[i].ax=p[i].az=0;
        }
        assert(!walkCompare(p,m,120,119,none,NAN).source);
    }
    puts("Course: bearings, wrap, short walk, stale, conflict, fallback, stationary OK");
}

static void testConsensus(void) {
    double deg=M_PI/180;
    WalkConsensus s={0};
    WalkDecision d={0};
    d.source=2; d.selectedYaw=179*deg;
    assert(!walkVote(&s,d,9,0));
    assert(!walkVote(&s,d,9,0) && s.count==1);
    d.selectedYaw=-179*deg;
    assert(!walkVote(&s,d,12,0));
    walkPause(&s);
    assert(!walkVote(&s,d,15,0));
    d.selectedYaw=179*deg;
    assert(!walkVote(&s,d,18,0));
    d.selectedYaw=M_PI;
    assert(walkVote(&s,d,21,0) && fabs(walkWrap(s.goal-M_PI))<1e-8);
    d.source=1; d.selectedYaw=0;
    for(int t=24;t<40;t+=3) assert(!walkVote(&s,d,t,0));
    assert(s.locked==2 && fabs(walkWrap(s.goal-M_PI))<1e-8);
    d.conflict=1;
    assert(!walkVote(&s,d,42,0) && !s.count);
    assert(!walkRebase(.033,-.021,-.001,.02,0,8.415*deg,0));
    assert(walkRebase(.033,-.005,.035,.02,0,20*deg,0));
    assert(!walkRebase(.033,-.005,.035,.02,6,20*deg,0));
    assert(!walkRebase(.033,-.005,.035,.02,0,20*deg,.09));
    puts("Consensus, pause, duplicate, fallback, stale gyro and tilt OK");
}

static void testCity(void) {
    CityLock city={0};
    WalkPoint p[80];
    for(int i=1;i<=70;i++){
        double x=i*1.25, drift=i>=30?18:0;
        p[i-1]=(WalkPoint){i,x,0,4+x+drift,-8,i<=10?20:6,0};
        cityObserve(&city,p,i,i,0,0,0);
        if(i<=10)assert(!city.fixed);
        if(i>=22 && i<=44)assert(city.fixed && city.x==4 && city.z==-8);
    }
    assert(city.updates==2 && city.x==22);
    cityPause(&city);
    assert(city.fixed && !city.pending);
    puts("City lock: provisional, transient rejection, sustained recovery OK");
}

int main(int argc, char **argv) {
    for(int i=-180;i<180;i++){
        double y=i*M_PI/180;
        SightPose q=sightPose(10,-20,y,50,60,y+3*M_PI/4,-30,60,y-3*M_PI/4);
        assert(q.valid && hypot(q.x-10,q.z-20)<1e-6 && fabs(walkWrap(q.yaw-y))<1e-6);
    }
    assert(!sightPose(0,0,0,0,10,0,0,20,0).valid);
    assert(!sightPose(0,0,0,0,0,1,20,20,2).valid);
    testCity();
    testConsensus();
    testCourse();
    WalkPoint p[300];
    double yaw = -154*M_PI/180;
    for (int i=0;i<120;i++) {
        double x = i*1.3, z = i>75 ? i-75 : 0;
        p[i] = (WalkPoint){i,x+10+sin(i),z-3+cos(i),
            x*cos(yaw)-z*sin(yaw),x*sin(yaw)+z*cos(yaw),18,0};
    }
    WalkFit fit = walkingNorth(p,120,119);
    printf("Synthetic noisy walk: error %.3f deg\n",fabs(fit.yaw-yaw)*180/M_PI);
    assert(fit.accepted && fabs(fit.yaw-yaw)<.01);
    assert(!walkingNorth(p,30,29).accepted);
    assert(!walkingNorth(p,120,125).accepted);
    for (int i=60;i<120;i++) p[i].z += 20;
    assert(!walkingNorth(p,120,119).accepted);
    for (int i=0;i<120;i++) p[i].ax = p[i].az = 0;
    assert(!walkingNorth(p,120,119).accepted);
    assert(walkingStep(179*M_PI/180,-179*M_PI/180,.1)>0);
    double current = yaw+39*M_PI/180;
    for (int i=0;i<1500;i++) {
        double step = walkingStep(current,yaw,1./60);
        assert(fabs(step)<=6*M_PI/180/60+1e-10);
        current += step;
    }
    assert(fabs(current-yaw)<.001);
    // A coherent lateral drift is observationally similar to a rotation.
    for (int i=0;i<120;i++) {
        double x = i*1.3;
        p[i] = (WalkPoint){i,x,.08*x,x*cos(yaw),x*sin(yaw),18,0};
    }
    fit = walkingNorth(p,120,119);
    printf("Linear GPS drift: accepted=%d, error %.2f deg\n",
        fit.accepted,fabs(fit.yaw-yaw)*180/M_PI);
    if (argc<2) return 0;
    FILE *f = fopen(argv[1],"r");
    assert(f);
    int n=0, total=0, accepted=0;
    double span=0;
    char line[16384];
    while (fgets(line,sizeof line,f)) {
        if (strstr(line,"STABLE pause") || strstr(line,"STABLE frame gap")) n=0;
        WalkPoint q;
        if (sscanf(line,"%lf FUSION pair n=%*d geo=SIMD2<Double>(%lf, %lf) ar=SIMD2<Double>(%lf, %lf) acc=%lf lag=%lf",
            &q.t,&q.x,&q.z,&q.ax,&q.az,&q.accuracy,&q.lag)!=7) continue;
        if (n==300) { memmove(p,p+1,299*sizeof(*p)); n--; }
        p[n++]=q;
        total++;
        fit=walkingNorth(p,n,q.t);
        span=fmax(span,fit.span);
        accepted+=fit.accepted;
    }
    fclose(f);
    assert(total>0);
    printf("Log: %d pairs, max equivalent span %.2f m, %d qualifying windows\n",total,span,accepted);
}
