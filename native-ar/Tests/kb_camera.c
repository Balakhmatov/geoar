// Feed stderr of kb_route.c here. Test camera bearing 175°, half angle 25°.
// Sample each second. Uses physical sign occlusion and distance, not vertical FOV.
#include "../Sources/WalkingNorth.h"
#include <stdio.h>
int main(void){
    int g,j,last=-1,prior=-1,right=0,hit=0,count[16]={0};
    double t,x,real,ar,err,r,live,shown;
    puts("group,id,t,walked,true_side,sign_side,distance,blocked,live_yaw_error,shown_yaw_error");
    while(scanf("%d,%d,%lf,%lf,%lf,%lf,%lf,%lf,%lf,%lf",&g,&j,&t,&x,&real,&ar,&err,&r,&live,&shown)==10){
        if(last!=g||prior!=j){last=g;prior=j;right=hit=0;}
        double a=(ar-shown)*M_PI/180;
        int hide=streetBlocked(58.52656,31.231618,-r*cos(a),-r*sin(a))||r>200;
        double side=remainder(ar-85,360);
        if(!hide && real>85 && side>3 && side<25)right=1;
        if(!hide && real>85 && right && !hit && side< -3 && side> -25){count[g]++;hit=1;}
        if((g==5&&j==1048)||(g==10&&j==400)||(g==8&&j==0))
            printf("%d,%d,%.0f,%.2f,%.2f,%.2f,%.2f,%d,%.2f,%.2f\n",g,j,t,x,real-85,side,r,hide,live,shown);
    }
    for(int i=0;i<16;i++)fprintf(stderr,"%d %d/200\n",i,count[i]);
}
