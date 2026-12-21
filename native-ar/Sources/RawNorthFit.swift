import Foundation
import simd

// Fit raw device-space magnetometer = bias + R(device->local)^T * localField.
// Hard-iron offset only. The local field is estimated, not forced to WMM.
enum RawNorthFit {
    struct Sample {
        let t: Double
        let raw: SIMD3<Double>
        let camera: simd_double3x3
        let gravity: SIMD3<Double>
    }
    struct Result {
        let bias: SIMD3<Double>
        let field: SIMD3<Double>
        let trainRMS: Double
        let holdoutRMS: Double
        let axis: Int
        let gravityRMS: Double
        let pivot: Double
    }
    static func rotation(_ r: simd_double3x3, axis: Int) -> simd_double3x3 {
        let c = r.columns
        switch axis {
        case 1: return simd_double3x3(columns:(c.1,-c.0,c.2))
        case 2: return simd_double3x3(columns:(-c.0,-c.1,c.2))
        case 3: return simd_double3x3(columns:(-c.1,c.0,c.2))
        default: return r
        }
    }
    static func gravityError(_ samples: [Sample], axis: Int) -> Double {
        sqrt(samples.reduce(0.0) { sum,s in
            let g = rotation(s.camera,axis:axis).transpose * SIMD3<Double>(0,-1,0)
            return sum+simd_length_squared(g-s.gravity)
        }/Double(max(1,samples.count)))
    }
    static func solve(_ samples: [Sample], axis: Int) -> (SIMD3<Double>,SIMD3<Double>,Double)? {
        guard samples.count>=60 else { return nil }
        var a = Array(repeating:Array(repeating:0.0,count:7),count:6)
        for s in samples {
            let r = rotation(s.camera,axis:axis)
            let cols = [r.columns.0,r.columns.1,r.columns.2]
            for j in 0..<3 {
                var x = Array(repeating:0.0,count:6)
                x[j] = 1
                for k in 0..<3 { x[k+3] = cols[j][k] }
                for k in 0..<6 {
                    for l in 0..<6 { a[k][l] += x[k]*x[l] }
                    a[k][6] += x[k]*s.raw[j]
                }
            }
        }
        let count = Double(samples.count)
        for i in 0..<6 { for j in 0..<7 { a[i][j] /= count } }
        var minPivot = 1.0
        for k in 0..<6 {
            var p = k
            for j in k..<6 { if abs(a[j][k]) > abs(a[p][k]) { p=j } }
            let v = abs(a[p][k])
            guard v.isFinite, v >= 0.035 else { return nil }
            minPivot = min(minPivot,v)
            a.swapAt(k,p)
            let d = a[k][k]
            for j in k..<7 { a[k][j] /= d }
            for i in 0..<6 where i != k {
                let f = a[i][k]
                for j in k..<7 { a[i][j] -= f*a[k][j] }
            }
        }
        let bias = SIMD3<Double>(a[0][6],a[1][6],a[2][6])
        let field = SIMD3<Double>(a[3][6],a[4][6],a[5][6])
        guard simd_length(bias).isFinite,simd_length(field).isFinite else { return nil }
        return (bias,field,minPivot)
    }
    static func rms(_ samples: [Sample], axis: Int, bias: SIMD3<Double>, field: SIMD3<Double>) -> Double {
        sqrt(samples.reduce(0.0) { sum,s in
            let error = s.raw-bias-rotation(s.camera,axis:axis).transpose*field
            return sum+simd_length_squared(error)
        }/Double(max(1,samples.count)))
    }
    static func fit(_ samples: [Sample]) -> Result? {
        guard samples.count>=180, let first=samples.first, let last=samples.last, last.t-first.t>=15 else { return nil }
        // Select the fixed camera/device axis convention using gravity, not magnetic north.
        let axes = (0..<4).map { ($0,gravityError(samples,axis:$0)) }.sorted { $0.1<$1.1 }
        guard axes[0].1<=0.15, axes[1].1-axes[0].1>=0.15 else { return nil }
        for i in 0..<3 {
            let g = samples.map { $0.gravity[i] }
            guard let lo=g.min(),let hi=g.max(),hi-lo>=1.15 else { return nil }
        }
        // Hold out entire one-second blocks; no map angle used.
        let train = samples.filter { Int($0.t-first.t)%5 != 4 }
        let test = samples.filter { Int($0.t-first.t)%5 == 4 }
        guard test.count>=30, let solution=solve(train,axis:axes[0].0) else { return nil }
        let tr=rms(train,axis:axes[0].0,bias:solution.0,field:solution.1)
        let te=rms(test,axis:axes[0].0,bias:solution.0,field:solution.1)
        return Result(bias:solution.0,field:solution.1,trainRMS:tr,holdoutRMS:te,axis:axes[0].0,gravityRMS:axes[0].1,pivot:solution.2)
    }
    static func selfTest() -> Bool {
        let b=SIMD3<Double>(-168,21,-249), f=SIMD3<Double>(12,-49,-9)
        var samples:[Sample]=[]
        for i in 0..<500 {
            let t=Double(i)*0.05
            let x=simd_quatd(angle:t*0.71,axis:SIMD3<Double>(1,0,0))
            let y=simd_quatd(angle:t*1.13,axis:SIMD3<Double>(0,1,0))
            let z=simd_quatd(angle:t*0.47,axis:SIMD3<Double>(0,0,1))
            let camera=simd_double3x3(x*y*z)
            let r=rotation(camera,axis:1)
            samples.append(Sample(t:t,raw:b+r.transpose*f,camera:camera,gravity:r.transpose*SIMD3<Double>(0,-1,0)))
        }
        guard let r=fit(samples) else { return false }
        return r.axis==1 && simd_length(r.bias-b)<0.001 && simd_length(r.field-f)<0.001 && r.holdoutRMS<0.001
    }
}
