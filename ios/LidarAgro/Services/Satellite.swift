import Foundation
import UIKit

/// NDVI de Sentinel-2 L2A (10 m) por lote, con Copernicus Data Space Ecosystem (Sentinel Hub).
/// Cuenta gratuita: 10 000 unidades de procesamiento (PU) al mes; cada consulta de un lote gasta muy poco.
struct NDVIPoint: Identifiable {
    let date: Date
    let mean: Double
    let min: Double
    let max: Double
    let std: Double
    let validPct: Double
    var id: Date { date }
}

enum NDVIClass {
    static func label(_ v: Double) -> String {
        switch v {
        case ..<0.2: return "Suelo desnudo / sin vegetación"
        case ..<0.4: return "Vegetación escasa o estresada"
        case ..<0.6: return "Vegetación moderada"
        default: return "Vegetación densa y vigorosa"
        }
    }
}

enum SatelliteService {
    private static let tokenURL = URL(string: "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token")!
    private static let statsURL = URL(string: "https://sh.dataspace.copernicus.eu/api/v1/statistics")!
    private static let processURL = URL(string: "https://sh.dataspace.copernicus.eu/api/v1/process")!

    private static var cachedToken: (String, Date)?

    static func token() async throws -> String {
        if let c = cachedToken, c.1 > Date() { return c.0 }
        guard AppConfig.isCopernicusConfigured else {
            throw APIError(message: "Configura tu cuenta gratuita de Copernicus en Perfil → Conexiones.")
        }
        var req = URLRequest(url: tokenURL)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s }
        req.httpBody = Data("grant_type=client_credentials&client_id=\(enc(AppConfig.cdseClientID))&client_secret=\(enc(AppConfig.cdseClientSecret))".utf8)
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200,
              let d = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let t = d.str("access_token") else {
            throw APIError(message: "Copernicus rechazó las credenciales (revisa Client ID y secret).")
        }
        cachedToken = (t, Date().addingTimeInterval((d.dbl("expires_in") ?? 600) - 60))
        return t
    }

    /// Geometría GeoJSON (lon, lat) del lote en CRS84.
    private static func geometry(_ lot: Lot) throws -> [String: Any] {
        var ring = lot.boundary.map { [$0.lon, $0.lat] }
        guard ring.count >= 3 else { throw APIError(message: "Dibuja el límite del lote primero.") }
        ring.append(ring[0])
        return ["type": "Polygon", "coordinates": [ring]]
    }

    private static let crs = "http://www.opengis.net/def/crs/OGC/1.3/CRS84"

    /// Máscara de nubes con la capa de clasificación de escena (SCL) de Sentinel-2 L2A:
    /// excluye sombra de nube (3), nubes media/alta probabilidad (8, 9), cirros (10), nieve (11) y sin dato (0, 1).
    private static let statsScript = """
    //VERSION=3
    function setup() {
      return {
        input: [{ bands: ["B04", "B08", "SCL", "dataMask"] }],
        output: [
          { id: "ndvi", bands: 1, sampleType: "FLOAT32" },
          { id: "dataMask", bands: 1 }
        ]
      };
    }
    function evaluatePixel(s) {
      var bad = [0, 1, 3, 8, 9, 10, 11].indexOf(s.SCL) >= 0;
      var den = s.B08 + s.B04;
      var ndvi = den === 0 ? 0 : (s.B08 - s.B04) / den;
      return { ndvi: [ndvi], dataMask: [(s.dataMask === 1 && !bad) ? 1 : 0] };
    }
    """

    /// Serie temporal de NDVI (media, mín., máx.) por fecha de paso del satélite, solo fechas con ≥ 60 % de píxeles despejados.
    static func ndviSeries(for lot: Lot, days: Int = 365) async throws -> [NDVIPoint] {
        let to = Date(), from = to.addingTimeInterval(-Double(days) * 86400)
        let iso = ISO8601DateFormatter()
        let bounds: [String: Any] = ["geometry": try geometry(lot), "properties": ["crs": crs] as [String: Any]]
        let filter: [String: Any] = ["maxCloudCoverage": 80, "mosaickingOrder": "leastCC"]
        let dataItem: [String: Any] = ["type": "sentinel-2-l2a", "dataFilter": filter]
        let input: [String: Any] = ["bounds": bounds, "data": [dataItem]]
        let timeRange: [String: Any] = ["from": iso.string(from: from), "to": iso.string(from: to)]
        let aggregation: [String: Any] = [
            "timeRange": timeRange,
            "aggregationInterval": ["of": "P1D"] as [String: Any],
            "evalscript": statsScript,
            "resx": 0.0001, "resy": 0.0001,
        ]
        let body: [String: Any] = ["input": input, "aggregation": aggregation]
        ]
        var req = URLRequest(url: statsURL)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("Bearer \(try await token())", forHTTPHeaderField: "Authorization")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 90
        let (data, resp) = try await URLSession.shared.data(for: req)
        let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else {
            let msg = (root["error"] as? [String: Any])?.str("message") ?? "Error del servicio satelital"
            throw APIError(message: msg)
        }
        let dayFmt = ISO8601DateFormatter()
        var out: [NDVIPoint] = []
        for item in root["data"] as? [[String: Any]] ?? [] {
            guard let interval = item["interval"] as? [String: Any],
                  let date = interval.str("from").flatMap({ dayFmt.date(from: $0) }),
                  let outputs = item["outputs"] as? [String: Any],
                  let ndvi = outputs["ndvi"] as? [String: Any],
                  let bands = ndvi["bands"] as? [String: Any],
                  let b0 = bands["B0"] as? [String: Any],
                  let st = b0["stats"] as? [String: Any] else { continue }
            let n = st.dbl("sampleCount") ?? 0, nd = st.dbl("noDataCount") ?? 0
            guard n > 0, let mean = st.dbl("mean"), mean.isFinite else { continue }
            let valid = (n - nd) / n
            guard valid >= 0.6 else { continue }
            out.append(NDVIPoint(date: date, mean: mean, min: st.dbl("min") ?? mean, max: st.dbl("max") ?? mean,
                                 std: st.dbl("stDev") ?? 0, validPct: valid * 100))
        }
        return out.sorted { $0.date < $1.date }
    }

    /// Imagen NDVI coloreada del lote (mosaico con menos nubes de los últimos `days` días), PNG con fondo transparente.
    static func ndviImage(for lot: Lot, days: Int = 45) async throws -> UIImage {
        let script = """
        //VERSION=3
        function setup() { return { input: ["B04", "B08", "SCL", "dataMask"], output: { bands: 4 } }; }
        var ramp = [[-0.2, 0xA0522D], [0.1, 0xD2B48C], [0.25, 0xF4E04D], [0.4, 0xA6D96A], [0.6, 0x4CAF50], [0.8, 0x1B5E20]];
        var viz = new ColorRampVisualizer(ramp);
        function evaluatePixel(s) {
          var bad = [0, 1, 3, 8, 9, 10, 11].indexOf(s.SCL) >= 0;
          if (s.dataMask === 0) return [0, 0, 0, 0];
          if (bad) return [0.85, 0.85, 0.85, 1];
          var ndvi = (s.B08 - s.B04) / (s.B08 + s.B04);
          var c = viz.process(ndvi);
          return [c[0], c[1], c[2], 1];
        }
        """
        // Tamaño de imagen proporcional al lote (~10 m por píxel, entre 64 y 512 px)
        let lats = lot.boundary.map(\.lat), lons = lot.boundary.map(\.lon)
        let hM = ((lats.max() ?? 0) - (lats.min() ?? 0)) * 111_320
        let wM = ((lons.max() ?? 0) - (lons.min() ?? 0)) * 111_320 * cos(lot.centerLat * .pi / 180)
        let pxW = max(1, wM / 10), pxH = max(1, hM / 10)
        let factor = min(6, 512 / max(pxW, pxH))
        let w = Int(max(32, pxW * factor)), h = Int(max(32, pxH * factor))
        let to = Date(), from = to.addingTimeInterval(-Double(days) * 86400)
        let iso = ISO8601DateFormatter()
        let bounds: [String: Any] = ["geometry": try geometry(lot), "properties": ["crs": crs] as [String: Any]]
        let range: [String: Any] = ["from": iso.string(from: from), "to": iso.string(from: to)]
        let filter: [String: Any] = ["timeRange": range, "maxCloudCoverage": 60, "mosaickingOrder": "leastCC"]
        let dataItem: [String: Any] = ["type": "sentinel-2-l2a", "dataFilter": filter]
        let input: [String: Any] = ["bounds": bounds, "data": [dataItem]]
        let response: [String: Any] = ["identifier": "default", "format": ["type": "image/png"] as [String: Any]]
        let output: [String: Any] = ["width": w, "height": h, "responses": [response]]
        let body: [String: Any] = ["input": input, "output": output, "evalscript": script]
        var req = URLRequest(url: processURL)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("image/png", forHTTPHeaderField: "Accept")
        req.setValue("Bearer \(try await token())", forHTTPHeaderField: "Authorization")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 90
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200, let img = UIImage(data: data) else {
            throw APIError(message: "No hay imagen despejada reciente para este lote.")
        }
        return img
    }
}
