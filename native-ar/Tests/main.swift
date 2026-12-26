import Foundation
import simd
// Standalone macOS smoke test for the same bridging header used by Xcode.
let p = (0..<24).map { i in
    WalkPoint(t: Double(i), x: Double(i), z: 0, ax: 0, az: Double(i), accuracy: 5, lag: 0)
}
let m = Array(repeating: WalkMotion(course: 90, courseError: 5, speed: 1, speedError: 0.1), count: p.count)
var state = WalkConsensus()
for t in [12,15,18] {
    let count = Int32(t+1)
    let fit = walkingNorth(p,count,Double(t))
    let decision = walkCompare(p,m,count,Double(t),fit,Double.nan)
    precondition(decision.source == 2)
    _ = walkVote(&state,decision,Double(t),0)
}
precondition(state.locked == 2 && abs(state.goal - Double.pi/2)<0.001)
walkPause(&state)
precondition(state.locked == 2 && state.count == 0)
precondition(GravityOrientationMath.selfTest())

// Exercise the imported C value types and vote signature used by App.swift.
var pivot = StartPivot()
var base = CityLock()
base.fixed = 1
base.x = 2
let noVote = p.withUnsafeBufferPointer {
    pivotVote(&pivot,base,$0.baseAddress,Int32($0.count),24,WalkDecision(),0,0)
}
precondition(noVote == 0 && pivotPose(base,pivot,24).x == 2)
pivotPause(&pivot)

let noRecovery = p.withUnsafeBufferPointer {
    recoveryVote(&pivot,base,$0.baseAddress,Int32($0.count),24,WalkFit(),WalkDecision(),state)
}
precondition(noRecovery == 0 && pivot.recovered == 0)

// A real 180-degree turn made in 30 frames must not rebase the world.
// A simultaneous unmeasured rotation of the AR world remains in the residual.
func testGyroResidual() {
    let identity=simd_quatf(real:1,imag:.zero)
    let w=Double.pi/0.3
    let gyro=(0...2).map { (time:Double($0)*0.005,rate:w,omega:SIMD3<Double>(w,0,0)) }
    let y=SIMD3<Float>(0,1,0)
    for i in 0..<30 {
        let prior=simd_quatf(angle:Float(i)*Float.pi/30,axis:y)
        let actual=simd_quatf(angle:Float(i+1)*Float.pi/30,axis:y)
        for jump:Float in [0,1,-1] {
            let current=simd_quatf(angle:jump,axis:y)*actual
            let m=GravityOrientationMath.gyroResidual(previous:prior,current:current,start:0,end:0.01,samples:gyro)!
            precondition(abs(GravityOrientationMath.yaw(m)!+Double(jump))<0.00001)
        }
    }
    precondition(GravityOrientationMath.gyroResidual(previous:identity,current:identity,start:0,end:0.05,samples:gyro)==nil)
}
testGyroResidual()

func testTiltTrial() {
    var test=TiltTrial()
    let base=TiltPose(yaw:179,pitch:0,roll:0)
    let down=TiltPose(yaw:-179,pitch:-20,roll:1)
    let up=TiltPose(yaw:179,pitch:20,roll:0)
    let roll=TiltPose(yaw:179,pitch:0,roll:-20)
    let turn=TiltPose(yaw:-141,pitch:0,roll:0)
    let stages=[base,down,base,up,base,roll,base,turn,base]
    var t=0.0
    for (i,p) in stages.enumerated() {
        precondition(test.index==i && test.accepts(p))
        if i==1 {precondition(!test.accepts(turn) && !test.accepts(roll))}
        t+=0.1
        precondition(!test.advance(p,time:t,rate:80,north:170))
        for _ in 0..<40 {
            t+=0.1
            if test.advance(p,time:t,rate:1,north:i==0 ? 170 : 193) {break}
        }
        if i==1 {precondition(test.frozen==170)}
        if i==2 {precondition(test.frozen==193)}
    }
    precondition(test.completed)
    let camera=GravityOrientationMath.deviceToCamera.transpose
    let level=TiltPose(camera)
    precondition(abs(level.pitch)+abs(level.roll)+abs(level.yaw)<0.001)
    for degrees in [-170,-90,-20,20,90,170] {
        let r=GravityOrientationMath.yawMatrix(Double(degrees)*Double.pi/180)
        let rotated=TiltPose(r*camera)
        precondition(abs(rotated.yaw-Double(degrees))<0.001)
        let pitch=simd_double3x3(simd_quatd(angle:0.3,axis:SIMD3<Double>(1,0,0)))
        let inclined=TiltPose(r*pitch*camera)
        precondition(abs(inclined.yaw-Double(degrees))<0.001 && abs(inclined.pitch-0.3*180/Double.pi)<0.001)
    }
    var gyro=TrialGyro()
    gyro.anchor(camera,at:1)
    for n in 1...100 {gyro.ingest(SIMD3<Double>(0,Double.pi/2,0),at:1+Double(n)*0.01)}
    precondition(abs(gyro.pose!.yaw+90)<0.001)
    gyro.ingest(.zero,at:2.2)
    precondition(gyro.pose==nil)
}
testTiltTrial()

do {
    let db=Novgorod(resource:URL(fileURLWithPath:"native-ar/Resources/Novgorod.json"))
    precondition(db.count>15000)
    let courtyard=db.nearby(58.54145,31.22415,radius:180,labels:true)
    precondition(courtyard.contains{$0.id==27653088} && courtyard.contains{$0.id==45535611})
    let kb=db.nearby(58.52656,31.231618,radius:180,labels:true)
    precondition(kb.contains{$0.id==27829441})
    let points=Array(repeating:HousePoint(x:5,z:2,h:2),count:42)
    precondition(db.match(points,58.54145,31.22415,0).valid==0)
    precondition(db.nearby(60,30,radius:180,labels:true).isEmpty)
    print("Novgorod offline, west courtyard, pilot and degenerate points OK")
}

do {
    var sweep=FacadeSweep()
    for y in [350.0,5,350,5] {sweep.record(y)}
    precondition(sweep.degrees==15)
    sweep.record(nil);sweep.record(200)
    precondition(sweep.degrees==15)
    sweep.record(250)
    precondition(sweep.progress==1)
}

do {
    let w=HouseWindow(200)
    precondition(w.seconds(200)==30)
    precondition(!w.shouldCheck(2,64) && w.shouldCheck(4,20))
    w.pause();w.pause()
    precondition(w.losses==1 && w.recovering && w.seconds(211)==19)
    w.resume()
    precondition(w.shouldCheck(2,32) && !w.shouldCheck(2,31) && !w.shouldCheck(1.9,64))
    precondition(!w.recovering && w.seconds(214)==16)
    w.pause()
    precondition(w.losses==2 && w.seconds(229.9)==1 && w.seconds(230)==0)
    w.resume()
    precondition(w.seconds(231)==0 && HouseWindow(231).seconds(231)==30)
}

do {
    let db=Novgorod(resource:URL(fileURLWithPath:"native-ar/Resources/Novgorod.json"))
    let shops=db.nearby(58.528,31.232,radius:300,labels:true).filter{$0.demoShop != nil}
    precondition(shops.count==8 && shops.allSatisfy{$0.street=="проспект Мира"})
    precondition(Set(shops.map{$0.number})==Set(["23/9","23 к1","23 к2","25 к1","25 к2","27","29","40"]))
    precondition(Set(shops.compactMap{$0.demoShop?.name}).count==8)
}
