#pragma once
#include <math.h>
// Local east/south axes, metres. Horizontal error is positive to the right.
// Manual frame uses the camera pin as geographic origin, never fusionOrigin.
typedef struct { double x,z; } IsoPoint;
typedef struct { double degrees,range; } IsoRay;
static inline IsoPoint isoGeo(double lat,double lon,double toLat,double toLon){
    return (IsoPoint){(toLon-lon)*111320*cos(lat*M_PI/180),(lat-toLat)*111132};
}
static inline double isoWrap(double a){return atan2(sin(a),cos(a));}
static inline double isoReference(IsoPoint landmark,double aim){
    return isoWrap(aim-atan2(landmark.x,-landmark.z));
}
static inline IsoRay isoRay(IsoPoint goal,IsoPoint position,double yaw,double aim){
    double x=goal.x-position.x,z=goal.z-position.z,r=hypot(x,z);
    return (IsoRay){r<1?NAN:isoWrap(atan2(x,-z)+yaw-aim)*180/M_PI,r};
}
static inline IsoPoint isoMoved(double dx,double dz,double yaw){
    return (IsoPoint){cos(yaw)*dx+sin(yaw)*dz,-sin(yaw)*dx+cos(yaw)*dz};
}
