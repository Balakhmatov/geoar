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

static void testStreets(void) {
    double lat=58.5264578,lon=31.2313938;
    WalkPoint p[46];
    double yaw=-2.6;
    for(int i=0;i<46;i++){
        double x=-.136*i,z=.99*i;
        p[i]=(WalkPoint){i,x,z,x*cos(yaw)-z*sin(yaw),x*sin(yaw)+z*cos(yaw),6,.05};
    }
    StreetFit f=streetFit(p,46,lat,lon);
    assert(f.valid && fabs(walkWrap(f.yaw-yaw))<.01);
    assert(!streetFit(p,15,lat,lon).valid);
    assert(!streetFit(p,46,0,0).valid);
    p[23].ax+=10;
    assert(!streetFit(p,46,lat,lon).valid);
    StreetState s={0};CityLock lock={.fixed=1,.yaw=-2.4};
    for(int i=1;i<=5;i++)assert(!streetVote(&s,&lock,f,i));
    assert(streetVote(&s,&lock,f,6));
    assert(!streetVote(&s,&lock,f,7));
    assert(streetBlocked(58.52656,31.231618,0,110));
    assert(!streetBlocked(58.52656,31.231618,-40,110));
    assert(!streetBlocked(58.52656,31.231618,-12,0));
    puts("Street alignment, short path, missing map, bend, voting and walls OK");
}

static void testEarlyStreet(void) {
    const double lat=58.5264578,lon=31.2313938,deg=M_PI/180;
    WalkPoint p[40];
    for(int i=0;i<40;i++){
        double x=-.136*1.1*i,z=.99*1.1*i;
        p[i]=(WalkPoint){i,x,z,x,z,6,.05};
    }
    assert(!streetFitMinimum(p,22,lat,lon,24).valid);
    assert(streetFitMinimum(p,25,lat,lon,24).valid);
    assert(!streetFit(p,25,lat,lon).valid);
    CityLock base={.fixed=1,.yaw=-13*deg};
    for(int test=0;test<3;test++){
        StartPivot s={0};
        WalkDecision d={.earlyOK=1,.earlyYaw=test==1 ? 3*deg : 0};
        double origin=test==2 ? NAN : lat;
        for(int t=18;t<=21;t+=3)
            assert(!pivotVote(&s,base,p,t+1,t,d,origin,lon));
        int early=pivotVote(&s,base,p,25,24,d,origin,lon);
        assert(early==(test==0));
        if(early)assert(s.support==2);
        if(test==1){
            for(int t=27;t<=30;t+=3)
                assert(!pivotVote(&s,base,p,t+1,t,d,lat,lon));
            assert(pivotVote(&s,base,p,34,33,d,lat,lon));
        }
    }
    puts("Early street: close match, missing map and fallback to long baseline OK");
}

static void testPivot(void) {
    double deg=M_PI/180;
    CityLock base={.fixed=1,.yaw=170*deg,.x=8,.z=-5};
    // At every interpolation step, preserve the geographic point at AR zero
    // and all radii, even across the +/-180 degree seam.
    StartPivot s={.applied=1,.appliedAt=10,.duration=4,.delta=20*deg};
    double x=-cos(base.yaw)*base.x-sin(base.yaw)*base.z;
    double z=sin(base.yaw)*base.x-cos(base.yaw)*base.z;
    for(int i=0;i<=60;i++){
        PivotPose p=pivotPose(base,s,9+.1*i);
        assert(fabs(p.x+x*cos(p.yaw)-z*sin(p.yaw))<1e-10);
        assert(fabs(p.z+x*sin(p.yaw)+z*cos(p.yaw))<1e-10);
        assert(fabs(hypot(p.x,p.z)-hypot(base.x,base.z))<1e-10);
    }
    assert(fabs(pivotPose(base,s,15).yaw+170*deg)<1e-10);
    WalkPoint p[60];
    base=(CityLock){.fixed=1,.yaw=150*deg};
    for(int i=0;i<60;i++)p[i]=(WalkPoint){i,i,0,-i,0,6,.1};
    s=(StartPivot){0};
    WalkDecision d={.earlyOK=1,.earlyYaw=179*deg};
    assert(!pivotVote(&s,base,p,31,30,d,NAN,NAN));
    assert(!pivotVote(&s,base,p,31,30,d,NAN,NAN) && s.count==1);
    pivotPause(&s);
    assert(!s.count);
    d.conflict=1;
    assert(!pivotVote(&s,base,p,34,33,d,NAN,NAN) && !s.count);
    d.conflict=0;
    assert(!pivotVote(&s,base,p,34,37,d,NAN,NAN) && !s.count);
    assert(!pivotVote(&s,base,p,37,36,d,NAN,NAN));
    d.earlyYaw=-179*deg;
    assert(!pivotVote(&s,base,p,40,39,d,NAN,NAN));
    d.earlyYaw=M_PI;
    assert(pivotVote(&s,base,p,43,42,d,NAN,NAN));
    assert(fabs(s.delta-30*deg)<1e-8);
    assert(!pivotVote(&s,base,p,46,45,d,NAN,NAN));
    puts("Launch pivot, wrap, pause, duplicate, stale, conflict and single application OK");
}

static void testLandmarkSuggestion(void) {
    assert(mapCanSuggestLandmark(1,1,7,60));
    assert(mapCanSuggestLandmark(1,3,15,120));
    assert(mapCanSuggestLandmark(1,0,5,20));
    assert(!mapCanSuggestLandmark(0,1,7,60)); // centre only
    assert(!mapCanSuggestLandmark(1,3.01,7,60));
    assert(!mapCanSuggestLandmark(1,-1,7,60));
    assert(!mapCanSuggestLandmark(1,1,0,60));
    assert(!mapCanSuggestLandmark(1,1,16,60));
    assert(!mapCanSuggestLandmark(1,1,5,19));
    assert(!mapCanSuggestLandmark(1,1,10,29));
    assert(!mapCanSuggestLandmark(1,1,10,121));
    assert(!mapCanSuggestLandmark(1,1,NAN,60));
    assert(!mapCanSuggestLandmark(1,1,7,NAN));
    puts("Landmark suggestion: marked target, freshness, accuracy and range OK");
}

static void testMapStart(void) {
    assert(mapSensorsReady(1.5,4,.5,.1));
    assert(!mapSensorsReady(.8,5,.5,.1));
    assert(!mapSensorsReady(1.5,2,.5,.1));
    assert(!mapSensorsReady(1.5,4,1,.1));
    assert(!mapSensorsReady(1.5,4,.5,.5));
    assert(!mapSensorsReady(1.5,4,-.1,.1));
    MapStartFix p[6];
    for(int i=0;i<6;i++)p[i]=(MapStartFix){5-i,.5,6,.1};
    assert(mapStartReady(p,6));
    assert(!mapStartReady(p+2,4)); // too short
    assert(!mapStartReady(p,3));
    assert(!mapStartReady(NULL,6));
    for(int i=0;i<6;i++){
        MapStartFix original=p[i];
        p[i].distance=3;assert(!mapStartReady(p,6));p[i]=original;
        p[i].speed=.4;assert(!mapStartReady(p,6));p[i]=original;
        p[i].speed=-1;assert(!mapStartReady(p,6));p[i]=original;
        p[i].accuracy=11;assert(!mapStartReady(p,6));p[i]=original;
        p[i].age=NAN;assert(!mapStartReady(p,6));p[i]=original;
    }
    p[0].age=9;assert(!mapStartReady(p,6)); // gap
    p[0].age=4;assert(!mapStartReady(p,6)); // duplicate
    for(int i=0;i<6;i++)p[i].age=8-i;
    assert(!mapStartReady(p,6)); // stale
    puts("Map start: stable, short, drift, movement, accuracy, gaps and stale fixes OK");
}

static void testNorth(void) {
    assert(northQuality(21,2.1,3,21,21,2,18)==1);
    assert(northQuality(21,2.1,1,21,20,2,0)==2);
    assert(!northQuality(21,2.1,3,21,20,2,0));
    assert(!northQuality(21,1.9,1,21,21,2,21));
    assert(!northQuality(21,2.1,1,21,0,1,0));
    assert(!northQuality(21,2.1,6,21,21,2,21));
    const double deg=M_PI/180;
    for(int fps=30;fps<=120;fps*=2) {
        for(int i=-180;i<=180;i++) {
            double diff=i*deg;
            for(int n=0;n<fps*4;n++) {
                double step=northStep(diff,1.0/fps);
                assert(step*diff>=0 && fabs(step)<=60*deg/fps+1e-9);
                diff-=step;
            }
            assert(fabs(diff)<.25*deg);
        }
    }
    assert(northStep(-358*deg,.016)>0 && northStep(358*deg,.016)<0);
    assert(northStep(NAN,.01)==0 && northStep(1,0)==0);
}
static void testHouses(void) {
    HousePoint p[80];
    // Two perpendicular walls, 16 metres apart from the GPS estimate.
    HouseEdge e[]={{0,0,0,22./111320,1},{-6./111132,28./111320,-25./111132,28./111320,2},
                   {0,40./111320,0,62./111320,3},{-6./111132,68./111320,-25./111132,68./111320,4}};
    for(int i=0;i<40;i++) {
        p[i]=(HousePoint){i%20+1+16,-9,3*(i/20)};
        p[i+40]=(HousePoint){44,i%20+6-9,3*(i/20)};
    }
    HouseResult r=houseSearch(p,80,0,0,0,e,2);
    assert(r.valid && fabs(r.dx+16)<=1 && fabs(r.dz-9)<=1);
    assert(!houseSearch(p,40,0,0,0,e,2).valid);
    assert(!houseSearch(p,80,0,0,0,e,4).valid);
    assert(!houseSearch(p,8,0,0,0,e,2).valid);
    // Same identifiable two-wall geometry, now 60-100 m away.
    HousePoint far[80];
    HouseEdge remote[2]={e[0],e[1]};
    for(int i=0;i<2;i++){remote[i].b+=55./111320;remote[i].d+=55./111320;}
    for(int i=0;i<80;i++){far[i]=p[i];far[i].x+=55;far[i].h+=26;}
    HouseResult distant=houseSearch(far,80,0,0,0,remote,2);
    assert(distant.valid && fabs(distant.dx+16)<=1 && fabs(distant.dz-9)<=1);
    far[0].x=100.1;
    assert(!houseSearch(far,80,0,0,0,remote,2).valid);
    for(int i=0;i<80;i++)p[i].h=0;
    assert(!houseSearch(p,80,0,0,0,e,2).valid);
}

int main(int argc, char **argv) {
    testHouses();
    testNorth();
    testLandmarkSuggestion();
    testMapStart();
    testEarlyStreet();
    testPivot();
    testStreets();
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
