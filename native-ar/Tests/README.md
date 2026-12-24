# Gravity Fusion v9.1

From the repository root run

```sh
cc -Wall -Wextra -Werror native-ar/Tests/walk.c -lm -o /tmp/walk
/tmp/walk
/tmp/walk "/path/to/PullUpAR-log.txt"
```

The optional replay evaluates the same C estimator used by Swift at every
logged pair. Older logs use receipt time as a proxy for fix time. A qualifying
window is a candidate only. The replay excludes the consensus voting, pose tracking,
magnetic initialization and display pipeline.

The span is based on position variance, expressed as the length of an
equivalent uniformly sampled straight walk. The 40 m minimum, five times mean
reported accuracy, split consistency and residual cutoffs are heuristics.
Three overlapping estimates at three-second intervals debounce changes.
They are correlated. None of these checks certifies absolute accuracy.
The linear drift example demonstrates a remaining ambiguity on straight walks.

On iPhone, Gravity Fusion starts with the two bundled places. Leave position
and north on Fusion. Walk continuously under open sky, preferably with a turn.
Look for WALK north targetDeg in the exported log and wait for «Course + AR» or «по пути GPS».
Check actual heading against an independent surveyed bearing. Aiming at
a nearby place also includes position and place coordinate errors.

## v9 Course

Gravity Fusion opens in AR with the offline test places. No photo pack is
loaded on this path. Leave both selectors on Fusion. Course means travel
bearing, independent of how the user holds the camera. It can share GPS bias.
A 2 s AR displacement is checked against speed and its uncertainty. At least
eight eligible observations, agreement across halves and three consistent
estimates with new samples are required. No absolute accuracy is inferred.
The conservative v8 estimator is retained when Course is unavailable.

Export a log after walking. V9 fix contains Core Location values in degrees,
m/s and metres (negative accuracy indicates unavailable). Join V9 pair by
stamp for matched poses in continuous axes. V9 compare lists GPS, early
trajectory, synchronized magnetic, Course, blend and proposed yaw in degrees.
Read gpsOK, earlyOK and courseOK before using the numbers. Zero placeholders
are possible. Source 0 means no proposal, 1 GPS trajectory, 2 Course-assisted.
Conflict blocks the proposal. WALK north targetDeg records a committed change.
The blend is diagnostic when the two estimates disagree by more than 3°.
These are candidate estimates, not independent full rendering pipelines.

The tests exercise the C calculations. The old log replay only covers GPS
trajectory. consensus voting and the UI require an iOS build. The thresholds are
experimental and the earlier simulation percentages do not describe v9.

## 9.1 regression runner

Run from the repository root with GCC and Python 3.

    g++ -std=c++17 -O3 native-ar/Tests/sim91.cpp -o /tmp/sim91
    /tmp/sim91 > /tmp/trials91.csv
    python3 native-ar/Tests/summary91.py /tmp/trials91.csv > /tmp/summary91.csv

Each of 30 scenarios uses 4,000 deterministic seeds. Random draws are paired
across scenarios. The synthetic harness calls the production walkingNorth,
walkCompare, walkVote and walkingStep. It models 1 Hz positions, 60 Hz
presentation and a 3 s estimator cadence. The initial displayed error is
±39° except goodStart (±2°) and compass60 (±60°). Missing course is marked
invalid. A constant heading and symmetric bias may defeat both sources.

The runner supplies synthetic synchronized pairs, stationary state and a CM
estimate. It excludes sensor startup, Swift tracking/position updates, actual
rendering, camera occlusion, iOS sensor delays and magnetic-only refinement.
The within3 metric measures angular alignment only, not position accuracy.
last10 requires ten consecutive one-second samples. First acceptance is
conditional on acceptance. No result is a field accuracy guarantee.

The first 15 scenarios cover open, urban, moving alongside a wall, U-turn,
exit from indoors, bad initial heading, GPS gap, phone movement, two drift
rates, corner, shared drift, unavailable Course, standing and good seed.
For L_M scenarios, L=1..5 indexes per-axis GPS standard deviation in metres
[1.5,2,3,5,7], one-second correlation [.35,.7,.85,.95,.97] and reported
accuracy [8,12,16,20,24]. M=0 uses 6° course noise independent of position,
M=1 uses [6,8,10,14,18]° plus correlated GPS error, M=2 adds a 5° bias.

The macOS workflow compiles the Swift bridge with the same orientation math
as the iOS app, runs the 720-pose self-test and then builds the unsigned IPA.
No iOS test is implied by passing the Linux tests.
