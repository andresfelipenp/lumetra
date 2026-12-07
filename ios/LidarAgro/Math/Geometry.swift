import Foundation
import simd

struct CircleFit {
    var cx: Double
    var cy: Double
    var r: Double
    var rmse: Double
    var n: Int
    var coverage: Double   // fracción de 0–1 del perímetro con puntos (bins de 10°)
    var diameterCm: Double { 2 * r * 100 }
}

enum Geometry {
    // Resuelve un sistema 3×3 por la regla de Cramer.
    static func solve3(_ A: [[Double]], _ b: [Double]) -> [Double]? {
        func det(_ m: [[Double]]) -> Double {
            m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
                - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
                + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
        }
        let D = det(A)
        if abs(D) < 1e-18 { return nil }
        var out = [Double]()
        for k in 0..<3 {
            var M = A
            for i in 0..<3 { M[i][k] = b[i] }
            out.append(det(M) / D)
        }
        return out
    }

    static func median(_ a: [Double]) -> Double {
        guard !a.isEmpty else { return 0 }
        let s = a.sorted()
        let m = s.count / 2
        return s.count % 2 == 0 ? (s[m - 1] + s[m]) / 2 : s[m]
    }

    /// Ajuste algebraico de Kåsa (punto de partida).
    static func kasa(_ pts: [SIMD2<Double>]) -> (Double, Double, Double)? {
        guard pts.count >= 3 else { return nil }
        let n = Double(pts.count)
        let mx = pts.reduce(0) { $0 + $1.x } / n
        let my = pts.reduce(0) { $0 + $1.y } / n
        var sxx = 0.0, sxy = 0.0, syy = 0.0, sx = 0.0, sy = 0.0, sxz = 0.0, syz = 0.0, sz = 0.0
        for p in pts {
            let x = p.x - mx, y = p.y - my, z = x * x + y * y
            sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y
            sxz += x * z; syz += y * z; sz += z
        }
        guard let s = solve3([[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], [-sxz, -syz, -sz]) else { return nil }
        let a = -s[0] / 2, b = -s[1] / 2
        let r2 = a * a + b * b - s[2]
        guard r2 > 0 else { return nil }
        return (a + mx, b + my, sqrt(r2))
    }

    /// Refinamiento geométrico Gauss-Newton (corrige el sesgo de Kåsa en arcos parciales).
    static func gaussNewton(_ pts: [SIMD2<Double>], _ a0: Double, _ b0: Double, _ r0: Double) -> (Double, Double, Double) {
        var a = a0, b = b0, r = r0
        for _ in 0..<20 {
            var JtJ = [[Double]](repeating: [0, 0, 0], count: 3)
            var Jtr = [0.0, 0.0, 0.0]
            for p in pts {
                let d = hypot(p.x - a, p.y - b)
                if d < 1e-9 { continue }
                let J = [-(p.x - a) / d, -(p.y - b) / d, -1.0]
                let res = d - r
                for i in 0..<3 {
                    Jtr[i] += J[i] * res
                    for j in 0..<3 { JtJ[i][j] += J[i] * J[j] }
                }
            }
            guard let dl = solve3(JtJ, Jtr.map { -$0 }) else { break }
            a += dl[0]; b += dl[1]; r += dl[2]
            if max(abs(dl[0]), abs(dl[1]), abs(dl[2])) < 1e-7 { break }
        }
        return (a, b, r)
    }

    /// Ajuste robusto: Kåsa → Gauss-Newton → elimina atípicos (3·MAD) y repite.
    static func fitCircle(_ input: [SIMD2<Double>], maxPoints: Int = 5000) -> CircleFit? {
        var pts = input
        if pts.count > maxPoints {
            let step = Double(pts.count) / Double(maxPoints)
            pts = (0..<maxPoints).map { input[Int(Double($0) * step)] }
        }
        guard pts.count >= 20, let k = kasa(pts) else { return nil }
        var (a, b, r) = k
        (a, b, r) = gaussNewton(pts, a, b, r)
        for _ in 0..<2 {
            let res = pts.map { abs(hypot($0.x - a, $0.y - b) - r) }
            let mad = median(res)
            let thr = max(0.004, 3 * 1.4826 * mad)
            let inliers = zip(pts, res).filter { $0.1 <= thr }.map { $0.0 }
            if inliers.count < 20 { break }
            pts = inliers
            (a, b, r) = gaussNewton(pts, a, b, r)
        }
        guard r > 0.005, r < 2.5 else { return nil }
        let rmse = sqrt(pts.reduce(0) { $0 + pow(hypot($1.x - a, $1.y - b) - r, 2) } / Double(pts.count))
        var bins = Set<Int>()
        for p in pts {
            let ang = atan2(p.y - b, p.x - a) * 180 / .pi + 180
            bins.insert(Int(ang / 10) % 36)
        }
        return CircleFit(cx: a, cy: b, r: r, rmse: rmse, n: pts.count, coverage: Double(bins.count) / 36)
    }
}

// MARK: - Altura con corrección por copa ancha (igual que web/js/lidar.js)

enum TreeHeight {
    /// Clinómetro AR: H = y_cámara + d·tan θ − y_suelo.
    static func tangent(camY: Double, groundY: Double, d: Double, theta: Double) -> Double { camY + d * tan(theta) - groundY }
    /// Copa como semielipsoide de radio a y profundidad c = H − hb: la visual a la «punta» es tangente al borde
    /// cercano y sobreestima e = √(c² + (a·tan θ)²) − c. Se resuelve por iteración (validado por simulación).
    static func crownCorrected(_ Htan: Double, tanTheta: Double, crownRadius a: Double, crownBase hb: Double) -> Double {
        guard a > 0, hb >= 0 else { return Htan }
        var H = Htan
        for _ in 0..<30 { let c = max(0.3, H - hb); H = Htan - (sqrt(c * c + (a * tanTheta) * (a * tanTheta)) - c) }
        return max(hb + 0.3, H)
    }
}

// MARK: - Grilla de alturas para volumen de acopios

struct GridKey: Hashable { let ix: Int32; let iz: Int32 }

struct HeightGrid {
    let cell: Float
    private(set) var maxY: [GridKey: Float] = [:]

    init(cell: Float = 0.05) { self.cell = cell }

    mutating func add(x: Float, y: Float, z: Float) {
        let k = GridKey(ix: Int32((x / cell).rounded(.down)), iz: Int32((z / cell).rounded(.down)))
        if let old = maxY[k] { if y > old { maxY[k] = y } } else { maxY[k] = y }
    }

    mutating func reset() { maxY.removeAll() }

    func center(of k: GridKey) -> SIMD2<Float> {
        SIMD2((Float(k.ix) + 0.5) * cell, (Float(k.iz) + 0.5) * cell)
    }

    struct VolumeResult { var volume: Double; var coverage: Double; var maxHeight: Double; var groundY: Float }

    /// Volumen sobre el suelo dentro de un círculo (centro, radio). El suelo se estima como
    /// la mediana de las celdas en el anillo [R, R+0.3 m]; si no hay datos se usa `fallbackGround`.
    func volume(center c: SIMD2<Float>, radius R: Float, fallbackGround: Float?) -> VolumeResult? {
        var ring = [Double]()
        var inside = [(GridKey, Float)]()
        for (k, y) in maxY {
            let d = simd_distance(center(of: k), c)
            if d <= R { inside.append((k, y)) } else if d <= R + 0.3 { ring.append(Double(y)) }
        }
        let ground: Float
        if ring.count >= 15 { ground = Float(Geometry.median(ring)) }
        else if let g = fallbackGround { ground = g }
        else { return nil }
        let a = Double(cell * cell)
        var v = 0.0, hmax = 0.0
        for (_, y) in inside {
            let h = Double(y - ground)
            if h > 0 { v += h * a; hmax = max(hmax, h) }
        }
        let total = Double.pi * Double(R * R) / a
        return VolumeResult(volume: v, coverage: min(1, Double(inside.count) / total), maxHeight: hmax, groundY: ground)
    }
}
