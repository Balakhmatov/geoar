#pragma once
#include <math.h>

// Samples are relative to the most recent fix, in seconds and metres.
// This window only describes a stationary position, never a camera heading.
typedef struct { double age, distance, accuracy, speed; } MapStartFix;
static inline int mapStartReady(const MapStartFix *p, int n) {
    if(!p || n<4 || n>12 || !(p[0].age>=4 && p[0].age<10 && p[n-1].age<=2))return 0;
    for(int i=0;i<n;i++){
        MapStartFix f=p[i];
        if(!(f.age>=-0.5 && f.distance>=0 && f.distance<3 &&
             f.accuracy>0 && f.accuracy<=10 && f.speed>=0 && f.speed<0.4))return 0;
        if(i && !(p[i-1].age>f.age && p[i-1].age-f.age<=2.5))return 0;
    }
    return p[0].age-p[n-1].age>=4;
}

// On entry to AR, reuse evidence that both sensors are delivering fresh
// readings. No measured heading or device orientation leaves this check.
static inline int mapSensorsReady(double span, int count, double lastAge, double motionAge) {
    return count>=3 && span>=1 && lastAge>=0 && lastAge<=0.75 &&
           motionAge>=0 && motionAge<=0.3;
}

// A suggestion is optional. This is a proximity filter, not evidence that
// the target is visible or that the user is pointing at it.
static inline int mapCanSuggestLandmark(int marked, double age, double accuracy, double distance) {
    return marked && age>=0 && age<=3 && accuracy>0 && accuracy<=15 &&
           distance>=fmax(20,3*accuracy) && distance<=120;
}
