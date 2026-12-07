import SwiftUI
import SwiftData

/// Protocolo de campo de la propuesta de grado: inventario, muestreo estratificado,
/// mediciones (altura, DAP con √Σd², copa por media geométrica, repetición del 20 %),
/// puntos de control y exportación del paquete para el análisis en R.
struct FieldProtocolView: View {
    let project: Project
    @Environment(\.modelContext) private var ctx
    @EnvironmentObject private var location: LocationService
    @Query private var trees: [TreeRecord]
    @Query private var gcps: [ControlPoint]
    @State private var showSampling = false
    @State private var showGCP = false
    @State private var newVariety = "Tommy Atkins"
    @State private var filter = 0   // 0 todos, 1 muestra, 2 pendientes

    static let varieties = ["Azúcar", "Filipino", "Manzano", "Vallenato", "Yulima", "Kent", "Fairchild", "Tommy Atkins", "Otra"]

    init(project: Project) {
        self.project = project
        let pid = project.id
        _trees = Query(filter: #Predicate<TreeRecord> { $0.projectID == pid && !$0.removed && $0.source == "campo" && $0.treeNumber > 0 }, sort: \.treeNumber)
        _gcps = Query(filter: #Predicate<ControlPoint> { $0.projectID == pid && !$0.removed }, sort: \.code)
    }

    private var sample: [TreeRecord] { trees.filter(\.inSample) }
    private var measured: [TreeRecord] { sample.filter { $0.dbhCm > 0 || !$0.stems.isEmpty } }
    private var shown: [TreeRecord] {
        switch filter {
        case 1: return sample
        case 2: return sample.filter { $0.dbhCm <= 0 && $0.stems.isEmpty }
        default: return trees
        }
    }

    var body: some View {
        List {
            Section {
                HStack {
                    Stat(title: "Inventario", value: "\(trees.count)", sub: "árboles")
                    Stat(title: "Muestra", value: "\(sample.count)", sub: "seleccionados")
                    Stat(title: "Medidos", value: "\(measured.count)", sub: "\(sample.isEmpty ? 0 : 100 * measured.count / max(sample.count, 1)) %")
                }
            }
            Section {
                Picker("Variedad", selection: $newVariety) { ForEach(Self.varieties, id: \.self) { Text($0) } }
                Button {
                    addTree()
                } label: {
                    Label("Agregar árbol aquí (#\((trees.map(\.treeNumber).max() ?? 0) + 1))", systemImage: "plus.circle.fill")
                }
                Text(location.accuracyText).font(.caption).foregroundStyle(.secondary)
            } header: { Text("1 · Inventario georreferenciado") } footer: {
                Text("Párate junto al tronco y toca «Agregar». Con GPS del teléfono (±3–5 m) el análisis ajusta cada árbol al ápice LiDAR más cercano; para la tesis lo ideal es levantar las coordenadas con el GNSS.")
            }
            Section("2 · Muestreo") {
                Button { showSampling = true } label: { Label("Calcular tamaño de muestra y seleccionar", systemImage: "dice") }
            }
            Section {
                Picker("Mostrar", selection: $filter) {
                    Text("Todos").tag(0); Text("Muestra").tag(1); Text("Pendientes").tag(2)
                }.pickerStyle(.segmented)
                ForEach(shown) { t in
                    NavigationLink { Lazy(FieldMeasureView(tree: t)) } label: { TreeRow(tree: t) }
                        .swipeActions { Button(role: .destructive) { t.removed = true; t.touch() } label: { Label("Eliminar", systemImage: "trash") } }
                }
            } header: { Text("3 · Mediciones de campo") }
            Section {
                ForEach(gcps) { g in
                    VStack(alignment: .leading) {
                        Text("\(g.code) · \(g.type)").bold()
                        Text(g.x != 0 ? String(format: "E %.3f  N %.3f  Z %.3f (EPSG %ld)", g.x, g.y, g.z, g.epsg)
                                      : String(format: "%.7f, %.7f  Z %.3f", g.latitude, g.longitude, g.z)).font(.caption.monospacedDigit())
                    }
                    .swipeActions { Button(role: .destructive) { g.removed = true; g.touch() } label: { Label("Eliminar", systemImage: "trash") } }
                }
                Button { showGCP = true } label: { Label("Agregar punto", systemImage: "scope") }
            } header: { Text("4 · Puntos de control y validación") } footer: {
                Text("La propuesta usa ≥ 5 GCP y 5 puntos de validación con el GNSS Foif A90. Lleva \(gcps.filter { $0.type == "control" }.count) de control y \(gcps.filter { $0.type == "validación" }.count) de validación.")
            }
            Section {
                ExportButton(make: { AnalysisExport.files(trees: trees, gcps: gcps, project: project.name) }) {
                    Label("Exportar paquete para el análisis en R", systemImage: "square.and.arrow.up.on.square")
                }
            } header: { Text("5 · Análisis") } footer: {
                Text("Genera inventario.csv, campo.csv y puntos_control.csv. Cópialos a analisis/datos/ junto con la nube de DJI Terra y ejecuta analizar.bat (PC) o la acción «Analizar nube LiDAR» (nube).")
            }
        }
        .navigationTitle("Protocolo de campo")
        .sheet(isPresented: $showSampling) { SamplingView(trees: trees, projectID: project.id) }
        .sheet(isPresented: $showGCP) { ControlPointForm(project: project) }
        .onAppear { location.start() }
    }

    private func addTree() {
        let t = TreeRecord(projectID: project.id)
        t.treeNumber = (trees.map(\.treeNumber).max() ?? 0) + 1
        t.code = String(format: "M%03d", t.treeNumber)
        t.variety = newVariety
        t.latitude = location.lat; t.longitude = location.lon
        t.source = "campo"
        ctx.insert(t)
        try? ctx.save()
    }
}

struct TreeRow: View {
    let tree: TreeRecord
    var body: some View {
        HStack {
            Image(systemName: tree.inSample ? "checkmark.seal.fill" : "circle").foregroundStyle(tree.inSample ? .green : .secondary)
            VStack(alignment: .leading) {
                Text("\(tree.code.isEmpty ? "#\(tree.treeNumber)" : tree.code) · \(tree.variety)").bold()
                Text(tree.dbhCm > 0 ? String(format: "DAP %.1f cm · H %.1f m · copa %.1f m", tree.dbhCm, tree.heightClinoM > 0 ? tree.heightClinoM : tree.heightM, tree.fieldCrownM)
                                    : (tree.inSample ? "Pendiente de medir" : tree.quadrant)).font(.caption)
            }
            Spacer()
            if FieldQC.repeatFails(tree) { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
        }
    }
}

// MARK: - Control de calidad de campo

enum FieldQC {
    static let tolerance = 0.05
    static func diff(_ a: Double, _ b: Double) -> Double? { a > 0 && b > 0 ? abs(a - b) / ((a + b) / 2) : nil }
    static func repeatFails(_ t: TreeRecord) -> Bool {
        let h = t.heightClinoM > 0 ? t.heightClinoM : t.heightM
        return [diff(h, t.rep2HeightM), diff(t.dbhCm, t.rep2DbhCm), diff(t.fieldCrownM, t.rep2CrownM)]
            .compactMap { $0 }.contains { $0 > tolerance }
    }
}

// MARK: - Tamaño de muestra y selección estratificada por cuadrantes

struct SamplingView: View {
    let trees: [TreeRecord]
    let projectID: UUID
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var ctx
    @State private var z = 1.645
    @State private var p = 0.5
    @State private var e = 0.10
    @State private var nManual = 0.0
    @State private var repeatPct = 20.0
    @State private var done: String?

    private var N: Double { Double(trees.count) }
    /// n = N·Z²·p·q / [e²(N−1) + Z²·p·q]
    private var n: Double {
        guard N > 0 else { return 0 }
        let zpq = z * z * p * (1 - p)
        return N * zpq / (e * e * (N - 1) + zpq)
    }
    private var nFinal: Int { nManual > 0 ? Int(nManual) : Int((n / 10).rounded(.up) * 10) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Población N", value: "\(trees.count) árboles")
                    NumberRow("Z (1,645 = 90 %; 1,96 = 95 %)", value: $z)
                    NumberRow("p (proporción)", value: $p)
                    NumberRow("Error e", value: $e)
                    LabeledContent("n calculado", value: String(format: "%.1f", n))
                    NumberRow("n a usar (0 = redondear)", value: $nManual)
                    LabeledContent("Muestra final", value: "\(min(nFinal, trees.count)) árboles")
                } header: { Text("Tamaño de muestra (población finita)") } footer: {
                    Text("n = N·Z²·p·q / [e²·(N − 1) + Z²·p·q]. Con N ≈ 400, Z = 1,645, p = q = 0,5 y e = 0,10 da n ≈ 58 → 60.")
                }
                Section {
                    NumberRow("Repetición por 2.º operador (%)", value: $repeatPct)
                    Button("Seleccionar muestra aleatoria estratificada por cuadrantes") { select() }
                        .disabled(trees.count < 4)
                    if let done { Text(done).font(.caption) }
                } footer: {
                    Text("Divide el lote en 4 cuadrantes (NE, NO, SE, SO) desde el centro del inventario y reparte la muestra en proporción al número de árboles de cada uno.")
                }
            }
            .navigationTitle("Muestreo")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Listo") { dismiss() } } }
        }
    }

    private func select() {
        let located = trees.filter { $0.latitude != 0 }
        guard !located.isEmpty else { done = "Los árboles no tienen coordenadas."; return }
        let cLat = located.map(\.latitude).reduce(0, +) / Double(located.count)
        let cLon = located.map(\.longitude).reduce(0, +) / Double(located.count)
        for t in trees {
            t.quadrant = t.latitude == 0 ? "" : (t.latitude >= cLat ? "N" : "S") + (t.longitude >= cLon ? "E" : "O")
            t.inSample = false
            t.repeatSelected = false
        }
        let total = min(nFinal, trees.count)
        let groups = Dictionary(grouping: trees, by: \.quadrant)
        var alloc = groups.mapValues { Int((Double($0.count) / N * Double(total)).rounded(.down)) }
        var remaining = total - alloc.values.reduce(0, +)
        for k in groups.keys.sorted(by: { groups[$0]!.count > groups[$1]!.count }) where remaining > 0 {
            if alloc[k, default: 0] < groups[k]!.count { alloc[k, default: 0] += 1; remaining -= 1 }
        }
        var chosen: [TreeRecord] = []
        for (k, g) in groups { chosen += g.shuffled().prefix(alloc[k] ?? 0) }
        chosen.forEach { $0.inSample = true }
        trees.forEach { $0.touch() }
        try? ctx.save()
        let reps = Int((Double(chosen.count) * repeatPct / 100).rounded(.up))
        let repTrees = Array(chosen.shuffled().prefix(reps))
        repTrees.forEach { $0.repeatSelected = true }
        try? ctx.save()
        let repIDs = repTrees.map(\.code).sorted()
        UserDefaults.standard.set(total, forKey: "muestra_n_\(projectID.uuidString)")
        done = "Seleccionados \(chosen.count) árboles (" + alloc.sorted { $0.key < $1.key }.map { "\($0.key.isEmpty ? "sin GPS" : $0.key): \($0.value)" }.joined(separator: ", ")
            + "). Repetir medición en: " + repIDs.joined(separator: ", ")
    }
}

// MARK: - Formulario de medición de campo

struct FieldMeasureView: View {
    @Bindable var tree: TreeRecord
    @Environment(\.modelContext) private var ctx
    @State private var stemText = ""
    @State private var showRep = false

    private var isRepeatTree: Bool { tree.repeatSelected }

    var body: some View {
        Form {
            Section("Árbol") {
                LabeledContent("Código", value: tree.code)
                Picker("Variedad", selection: $tree.variety) { ForEach(FieldProtocolView.varieties, id: \.self) { Text($0) } }
                Toggle("En la muestra", isOn: $tree.inSample)
                if !tree.quadrant.isEmpty { LabeledContent("Cuadrante", value: tree.quadrant) }
            }
            Section {
                NumberRow("Altura total con clinómetro (m)", value: $tree.heightClinoM)
            } header: { Text("Altura") } footer: { Text("Clinómetro Suunto PM-5/360 PC. También puedes medirla con el clinómetro AR en «Medir árbol».") }
            Section {
                ForEach(Array(tree.stems.enumerated()), id: \.offset) { i, d in
                    HStack {
                        Text("Fuste \(i + 1)")
                        Spacer()
                        Text(String(format: "%.1f cm", d))
                        Button(role: .destructive) { var s = tree.stems; s.remove(at: i); tree.stems = s; updateDBH() } label: { Image(systemName: "minus.circle") }
                            .buttonStyle(.borderless)
                    }
                }
                HStack {
                    TextField("Diámetro de un fuste (cm)", text: $stemText).keyboardType(.decimalPad)
                    Button("Agregar") {
                        if let v = Double(stemText.replacingOccurrences(of: ",", with: ".")), v > 0 {
                            tree.stems = tree.stems + [v]; stemText = ""; updateDBH()
                        }
                    }
                }
                LabeledContent("DAP (equivalente)", value: String(format: "%.1f cm", tree.dbhCm))
            } header: { Text("DAP a 1,30 m") } footer: {
                Text("Un fuste: DAP directo. Bifurcado por debajo de 1,30 m: agrega cada fuste y se calcula el diámetro equivalente √Σd².")
            }
            Section {
                NumberRow("Eje mayor de copa (m)", value: $tree.crownAxisMajorM)
                NumberRow("Eje menor de copa (m)", value: $tree.crownAxisMinorM)
                LabeledContent("Diámetro de copa (media geométrica)", value: String(format: "%.2f m", tree.fieldCrownM))
            } header: { Text("Copa") }
            Section {
                Toggle("Elegido para la repetición (20 %)", isOn: $tree.repeatSelected)
                Toggle("Medición del segundo operador", isOn: $showRep)
                if showRep || tree.rep2DbhCm > 0 {
                    NumberRow("Altura 2.º operador (m)", value: $tree.rep2HeightM)
                    NumberRow("DAP 2.º operador (cm)", value: $tree.rep2DbhCm)
                    NumberRow("Copa 2.º operador (m)", value: $tree.rep2CrownM)
                    ForEach(qcRows) { r in
                        HStack {
                            Text(r.name)
                            Spacer()
                            Text(String(format: "%.1f %%", r.diff * 100)).foregroundStyle(r.diff > FieldQC.tolerance ? Color.red : Color.green)
                        }
                    }
                    if FieldQC.repeatFails(tree) {
                        Label("Diferencia mayor a ±5 %: repite la medición.", systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                    }
                }
            } header: { Text("Repetición (control de calidad)") } footer: {
                Text(isRepeatTree ? "Este árbol fue elegido para la repetición del 20 %." : "La propuesta repite las mediciones en el 20 % de los árboles con tolerancia de ±5 %.")
            }
            Section("Notas") { TextField("Observaciones", text: $tree.notes, axis: .vertical) }
        }
        .navigationTitle(tree.code)
        .onAppear { showRep = isRepeatTree }
        .onDisappear {
            if tree.heightClinoM > 0 && tree.heightM == 0 { tree.heightM = tree.heightClinoM }
            if tree.fieldCrownM > 0 { tree.crownDiameterM = tree.fieldCrownM }
            tree.recompute(); tree.touch(); try? ctx.save()
        }
    }

    struct QCRow: Identifiable { let name: String; let diff: Double; var id: String { name } }
    private var qcRows: [QCRow] {
        let h = tree.heightClinoM > 0 ? tree.heightClinoM : tree.heightM
        var rows: [QCRow] = []
        if let v = FieldQC.diff(h, tree.rep2HeightM) { rows.append(QCRow(name: "Altura", diff: v)) }
        if let v = FieldQC.diff(tree.dbhCm, tree.rep2DbhCm) { rows.append(QCRow(name: "DAP", diff: v)) }
        if let v = FieldQC.diff(tree.fieldCrownM, tree.rep2CrownM) { rows.append(QCRow(name: "Copa", diff: v)) }
        return rows
    }

    private func updateDBH() { tree.dbhCm = (TreeRecord.equivalentDBH(tree.stems) * 10).rounded() / 10 }
}

// MARK: - Punto de control

struct ControlPointForm: View {
    let project: Project
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var location: LocationService
    @State private var code = ""
    @State private var type = "control"
    @State private var x = 0.0
    @State private var y = 0.0
    @State private var z = 0.0
    @State private var epsg = 9377.0
    @State private var notes = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField("Código (ej. GCP1, V3)", text: $code)
                Picker("Tipo", selection: $type) {
                    Text("Control (GCP)").tag("control"); Text("Validación").tag("validación"); Text("Base PPK").tag("base")
                }
                Section {
                    NumberRow("Este / X (m)", value: $x)
                    NumberRow("Norte / Y (m)", value: $y)
                    NumberRow("Cota Z (m)", value: $z)
                    NumberRow("EPSG", value: $epsg)
                } header: { Text("Coordenadas del GNSS") } footer: {
                    Text("Escribe las coordenadas del receptor GNSS (p. ej. MAGNA-SIRGAS Origen-Nacional, EPSG 9377). Si las dejas en 0 se guarda la posición GPS del teléfono como referencia.")
                }
                Section { LabeledContent("GPS del teléfono", value: location.accuracyText); TextField("Notas", text: $notes) }
            }
            .navigationTitle("Punto de control")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() }.disabled(code.isEmpty) }
            }
            .onAppear { location.start() }
        }
    }

    private func save() {
        let g = ControlPoint(projectID: project.id)
        g.code = code; g.type = type; g.x = x; g.y = y; g.z = z; g.epsg = Int(epsg); g.notes = notes
        g.latitude = location.lat; g.longitude = location.lon
        ctx.insert(g); try? ctx.save(); dismiss()
    }
}

// MARK: - Exportación para el análisis en R

enum AnalysisExport {
    static func files(trees: [TreeRecord], gcps: [ControlPoint], project: String) -> [URL] {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("analisis_\(project.replacingOccurrences(of: " ", with: "_"))", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        func n(_ v: Double, _ d: Int = 2) -> String { v > 0 ? String(format: "%.\(d)f", v) : "" }
        var inv = "id,lat,lon,variedad\n"
        for t in trees where t.latitude != 0 {
            inv += "\(t.code),\(String(format: "%.8f", t.latitude)),\(String(format: "%.8f", t.longitude)),\(t.variety)\n"
        }
        var campo = "id,dap_cm,altura_m,copa_m,copa_eje_mayor_m,copa_eje_menor_m,altura_rep_m,dap_rep_cm,copa_rep_m\n"
        for t in trees where t.inSample && t.dbhCm > 0 {
            let h = t.heightClinoM > 0 ? t.heightClinoM : t.heightM
            campo += [t.code, n(t.dbhCm, 1), n(h), n(t.fieldCrownM), n(t.crownAxisMajorM), n(t.crownAxisMinorM),
                      n(t.rep2HeightM), n(t.rep2DbhCm, 1), n(t.rep2CrownM)].joined(separator: ",") + "\n"
        }
        var ctrl = "id,tipo,x,y,z,lat,lon,epsg\n"
        for g in gcps {
            let tipo = g.type == "validación" ? "validacion" : g.type
            ctrl += [g.code, tipo, g.x != 0 ? String(format: "%.3f", g.x) : "", g.y != 0 ? String(format: "%.3f", g.y) : "",
                     String(format: "%.3f", g.z), String(format: "%.8f", g.latitude), String(format: "%.8f", g.longitude), "\(g.epsg)"]
                .joined(separator: ",") + "\n"
        }
        let files = [("inventario.csv", inv), ("campo.csv", campo), ("puntos_control.csv", ctrl)]
        return files.map { name, text in
            let u = dir.appendingPathComponent(name)
            try? text.write(to: u, atomically: true, encoding: .utf8)
            return u
        }
    }
}
