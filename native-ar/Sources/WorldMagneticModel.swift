import Foundation

// NOAA/NCEI WMM2025, epoch 2025.0, valid through 2029.
// Coefficients: https://www.ncei.noaa.gov/products/world-magnetic-model
// Schmidt semi-normalized spherical harmonics; WGS84 geodetic coordinates.
enum WorldMagneticModel {
    struct Field {
        let north: Double
        let east: Double
        let down: Double
        var declination: Double { atan2(east,north)*180/Double.pi }
        var horizontal: Double { hypot(north,east) }
        var total: Double { hypot(horizontal,down) }
        var inclination: Double { atan2(down,horizontal)*180/Double.pi }
    }
    private static let coefficients = """
1  0  -29351.8       0.0       12.0        0.0
1  1   -1410.8    4545.4        9.7      -21.5
2  0   -2556.6       0.0      -11.6        0.0
2  1    2951.1   -3133.6       -5.2      -27.7
2  2    1649.3    -815.1       -8.0      -12.1
3  0    1361.0       0.0       -1.3        0.0
3  1   -2404.1     -56.6       -4.2        4.0
3  2    1243.8     237.5        0.4       -0.3
3  3     453.6    -549.5      -15.6       -4.1
4  0     895.0       0.0       -1.6        0.0
4  1     799.5     278.6       -2.4       -1.1
4  2      55.7    -133.9       -6.0        4.1
4  3    -281.1     212.0        5.6        1.6
4  4      12.1    -375.6       -7.0       -4.4
5  0    -233.2       0.0        0.6        0.0
5  1     368.9      45.4        1.4       -0.5
5  2     187.2     220.2        0.0        2.2
5  3    -138.7    -122.9        0.6        0.4
5  4    -142.0      43.0        2.2        1.7
5  5      20.9     106.1        0.9        1.9
6  0      64.4       0.0       -0.2        0.0
6  1      63.8     -18.4       -0.4        0.3
6  2      76.9      16.8        0.9       -1.6
6  3    -115.7      48.8        1.2       -0.4
6  4     -40.9     -59.8       -0.9        0.9
6  5      14.9      10.9        0.3        0.7
6  6     -60.7      72.7        0.9        0.9
7  0      79.5       0.0       -0.0        0.0
7  1     -77.0     -48.9       -0.1        0.6
7  2      -8.8     -14.4       -0.1        0.5
7  3      59.3      -1.0        0.5       -0.8
7  4      15.8      23.4       -0.1        0.0
7  5       2.5      -7.4       -0.8       -1.0
7  6     -11.1     -25.1       -0.8        0.6
7  7      14.2      -2.3        0.8       -0.2
8  0      23.2       0.0       -0.1        0.0
8  1      10.8       7.1        0.2       -0.2
8  2     -17.5     -12.6        0.0        0.5
8  3       2.0      11.4        0.5       -0.4
8  4     -21.7      -9.7       -0.1        0.4
8  5      16.9      12.7        0.3       -0.5
8  6      15.0       0.7        0.2       -0.6
8  7     -16.8      -5.2       -0.0        0.3
8  8       0.9       3.9        0.2        0.2
9  0       4.6       0.0       -0.0        0.0
9  1       7.8     -24.8       -0.1       -0.3
9  2       3.0      12.2        0.1        0.3
9  3      -0.2       8.3        0.3       -0.3
9  4      -2.5      -3.3       -0.3        0.3
9  5     -13.1      -5.2        0.0        0.2
9  6       2.4       7.2        0.3       -0.1
9  7       8.6      -0.6       -0.1       -0.2
9  8      -8.7       0.8        0.1        0.4
9  9     -12.9      10.0       -0.1        0.1
10  0      -1.3       0.0        0.1        0.0
10  1      -6.4       3.3        0.0        0.0
10  2       0.2       0.0        0.1       -0.0
10  3       2.0       2.4        0.1       -0.2
10  4      -1.0       5.3       -0.0        0.1
10  5      -0.6      -9.1       -0.3       -0.1
10  6      -0.9       0.4        0.0        0.1
10  7       1.5      -4.2       -0.1        0.0
10  8       0.9      -3.8       -0.1       -0.1
10  9      -2.7       0.9       -0.0        0.2
10 10      -3.9      -9.1       -0.0       -0.0
11  0       2.9       0.0        0.0        0.0
11  1      -1.5       0.0       -0.0       -0.0
11  2      -2.5       2.9        0.0        0.1
11  3       2.4      -0.6        0.0       -0.0
11  4      -0.6       0.2        0.0        0.1
11  5      -0.1       0.5       -0.1       -0.0
11  6      -0.6      -0.3        0.0       -0.0
11  7      -0.1      -1.2       -0.0        0.1
11  8       1.1      -1.7       -0.1       -0.0
11  9      -1.0      -2.9       -0.1        0.0
11 10      -0.2      -1.8       -0.1        0.0
11 11       2.6      -2.3       -0.1        0.0
12  0      -2.0       0.0        0.0        0.0
12  1      -0.2      -1.3        0.0       -0.0
12  2       0.3       0.7       -0.0        0.0
12  3       1.2       1.0       -0.0       -0.1
12  4      -1.3      -1.4       -0.0        0.1
12  5       0.6      -0.0       -0.0       -0.0
12  6       0.6       0.6        0.1       -0.0
12  7       0.5      -0.1       -0.0       -0.0
12  8      -0.1       0.8        0.0        0.0
12  9      -0.4       0.1        0.0       -0.0
12 10      -0.2      -1.0       -0.1       -0.0
12 11      -1.3       0.1       -0.0        0.0
12 12      -0.7       0.2       -0.1       -0.1
"""
    private static let rows: [[Double]] = coefficients.split(separator:"\n").map {
        $0.split(whereSeparator: { $0.isWhitespace }).compactMap { Double($0) }
    }
    static func decimalYear(_ date: Date) -> Double {
        var calendar = Calendar(identifier:.gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT:0)!
        let year = calendar.component(.year,from:date)
        guard let interval = calendar.dateInterval(of:.year,for:date) else { return Double(year) }
        return Double(year)+date.timeIntervalSince(interval.start)/interval.duration
    }
    static func field(latitude: Double, longitude: Double, altitudeKm: Double = 0, year: Double) -> Field? {
        guard latitude.isFinite, longitude.isFinite, altitudeKm.isFinite, year.isFinite,
              abs(latitude) < 89.999, abs(longitude) <= 180, (-1...850).contains(altitudeKm),
              year >= 2025, year < 2030, rows.count == 90 else { return nil }
        let phi = latitude*Double.pi/180, lambda = longitude*Double.pi/180
        let a = 6378.137, b = 6356.7523142
        let e2 = 1-b*b/(a*a)
        let sp = sin(phi), cp = cos(phi)
        let N = a/sqrt(1-e2*sp*sp)
        let rho = (N+altitudeKm)*cp
        let z = (N*(1-e2)+altitudeKm)*sp
        let r = hypot(rho,z), gc = atan2(z,rho)
        let theta = Double.pi/2-gc, st = sin(theta), ct = cos(theta)
        var p = Array(repeating:Array(repeating:0.0,count:13),count:13)
        var q = p
        p[0][0] = 1
        for n in 1...12 {
            for m in 0...n {
                let k = Double(2*n-1)
                if n == m {
                    p[n][m] = k*st*p[n-1][m-1]
                    q[n][m] = k*(ct*p[n-1][m-1]+st*q[n-1][m-1])
                } else if n == m+1 {
                    p[n][m] = k*ct*p[n-1][m]
                    q[n][m] = k*(-st*p[n-1][m]+ct*q[n-1][m])
                } else {
                    let j = Double(n+m-1), d = Double(n-m)
                    p[n][m] = (k*ct*p[n-1][m]-j*p[n-2][m])/d
                    q[n][m] = (k*(-st*p[n-1][m]+ct*q[n-1][m])-j*q[n-2][m])/d
                }
            }
        }
        var x = 0.0, y = 0.0, br = 0.0
        for row in rows {
            guard row.count == 6 else { return nil }
            let n = Int(row[0]), m = Int(row[1])
            var norm = m == 0 ? 1.0 : 2.0
            if m > 0 { for k in (n-m+1)...(n+m) { norm /= Double(k) } }
            norm = sqrt(norm)
            let g = row[2]+(year-2025)*row[4]
            let h = row[3]+(year-2025)*row[5]
            let c = cos(Double(m)*lambda), ss = sin(Double(m)*lambda)
            let A = g*c+h*ss, B = g*ss-h*c
            let k = pow(6371.2/r,Double(n+2))*norm
            x += k*A*q[n][m]
            y += k*Double(m)*B*p[n][m]/st
            br += Double(n+1)*k*A*p[n][m]
        }
        let d = phi-gc
        return Field(north:x*cos(d)-br*sin(d),east:y,down:-x*sin(d)-br*cos(d))
    }
    // NOAA WMM2025 published test vectors; check actual Swift implementation on launch.
    static func selfTest() -> Bool {
        let cases: [(Double,Double,Double,Double,Double,Double,Double)] = [
            (89,-121,28,2025,-255.388723,-1482.460628,56194.288771),
            (43,93,65,2025,24299.852822,210.517066,50037.923998),
            (-33,109,51,2025,21737.778822,-2090.274098,-52710.003920),
            (0,21,18,2025,29274.811882,659.800118,-14316.722540)
        ]
        return cases.allSatisfy { t in
            guard let f = field(latitude:t.0,longitude:t.1,altitudeKm:t.2,year:t.3) else { return false }
            return abs(f.north-t.4)<0.1 && abs(f.east-t.5)<0.1 && abs(f.down-t.6)<0.1
        }
    }
}
