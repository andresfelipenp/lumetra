import Foundation
import JavaScriptCore
import simd

/// Ejecuta en el iPhone los MISMOS algoritmos de la web (web/js/lidar.js y web/js/alometria.js), los que se
/// validaron con la simulación Monte Carlo (analisis/simulacion). Así la nativa y la web dan el mismo resultado.
final class SharedJS {
    static let shared = SharedJS()
    private let queue = DispatchQueue(label: "lumetra.sharedjs", qos: .userInitiated)
    private var ctx: JSContext?

    private init() {
        queue.sync { self.ctx = SharedJS.makeContext() }
    }

    private static func source(_ name: String) -> String? {
        guard let web = Bundle.main.url(forResource: "web", withExtension: nil) else { return nil }
        let url = web.appendingPathComponent("js/\(name).js")
        guard var s = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        // los archivos son módulos ES sin importaciones: se quitan los «export» y se envuelven en una función
        s = s.replacingOccurrences(of: "export function ", with: "function ")
        s = s.replacingOccurrences(of: "export const ", with: "const ")
        return s
    }

    private static func makeContext() -> JSContext? {
        guard let c = JSContext() else { return nil }
        c.exceptionHandler = { _, e in NSLog("SharedJS: %@", e?.toString() ?? "?") }
        if let l = source("lidar") {
            c.evaluateScript("var Lidar = (function(){ \(l)\n return { dbhMultiBand: dbhMultiBand, heightCrownCorrected: heightCrownCorrected }; })();")
        }
        if let k = source("alometria") {
            c.evaluateScript("var Carbon = (function(){ \(k)\n return { treeCarbon: treeCarbon, EQUATIONS: EQUATIONS }; })();")
        }
        return c
    }

    struct Stem { let d: Double; let coverage: Double; let leanDeg: Double; let rmseMm: Double }
    struct DbhResult { let dbhCm: Double; let sigmaCm: Double; let coverage: Double; let stems: [Stem]; let warnings: [String] }

    /// DAP con el método v2 (franjas, fustes, deriva, inclinación). pts = (x, altura sobre el suelo, z, t∈[0,1]).
    func dbh(_ pts: [SIMD4<Float>], center: Double, completion: @escaping (DbhResult?) -> Void) {
        queue.async {
            var arr = pts
            let maxN = 9000
            if arr.count > maxN { let st = Double(arr.count) / Double(maxN); arr = (0..<maxN).map { pts[Int(Double($0) * st)] } }
            let js: [[Double]] = arr.map { [Double($0.x), Double($0.y), Double($0.z), Double($0.w)] }
            guard let ctx = self.ctx, let fn = ctx.objectForKeyedSubscript("Lidar")?.objectForKeyedSubscript("dbhMultiBand"),
                  let opts = JSValue(object: ["center": center], in: ctx),
                  let r = fn.call(withArguments: [js, opts]), !r.isNull, !r.isUndefined,
                  let d = r.toDictionary() else { DispatchQueue.main.async { completion(nil) }; return }
            let stems = (d["stems"] as? [[String: Any]] ?? []).map {
                Stem(d: ($0["d"] as? Double) ?? 0, coverage: ($0["coverage"] as? Double) ?? 0,
                     leanDeg: ($0["leanDeg"] as? Double) ?? 0, rmseMm: (($0["rmse"] as? Double) ?? 0) * 1000)
            }
            let res = DbhResult(dbhCm: (d["dbhCm"] as? Double) ?? 0, sigmaCm: (d["sigmaCm"] as? Double) ?? 0,
                                coverage: (d["coverage"] as? Double) ?? 0, stems: stems, warnings: d["warnings"] as? [String] ?? [])
            DispatchQueue.main.async { completion(res.dbhCm > 0 ? res : nil) }
        }
    }

    struct CarbonResult { let agbKg: Double; let co2Kg: Double; let lo95: Double; let hi95: Double; let formula: String; let source: String }

    /// Biomasa y CO₂ con IC95 % (Monte Carlo). Síncrono: tarda unos milisegundos con n = 800.
    func carbon(eq: String, D: Double, sD: Double, H: Double, sH: Double, rho: Double, Dbranch: Double,
                a: Double, b: Double, R: Double, CF: Double) -> CarbonResult? {
        queue.sync {
            guard let ctx = self.ctx, let fn = ctx.objectForKeyedSubscript("Carbon")?.objectForKeyedSubscript("treeCarbon") else { return nil }
            let inp: [String: Any] = ["eq": eq, "D": D, "sD": sD, "H": H, "sH": sH, "rho": rho, "sRho": 0.05, "Dbranch": Dbranch,
                                      "sDbranch": 0.5 + 0.02 * Dbranch, "a": a, "b": b, "R": R, "sR": 0.04, "CF": CF, "sCF": 0.0128, "n": 800, "seed": 11]
            guard let r = fn.call(withArguments: [inp]), let d = r.toDictionary() else { return nil }
            return CarbonResult(agbKg: (d["agbKg"] as? Double) ?? 0, co2Kg: (d["co2Kg"] as? Double) ?? 0,
                                lo95: (d["lo95"] as? Double) ?? 0, hi95: (d["hi95"] as? Double) ?? 0,
                                formula: d["formula"] as? String ?? "", source: d["source"] as? String ?? "")
        }
    }
}
