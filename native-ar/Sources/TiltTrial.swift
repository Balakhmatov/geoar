import Foundation
import simd

/// Read-only diagnostics. Angles in degrees, times in seconds of device uptime.
struct TiltPose {
    let yaw:Double, pitch:Double, roll:Double
    static func wrap(_ x:Double)->Double { x - 360 * floor((x+180)/360) }
    init(_ camera:simd_double3x3) {
        let back=camera.columns.2
        let horizontal=hypot(back.x,back.z)
        let deg=180/Double.pi
        pitch=atan2(-back.y,horizontal)*deg
        // Portrait screen right = camera Y, screen up = -camera X.
        roll=horizontal>0.1 ? atan2(camera.columns.1.y,-camera.columns.0.y)*deg : .nan
        yaw=horizontal>0.1 ? atan2(-back.x,back.z)*deg : .nan
    }
    init(yaw:Double,pitch:Double,roll:Double) {
        self.yaw=yaw; self.pitch=pitch; self.roll=roll
    }
    func relative(to origin:TiltPose)->TiltPose {
        TiltPose(yaw:Self.wrap(yaw-origin.yaw),pitch:pitch-origin.pitch,roll:Self.wrap(roll-origin.roll))
    }
}

/// A missing gyro interval ends the segment. Never bridge it with a fictitious zero turn.
struct TrialGyro {
    private(set) var segment=0
    private(set) var time=0.0
    private var orientation:simd_quatd?
    private var last:SIMD3<Double>?
    var pose:TiltPose? { orientation.map { TiltPose(simd_double3x3($0)) } }
    mutating func anchor(_ camera:simd_double3x3, at t:Double) {
        if orientation == nil || t-time>0.15 {
            segment+=1; time=t; last=nil; orientation=simd_quatd(camera)
        }
    }
    mutating func ingest(_ omega:SIMD3<Double>, at t:Double) {
        guard let q=orientation,t>time else { return }
        let dt=t-time
        guard dt<=0.05 else { orientation=nil;last=nil;return }
        let mean=((last ?? omega)+omega)*0.5
        let w=GravityOrientationMath.deviceToCamera*mean
        let speed=simd_length(w)
        guard speed.isFinite else { orientation=nil;last=nil;return }
        if speed>1e-8 { orientation=simd_normalize(q*simd_quatd(angle:dt*speed,axis:w/speed)) }
        time=t;last=omega
    }
}

struct TiltTrial {
    static let stages=["base","down","returnDown","up","returnUp","roll","returnRoll","turn","returnTurn"]
    private(set) var index=0
    private(set) var origin:TiltPose?
    private(set) var hold=0.0
    private var previous:Double?
    private var uprightSince:Double?
    private(set) var frozen:Double?
    private(set) var completed=false
    var stage:String { Self.stages[index] }
    var duration:Double { index%2==0 ? 3 : 2 }
    var title:String {
        let action:String
        switch index {
        case 0:action="Выберите ориентир"
        case 1:action="Камеру ниже на 20°"
        case 3:action="Камеру выше на 20°"
        case 5:action="Накрените на 20°"
        case 7:action="Поворот вбок на 40°"
        default:action="Вернитесь к ориентиру"
        }
        return "\(index+1)/9 · "+action
    }
    func instruction(_ p:TiltPose)->String {
        let d=p.relative(to:origin ?? p)
        if abs(p.pitch)>65 || !p.roll.isFinite { return "Поднимите телефон вертикально" }
        if index==0 && (abs(p.pitch)>20 || abs(p.roll)>12) {return "Выровняйте телефон вертикально"}
        if index==0 { return "Наведите + на дальний угол здания. Держите телефон вертикально." }
        if index==1 || index==3 {
            if abs(d.yaw)>9 { return "Без поворота вбок. Верните + по горизонтали." }
            if abs(d.roll)>9 { return "Выровняйте боковые края телефона" }
            return String(format:"Наклон %.0f° · цель %@20° от старта",d.pitch,index==1 ? "−" : "+")
        }
        if index==5 { return String(format:"Вращайте вокруг объектива, + на цели. Крен %.0f°",d.roll) }
        if index==7 { return String(format:"Влево или вправо, без наклона. Сейчас %.0f°",abs(d.yaw)) }
        return String(format:"Тот же угол в центре. До старта по горизонтали %.0f°, по высоте %.0f°, крен %.0f°",abs(d.yaw),abs(d.pitch),abs(d.roll))
    }
    func accepts(_ p:TiltPose)->Bool {
        guard p.yaw.isFinite,p.roll.isFinite,abs(p.pitch)<65 else {return false}
        guard let origin=origin else {return abs(p.pitch)<=20 && abs(p.roll)<=12}
        let d=p.relative(to:origin)
        switch index {
        case 1,3:
            return abs(d.yaw)<=9 && abs(d.roll)<=9 && (14...30).contains(index==1 ? -d.pitch : d.pitch)
        case 5:return abs(d.yaw)<=9 && abs(d.pitch)<=8 && (14...32).contains(abs(d.roll))
        case 7:return (28...60).contains(abs(d.yaw)) && abs(d.pitch)<=9 && abs(d.roll)<=9
        default:return abs(d.yaw)<=6 && abs(d.pitch)<=6 && abs(d.roll)<=6
        }
    }
    mutating func pause() { previous=nil; hold=0; uprightSince=nil }
    /// Shadow controller holds only the north correction, not the camera pose.
    /// Release after 2 seconds upright. Never feed this value back to Fusion.
    mutating func advance(_ p:TiltPose,time:Double,rate:Double,north:Double)->Bool {
        guard !completed else {return false}
        let dt=time-(previous ?? time)
        if dt>0.35 || dt<0 {pause()}
        let elapsed=previous==nil ? 0 : dt
        previous=time
        if let origin=origin {
            let d=p.relative(to:origin)
            if abs(d.pitch)>8 || abs(d.roll)>8 || !d.roll.isFinite {
                uprightSince=nil
            } else {
                if uprightSince==nil { uprightSince=time }
                if let t=uprightSince,time-t>=2 { frozen=north }
            }
        }
        guard rate<14,accepts(p) else { hold=0;return false }
        hold+=elapsed
        guard hold>=duration else {return false}
        if origin==nil {origin=p;frozen=north;uprightSince=time}
        if index==Self.stages.count-1 {completed=true}
        else {index+=1;hold=0}
        return true
    }
}

/// Only measures camera coverage. Does not gate GPS, matching or AR entry.
struct FacadeSweep {
    private var last:Double?
    private var angle=0.0,low=0.0,high=0.0
    var degrees:Double { min(360,high-low) }
    var progress:Double {min(1,degrees/60)}
    mutating func record(_ yaw:Double?) {
        guard let value=yaw,value.isFinite else {last=nil;return}
        defer {last=value}
        guard let previous=last else {return}
        angle += TiltPose.wrap(value-previous)
        low=min(low,angle);high=max(high,angle)
    }
}

/// Shared by preparation and all tracking epochs of one house search.
final class HouseWindow {
    let deadline:Double
    private(set) var recovering=false
    private(set) var losses=0
    init(_ now:Double) { deadline=now+30 }
    func seconds(_ now:Double)->Int { max(0,Int(ceil(deadline-now))) }
    func pause() {
        if !recovering { losses+=1 }
        recovering=true
    }
    func resume() { recovering=false }
    func shouldCheck(_ age:Double, _ count:Int)->Bool {
        age>=4 || (losses>0 && age>=2 && count>=32)
    }
}
