import Foundation
import SwiftData
import CoreLocation

// MARK: - Lote (polígono georreferenciado)

struct GeoPoint: Codable, Hashable {
    var lat: Double
    var lon: Double
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

@Model
final class Lot: SyncableRecord {
    static var kind: String { "lot" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var name: String
    var code: String
    var crop: String
    var variety: String
    var plantingDate: Date?
    var plantSpacing: String       // ej. "8 x 8 m"
    var irrigation: String         // Ninguno / Goteo / Aspersión / Surcos / Gravedad
    var soilType: String
    var colorHex: String
    var boundaryJSON: String       // [[lat, lon], …]
    var areaHa: Double
    var perimeterM: Double
    var centerLat: Double
    var centerLon: Double
    var baseTempC: Double          // temperatura base para grados-día
    var kc: Double                 // coeficiente de cultivo (FAO-56, referencial)
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        name = ""; code = ""; crop = "Café"; variety = ""; plantingDate = nil; plantSpacing = ""
        irrigation = "Ninguno"; soilType = ""; colorHex = "2E9E4F"; boundaryJSON = "[]"
        areaHa = 0; perimeterM = 0; centerLat = 0; centerLon = 0; baseTempC = 10; kc = 1.0; notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    var boundary: [GeoPoint] {
        get {
            guard let d = boundaryJSON.data(using: .utf8),
                  let arr = try? JSONDecoder().decode([[Double]].self, from: d) else { return [] }
            return arr.compactMap { $0.count >= 2 ? GeoPoint(lat: $0[0], lon: $0[1]) : nil }
        }
        set {
            let arr = newValue.map { [$0.lat, $0.lon] }
            boundaryJSON = (try? String(data: JSONEncoder().encode(arr), encoding: .utf8)) ?? "[]"
            let m = GeoMath.measure(newValue)
            areaHa = m.areaM2 / 10_000; perimeterM = m.perimeterM
            centerLat = m.center.lat; centerLon = m.center.lon
        }
    }

    func fields() -> [String: Any] {
        var d: [String: Any] = [
            "name": name, "code": code, "crop": crop, "variety": variety, "plantSpacing": plantSpacing,
            "irrigation": irrigation, "soilType": soilType, "colorHex": colorHex, "boundaryJSON": boundaryJSON,
            "areaHa": areaHa, "perimeterM": perimeterM, "centerLat": centerLat, "centerLon": centerLon,
            "baseTempC": baseTempC, "kc": kc, "notes": notes]
        if let p = plantingDate { d["plantingDate"] = ISO.string(p) }
        return d
    }
    func apply(_ d: [String: Any]) {
        name = d.str("name") ?? name; code = d.str("code") ?? code; crop = d.str("crop") ?? crop
        variety = d.str("variety") ?? variety; plantSpacing = d.str("plantSpacing") ?? plantSpacing
        irrigation = d.str("irrigation") ?? irrigation; soilType = d.str("soilType") ?? soilType
        colorHex = d.str("colorHex") ?? colorHex; boundaryJSON = d.str("boundaryJSON") ?? boundaryJSON
        areaHa = d.dbl("areaHa") ?? areaHa; perimeterM = d.dbl("perimeterM") ?? perimeterM
        centerLat = d.dbl("centerLat") ?? centerLat; centerLon = d.dbl("centerLon") ?? centerLon
        baseTempC = d.dbl("baseTempC") ?? baseTempC; kc = d.dbl("kc") ?? kc; notes = d.str("notes") ?? notes
        plantingDate = ISO.date(d["plantingDate"]) ?? plantingDate
    }
}

// MARK: - Labores (cuaderno de campo, costos, siembras y cosechas → rotación)

@Model
final class FieldActivity: SyncableRecord {
    static var kind: String { "activity" }
    static var types: [String] { ["Siembra", "Fertilización", "Aplicación fitosanitaria", "Riego", "Labranza",
                        "Poda", "Control de malezas", "Cosecha", "Mantenimiento", "Otro"] }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var lotID: String
    var type: String
    var date: Date
    var crop: String
    var product: String
    var dose: Double
    var unit: String
    var areaHa: Double
    var laborHours: Double
    var costCOP: Double
    var yieldT: Double             // solo cosechas: producción total (t)
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        lotID = ""; type = "Fertilización"; date = Date(); crop = ""; product = ""; dose = 0; unit = "kg/ha"
        areaHa = 0; laborHours = 0; costCOP = 0; yieldT = 0; notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    func fields() -> [String: Any] {
        ["lotID": lotID, "type": type, "date": ISO.string(date), "crop": crop, "product": product,
         "dose": dose, "unit": unit, "areaHa": areaHa, "laborHours": laborHours, "costCOP": costCOP,
         "yieldT": yieldT, "notes": notes]
    }
    func apply(_ d: [String: Any]) {
        lotID = d.str("lotID") ?? lotID; type = d.str("type") ?? type; date = ISO.date(d["date"]) ?? date
        crop = d.str("crop") ?? crop; product = d.str("product") ?? product; dose = d.dbl("dose") ?? dose
        unit = d.str("unit") ?? unit; areaHa = d.dbl("areaHa") ?? areaHa
        laborHours = d.dbl("laborHours") ?? laborHours; costCOP = d.dbl("costCOP") ?? costCOP
        yieldT = d.dbl("yieldT") ?? yieldT; notes = d.str("notes") ?? notes
    }
}

// MARK: - Muestreo de suelo

@Model
final class SoilSample: SyncableRecord {
    static var kind: String { "soil" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var lotID: String
    var sampleCode: String
    var depthCm: Double
    var date: Date
    var latitude: Double
    var longitude: Double
    var pH: Double
    var organicMatterPct: Double
    var pPpm: Double
    var kCmol: Double
    var caCmol: Double
    var mgCmol: Double
    var alCmol: Double
    var cecCmol: Double
    var ecDsM: Double
    var texture: String
    var bulkDensity: Double
    var moisturePct: Double
    var lab: String
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        lotID = ""; sampleCode = ""; depthCm = 20; date = Date(); latitude = 0; longitude = 0
        pH = 0; organicMatterPct = 0; pPpm = 0; kCmol = 0; caCmol = 0; mgCmol = 0; alCmol = 0; cecCmol = 0
        ecDsM = 0; texture = ""; bulkDensity = 0; moisturePct = 0; lab = ""; notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    func fields() -> [String: Any] {
        ["lotID": lotID, "sampleCode": sampleCode, "depthCm": depthCm, "date": ISO.string(date),
         "latitude": latitude, "longitude": longitude, "pH": pH, "organicMatterPct": organicMatterPct,
         "pPpm": pPpm, "kCmol": kCmol, "caCmol": caCmol, "mgCmol": mgCmol, "alCmol": alCmol,
         "cecCmol": cecCmol, "ecDsM": ecDsM, "texture": texture, "bulkDensity": bulkDensity,
         "moisturePct": moisturePct, "lab": lab, "notes": notes]
    }
    func apply(_ d: [String: Any]) {
        lotID = d.str("lotID") ?? lotID; sampleCode = d.str("sampleCode") ?? sampleCode
        depthCm = d.dbl("depthCm") ?? depthCm; date = ISO.date(d["date"]) ?? date
        latitude = d.dbl("latitude") ?? latitude; longitude = d.dbl("longitude") ?? longitude
        pH = d.dbl("pH") ?? pH; organicMatterPct = d.dbl("organicMatterPct") ?? organicMatterPct
        pPpm = d.dbl("pPpm") ?? pPpm; kCmol = d.dbl("kCmol") ?? kCmol; caCmol = d.dbl("caCmol") ?? caCmol
        mgCmol = d.dbl("mgCmol") ?? mgCmol; alCmol = d.dbl("alCmol") ?? alCmol; cecCmol = d.dbl("cecCmol") ?? cecCmol
        ecDsM = d.dbl("ecDsM") ?? ecDsM; texture = d.str("texture") ?? texture
        bulkDensity = d.dbl("bulkDensity") ?? bulkDensity; moisturePct = d.dbl("moisturePct") ?? moisturePct
        lab = d.str("lab") ?? lab; notes = d.str("notes") ?? notes
    }

    /// Interpretación orientativa del pH (no reemplaza la recomendación del laboratorio).
    var pHClass: String {
        switch pH {
        case 0: return "—"
        case ..<4.5: return "Extremadamente ácido"
        case ..<5.5: return "Fuertemente ácido"
        case ..<6.5: return "Moderada a ligeramente ácido"
        case ..<7.4: return "Neutro"
        case ..<8.4: return "Alcalino"
        default: return "Fuertemente alcalino"
        }
    }
    /// Saturación de aluminio (%) = Al / (Ca + Mg + K + Al)·100
    var alSaturation: Double {
        let s = caCmol + mgCmol + kCmol + alCmol
        return s > 0 ? alCmol / s * 100 : 0
    }
}

// MARK: - Geometría geodésica simple (proyección local equirectangular; error < 0,1 % para lotes < 10 km)

enum GeoMath {
    static let R = 6_371_008.8

    static func measure(_ pts: [GeoPoint]) -> (areaM2: Double, perimeterM: Double, center: GeoPoint) {
        guard !pts.isEmpty else { return (0, 0, GeoPoint(lat: 0, lon: 0)) }
        let lat0 = pts.map(\.lat).reduce(0, +) / Double(pts.count)
        let lon0 = pts.map(\.lon).reduce(0, +) / Double(pts.count)
        let c = cos(lat0 * .pi / 180)
        let xy = pts.map { p in
            (R * (p.lon - lon0) * .pi / 180 * c, R * (p.lat - lat0) * .pi / 180)
        }
        var a = 0.0, per = 0.0
        if xy.count >= 3 {
            for i in 0..<xy.count {
                let (x1, y1) = xy[i], (x2, y2) = xy[(i + 1) % xy.count]
                a += x1 * y2 - x2 * y1
                per += hypot(x2 - x1, y2 - y1)
            }
        } else if xy.count == 2 {
            per = hypot(xy[1].0 - xy[0].0, xy[1].1 - xy[0].1)
        }
        return (abs(a) / 2, per, GeoPoint(lat: lat0, lon: lon0))
    }

    static func distance(_ a: GeoPoint, _ b: GeoPoint) -> Double {
        CLLocation(latitude: a.lat, longitude: a.lon).distance(from: CLLocation(latitude: b.lat, longitude: b.lon))
    }

    /// Punto dentro de polígono (ray casting).
    static func contains(_ poly: [GeoPoint], _ p: GeoPoint) -> Bool {
        guard poly.count >= 3 else { return false }
        var inside = false
        var j = poly.count - 1
        for i in 0..<poly.count {
            let pi = poly[i], pj = poly[j]
            if (pi.lat > p.lat) != (pj.lat > p.lat),
               p.lon < (pj.lon - pi.lon) * (p.lat - pi.lat) / (pj.lat - pi.lat) + pi.lon {
                inside.toggle()
            }
            j = i
        }
        return inside
    }
}
