import Foundation
import SwiftData

// MARK: - Utilidades de serialización

enum ISO {
    static let formatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    static func string(_ d: Date) -> String { formatter.string(from: d) }
    static func date(_ any: Any?) -> Date? {
        guard let s = any as? String else { return nil }
        return formatter.date(from: s)
    }
}

extension Dictionary where Key == String, Value == Any {
    func dbl(_ k: String) -> Double? { (self[k] as? NSNumber)?.doubleValue }
    func str(_ k: String) -> String? { self[k] as? String }
    func bool(_ k: String) -> Bool? { (self[k] as? NSNumber)?.boolValue }
    func int(_ k: String) -> Int? { (self[k] as? NSNumber)?.intValue }
    func uuid(_ k: String) -> UUID? { (self[k] as? String).flatMap(UUID.init(uuidString:)) }
}

/// Todo registro que se sincroniza con el servidor del PC.
protocol SyncableRecord: AnyObject {
    static var kind: String { get }
    var id: UUID { get }
    var projectID: UUID { get }
    var createdAt: Date { get }
    var updatedAt: Date { get set }
    var synced: Bool { get set }
    var removed: Bool { get set }
    func fields() -> [String: Any]
    func apply(_ d: [String: Any])
}

extension SyncableRecord {
    func payload() -> [String: Any] {
        var d = fields()
        d["id"] = id.uuidString
        d["kind"] = Self.kind
        d["projectID"] = projectID.uuidString
        d["createdAt"] = ISO.string(createdAt)
        d["updatedAt"] = ISO.string(updatedAt)
        d["removed"] = removed
        return d
    }
    func touch() {
        updatedAt = Date()
        synced = false
    }
}

// MARK: - Proyecto

@Model
final class Project: SyncableRecord {
    static var kind: String { "project" }
    @Attribute(.unique) var id: UUID
    var name: String
    var location: String
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool
    var projectID: UUID { id }

    init(id: UUID = UUID(), name: String = "", location: String = "", notes: String = "") {
        self.id = id
        self.name = name
        self.location = location
        self.notes = notes
        self.createdAt = Date()
        self.updatedAt = Date()
        self.synced = false
        self.removed = false
    }

    func fields() -> [String: Any] { ["name": name, "location": location, "notes": notes] }
    func apply(_ d: [String: Any]) {
        name = d.str("name") ?? name
        location = d.str("location") ?? location
        notes = d.str("notes") ?? notes
    }
}

// MARK: - Árbol (DAP, altura, biomasa, CO₂)

@Model
final class TreeRecord: SyncableRecord {
    static var kind: String { "tree" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var lotID: String = ""
    var treeNumber: Int = 0
    var variety: String = ""
    var inSample: Bool = false
    var repeatSelected: Bool = false      // elegido para la repetición del 2.º operador (20 %)
    var quadrant: String = ""
    var source: String = "campo"          // campo / iPhone LiDAR / UAV-LiDAR
    var heightClinoM: Double = 0
    var crownAxisMajorM: Double = 0
    var crownAxisMinorM: Double = 0
    var stemsJSON: String = "[]"          // diámetros de cada fuste (cm) en árboles bifurcados
    var rep2HeightM: Double = 0
    var rep2DbhCm: Double = 0
    var rep2CrownM: Double = 0
    var branchDiamCm: Double = 0     // μDPB para Kuyah et al. (2024)
    var dbhSigmaCm: Double = 0       // incertidumbre del DAP (1σ)
    var co2LoKg: Double = 0
    var co2HiKg: Double = 0
    var crownBaseM: Double = 0       // altura de la base de la copa
    var code: String
    var species: String
    var latitude: Double
    var longitude: Double
    var dbhCm: Double
    var dbhTapeCm: Double          // referencia con cinta (0 = no medido)
    var measureHeightM: Double     // altura a la que se midió el diámetro
    var heightM: Double
    var crownDiameterM: Double
    var woodDensity: Double        // g/cm³
    var rootShoot: Double
    var carbonFraction: Double
    var equation: String           // "chave2014" | "dao2021" | "kuyah2024" | "potencia"
    var coefA: Double
    var coefB: Double
    var agbKg: Double
    var co2Kg: Double
    var fitRmseMm: Double
    var arcCoverage: Double
    var pointCount: Int
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id
        self.projectID = projectID
        code = ""; species = "Mangifera indica"
        latitude = 0; longitude = 0
        dbhCm = 0; dbhTapeCm = 0; measureHeightM = 1.3; heightM = 0; crownDiameterM = 0
        woodDensity = 0.55; rootShoot = 0.334; carbonFraction = 0.47
        equation = "chave2014"; coefA = 0.1; coefB = 2.4
        agbKg = 0; co2Kg = 0; fitRmseMm = 0; arcCoverage = 0; pointCount = 0
        notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    var stems: [Double] {
        get { (try? JSONDecoder().decode([Double].self, from: Data(stemsJSON.utf8))) ?? [] }
        set { stemsJSON = (try? String(data: JSONEncoder().encode(newValue), encoding: .utf8)) ?? "[]" }
    }
    /// Diámetro equivalente para árboles bifurcados: √Σd²
    static func equivalentDBH(_ stems: [Double]) -> Double { sqrt(stems.filter { $0 > 0 }.reduce(0) { $0 + $1 * $1 }) }
    /// Diámetro de copa de campo: media geométrica de los ejes mayor y menor
    var fieldCrownM: Double { crownAxisMajorM > 0 && crownAxisMinorM > 0 ? sqrt(crownAxisMajorM * crownAxisMinorM) : crownDiameterM }

    func recompute() {
        let H = heightM > 0 ? heightM : heightClinoM
        agbKg = Allometry.agb(equation: equation, dbhCm: dbhCm, heightM: H,
                              rho: woodDensity, a: coefA, b: coefB, branchCm: branchDiamCm)
        co2Kg = Allometry.co2(agbKg: agbKg, rootShoot: rootShoot, carbonFraction: carbonFraction)
        // IC95 % con el mismo Monte Carlo de la web (σ del DAP: LiDAR 1,4 cm o la del ajuste; cinta 0,3 cm + 1 %)
        let sD = dbhSigmaCm > 0 ? dbhSigmaCm : (fitRmseMm > 0 ? 1.4 : 0.3 + 0.01 * dbhCm)
        let sH = heightM > 0 ? 0.05 * H + 0.15 : 0.08 * H + 0.2
        if let c = SharedJS.shared.carbon(eq: equation, D: dbhCm, sD: sD, H: H, sH: sH, rho: woodDensity, Dbranch: branchDiamCm,
                                          a: coefA, b: coefB, R: rootShoot, CF: carbonFraction) {
            co2LoKg = c.lo95; co2HiKg = c.hi95
        }
    }

    func fields() -> [String: Any] {
        ["treeNumber": treeNumber, "variety": variety, "inSample": inSample, "repeatSelected": repeatSelected, "quadrant": quadrant, "source": source,
         "heightClinoM": heightClinoM, "crownAxisMajorM": crownAxisMajorM, "crownAxisMinorM": crownAxisMinorM,
         "stemsJSON": stemsJSON, "rep2HeightM": rep2HeightM, "rep2DbhCm": rep2DbhCm, "rep2CrownM": rep2CrownM, "lotID": lotID, "code": code, "species": species, "latitude": latitude, "longitude": longitude,
         "dbhCm": dbhCm, "dbhTapeCm": dbhTapeCm, "measureHeightM": measureHeightM,
         "heightM": heightM, "crownDiameterM": crownDiameterM, "woodDensity": woodDensity,
         "rootShoot": rootShoot, "carbonFraction": carbonFraction, "equation": equation,
         "coefA": coefA, "coefB": coefB, "agbKg": agbKg, "co2Kg": co2Kg,
         "fitRmseMm": fitRmseMm, "arcCoverage": arcCoverage, "pointCount": pointCount, "notes": notes,
         "branchDiamCm": branchDiamCm, "dbhSigmaCm": dbhSigmaCm, "co2LoKg": co2LoKg, "co2HiKg": co2HiKg, "crownBaseM": crownBaseM]
    }
    func apply(_ d: [String: Any]) {
        lotID = d.str("lotID") ?? lotID
        treeNumber = d.int("treeNumber") ?? treeNumber; variety = d.str("variety") ?? variety
        inSample = d.bool("inSample") ?? inSample; repeatSelected = d.bool("repeatSelected") ?? repeatSelected; quadrant = d.str("quadrant") ?? quadrant; source = d.str("source") ?? source
        heightClinoM = d.dbl("heightClinoM") ?? heightClinoM
        crownAxisMajorM = d.dbl("crownAxisMajorM") ?? crownAxisMajorM; crownAxisMinorM = d.dbl("crownAxisMinorM") ?? crownAxisMinorM
        stemsJSON = d.str("stemsJSON") ?? stemsJSON
        rep2HeightM = d.dbl("rep2HeightM") ?? rep2HeightM; rep2DbhCm = d.dbl("rep2DbhCm") ?? rep2DbhCm; rep2CrownM = d.dbl("rep2CrownM") ?? rep2CrownM
        code = d.str("code") ?? code; species = d.str("species") ?? species
        latitude = d.dbl("latitude") ?? latitude; longitude = d.dbl("longitude") ?? longitude
        dbhCm = d.dbl("dbhCm") ?? dbhCm; dbhTapeCm = d.dbl("dbhTapeCm") ?? dbhTapeCm
        measureHeightM = d.dbl("measureHeightM") ?? measureHeightM
        heightM = d.dbl("heightM") ?? heightM; crownDiameterM = d.dbl("crownDiameterM") ?? crownDiameterM
        woodDensity = d.dbl("woodDensity") ?? woodDensity; rootShoot = d.dbl("rootShoot") ?? rootShoot
        carbonFraction = d.dbl("carbonFraction") ?? carbonFraction
        equation = d.str("equation") ?? equation; coefA = d.dbl("coefA") ?? coefA; coefB = d.dbl("coefB") ?? coefB
        agbKg = d.dbl("agbKg") ?? agbKg; co2Kg = d.dbl("co2Kg") ?? co2Kg
        fitRmseMm = d.dbl("fitRmseMm") ?? fitRmseMm; arcCoverage = d.dbl("arcCoverage") ?? arcCoverage
        pointCount = d.int("pointCount") ?? pointCount; notes = d.str("notes") ?? notes
        branchDiamCm = d.dbl("branchDiamCm") ?? branchDiamCm; dbhSigmaCm = d.dbl("dbhSigmaCm") ?? dbhSigmaCm
        co2LoKg = d.dbl("co2LoKg") ?? co2LoKg; co2HiKg = d.dbl("co2HiKg") ?? co2HiKg; crownBaseM = d.dbl("crownBaseM") ?? crownBaseM
    }
}

// MARK: - Acopio (volumen)

@Model
final class StockpileRecord: SyncableRecord {
    static var kind: String { "stockpile" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var name: String
    var material: String
    var volumeM3: Double
    var radiusM: Double
    var maxHeightM: Double
    var coveragePct: Double
    var bulkDensity: Double   // t/m³
    var massT: Double
    var latitude: Double
    var longitude: Double
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        name = ""; material = "Arena"; volumeM3 = 0; radiusM = 1; maxHeightM = 0; coveragePct = 0
        bulkDensity = 1.5; massT = 0; latitude = 0; longitude = 0; notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    func fields() -> [String: Any] {
        ["name": name, "material": material, "volumeM3": volumeM3, "radiusM": radiusM,
         "maxHeightM": maxHeightM, "coveragePct": coveragePct, "bulkDensity": bulkDensity,
         "massT": massT, "latitude": latitude, "longitude": longitude, "notes": notes]
    }
    func apply(_ d: [String: Any]) {
        name = d.str("name") ?? name; material = d.str("material") ?? material
        volumeM3 = d.dbl("volumeM3") ?? volumeM3; radiusM = d.dbl("radiusM") ?? radiusM
        maxHeightM = d.dbl("maxHeightM") ?? maxHeightM; coveragePct = d.dbl("coveragePct") ?? coveragePct
        bulkDensity = d.dbl("bulkDensity") ?? bulkDensity; massT = d.dbl("massT") ?? massT
        latitude = d.dbl("latitude") ?? latitude; longitude = d.dbl("longitude") ?? longitude
        notes = d.str("notes") ?? notes
    }
}

// MARK: - Sección transversal (surco / canal)

@Model
final class SectionRecord: SyncableRecord {
    static var kind: String { "section" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var lotID: String = ""
    var name: String
    var sectionType: String
    var topWidthM: Double
    var depthM: Double
    var waterDepthM: Double
    var areaM2: Double
    var wettedPerimeterM: Double
    var hydraulicRadiusM: Double
    var slope: Double
    var manningN: Double
    var flowLs: Double
    var velocityMs: Double
    var profileJSON: String
    var latitude: Double
    var longitude: Double
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        name = ""; sectionType = "Surco"; topWidthM = 0; depthM = 0; waterDepthM = 0; areaM2 = 0
        wettedPerimeterM = 0; hydraulicRadiusM = 0; slope = 0.002; manningN = 0.04
        flowLs = 0; velocityMs = 0; profileJSON = "[]"; latitude = 0; longitude = 0; notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    func fields() -> [String: Any] {
        ["lotID": lotID, "name": name, "sectionType": sectionType, "topWidthM": topWidthM, "depthM": depthM,
         "waterDepthM": waterDepthM, "areaM2": areaM2, "wettedPerimeterM": wettedPerimeterM,
         "hydraulicRadiusM": hydraulicRadiusM, "slope": slope, "manningN": manningN,
         "flowLs": flowLs, "velocityMs": velocityMs, "profileJSON": profileJSON,
         "latitude": latitude, "longitude": longitude, "notes": notes]
    }
    func apply(_ d: [String: Any]) {
        lotID = d.str("lotID") ?? lotID
        name = d.str("name") ?? name; sectionType = d.str("sectionType") ?? sectionType
        topWidthM = d.dbl("topWidthM") ?? topWidthM; depthM = d.dbl("depthM") ?? depthM
        waterDepthM = d.dbl("waterDepthM") ?? waterDepthM; areaM2 = d.dbl("areaM2") ?? areaM2
        wettedPerimeterM = d.dbl("wettedPerimeterM") ?? wettedPerimeterM
        hydraulicRadiusM = d.dbl("hydraulicRadiusM") ?? hydraulicRadiusM
        slope = d.dbl("slope") ?? slope; manningN = d.dbl("manningN") ?? manningN
        flowLs = d.dbl("flowLs") ?? flowLs; velocityMs = d.dbl("velocityMs") ?? velocityMs
        profileJSON = d.str("profileJSON") ?? profileJSON
        latitude = d.dbl("latitude") ?? latitude; longitude = d.dbl("longitude") ?? longitude
        notes = d.str("notes") ?? notes
    }
}

// MARK: - Observación de cultivo (salud vegetal)

@Model
final class CropObservation: SyncableRecord {
    static var kind: String { "crop" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var lotID: String = ""
    var aiLabel: String = ""
    var aiConfidence: Double = 0
    var diagnosisConfirmed: Bool = false
    var crop: String
    var variety: String
    var lot: String
    var stage: String
    var canopyCoverPct: Double
    var exg: Double
    var vari: Double
    var gli: Double
    var greenIndexClass: String
    var cropHeightM: Double
    var problemType: String       // Ninguno / Plaga / Enfermedad / Deficiencia / Estrés hídrico / Maleza
    var problemName: String
    var incidencePct: Double
    var severity: Int             // escala 0–5
    var photoFile: String
    var latitude: Double
    var longitude: Double
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        crop = "Café"; variety = ""; lot = ""; stage = ""
        canopyCoverPct = 0; exg = 0; vari = 0; gli = 0; greenIndexClass = ""; cropHeightM = 0
        problemType = "Ninguno"; problemName = ""; incidencePct = 0; severity = 0; photoFile = ""
        latitude = 0; longitude = 0; notes = ""
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    func fields() -> [String: Any] {
        ["aiLabel": aiLabel, "aiConfidence": aiConfidence, "diagnosisConfirmed": diagnosisConfirmed, "lotID": lotID, "crop": crop, "variety": variety, "lot": lot, "stage": stage,
         "canopyCoverPct": canopyCoverPct, "exg": exg, "vari": vari, "gli": gli,
         "greenIndexClass": greenIndexClass, "cropHeightM": cropHeightM,
         "problemType": problemType, "problemName": problemName, "incidencePct": incidencePct,
         "severity": severity, "photoFile": photoFile, "latitude": latitude,
         "longitude": longitude, "notes": notes]
    }
    func apply(_ d: [String: Any]) {
        lotID = d.str("lotID") ?? lotID
        aiLabel = d.str("aiLabel") ?? aiLabel; aiConfidence = d.dbl("aiConfidence") ?? aiConfidence
        diagnosisConfirmed = d.bool("diagnosisConfirmed") ?? diagnosisConfirmed
        crop = d.str("crop") ?? crop; variety = d.str("variety") ?? variety
        lot = d.str("lot") ?? lot; stage = d.str("stage") ?? stage
        canopyCoverPct = d.dbl("canopyCoverPct") ?? canopyCoverPct
        exg = d.dbl("exg") ?? exg; vari = d.dbl("vari") ?? vari; gli = d.dbl("gli") ?? gli
        greenIndexClass = d.str("greenIndexClass") ?? greenIndexClass
        cropHeightM = d.dbl("cropHeightM") ?? cropHeightM
        problemType = d.str("problemType") ?? problemType; problemName = d.str("problemName") ?? problemName
        incidencePct = d.dbl("incidencePct") ?? incidencePct; severity = d.int("severity") ?? severity
        photoFile = d.str("photoFile") ?? photoFile
        latitude = d.dbl("latitude") ?? latitude; longitude = d.dbl("longitude") ?? longitude
        notes = d.str("notes") ?? notes
    }
}

// MARK: - Escaneo 3D / archivo de nube de puntos

@Model
final class ScanRecord: SyncableRecord {
    static var kind: String { "scan" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var name: String
    var scanKind: String     // malla / árbol / acopio / sección / foto
    var fileName: String
    var pointCount: Int
    var faceCount: Int
    var uploaded: Bool
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        name = ""; scanKind = "malla"; fileName = ""; pointCount = 0; faceCount = 0; uploaded = false
        createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    var fileURL: URL { FileStore.url(for: fileName) }

    func fields() -> [String: Any] {
        ["name": name, "scanKind": scanKind, "fileName": fileName,
         "pointCount": pointCount, "faceCount": faceCount]
    }
    func apply(_ d: [String: Any]) {
        name = d.str("name") ?? name; scanKind = d.str("scanKind") ?? scanKind
        fileName = d.str("fileName") ?? fileName
        pointCount = d.int("pointCount") ?? pointCount; faceCount = d.int("faceCount") ?? faceCount
    }
}

// MARK: - Archivos locales

enum FileStore {
    static var folder: URL {
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("archivos", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
    static func url(for name: String) -> URL { folder.appendingPathComponent(name) }
    static func exists(_ name: String) -> Bool {
        !name.isEmpty && FileManager.default.fileExists(atPath: url(for: name).path)
    }
}

// MARK: - Puntos de control (GCP) y de validación

@Model
final class ControlPoint: SyncableRecord {
    static var kind: String { "gcp" }
    @Attribute(.unique) var id: UUID
    var projectID: UUID
    var code: String
    var type: String            // control / validación / base
    var latitude: Double
    var longitude: Double
    var x: Double
    var y: Double
    var z: Double
    var epsg: Int
    var photoFile: String
    var notes: String
    var createdAt: Date
    var updatedAt: Date
    var synced: Bool
    var removed: Bool

    init(projectID: UUID, id: UUID = UUID()) {
        self.id = id; self.projectID = projectID
        code = ""; type = "control"; latitude = 0; longitude = 0; x = 0; y = 0; z = 0; epsg = 9377
        photoFile = ""; notes = ""; createdAt = Date(); updatedAt = Date(); synced = false; removed = false
    }

    func fields() -> [String: Any] {
        ["code": code, "type": type, "latitude": latitude, "longitude": longitude, "x": x, "y": y, "z": z,
         "epsg": epsg, "photoFile": photoFile, "notes": notes]
    }
    func apply(_ d: [String: Any]) {
        code = d.str("code") ?? code; type = d.str("type") ?? type
        latitude = d.dbl("latitude") ?? latitude; longitude = d.dbl("longitude") ?? longitude
        x = d.dbl("x") ?? x; y = d.dbl("y") ?? y; z = d.dbl("z") ?? z; epsg = d.int("epsg") ?? epsg
        photoFile = d.str("photoFile") ?? photoFile; notes = d.str("notes") ?? notes
    }
}

let allModelTypes: [any PersistentModel.Type] = [
    Project.self, TreeRecord.self, StockpileRecord.self, SectionRecord.self,
    CropObservation.self, ScanRecord.self, Lot.self, FieldActivity.self, SoilSample.self, ControlPoint.self,
]
