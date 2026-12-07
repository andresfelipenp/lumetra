import SwiftUI
import SwiftData
import UniformTypeIdentifiers

// MARK: - Consejos (reglas de la app + consejos importados del análisis en R)

/// Pantalla a la que lleva cada consejo.
enum AdviceTarget: Hashable { case protocolo, importar, vuelo, lotes, sanidad }

struct Advice: Identifiable, Hashable {
    let priority: Int          // 0 crítico, 1 importante, 2 sugerencia
    let topic: String
    let message: String
    var target: AdviceTarget? = nil
    var id: String { "\(priority)|\(topic)|\(message)" }   // estable entre renders

    static let labels = ["Crítico", "Importante", "Sugerencia"]
    var color: Color { [Color.red, Color.orange, Color.blue][min(priority, 2)] }
    var icon: String { ["exclamationmark.octagon.fill", "exclamationmark.triangle.fill", "lightbulb.fill"][min(priority, 2)] }

    /// "crítico", "importante", "sugerencia" (con o sin tilde, mayúsculas indiferentes)
    static func priority(from s: String) -> Int {
        let t = s.lowercased().folding(options: .diacriticInsensitive, locale: nil).trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("crit") { return 0 }
        if t.hasPrefix("imp") { return 1 }
        return 2
    }
}

/// Estado de respaldo que entra al motor de reglas (se calcula fuera del body).
struct BackupState { var localMode = false; var pending = 0; var lastSync: Date? = nil }

enum Advisor {
    static let marcoDefecto = 9.0

    /// n = N·Z²·p·q / [e²(N−1) + Z²·p·q], redondeado a la decena como en «Muestreo».
    static func sampleSize(_ N: Int, z: Double = 1.645, e: Double = 0.10, p: Double = 0.5) -> Int {
        guard N > 0 else { return 0 }
        let zpq = z * z * p * (1 - p)
        let n = Double(N) * zpq / (e * e * Double(N - 1) + zpq)
        return min(N, Int((n / 10).rounded(.up) * 10))
    }

    static func codes(_ t: [TreeRecord], max: Int = 8) -> String {
        let c = t.map { $0.code.isEmpty ? "#\($0.treeNumber)" : $0.code }
        return c.prefix(max).joined(separator: ", ") + (c.count > max ? " y \(c.count - max) más" : "")
    }

    /// Ancho × alto (m) del rectángulo que encierra los puntos.
    static func extentM(_ pts: [(Double, Double)]) -> (Double, Double) {
        let lats = pts.map { $0.0 }, lons = pts.map { $0.1 }
        guard let la = lats.min(), let lA = lats.max(), let lo = lons.min(), let lO = lons.max() else { return (0, 0) }
        let k = 111_320.0
        return ((lO - lo) * k * cos((la + lA) / 2 * .pi / 180), (lA - la) * k)
    }

    static func evaluate(trees: [TreeRecord], gcps: [ControlPoint], crops: [CropObservation], lots: [Lot],
                         backup: BackupState, sampleTarget: Int, imported: [Advice], now: Date = Date()) -> [Advice] {
        var a: [Advice] = []
        // Solo árboles del protocolo de campo (inventario numerado); los de «Medir árbol» y los importados no cuentan.
        let field = trees.filter { $0.source == "campo" && $0.treeNumber > 0 }
        let lidar = trees.filter { $0.source == "UAV-LiDAR" }
        let protocolActive = !field.isEmpty || !gcps.isEmpty
        func h(_ t: TreeRecord) -> Double { t.heightClinoM > 0 ? t.heightClinoM : t.heightM }

        // 1 · Inventario
        if !field.isEmpty {
            let dup = Dictionary(grouping: field.filter { !$0.code.isEmpty }, by: \.code).filter { $0.value.count > 1 }.keys.sorted()
            if !dup.isEmpty {
                a.append(Advice(priority: 0, topic: "Inventario", message: "Códigos repetidos: \(dup.joined(separator: ", ")). El análisis empareja por código; corrígelos antes de exportar.", target: .protocolo))
            }
            let noGPS = field.filter { $0.latitude == 0 }
            if !noGPS.isEmpty {
                a.append(Advice(priority: 1, topic: "Inventario", message: "\(noGPS.count) árboles sin coordenadas (\(codes(noGPS))): no se exportan ni se pueden emparejar con la nube LiDAR.", target: .protocolo))
            }
        }

        // 2 · Muestreo
        let sample = field.filter(\.inSample)
        if field.count >= 10 {
            let target = sampleTarget > 0 ? min(sampleTarget, field.count) : sampleSize(field.count)
            if sample.isEmpty {
                a.append(Advice(priority: 1, topic: "Muestreo", message: "Hay \(field.count) árboles inventariados y ninguno en la muestra. Con Z = 1,645 (90 %) y e = 10 % corresponden \(target). Usa «Protocolo de campo → Muestreo».", target: .protocolo))
            } else if sample.count < target {
                a.append(Advice(priority: 1, topic: "Muestreo", message: "La muestra tiene \(sample.count) de \(target) árboles requeridos.", target: .protocolo))
            }
            if !sample.isEmpty {
                let invQ = Set(field.map(\.quadrant).filter { !$0.isEmpty })
                let missQ = invQ.subtracting(sample.map(\.quadrant)).sorted()
                if !missQ.isEmpty {
                    a.append(Advice(priority: 2, topic: "Muestreo", message: "Cuadrantes sin árboles en la muestra: \(missQ.joined(separator: ", ")). Estratifica para no sesgar el modelo DAP–copa.", target: .protocolo))
                }
            }
        }

        // 3 · Mediciones
        let measured = sample.filter { $0.dbhCm > 0 }
        let pendingM = sample.filter { $0.dbhCm <= 0 }
        if !pendingM.isEmpty {
            a.append(Advice(priority: 2, topic: "Mediciones", message: "Faltan \(pendingM.count) árboles de la muestra por medir: \(codes(pendingM)).", target: .protocolo))
        }
        let incomplete = measured.filter { h($0) <= 0 || $0.fieldCrownM <= 0 }
        if !incomplete.isEmpty {
            a.append(Advice(priority: 1, topic: "Mediciones", message: "Árboles con DAP pero sin altura o sin copa: \(codes(incomplete)). Sin copa no entran al modelo DAP–copa y sin altura no validan la altura LiDAR.", target: .protocolo))
        }
        let odd = measured.filter { t in
            t.dbhCm < 2 || t.dbhCm > 150 || (h(t) > 0 && (h(t) < 1 || h(t) > 30)) || t.fieldCrownM > 25
        }
        if !odd.isEmpty {
            a.append(Advice(priority: 1, topic: "Mediciones", message: "Valores fuera de rango en \(codes(odd)) (DAP fuera de 2–150 cm, altura fuera de 1–30 m o copa > 25 m). Revisa unidades: DAP en cm, altura y copa en m.", target: .protocolo))
        }

        // 4 · Repetición del segundo operador (20 % con tolerancia ±5 %)
        if measured.count >= 5 {
            let required = Int((0.2 * Double(measured.count)).rounded(.up))
            let reps = measured.filter { $0.rep2DbhCm > 0 || $0.rep2HeightM > 0 || $0.rep2CrownM > 0 }
            let selectedNotDone = measured.filter { t in t.repeatSelected && !reps.contains { $0.id == t.id } }
            if !selectedNotDone.isEmpty {
                a.append(Advice(priority: 1, topic: "Repetición", message: "Árboles elegidos para repetición sin medir por el segundo operador: \(codes(selectedNotDone)).", target: .protocolo))
            }
            if reps.count < required {
                a.append(Advice(priority: 1, topic: "Repetición", message: "Repetidos \(reps.count) de \(required) (20 % de \(measured.count) medidos).", target: .protocolo))
            }
            let failed = reps.filter(FieldQC.repeatFails)
            if !failed.isEmpty {
                a.append(Advice(priority: 0, topic: "Repetición", message: "Diferencia mayor a ±5 % entre operadores en \(codes(failed)). Mide de nuevo esos árboles antes de ajustar modelos.", target: .protocolo))
            }
            let partial = reps.filter { ($0.rep2DbhCm > 0 ? 1 : 0) + ($0.rep2HeightM > 0 ? 1 : 0) + ($0.rep2CrownM > 0 ? 1 : 0) < 3 }
            if !partial.isEmpty {
                a.append(Advice(priority: 2, topic: "Repetición", message: "Repetición incompleta (falta DAP, altura o copa del segundo operador) en \(codes(partial)).", target: .protocolo))
            }
        }

        // 5 · Puntos de control y validación
        if protocolActive {
            let ctl = gcps.filter { $0.type == "control" }, val = gcps.filter { $0.type == "validación" }
            if ctl.count < 5 {
                a.append(Advice(priority: 1, topic: "Georreferenciación", message: "Llevas \(ctl.count) GCP; usa al menos 5 bien repartidos (esquinas y centro).", target: .protocolo))
            }
            if val.count < 5 {
                a.append(Advice(priority: 1, topic: "Georreferenciación", message: "Llevas \(val.count) puntos de validación; con menos de 5 el RMSE XYZ no es representativo.", target: .protocolo))
            }
            let dupG = Dictionary(grouping: gcps, by: \.code).filter { $0.value.count > 1 }.keys.sorted()
            if !dupG.isEmpty {
                a.append(Advice(priority: 1, topic: "Georreferenciación", message: "Códigos de punto repetidos: \(dupG.joined(separator: ", ")).", target: .protocolo))
            }
            let noGNSS = gcps.filter { $0.type != "base" && ($0.x == 0 || $0.y == 0) }
            if !noGNSS.isEmpty {
                a.append(Advice(priority: 2, topic: "Georreferenciación", message: "\(noGNSS.count) puntos solo tienen el GPS del teléfono (±3–5 m). Para el RMSE de la tesis escribe las coordenadas del GNSS.", target: .protocolo))
            }
            let invPts = field.filter { $0.latitude != 0 }.map { ($0.latitude, $0.longitude) }
            let ctlPts = ctl.filter { $0.latitude != 0 }.map { ($0.latitude, $0.longitude) }
            if ctlPts.count >= 3 && invPts.count >= 10 {
                let inv = extentM(invPts), g = extentM(ctlPts)
                if inv.0 > 20 && inv.1 > 20 && (g.0 < 0.5 * inv.0 || g.1 < 0.5 * inv.1) {
                    a.append(Advice(priority: 2, topic: "Georreferenciación", message: String(format: "Los GCP cubren %.0f × %.0f m de un área de %.0f × %.0f m. Ubícalos en las esquinas y el centro para que el ajuste no se deforme en los bordes.", g.0, g.1, inv.0, inv.1), target: .protocolo))
                }
            }
        }

        // 6 · Sanidad
        let recent = crops.filter { $0.createdAt > now.addingTimeInterval(-14 * 86_400) }
        let severe = recent.filter { $0.severity >= 3 }
        if !severe.isEmpty {
            a.append(Advice(priority: 0, topic: "Sanidad", message: "\(severe.count) monitoreos con severidad ≥ 3/5 en los últimos 14 días. Verifica en campo y define el control.", target: .sanidad))
        }
        let unconfirmed = crops.filter { !$0.aiLabel.isEmpty && !$0.diagnosisConfirmed }
        if !unconfirmed.isEmpty {
            a.append(Advice(priority: 2, topic: "IA", message: "\(unconfirmed.count) diagnósticos de IA sin confirmar. Confirmarlos (o corregirlos) mejora el próximo entrenamiento.", target: .sanidad))
        }

        // 7 · Lotes
        if lots.isEmpty && (!trees.isEmpty || !crops.isEmpty) {
            a.append(Advice(priority: 2, topic: "Lotes", message: "Dibuja el lote para tener área, NDVI satelital, clima y plan de vuelo.", target: .lotes))
        }

        // 8 · Respaldo (el conteo es de toda la app, no solo de este proyecto)
        if backup.localMode {
            if !trees.isEmpty || !crops.isEmpty {
                a.append(Advice(priority: 2, topic: "Respaldo", message: "Estás usando la app sin cuenta: los datos solo están en este teléfono. Crea una cuenta (Perfil) para respaldarlos en la nube."))
            }
        } else if backup.pending > 0 {
            let old = backup.lastSync.map { now.timeIntervalSince($0) > 7 * 86_400 } ?? true
            a.append(Advice(priority: backup.pending > 50 || old ? 1 : 2, topic: "Respaldo",
                            message: "\(backup.pending) registros de la app sin respaldar" + (old ? " y más de 7 días sin sincronizar" : "") + ". Abre «Nube» con conexión."))
        }

        // 9 · Siguiente paso del análisis
        let readyToExport = sample.count > 0 && pendingM.isEmpty && incomplete.isEmpty
            && gcps.filter({ $0.type == "control" }).count >= 5 && gcps.filter({ $0.type == "validación" }).count >= 5
        if readyToExport && lidar.isEmpty {
            a.append(Advice(priority: 2, topic: "Análisis", message: "La campaña de campo está completa. Exporta el paquete y corre el análisis con la nube de DJI Terra.", target: .protocolo))
        }
        if !lidar.isEmpty && imported.isEmpty {
            a.append(Advice(priority: 2, topic: "Análisis", message: "Importa también consejos.csv del análisis para ver aquí las recomendaciones del procesamiento.", target: .importar))
        }

        // Orden estable: prioridad y, dentro de ella, el orden de las reglas.
        let all = a + imported
        return all.enumerated().sorted { ($0.element.priority, $0.offset) < ($1.element.priority, $1.offset) }.map(\.element)
    }
}

struct AdvisorView: View {
    let project: Project
    @EnvironmentObject private var sync: SyncService
    @EnvironmentObject private var auth: AuthService
    @Environment(\.modelContext) private var ctx
    @Query private var trees: [TreeRecord]
    @Query private var gcps: [ControlPoint]
    @Query private var crops: [CropObservation]
    @Query private var lots: [Lot]
    @AppStorage private var importedJSON: String
    @AppStorage private var sampleTarget: Int
    @State private var backup = BackupState()

    init(project: Project) {
        self.project = project
        let pid = project.id
        _trees = Query(filter: #Predicate<TreeRecord> { $0.projectID == pid && !$0.removed })
        _gcps = Query(filter: #Predicate<ControlPoint> { $0.projectID == pid && !$0.removed })
        _crops = Query(filter: #Predicate<CropObservation> { $0.projectID == pid && !$0.removed })
        _lots = Query(filter: #Predicate<Lot> { $0.projectID == pid && !$0.removed })
        _importedJSON = AppStorage(wrappedValue: "[]", "consejos_\(pid.uuidString)")
        _sampleTarget = AppStorage(wrappedValue: 0, "muestra_n_\(pid.uuidString)")
    }

    private var imported: [Advice] {
        let rows = (try? JSONDecoder().decode([[String]].self, from: Data(importedJSON.utf8))) ?? []
        return rows.filter { $0.count >= 3 && !$0[2].isEmpty }
            .map { Advice(priority: Advice.priority(from: $0[0]), topic: $0[1] + " · análisis", message: $0[2], target: .importar) }
    }

    var body: some View {
        let list = Advisor.evaluate(trees: trees, gcps: gcps, crops: crops, lots: lots,
                                    backup: backup, sampleTarget: sampleTarget, imported: imported)
        List {
            if list.isEmpty {
                ContentUnavailableView("Todo en orden", systemImage: "checkmark.seal", description: Text("No hay recomendaciones pendientes para este proyecto."))
            } else {
                Section {
                    HStack {
                        ForEach(0..<3) { p in
                            Stat(title: Advice.labels[p], value: "\(list.filter { $0.priority == p }.count)", sub: "")
                                .foregroundStyle([Color.red, Color.orange, Color.blue][p])
                        }
                    }
                }
            }
            ForEach(0..<3) { p in
                let items = list.filter { $0.priority == p }
                if !items.isEmpty {
                    Section(Advice.labels[p]) {
                        ForEach(items) { a in
                            if let t = a.target {
                                NavigationLink { Lazy(destination(t)) } label: { AdviceRow(advice: a) }
                            } else {
                                AdviceRow(advice: a)
                            }
                        }
                    }
                }
            }
            if !imported.isEmpty {
                Section {
                    Button("Borrar consejos importados del análisis", role: .destructive) { importedJSON = "[]" }
                } footer: { Text("Los consejos del análisis corresponden a la última corrida importada.") }
            }
        }
        .navigationTitle("Consejos")
        .task { refreshBackup() }
        .refreshable { refreshBackup() }
    }

    private func refreshBackup() {
        backup = BackupState(localMode: auth.isLocalMode, pending: sync.pendingCount(ctx), lastSync: sync.lastSync)
    }

    @ViewBuilder private func destination(_ t: AdviceTarget) -> some View {
        switch t {
        case .protocolo: FieldProtocolView(project: project)
        case .importar: ResultsImportView(project: project)
        case .vuelo: FlightPlannerView(project: project)
        case .lotes: LotsMapView(project: project)
        case .sanidad: CropHealthView(project: project)
        }
    }
}

struct AdviceRow: View {
    let advice: Advice
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: advice.icon).foregroundStyle(advice.color).frame(width: 22)
            VStack(alignment: .leading, spacing: 2) {
                Text(advice.topic).font(.subheadline.bold())
                Text(advice.message).font(.callout).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 2)
    }
}

// MARK: - Importar resultados del análisis (arboles_app.csv, consejos.csv)

enum ResultsImporter {
    /// CSV simple con comillas dobles opcionales.
    static func parseCSV(_ text: String) -> [[String]] {
        var rows: [[String]] = [], row: [String] = [], field = "", inQuotes = false
        var it = text.replacingOccurrences(of: "\r\n", with: "\n").makeIterator()
        while let c = it.next() {
            if inQuotes {
                if c == "\"" { inQuotes = false } else { field.append(c) }
            } else {
                switch c {
                case "\"": inQuotes = true
                case ",": row.append(field); field = ""
                case "\n": row.append(field); rows.append(row); row = []; field = ""
                default: field.append(c)
                }
            }
        }
        if !field.isEmpty || !row.isEmpty { row.append(field); rows.append(row) }
        return rows.filter { !($0.count == 1 && $0[0].isEmpty) }
    }

    struct Summary { var created = 0; var updated = 0; var advice = 0; var message: String { "Árboles nuevos: \(created) · actualizados: \(updated) · consejos: \(advice)" } }

    static func importFiles(_ urls: [URL], project: Project, existing: [TreeRecord], ctx: ModelContext) throws -> Summary {
        var s = Summary()
        for url in urls {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let text = try String(contentsOf: url, encoding: .utf8)
            let rows = parseCSV(text)
            guard let header = rows.first?.map({ $0.trimmingCharacters(in: .whitespaces).lowercased() }) else { continue }
            let body = rows.dropFirst()
            func col(_ name: String) -> Int? { header.firstIndex(of: name) }
            if let ip = col("prioridad"), let it = col("tema"), let im = col("mensaje") {
                let adv = body.filter { $0.count > max(ip, it, im) }.map { [$0[ip], $0[it], $0[im]] }
                let data = (try? JSONEncoder().encode(adv)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
                UserDefaults.standard.set(data, forKey: "consejos_\(project.id.uuidString)")
                s.advice += adv.count
            } else if let ic = col("codigo") ?? col("id") {
                func num(_ r: [String], _ n: String) -> Double {
                    guard let i = col(n), i < r.count else { return 0 }
                    return Double(r[i].replacingOccurrences(of: ",", with: ".")) ?? 0
                }
                func str(_ r: [String], _ n: String) -> String { col(n).flatMap { $0 < r.count ? r[$0] : nil } ?? "" }
                for r in body where r.count > ic {
                    let code = r[ic]
                    // Actualiza el árbol LiDAR con el mismo código o crea uno nuevo; nunca sobrescribe la medición de campo.
                    let t: TreeRecord
                    if let e = existing.first(where: { $0.code == code && $0.source == "UAV-LiDAR" }) { t = e; s.updated += 1 }
                    else { t = TreeRecord(projectID: project.id); ctx.insert(t); s.created += 1 }
                    t.code = code; t.source = "UAV-LiDAR"
                    let sp = str(r, "especie"); if !sp.isEmpty { t.species = sp }
                    t.latitude = num(r, "lat"); t.longitude = num(r, "lon")
                    t.dbhCm = num(r, "dap_cm"); t.heightM = num(r, "altura_m"); t.crownDiameterM = num(r, "copa_m")
                    if let field = existing.first(where: { $0.code == code && $0.source == "campo" }) { t.variety = field.variety }
                    let agb = num(r, "agb_kg"), co2 = num(r, "co2_kg")
                    if agb > 0 && co2 > 0 { t.agbKg = agb; t.co2Kg = co2 } else { t.recompute() }
                    t.notes = "Importado del análisis UAV-LiDAR"
                    t.touch()
                }
            }
        }
        try ctx.save()
        return s
    }
}

struct ResultsImportView: View {
    let project: Project
    @Environment(\.modelContext) private var ctx
    @Query private var trees: [TreeRecord]
    @State private var importing = false
    @State private var result: String?

    init(project: Project) {
        self.project = project
        let pid = project.id
        _trees = Query(filter: #Predicate<TreeRecord> { $0.projectID == pid && !$0.removed })
    }

    private var lidar: [TreeRecord] { trees.filter { $0.source == "UAV-LiDAR" } }

    var body: some View {
        List {
            Section {
                Button { importing = true } label: { Label("Elegir arboles_app.csv y consejos.csv", systemImage: "square.and.arrow.down") }
                if let result { Text(result).font(.callout) }
            } footer: {
                Text("Son archivos de la carpeta «resultados» del análisis (PC o artefacto de GitHub). Los árboles quedan con fuente «UAV-LiDAR» y no reemplazan tus mediciones de campo.")
            }
            if !lidar.isEmpty {
                Section("Resultado UAV-LiDAR") {
                    LabeledContent("Árboles", value: "\(lidar.count)")
                    LabeledContent("Biomasa aérea", value: String(format: "%.2f t", lidar.reduce(0) { $0 + $1.agbKg } / 1000))
                    LabeledContent("CO₂ equivalente", value: String(format: "%.2f t", lidar.reduce(0) { $0 + $1.co2Kg } / 1000))
                    LabeledContent("Altura media", value: String(format: "%.2f m", lidar.map(\.heightM).reduce(0, +) / Double(lidar.count)))
                }
                let pairs = lidar.compactMap { l -> (TreeRecord, TreeRecord)? in
                    guard let f = trees.first(where: { $0.code == l.code && $0.source == "campo" && $0.dbhCm > 0 }) else { return nil }
                    return (f, l)
                }
                if pairs.count >= 3 {
                    Section {
                        let dh = pairs.map { p -> Double in
                            let h = p.0.heightClinoM > 0 ? p.0.heightClinoM : p.0.heightM
                            return p.1.heightM - h
                        }
                        let rmse = sqrt(dh.map { $0 * $0 }.reduce(0, +) / Double(dh.count))
                        LabeledContent("Pares campo–LiDAR", value: "\(pairs.count)")
                        LabeledContent("Sesgo de altura", value: String(format: "%+.2f m", dh.reduce(0, +) / Double(dh.count)))
                        LabeledContent("RMSE de altura", value: String(format: "%.2f m", rmse))
                    } header: { Text("Comparación rápida") } footer: { Text("La validación completa (MAE, RMSE, rRMSE, R²) está en informe.html del análisis.") }
                }
            }
        }
        .navigationTitle("Importar resultados")
        .fileImporter(isPresented: $importing, allowedContentTypes: [.commaSeparatedText, .plainText, .data], allowsMultipleSelection: true) { r in
            switch r {
            case .success(let urls):
                do { result = try ResultsImporter.importFiles(urls, project: project, existing: trees, ctx: ctx).message }
                catch { result = "No se pudo importar: \(error.localizedDescription)" }
            case .failure(let e): result = e.localizedDescription
            }
        }
    }
}
