import SwiftUI
import SwiftData
import MapKit

// MARK: - Planificación de vuelo (LiDAR, fotogrametría y aspersión)

struct FlightPlannerView: View {
    let project: Project
    @Query private var lots: [Lot]
    @State private var lotID = ""
    @State private var areaHa = 3.7
    // LiDAR (Zenmuse L2: 240 000 pts/s retorno único; FOV horizontal 70°)
    @State private var altura = 50.0
    @State private var velocidad = 5.0
    @State private var traslape = 75.0
    @State private var fov = 70.0
    @State private var tasa = 240_000.0
    @State private var mallaCruzada = true
    // Fotogrametría (cámara RGB)
    @State private var sensorAnchoMm = 17.3
    @State private var focalMm = 12.3
    @State private var imagenAnchoPx = 5280.0
    @State private var imagenAltoPx = 3956.0
    @State private var frontal = 80.0
    @State private var lateral = 70.0
    // Aspersión
    @State private var dosis = 20.0
    @State private var anchoAplic = 7.0
    @State private var velAplic = 5.0
    @State private var tanque = 40.0
    @State private var eficiencia = 70.0

    init(project: Project) {
        self.project = project
        let pid = project.id
        _lots = Query(filter: #Predicate<Lot> { $0.projectID == pid && !$0.removed }, sort: \.name)
    }

    private var lot: Lot? { lots.first { $0.id.uuidString == lotID } }
    private var areaM2: Double { areaHa * 10_000 }
    private var franja: Double { 2 * altura * tan(fov / 2 * .pi / 180) }
    private var espaciado: Double { franja * (1 - traslape / 100) }
    private var densidad: Double { tasa / (velocidad * franja) / max(0.01, 1 - traslape / 100) * (mallaCruzada ? 2 : 1) }
    private var lineasLongitud: Double { areaM2 / max(espaciado, 0.1) * (mallaCruzada ? 2 : 1) }
    private var minutosLidar: Double { lineasLongitud / velocidad / 60 * 1.15 }
    private var gsdCm: Double { sensorAnchoMm * altura * 100 / (focalMm * imagenAnchoPx) }
    private var huellaW: Double { gsdCm / 100 * imagenAnchoPx }
    private var huellaH: Double { gsdCm / 100 * imagenAltoPx }
    private var fotos: Double { areaM2 / (huellaW * (1 - lateral / 100) * huellaH * (1 - frontal / 100)) }
    private var caudal: Double { dosis * anchoAplic * velAplic * 60 / 10_000 }
    private var haPorHora: Double { anchoAplic * velAplic * 3600 / 10_000 * eficiencia / 100 }

    var body: some View {
        Form {
            Section("Área") {
                Picker("Lote", selection: $lotID) {
                    Text("Área manual").tag("")
                    ForEach(lots) { Text($0.name).tag($0.id.uuidString) }
                }
                NumberRow("Área (ha)", value: $areaHa).disabled(lot != nil)
            }
            Section {
                NumberRow("Altura de vuelo (m)", value: $altura)
                NumberRow("Velocidad (m/s)", value: $velocidad)
                NumberRow("Traslape lateral (%)", value: $traslape)
                NumberRow("FOV horizontal (°)", value: $fov)
                NumberRow("Tasa de puntos (pts/s)", value: $tasa)
                Toggle("Malla cruzada", isOn: $mallaCruzada)
                LabeledContent("Ancho de franja", value: String(format: "%.1f m", franja))
                LabeledContent("Separación entre líneas", value: String(format: "%.1f m", espaciado))
                LabeledContent("Densidad estimada", value: String(format: "%.0f pts/m²", densidad))
                LabeledContent("Tiempo de vuelo aprox.", value: String(format: "%.0f min", minutosLidar))
            } header: { Text("LiDAR (Zenmuse L2)") } footer: {
                Text("Densidad teórica con retorno único = tasa / (velocidad × franja × (1 − traslape)). La real depende del modo de escaneo, los retornos y la vegetación. L2: 240 000 pts/s (retorno único), FOV horizontal 70°, rango mínimo 3 m (DJI).")
            }
            Section {
                NumberRow("Ancho del sensor (mm)", value: $sensorAnchoMm)
                NumberRow("Focal (mm)", value: $focalMm)
                NumberRow("Ancho de imagen (px)", value: $imagenAnchoPx)
                NumberRow("Alto de imagen (px)", value: $imagenAltoPx)
                NumberRow("Traslape frontal (%)", value: $frontal)
                NumberRow("Traslape lateral (%)", value: $lateral)
                LabeledContent("GSD", value: String(format: "%.2f cm/px", gsdCm))
                LabeledContent("Huella de cada foto", value: String(format: "%.0f × %.0f m", huellaW, huellaH))
                LabeledContent("Número de fotos aprox.", value: String(format: "%.0f", fotos * 1.1))
            } header: { Text("Fotogrametría") } footer: {
                Text("GSD = ancho del sensor × altura / (focal × ancho de imagen). Revisa los datos de tu cámara; los valores por defecto son de ejemplo.")
            }
            Section {
                NumberRow("Dosis (L/ha)", value: $dosis)
                NumberRow("Ancho de aplicación (m)", value: $anchoAplic)
                NumberRow("Velocidad (m/s)", value: $velAplic)
                NumberRow("Tanque (L)", value: $tanque)
                NumberRow("Eficiencia de campo (%)", value: $eficiencia)
                LabeledContent("Caudal requerido", value: String(format: "%.2f L/min", caudal))
                LabeledContent("Área por tanque", value: String(format: "%.2f ha", tanque / max(dosis, 0.01)))
                LabeledContent("Tanques para el área", value: String(format: "%.1f", areaHa * dosis / max(tanque, 0.01)))
                LabeledContent("Rendimiento", value: String(format: "%.1f ha/h", haPorHora))
                LabeledContent("Caldo total", value: String(format: "%.0f L", areaHa * dosis))
            } header: { Text("Aspersión con dron (tipo Agras)") } footer: {
                Text("Caudal = dosis × ancho × velocidad × 60 / 10 000. Ajusta siempre la dosis a la etiqueta del producto y calibra las boquillas.")
            }
            if let l = lot, l.boundary.count >= 3 {
                Section {
                    ExportButton(single: { GISExport.kmlMission(lot: l, spacing: espaciado, altitude: altura) }) {
                        Label("Exportar KML (límite + líneas) para DJI Pilot 2", systemImage: "square.and.arrow.up")
                    }
                } footer: {
                    Text("En DJI Pilot 2: Ruta → Importar KML/KMZ. Revisa siempre la ruta en el control antes de volar y cumple el reglamento de la Aerocivil.")
                }
            }
        }
        .navigationTitle("Planificación de vuelo")
        .onChange(of: lotID) { _, _ in if let l = lot { areaHa = (l.areaHa * 100).rounded() / 100 } }
    }
}

// MARK: - Exportación SIG (Shapefile, KML, GeoJSON)

enum GISExport {
    private static func tmp(_ name: String) -> URL { FileManager.default.temporaryDirectory.appendingPathComponent(name) }
    private static let wgs84PRJ = "GEOGCS[\"GCS_WGS_1984\",DATUM[\"D_WGS_1984\",SPHEROID[\"WGS_1984\",6378137.0,298.257223563]],PRIMEM[\"Greenwich\",0.0],UNIT[\"Degree\",0.0174532925199433]]"

    // ---- KML
    static func kmlMission(lot: Lot, spacing: Double, altitude: Double) -> URL {
        let ring = lot.boundary + [lot.boundary[0]]
        let coords = ring.map { String(format: "%.8f,%.8f,0", $0.lon, $0.lat) }.joined(separator: " ")
        var lines = ""
        for (i, seg) in lawnmower(lot.boundary, spacing: max(spacing, 1)).enumerated() {
            lines += "<Placemark><name>Línea \(i + 1)</name><LineString><altitudeMode>relativeToGround</altitudeMode><coordinates>" +
                String(format: "%.8f,%.8f,%.0f %.8f,%.8f,%.0f", seg.0.lon, seg.0.lat, altitude, seg.1.lon, seg.1.lat, altitude) +
                "</coordinates></LineString></Placemark>\n"
        }
        let kml = """
        <?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>\(lot.name)</name>
        <Placemark><name>\(lot.name)</name><Polygon><outerBoundaryIs><LinearRing><coordinates>\(coords)</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
        <Folder><name>Líneas de vuelo (referencia)</name>
        \(lines)</Folder></Document></kml>
        """
        let u = tmp("\(safe(lot.name))_vuelo.kml")
        try? kml.write(to: u, atomically: true, encoding: .utf8)
        return u
    }

    /// Líneas paralelas este–oeste recortadas al polígono (para visualizar la cobertura).
    static func lawnmower(_ poly: [GeoPoint], spacing: Double) -> [(GeoPoint, GeoPoint)] {
        guard poly.count >= 3 else { return [] }
        let lat0 = poly.map(\.lat).reduce(0, +) / Double(poly.count)
        let mPerLat = 111_320.0, mPerLon = 111_320.0 * cos(lat0 * .pi / 180)
        let minLat = poly.map(\.lat).min()!, maxLat = poly.map(\.lat).max()!
        var out: [(GeoPoint, GeoPoint)] = []
        var lat = minLat + spacing / 2 / mPerLat
        while lat < maxLat && out.count < 500 {
            var xs: [Double] = []
            for i in 0..<poly.count {
                let a = poly[i], b = poly[(i + 1) % poly.count]
                if (a.lat > lat) != (b.lat > lat) { xs.append(a.lon + (lat - a.lat) * (b.lon - a.lon) / (b.lat - a.lat)) }
            }
            xs.sort()
            var k = 0
            while k + 1 < xs.count { out.append((GeoPoint(lat: lat, lon: xs[k]), GeoPoint(lat: lat, lon: xs[k + 1]))); k += 2 }
            lat += spacing / mPerLat
        }
        _ = mPerLon
        return out
    }

    static func kml(lots: [Lot], trees: [TreeRecord], name: String) -> URL {
        var body = ""
        for l in lots where l.boundary.count >= 3 {
            let c = (l.boundary + [l.boundary[0]]).map { String(format: "%.8f,%.8f,0", $0.lon, $0.lat) }.joined(separator: " ")
            body += "<Placemark><name>\(xml(l.name))</name><description>\(xml(l.crop)) · \(String(format: "%.3f", l.areaHa)) ha</description><Polygon><outerBoundaryIs><LinearRing><coordinates>\(c)</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>\n"
        }
        for t in trees where t.latitude != 0 {
            body += "<Placemark><name>\(xml(t.code))</name><description>DAP \(String(format: "%.1f", t.dbhCm)) cm · H \(String(format: "%.1f", t.heightM)) m · CO2 \(String(format: "%.0f", t.co2Kg)) kg</description><Point><coordinates>\(String(format: "%.8f,%.8f,0", t.longitude, t.latitude))</coordinates></Point></Placemark>\n"
        }
        let u = tmp("\(safe(name)).kml")
        try? "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<kml xmlns=\"http://www.opengis.net/kml/2.2\"><Document><name>\(xml(name))</name>\n\(body)</Document></kml>".write(to: u, atomically: true, encoding: .utf8)
        return u
    }

    // ---- Shapefile (ESRI): .shp, .shx, .dbf, .prj en WGS84
    struct DBFField { let name: String; let type: Character; let length: Int; let decimals: Int }

    static func shapefilePoints(trees: [TreeRecord], name: String) -> [URL] {
        let pts = trees.filter { $0.latitude != 0 }
        let fields = [DBFField(name: "CODIGO", type: "C", length: 20, decimals: 0), DBFField(name: "VARIEDAD", type: "C", length: 20, decimals: 0),
                      DBFField(name: "DAP_CM", type: "N", length: 10, decimals: 1), DBFField(name: "ALTURA_M", type: "N", length: 10, decimals: 2),
                      DBFField(name: "COPA_M", type: "N", length: 10, decimals: 2), DBFField(name: "AGB_KG", type: "N", length: 12, decimals: 1),
                      DBFField(name: "CO2_KG", type: "N", length: 12, decimals: 1), DBFField(name: "FUENTE", type: "C", length: 15, decimals: 0)]
        let rows: [[String]] = pts.map { t in
            [t.code, t.variety, String(format: "%.1f", t.dbhCm), String(format: "%.2f", t.heightM), String(format: "%.2f", t.crownDiameterM),
             String(format: "%.1f", t.agbKg), String(format: "%.1f", t.co2Kg), t.source]
        }
        return writeShapefile(name: "\(safe(name))_arboles", shapeType: 1, geometries: pts.map { [[GeoPoint(lat: $0.latitude, lon: $0.longitude)]] },
                              fields: fields, rows: rows)
    }

    static func shapefileLots(lots: [Lot], name: String) -> [URL] {
        let ls = lots.filter { $0.boundary.count >= 3 }
        let fields = [DBFField(name: "NOMBRE", type: "C", length: 40, decimals: 0), DBFField(name: "CULTIVO", type: "C", length: 20, decimals: 0),
                      DBFField(name: "VARIEDAD", type: "C", length: 20, decimals: 0), DBFField(name: "AREA_HA", type: "N", length: 12, decimals: 4)]
        let rows = ls.map { [$0.name, $0.crop, $0.variety, String(format: "%.4f", $0.areaHa)] }
        // Anillo exterior en sentido horario (convención ESRI)
        let geoms: [[[GeoPoint]]] = ls.map { l in
            var r = l.boundary
            if signedArea(r) > 0 { r.reverse() }
            return [r + [r[0]]]
        }
        return writeShapefile(name: "\(safe(name))_lotes", shapeType: 5, geometries: geoms, fields: fields, rows: rows)
    }

    private static func signedArea(_ r: [GeoPoint]) -> Double {
        var a = 0.0
        for i in 0..<r.count { let p = r[i], q = r[(i + 1) % r.count]; a += p.lon * q.lat - q.lon * p.lat }
        return a / 2
    }

    /// shapeType 1 = punto, 5 = polígono. Cada geometría es una lista de partes (anillos).
    private static func writeShapefile(name: String, shapeType: Int32, geometries: [[[GeoPoint]]],
                                       fields: [DBFField], rows: [[String]]) -> [URL] {
        var shp = Data(), shx = Data()
        let all = geometries.flatMap { $0.flatMap { $0 } }
        let bbox: [Double] = [all.map(\.lon).min() ?? 0, all.map(\.lat).min() ?? 0, all.map(\.lon).max() ?? 0, all.map(\.lat).max() ?? 0]
        var records = Data()
        var offsets: [(Int32, Int32)] = []
        var offset: Int32 = 50   // en palabras de 16 bits (cabecera = 100 bytes)
        for (i, parts) in geometries.enumerated() {
            var content = Data()
            content.appendLE(shapeType)
            if shapeType == 1 {
                let p = parts[0][0]
                content.appendLE(p.lon); content.appendLE(p.lat)
            } else {
                let pts = parts.flatMap { $0 }
                content.appendLE(pts.map(\.lon).min()!); content.appendLE(pts.map(\.lat).min()!)
                content.appendLE(pts.map(\.lon).max()!); content.appendLE(pts.map(\.lat).max()!)
                content.appendLE(Int32(parts.count)); content.appendLE(Int32(pts.count))
                var start: Int32 = 0
                for part in parts { content.appendLE(start); start += Int32(part.count) }
                for p in pts { content.appendLE(p.lon); content.appendLE(p.lat) }
            }
            let lenWords = Int32(content.count / 2)
            records.appendBE(Int32(i + 1)); records.appendBE(lenWords); records.append(content)
            offsets.append((offset, lenWords))
            offset += 4 + lenWords
        }
        func header(_ fileLenWords: Int32) -> Data {
            var h = Data()
            h.appendBE(Int32(9994)); for _ in 0..<5 { h.appendBE(Int32(0)) }
            h.appendBE(fileLenWords); h.appendLE(Int32(1000)); h.appendLE(shapeType)
            for v in bbox { h.appendLE(v) }
            for _ in 0..<4 { h.appendLE(Double(0)) }
            return h
        }
        shp.append(header(Int32((100 + records.count) / 2))); shp.append(records)
        shx.append(header(Int32((100 + 8 * offsets.count) / 2)))
        for o in offsets { shx.appendBE(o.0); shx.appendBE(o.1) }

        // DBF (dBase III)
        var dbf = Data()
        let recLen = 1 + fields.reduce(0) { $0 + $1.length }
        let cal = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: Date())
        dbf.append(0x03); dbf.append(UInt8((cal.year ?? 2026) - 1900)); dbf.append(UInt8(cal.month ?? 1)); dbf.append(UInt8(cal.day ?? 1))
        dbf.appendLE(Int32(rows.count)); dbf.appendLE(Int16(32 + 32 * fields.count + 1)); dbf.appendLE(Int16(recLen))
        dbf.append(Data(count: 20))
        for f in fields {
            var nameBytes = Array(f.name.utf8.prefix(10)); nameBytes += Array(repeating: 0, count: 11 - nameBytes.count)
            dbf.append(contentsOf: nameBytes); dbf.append(UInt8(f.type.asciiValue ?? 67)); dbf.append(Data(count: 4))
            dbf.append(UInt8(f.length)); dbf.append(UInt8(f.decimals)); dbf.append(Data(count: 14))
        }
        dbf.append(0x0D)
        for r in rows {
            dbf.append(0x20)
            for (f, v) in zip(fields, r) {
                let ascii = v.folding(options: .diacriticInsensitive, locale: Locale(identifier: "es"))
                var b = Array(ascii.utf8.prefix(f.length))
                let pad = Array(repeating: UInt8(0x20), count: f.length - b.count)
                b = f.type == "N" ? pad + b : b + pad
                dbf.append(contentsOf: b)
            }
        }
        dbf.append(0x1A)

        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("shp_\(name)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let out = [("shp", shp), ("shx", shx), ("dbf", dbf), ("prj", Data(wgs84PRJ.utf8)), ("cpg", Data("UTF-8".utf8))].map { ext, d -> URL in
            let u = dir.appendingPathComponent("\(name).\(ext)")
            try? d.write(to: u)
            return u
        }
        return out
    }

    static func safe(_ s: String) -> String { s.replacingOccurrences(of: " ", with: "_").filter { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" } }
    private static func xml(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }
}

extension Data {
    mutating func appendLE<T: FixedWidthInteger>(_ v: T) { var x = v.littleEndian; Swift.withUnsafeBytes(of: &x) { append(contentsOf: $0) } }
    mutating func appendBE<T: FixedWidthInteger>(_ v: T) { var x = v.bigEndian; Swift.withUnsafeBytes(of: &x) { append(contentsOf: $0) } }
    mutating func appendLE(_ v: Double) { var x = v.bitPattern.littleEndian; Swift.withUnsafeBytes(of: &x) { append(contentsOf: $0) } }
}

// MARK: - Herramienta de medición en el mapa (distancia y área)

struct MeasureMapView: View {
    @State private var points: [GeoPoint] = []
    @State private var position: MapCameraPosition = .userLocation(fallback: .automatic)

    private var distance: Double {
        guard points.count > 1 else { return 0 }
        return zip(points, points.dropFirst()).reduce(0) { $0 + GeoMath.distance($1.0, $1.1) }
    }
    private var area: Double { points.count >= 3 ? GeoMath.measure(points).areaM2 : 0 }

    var body: some View {
        VStack(spacing: 0) {
            MapReader { proxy in
                Map(position: $position) {
                    UserAnnotation()
                    if points.count >= 3 {
                        MapPolygon(coordinates: points.map(\.coordinate)).foregroundStyle(.yellow.opacity(0.25)).stroke(.yellow, lineWidth: 2)
                    } else if points.count == 2 {
                        MapPolyline(coordinates: points.map(\.coordinate)).stroke(.yellow, lineWidth: 3)
                    }
                    ForEach(Array(points.enumerated()), id: \.offset) { item in
                        Annotation("", coordinate: item.element.coordinate) { Circle().fill(.yellow).frame(width: 9, height: 9) }
                    }
                }
                .mapStyle(.hybrid(elevation: .flat))
                .onTapGesture { pt in
                    if let c = proxy.convert(pt, from: .local) { points.append(GeoPoint(lat: c.latitude, lon: c.longitude)) }
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(String(format: "Distancia: %.1f m", distance)).font(.headline)
                if area > 0 { Text(String(format: "Área: %.1f m² (%.4f ha) · perímetro %.1f m", area, area / 10_000, GeoMath.measure(points).perimeterM)) }
                HStack {
                    Button("Deshacer") { if !points.isEmpty { points.removeLast() } }
                    Spacer()
                    Button("Borrar", role: .destructive) { points.removeAll() }
                }
            }
            .padding()
        }
        .navigationTitle("Medir en el mapa")
    }
}
