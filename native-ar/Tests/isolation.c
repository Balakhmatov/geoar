#include "../Sources/WalkingNorth.h"
#include <assert.h>
#include <stdio.h>
int main(void){
    IsoPoint east=isoGeo(58,31,58,31.001),north=isoGeo(58,31,58.001,31);
    assert(east.x>58 && east.x<60 && north.z< -111 && north.z> -112);
    for(int i=-180;i<=180;i++){
        double y=i*M_PI/180,ref=isoReference(east,y+M_PI/2);
        assert(fabs(isoWrap(ref-y))<1e-10);
        IsoPoint p=isoMoved(12*cos(y)+4*sin(y),12*sin(y)-4*cos(y),ref);
        assert(hypot(p.x-12,p.z+4)<1e-9);
        IsoPoint target={12,-104},gps={22,-4};
        assert(fabs(isoRay(target,p,ref,y).degrees)<1e-9);
        assert(fabs(isoRay(target,p,y+M_PI/6,y).degrees-30)<1e-9);
        assert(fabs(isoRay(target,gps,ref,y).degrees+5.710593)<1e-5);
        assert(fabs(isoRay(target,gps,y+M_PI/6,y).degrees-24.289407)<1e-5);
        assert(isnan(isoRay(p,p,ref,y).degrees));
    }
    puts("A-D: 361 rotations, independent GPS/yaw offsets, movement, wraparound OK");
}
