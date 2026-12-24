#include "../Sources/WalkingNorth.h"
#include <iostream>
#include <random>
#include <complex>
#include <string>
#include <vector>
#include <algorithm>
using namespace std;
using P=complex<double>;
const double rad=M_PI/180;
double wrap(double a){return remainder(a,360);}
int main(){
 vector<string> names={"open","urban","wall","uturn","exit","compass60","gap","phone","drift4","drift8","corner","shared","noCourse","still","goodStart"};
 for(int l=1;l<=5;l++) for(int j=0;j<3;j++) names.push_back(to_string(l)+"_"+to_string(j));
 cout<<"scenario,run,method,sec,first_target,first_10s_start,goal_error,display_error,streak\n";
 for(string m:names)for(int run=1;run<=4000;run++){
 mt19937 gen(159100+run);normal_distribution<double> N;
 auto noise=[&](){return N(gen);};
 double sign=run%2?1:-1,seed=sign*(m=="goodStart"?2:m=="compass60"?60:39);
 WalkConsensus state{};
 double shown=seed*rad;
 int first=0,streak=0,stable=0;
 vector<WalkMotion> motion;
 bool city=m[1]=='_';
 int l=city?m[0]-'1':0,mode=city?m[2]-'0':0;
 const double correlation[]={.35,.7,.85,.95,.97},sigma[]={1.5,2,3,5,7},reported[]={8,12,16,20,24},err[]={6,8,10,14,18};
 P pos{},ar{},jitter(noise(),noise()),prev{};
 double cb=noise()*.9,arBias=noise()*.004;
 vector<WalkPoint> p;
 double cm=seed;
 for(int t=0;t<=120;t++){
 bool urban=m=="urban",wall=m=="wall",exit=m=="exit",turn=m=="corner";
 bool move=t>0&&m!="still"&&!(m=="uturn"&&t>40&&t<=55);
 double dir=m=="uturn"&&t>55?180:turn&&t>60?90:0;
 P velocity=polar(move?1.3:0.,dir*rad);
 pos+=velocity;
 P da=velocity*polar(1.+arBias,noise()*.8*rad)+P(noise(),noise())*.015;
 ar+=da;
 double rho=city?correlation[l]:urban?.95:wall?.9:.35;
 jitter=rho*jitter+sqrt(1-rho*rho)*P(noise(),noise());
 double drift=m=="drift4"?.04:(m=="drift8"||turn||m=="shared"||m=="noCourse")?.08:0;
 double shift=sign*(drift*t*1.3+(wall?10*sin(t*.055):exit?24*exp(-max(0,t-12)/12.):0));
 P gps=pos+jitter*(city?sigma[l]:urban?5.:wall?3.:1.5)+P(0,shift);
 double acc=city?reported[l]:urban?20:wall?18:exit&&t<35?22:8;
 bool fix=!(exit&&t<12)&&!(m=="gap"&&t>=18&&t<38);
 double phone=m=="phone"?120*sin(.45*t):0;
 double localPhone=phone+noise()*.3;
 double cmPhone=phone+seed*(exit?exp(-t/30.):1)+noise()*2;
 cm+=.12*wrap(cmPhone-localPhone-cm);
 double sd=mode?err[l]:urban?14:wall?10:6;
 double courseAngle=dir+cb+sd*noise();
 if(m=="shared")courseAngle+=sign*atan(.08)/rad;
 if(mode==2)courseAngle+=5*sign;
 if(mode||urban||wall)courseAngle+=.6*arg((gps-prev)+velocity*3.)/rad;
 prev=gps;
 bool valid=move && gen()%10!=0 && m!="noCourse";
 if(fix){
  p.push_back({double(t),gps.real(),gps.imag(),ar.real(),ar.imag(),acc,0});
  motion.push_back({valid?fmod(courseAngle+450,360.):-1,valid?sd:-1,move?1.3:0.,.25});
 }
 if(t && state.locked) for(int j=0;j<60;j++)shown+=walkingStep(shown,state.goal,1./60);
 if(!move)walkPause(&state);
 else if(t%3==0){
   auto fit=walkingNorth(p.data(),p.size(),t);
   auto d=walkCompare(p.data(),motion.data(),p.size(),t,fit,cm*rad);
   double stamp=d.source==2?d.lastTime:(p.empty()?0:p.back().t);
   if(walkVote(&state,d,stamp,shown)&&!first)first=t;
 }
 if(t)streak=abs(wrap(shown/rad))<=3?streak+1:0;
 if(streak==10&&!stable)stable=t-9;
 if(t==15||t==30||t==60||t==120)
 cout<<m<<','<<run<<",v91,"<<t<<','<<first<<','<<stable<<','<<abs(wrap((state.locked?state.goal:shown)/rad))<<','<<abs(wrap(shown/rad))<<','<<streak<<'\n';
 }
 }
}
