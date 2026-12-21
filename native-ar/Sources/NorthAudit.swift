import Foundation
import simd

// Diagnostics only: no write to AR/world geographic transforms.
enum NorthAudit {
    struct Pose {
        let t: Double
        let r: simd_double3x3 // camera to AR local
    }
    struct Mag {
        let t: Double
        let v: SIMD3<Double>
    }
    struct Motion {
        let t: Double
        let r: simd_double3x3 // true north/west/up to device
        let g: SIMD3<Double>
        let b: SIMD3<Double>
        let rate: SIMD3<Double>
        let accuracy: Int
    }
    static func wrap(_ a: Double) -> Double { (a.truncatingRemainder(dividingBy:360)+360).truncatingRemainder(dividingBy:360) }
    static func signed(_ a: Double) -> Double { wrap(a+180)-180 }
    static func bearing(_ n: Double,_ e: Double) -> Double? {
        guard hypot(n,e)>=0.35 else { return nil }
        return wrap(atan2(e,n)*180/Double.pi)
    }
    static func localBearing(_ v: SIMD3<Double>) -> Double? { bearing(-v.z,v.x) }
    static func trueBearing(_ v: SIMD3<Double>) -> Double? { bearing(v.x,-v.y) }
    static func fieldBearing(_ b: SIMD3<Double>, _ g: SIMD3<Double>, _ axis: SIMD3<Double>) -> Double? {
        guard simd_length(g)>0.8 else { return nil }
        let up = -simd_normalize(g)
        let h = b-simd_dot(b,up)*up
        guard simd_length(h)>=5 else { return nil }
        let n=simd_normalize(h),e=simd_cross(n,up)
        return bearing(simd_dot(axis,n),simd_dot(axis,e))
    }
    static func bracket<T>(_ a: [T],_ t: Double,_ time: (T)->Double) -> (Int,Int,Double)? {
        guard a.count>=2,t>=time(a[0]),t<=time(a[a.count-1]) else { return nil }
        var lo=0,hi=a.count-1
        while hi-lo>1 {
            let k=(lo+hi)/2
            if time(a[k])<=t { lo=k } else { hi=k }
        }
        let dt=time(a[hi])-time(a[lo])
        guard dt>0,dt<=0.065 else { return nil }
        return (lo,hi,(t-time(a[lo]))/dt)
    }
    static func pose(_ a:[Pose],_ t:Double)->simd_double3x3? {
        guard let (i,j,w)=bracket(a,t,{$0.t}) else { return nil }
        return simd_double3x3(simd_slerp(simd_quatd(a[i].r),simd_quatd(a[j].r),w))
    }
    static func mag(_ a:[Mag],_ t:Double)->SIMD3<Double>? {
        guard let (i,j,w)=bracket(a,t,{$0.t}) else { return nil }
        return a[i].v*(1-w)+a[j].v*w
    }
    static func text(_ v:Double?)->String { v.map{String(format:"%.3f",$0)} ?? "NA" }
    static func delta(_ a:Double?,_ b:Double?)->Double? {
        guard let a=a,let b=b else {return nil}
        return signed(a-b)
    }
    static func rms(_ a:[Double])->Double? {
        guard !a.isEmpty else { return nil }
        return sqrt(a.reduce(0){$0+$1*$1}/Double(a.count))
    }
    static func run(poses:[Pose],mags:[Mag],motions:[Motion],bias:SIMD3<Double>,declination:Double,yaw:Double) -> [String] {
        let paired=motions.compactMap { m -> (Motion,simd_double3x3,SIMD3<Double>)? in
            guard let p=pose(poses,m.t),let b=mag(mags,m.t) else {return nil}
            return (m,p,b)
        }
        guard paired.count>=60 else { return ["AUDIT rejected insufficient synchronized data AR=\(poses.count) RAW=\(mags.count) CM=\(motions.count) paired=\(paired.count)"] }
        let axes=(0..<4).map { axis -> (Int,Double) in
            let errors=paired.map { m,p,_ in simd_length(RawNorthFit.rotation(p,axis:axis).transpose*SIMD3<Double>(0,-1,0)-m.g) }
            return (axis,rms(errors) ?? 999)
        }.sorted{$0.1<$1.1}
        let axis=axes[0].0
        var rows=["AUDIT start paired=\(paired.count) AR=\(poses.count) RAW=\(mags.count) CM=\(motions.count) D=\(declination) bias=\(bias) lockedYaw=\(yaw)",
                  "AUDIT axes gravityRMS \(axes) selected=\(axis) unambiguous=\(axes[0].1<0.15 && axes[1].1-axes[0].1>0.15)"]
        guard axes[0].1<0.15,axes[1].1-axes[0].1>0.15 else {return rows+["AUDIT rejected ambiguous device-camera axes"]}
        let forward=SIMD3<Double>(0,0,-1),top=SIMD3<Double>(0,1,0)
        var stableCMField:[Double]=[],stableRawField:[Double]=[],stableCMRaw:[Double]=[],stableCorrection:[Double]=[]
        var movingCMField:[Double]=[],movingRawField:[Double]=[]
        for (m,p,b) in paired {
            let r=RawNorthFit.rotation(p,axis:axis)
            let arG=r.transpose*SIMD3<Double>(0,-1,0)
            let corrected=b-bias
            let appleLocal=r*m.b,ownLocal=r*corrected
            let appleTrue=m.r.transpose*m.b,ownTrue=m.r.transpose*corrected
            // Field declination uses horizontal strength >=5 uT, not the unit-axis projection threshold.
            let appleD=hypot(appleTrue.x,appleTrue.y)>=5 ? wrap(atan2(-appleTrue.y,appleTrue.x)*180/Double.pi) : nil
            let rawD=hypot(ownTrue.x,ownTrue.y)>=5 ? wrap(atan2(-ownTrue.y,ownTrue.x)*180/Double.pi) : nil
            let stationary=simd_length(m.rate)<0.08
            let cm=trueBearing(m.r.transpose*forward)
            let cmTop=trueBearing(m.r.transpose*top)
            let appleMag=fieldBearing(m.b,m.g,forward)
            let ownMag=fieldBearing(corrected,m.g,forward)
            let appleHeading=appleMag.map{wrap($0+declination)}
            let ownHeading=ownMag.map{wrap($0+declination)}
            let ownARGravity=fieldBearing(corrected,arG,forward).map{wrap($0+declination)}
            let fixed=localBearing(r*forward).map{wrap($0-yaw)}
            let fixedTop=localBearing(r*top).map{wrap($0-yaw)}
            let appleTop=fieldBearing(m.b,m.g,top).map{wrap($0+declination)}
            let ownTop=fieldBearing(corrected,m.g,top).map{wrap($0+declination)}
            let cmGap=delta(cm,appleHeading),rawGap=delta(ownHeading,appleHeading),fixedGap=delta(fixed,ownHeading)
            if stationary {
                if let x=cmGap {stableCMField.append(x)}
                if let x=fixedGap {stableRawField.append(x)}
                if let x=delta(cm,ownHeading) {stableCMRaw.append(x)}
                if let x=rawGap {stableCorrection.append(x)}
            } else {
                if let x=cmGap {movingCMField.append(x)}
                if let x=fixedGap {movingRawField.append(x)}
            }
            rows.append("AUDIT_SAMPLE t=\(m.t) stationary=\(stationary) rate=\(simd_length(m.rate)) accuracy=\(m.accuracy) CM_camera=\(text(cm)) CM_top=\(text(cmTop)) Apple_mag_camera=\(text(appleMag)) Apple_true_camera=\(text(appleHeading)) Apple_true_top=\(text(appleTop)) RAW_mag_camera=\(text(ownMag)) RAW_true_camera=\(text(ownHeading)) RAW_true_top=\(text(ownTop)) RAW_ARgravity=\(text(ownARGravity)) RAW_fixed_camera=\(text(fixed)) RAW_fixed_top=\(text(fixedTop)) CM_minus_Apple=\(text(cmGap)) RAW_minus_Apple=\(text(rawGap)) fixed_minus_RAW=\(text(fixedGap)) Apple_D_in_CM=\(text(appleD)) RAW_D_in_CM=\(text(rawD)) D_expected=\(declination) gravityDelta=\(simd_length(arG-m.g)) RAW_minus_Apple_vector=\(corrected-m.b) Apple_world=\(appleLocal) RAW_world=\(ownLocal) Apple_true_vector=\(appleTrue) RAW_true_vector=\(ownTrue)")
        }
        // Timing sensitivity: map the same RAW vectors into AR local space using
        // alternative time offsets, with fixed calibration bias. No fit to map.
        // Compare identical sample subset at every lag to avoid coverage bias.
        let shifts=[-0.06,-0.04,-0.02,-0.01,0.0,0.01,0.02,0.04,0.06]
        let common=mags.filter { b in shifts.allSatisfy{pose(poses,b.t+$0) != nil} }
        for lag in shifts {
            let vectors=common.compactMap { b in pose(poses,b.t+lag).map { RawNorthFit.rotation($0,axis:axis)*(b.v-bias) } }
            guard vectors.count>=60 else {continue}
            let mean=vectors.reduce(SIMD3<Double>(repeating:0),+)/Double(vectors.count)
            let residual=rms(vectors.map{simd_length($0-mean)})
            rows.append("AUDIT_LAG AR_time_minus_RAW_ms=\(Int((lag*1000).rounded())) n=\(vectors.count) worldVectorRMS_uT=\(text(residual)) mean=\(mean)")
        }
        rows.append("AUDIT_SUMMARY stationary_count=\(stableCMField.count) moving_count=\(movingCMField.count) stationary_CM_vs_Apple_RMS_deg=\(text(rms(stableCMField))) stationary_CM_vs_RAW_RMS_deg=\(text(rms(stableCMRaw))) stationary_RAW_vs_Apple_RMS_deg=\(text(rms(stableCorrection))) stationary_fixed_vs_RAW_RMS_deg=\(text(rms(stableRawField))) moving_CM_vs_Apple_RMS_deg=\(text(rms(movingCMField))) moving_fixed_vs_RAW_RMS_deg=\(text(rms(movingRawField)))")
        return rows
    }
    static func selfTest()->Bool {
        let north=SIMD3<Double>(0,0,-1),up=SIMD3<Double>(0,1,0)
        let east=SIMD3<Double>(1,0,0),b=north*15-up*50
        guard let a=fieldBearing(b,-up,north),let e=fieldBearing(b,-up,east) else {return false}
        let p=[Pose(t:1,r:matrix_identity_double3x3),Pose(t:1.04,r:simd_double3x3(simd_quatd(angle:Double.pi/2,axis:up)))]
        guard let q=pose(p,1.02),let h=localBearing(q*north) else{return false}
        return abs(signed(a))<0.001 && abs(e-90)<0.001 && abs(h-315)<0.001 && pose(p,0.99)==nil
    }
}
