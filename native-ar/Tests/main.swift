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
