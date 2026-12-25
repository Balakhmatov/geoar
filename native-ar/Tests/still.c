#include "../Sources/WalkingNorth.h"
#include <assert.h>
int main(void){
    WalkPoint p[7];
    double out[3];
    for(int i=0;i<7;i++)p[i]=(WalkPoint){i,3,4,0,0,16,.1};
    assert(stillCheck(p,7,6,0,0,20,out)==1);
    assert(out[0]==-3 && out[1]==-4 && out[2]==16);
    assert(stillCheck(p,7,6,3,0,20,out)==-2);
    assert(stillCheck(p,7,9,0,0,20,out)==-1);
    assert(stillCheck(p,7,6,0,0,17,out)==-3);
    p[6].x=100;
    assert(stillCheck(p,7,6,0,0,20,out)==-4);
    p[6].x=3;p[0].x=100;
    assert(stillCheck(p,7,6,0,0,20,out)==1 && out[0]==-3);
}
