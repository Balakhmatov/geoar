import Foundation
import simd

// Camera axes are fixed in landscape-left (ARCamera.transform), even in portrait.
// CM device +X = camera +Y; CM +Y = camera -X; optical -Z is shared.
// Geographic tangent coordinates are east/up/south; CM reference is north/west/up.
enum GravityOrientationMath {
    static let deviceToCamera = simd_double3x3(columns:(
        SIMD3<Double>(0,1,0),SIMD3<Double>(-1,0,0),SIMD3<Double>(0,0,1)))
    static let earthToNWU = simd_double3x3(columns:(
        SIMD3<Double>(0,-1,0),SIMD3<Double>(0,0,1),SIMD3<Double>(-1,0,0)))
    static let up = SIMD3<Double>(0,1,0)
    static func wrap(_ x:Double)->Double { atan2(sin(x),cos(x)) }
    static func yawMatrix(_ a:Double)->simd_double3x3 {
        let c=cos(a),s=sin(a)
        return simd_double3x3(columns:(SIMD3<Double>(c,0,s),up,SIMD3<Double>(-s,0,c)))
    }
    // Nearest pure horizontal rotation, using both horizontal axes.
    static func yaw(_ m:simd_double3x3)->Double? {
        let x=m.columns.0.x+m.columns.2.z
        let y=m.columns.0.z-m.columns.2.x
        guard x.isFinite,y.isFinite,hypot(x,y)>0.5,
              simd_length(m.columns.1-up)<0.15 else { return nil }
        return atan2(y,x)
    }
    static func alignment(camera:simd_double3x3,motion:simd_double3x3,gravity:SIMD3<Double>,
                          field:SIMD3<Double>,declination:Double?) -> (yaw:Double,wmm:Double?,gravityError:Double)? {
        let device = camera*deviceToCamera
        let error = simd_length(device.transpose*(-up)-gravity)
        guard error.isFinite,error<0.12,
              simd_length(gravity+motion.columns.2)<0.12,
              let angle=yaw(device*motion*earthToNWU) else { return nil }
        let b=device*field
        var wmm:Double?
        // A small tilt error projects the large vertical magnetic component
        // onto the horizontal plane. Do not count this as corroboration.
        if let d=declination,error<0.035,hypot(b.x,b.z)>=5 {
            // Magnetic vector already in AR coordinates; subtract east-positive
            // declination from its local bearing. Never apply D to CM true north.
            wmm=wrap(atan2(b.x,-b.z)-d)
        }
        return (angle,wmm,error)
    }
    // Integrate device-frame rates only between the two AR timestamps.
    // Unknown motion is never interpreted as a stationary phone.
    static func gyroResidual(previous:simd_quatf, current:simd_quatf, start:Double, end:Double,
                             samples:[(time:Double,rate:Double,omega:SIMD3<Double>)]) -> simd_double3x3? {
        guard end > start, end-start <= 0.075, samples.count>=2,
              let first=samples.first,let last=samples.last,
              first.time<=start+0.008,last.time>=end-0.010,
              first.time>=start-0.036,last.time<=end+0.036 else { return nil }
        var predicted=simd_quatd(vector:SIMD4<Double>(previous.vector))
        var left=start
        for i in samples.indices {
            let sample=samples[i]
            var right=end
            if i+1 < samples.count {
                let next=samples[i+1].time
                guard next>sample.time,next-sample.time<=0.030 else { return nil }
                right=min(end,max(start,(sample.time+next)*0.5))
            }
            let w=deviceToCamera*sample.omega
            let speed=simd_length(w)
            guard speed.isFinite else { return nil }
            if speed>1e-8 && right>left {
                predicted=predicted*simd_quatd(angle:speed*(right-left),axis:w/speed)
            }
            left=right
        }
        let measured=simd_quatd(vector:SIMD4<Double>(current.vector))
        return simd_double3x3(simd_normalize(measured*predicted.inverse))
    }
    static func rebaseShift(previous:SIMD3<Double>,current:SIMD3<Double>,shift:SIMD3<Double>,yaw:Double)->SIMD3<Double> {
        let r=yawMatrix(yaw)
        return r*shift+current-r*previous
    }
    static func selfTest()->Bool {
        for i in 0..<720 {
            let a=Double(i)*0.037
            let expected=wrap(Double(i)*0.019-Double.pi)
            let camera=simd_double3x3(simd_quatd(angle:a,axis:SIMD3<Double>(1,0,0)) *
                                      simd_quatd(angle:a*0.71,axis:up) *
                                      simd_quatd(angle:a*0.47,axis:SIMD3<Double>(0,0,1)))
            let device=camera*deviceToCamera
            let motion=device.transpose*yawMatrix(expected)*earthToNWU.transpose
            let d=11.9*Double.pi/180
            let field = SIMD3<Double>(15*sin(d), -50, -15*cos(d))
            let rotated: SIMD3<Double> = simd_mul(yawMatrix(expected), field)
            let b: SIMD3<Double> = simd_mul(device.transpose, rotated)
            guard let result=alignment(camera:camera,motion:motion,gravity:device.transpose*(-up),field:b,declination:d),
                  let wmm=result.wmm,abs(wrap(result.yaw-expected))<1e-8,
                  abs(wrap(wmm-expected))<1e-8 else { return false }
            let p=SIMD3<Double>(0.2,0.3,-0.4),q=SIMD3<Double>(2,0.5,3),shift=SIMD3<Double>(0.1,-0.1,0.4)
            let updated=rebaseShift(previous:p,current:q,shift:shift,yaw:expected)
            guard simd_length(yawMatrix(-expected)*(q-updated)-(p-shift))<1e-8 else { return false }
        }
        return true
    }
}
