#pragma once
#include <math.h>

// Input is a window of timestamp-matched CM true-north/AR poses.
// WMM uses the same magnetic sensor, so it is only a consistency check.
// Return 1 for corroborated, 2 for the tighter CM-only path, 0 to wait.
static inline int northQuality(int count, double seconds, double spreadDegrees,
                               int calibrated, int medium, int current, int agreement) {
    if (count < 8 || !(seconds >= 2.0) || !(spreadDegrees >= 0 && spreadDegrees <= 4) ||
        current < 1 || calibrated*5 < count*4) return 0;
    if (agreement*5 >= count*4) return 1;
    return current >= 2 && medium*5 >= count*4 && spreadDegrees <= 2 ? 2 : 0;
}

// A target must already have passed northQuality. Move along the short arc,
// preserve the camera as pivot and never take a large step after a frame gap.
static inline double northStep(double delta, double dt) {
    if (!isfinite(delta) || !isfinite(dt) || dt <= 0) return 0;
    const double t = fmin(dt, 0.05);
    const double d = atan2(sin(delta),cos(delta));
    return copysign(fmin(60*M_PI/180*t, fabs(d)*(-expm1(-t/0.18))), d);
}
