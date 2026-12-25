// Offline orthographic renderer for the 18 PullUp cloud sprites.
// Builds a soft union of ellipsoids. Outputs a single raw RGBA frame to stdout.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <vector>

struct Vec {
    double x,y,z;
    Vec operator+(Vec b)const{return {x+b.x,y+b.y,z+b.z};}
    Vec operator-(Vec b)const{return {x-b.x,y-b.y,z-b.z};}
    Vec operator*(double t)const{return {x*t,y*t,z*t};}
};
double dot(Vec a, Vec b){return a.x*b.x+a.y*b.y+a.z*b.z;}
double length(Vec a){return std::sqrt(dot(a,a));}
Vec unit(Vec a){return a*(1/length(a));}
double sat(double x){return std::clamp(x,0.,1.);}
Vec mix(Vec a,Vec b,double t){return a+(b-a)*sat(t);}
double sq(double x){return x*x;}

struct Puff {
    Vec center;
    double r,ys,zs;
};
struct Cloud {
    std::vector<Puff> puffs;
    std::mt19937 rng;
    double warmth,blue;
    double random(double scale){return (2.*rng()/rng.max()-1)*scale;}
    void add(double x,double y,double z,double r,double sy=1.,double sz=1.){
        puffs.push_back({{x,y,z},r,1/sy,1/sz});
    }
    explicit Cloud(int id):rng(19+id*173){
        warmth=random(.21);
        blue=random(.17);
        // Keep the summit directly beneath the four landing points.
        double x=id==6?.60:id==8?.365:id==10||id==13?.50:.5+random(.118);
        const double r=.193+random(.025);
        add(x,.044+r,0,r,1.,.98);
        add(.50,.374,-.004,.295,.46,.58);
        for(int side:{-1,1}){
            double edge=.5+side*.474;
            double end=.121+random(.025);
            double shoulder=.142+random(.021);
            double mid=x+(edge-x)*.51;
            // Sample in explicit order so GCC and Clang build the same shapes.
            const double depth=.025+random(.028);
            add(mid,.298+random(.052),depth,shoulder,1.04);
            const double height=1+random(.085);
            add(edge-side*end,.391+random(.021),.014,end,height);
            if(id%(side>0?3:4)!=0){
                const double small=.087+random(.015);
                add(edge-side*.136,.323+random(.04),.073,small);
            }
            const double base=.131+random(.024);
            const double level=.446+random(.017);
            add(.5+side*(.21+random(.036)),level,.096,base,.95);
        }
        // Low, forward puffs give each silhouette a different scalloped base.
        const double lower=.15+random(.014);
        const double bottom=.438+random(.018);
        add(.50+random(.052),bottom,.133,lower,.99,.9);
        const double front=.124+random(.026);
        const double middle=.344+random(.053);
        add(.50+random(.1),middle,.12,front,1.,.9);
    }
    double field(Vec p)const{
        double d=2;
        for(auto &b:puffs){
            Vec v=p-b.center;
            double s=std::sqrt(sq(v.x)+sq(v.y*b.ys)+sq(v.z*b.zs))-b.r;
            double h=std::max(.0,.044-std::abs(d-s));
            d=std::min(d,s)-h*h/(4*.044);
        }
        return d;
    }
    Vec color(Vec p)const{
        const Vec a{.001,0,0},b{0,.001,0},c{0,0,.001};
        const Vec n=unit({field(p+a)-field(p-a),field(p+b)-field(p-b),field(p+c)-field(p-c)});
        const Vec light=unit({-.49,-.80,.48});
        double occlusion=0;
        for(double dist:{.026,.067,.135}){
            occlusion+=sat(1-field(p+n*dist)/dist)*.25;
            occlusion+=sat(1-field(p+light*dist+n*.024)/dist)*.14;
        }
        const double incidence=dot(n,light);
        double v=.48+.35*incidence+(.34-p.y)*.86+.25*(p.z-.13)-.29*occlusion;
        // Lavender bounce, cool skylight and a warm, diffused key light.
        Vec low=mix({130,126,205},{136,163,238},.45+blue+.32*n.x);
        Vec mid=mix({215,195,251},{184,222,255},.46+blue+.52*n.x);
        Vec high=mix({255,212,222},{244,247,255},.47-warmth+.65*n.x);
        Vec rgb=mix(low,mid,v*1.95);
        rgb=mix(rgb,high,(v-.44)*2.65);
        rgb=mix(rgb,{255,253,248},(v-.73)*3.1);
        rgb=mix(rgb,{109,91,186},occlusion*.46);
        const double edge=sq(1-sat(n.z));
        rgb=mix(rgb,{255,212,237},edge*.72);
        rgb=mix(rgb,{205,254,255},std::pow(sat(dot(n,unit({1,-.28,.05}))),4)*.69);
        rgb=mix(rgb,{255,246,217},std::pow(sat(dot(n,unit({-.84,-.51,-.14}))),5)*.8);
        rgb=mix(rgb,{255,255,255},.61*std::pow(sat(dot(n,unit({-.41,-.54,.78}))),18));
        return rgb;
    }
    void render(int w,int h)const{
        std::vector<unsigned char> data(4*w*h,0);
        for(int y=0;y<h;y++)for(int x=0;x<w;x++){
            Vec p{(x+.5)/w,(y+.5)/w,.34};
            for(int step=0;step<80&&p.z>=-.13;step++){
                const double dist=field(p);
                if(dist<.00014){
                    Vec rgb=color(p);
                    auto pix=&data[4*(y*w+x)];
                    pix[0]=std::round(rgb.x);pix[1]=std::round(rgb.y);pix[2]=std::round(rgb.z);pix[3]=255;
                    break;
                }
                p.z-=dist*.82;
            }
        }
        std::fwrite(data.data(),1,data.size(),stdout);
    }
};

int main(int argc,char** argv){
    if(argc!=3)return 1;
    int w=std::atoi(argv[2]);
    int id=std::atoi(argv[1]);
    if(w<110||w>2200||id<0||id>=18)return 1;
    Cloud(id).render(w,w*7/11);
}
