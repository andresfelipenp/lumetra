import SwiftUI
import SwiftData
import ARKit
import simd

/// Medición de un árbol: DAP por ajuste de círculo en una franja horizontal de la nube LiDAR,
/// altura total con clinómetro AR, biomasa y CO₂.
final class TreeMeasureModel: ObservableObject {
    enum Step { case ground, trunk, scanning, height, done }

    let session = LiDARSession()
    @Published var step: Step = .ground
    @Published var fit: CircleFit?
    @Published var bandCount = 0
    @Published var heightM: Double = 0
    @Published var message = ""
    var measureHeight: Float = 1.3
    private var seed: SIMD3<Float>?
    private var band: [SIMD2<Double>] = []
    private var bandPoints3D: [SIMD3<Float>] = []
    private var counter = 0

    func start() {
        session.start()
        session.frameHandler = { [weak self] f in self?.process(f) }
    }

    func stop() { session.pause() }

    func confirmGround() {
        if session.groundY != nil { step = .trunk; message = "" }
        else { message = "Aún no hay suelo. Apunta al suelo y toca «Fijar suelo aquí»." }
    }

    func setGroundHere() {
        if session.setGroundAtCenter() { step = .trunk; message = "" }
        else { message = "Sin lectura de profundidad en la mira." }
    }

    func setTrunk() {
        guard let f = session.currentFrame, let p = DepthSampler.centerPoint(f) else {
            message = "Apunta la mira al tronco (a menos de 5 m)."
            return
        }
        seed = p
        band.removeAll(); bandPoints3D.removeAll(); fit = nil; bandCount = 0
        step = .scanning
        message = "Camina despacio alrededor del tronco manteniéndolo en la mira."
    }

    private func process(_ frame: ARFrame) {
        guard step == .scanning, let seed, let g = session.groundY else { return }
        counter += 1
        guard counter % 3 == 0 else { return }
        let yb = g + measureHeight
        DepthSampler.forEachPoint(frame, step: 2, maxDepth: 4.0) { p in
            guard abs(p.y - yb) < 0.02 else { return }
            let dx = p.x - seed.x, dz = p.z - seed.z
            guard dx * dx + dz * dz < 0.7 * 0.7 else { return }
            if band.count < 60000 {
                band.append(SIMD2(Double(p.x), Double(p.z)))
                bandPoints3D.append(p)
            }
        }
        bandCount = band.count
        if counter % 15 == 0 { fit = Geometry.fitCircle(band) }
    }

    func finishScan() {
        fit = Geometry.fitCircle(band)
        if fit == nil { message = "No se pudo ajustar el tronco. Escanea más ángulos o ingresa el DAP a mano." }
        step = .height
        message = "Aléjate hasta ver la copa completa, apunta la mira a la punta del árbol y toca «Marcar copa»."
    }

    /// Clinómetro AR: altura = (y_cámara + d·tan θ) − y_suelo, con d = distancia horizontal al eje del tronco.
    func markTop() {
        guard let f = session.currentFrame, let g = session.groundY else { return }
        let cam = DepthSampler.cameraPosition(f)
        let target: SIMD2<Float>
        if let fit { target = SIMD2(Float(fit.cx), Float(fit.cz)) }
        else if let seed { target = SIMD2(seed.x, seed.z) }
        else { return }
        let d = simd_distance(SIMD2(cam.x, cam.z), target)
        let theta = DepthSampler.elevation(f)
        heightM = Double(cam.y + d * tan(theta) - g)
        message = String(format: "Altura medida a %.1f m de distancia horizontal.", d)
    }

    func savePointCloud(name: String) -> String? {
        guard !bandPoints3D.isEmpty else { return nil }
        let file = "arbol_\(name)_\(UUID().uuidString.prefix(6)).ply"
        do { try PLYWriter.writePoints(bandPoints3D, to: FileStore.url(for: file)); return file } catch { return nil }
    }
}

private extension CircleFit { var cz: Double { cy } }

struct TreeMeasureView: View {
    let project: Project
    @StateObject private var model = TreeMeasureModel()
    @EnvironmentObject private var location: LocationService
    @AppStorage("dbhHeight") private var dbhHeight = 1.3
    @State private var showForm = false

    var body: some View {
        Group {
            if LiDARSession.isSupported { arBody } else { NoLiDARView() }
        }
        .navigationTitle("Medir árbol")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showForm) {
            TreeFormView(project: project, model: model, onSaved: { showForm = false })
        }
    }

    private var arBody: some View {
        ZStack {
            ARViewContainer(session: model.session).ignoresSafeArea()
            Crosshair()
            VStack {
                ARStatusBar(session: model.session, extra: location.accuracyText)
                Spacer()
                panel
            }
        }
        .onAppear {
            model.measureHeight = Float(dbhHeight)
            model.start()
            location.start()
        }
        .onDisappear { model.stop() }
    }

    private var panel: some View {
        VStack(alignment: .leading, spacing: 10) {
            switch model.step {
            case .ground:
                Text("1 · Suelo").font(.headline)
                Text("Mueve el teléfono apuntando al suelo hasta que se detecte, o fíjalo con la mira.")
                HStack {
                    Button("Fijar suelo aquí") { model.setGroundHere() }.buttonStyle(.bordered)
                    Button("Continuar") { model.confirmGround() }.buttonStyle(.borderedProminent)
                }
            case .trunk:
                Text(String(format: "2 · Tronco (diámetro a %.2f m)", dbhHeight)).font(.headline)
                Text("Apunta la mira al tronco a la altura de medición, a 1–2 m de distancia.")
                Button("Fijar tronco") { model.setTrunk() }.buttonStyle(.borderedProminent)
            case .scanning:
                Text("3 · Escaneo del fuste").font(.headline)
                if let f = model.fit {
                    Text(String(format: "Diámetro: %.1f cm", f.diameterCm)).font(.title2.bold())
                    Text(String(format: "RMSE %.1f mm · cobertura %.0f%% · %d pts", f.rmse * 1000, f.coverage * 100, f.n))
                        .font(.caption)
                    if f.coverage < 0.5 { Text("Rodea más el tronco (ideal > 50 %).").font(.caption).foregroundStyle(.orange) }
                } else {
                    Text("Puntos en la franja: \(model.bandCount)")
                }
                Button("Terminar escaneo") { model.finishScan() }.buttonStyle(.borderedProminent)
            case .height, .done:
                Text("4 · Altura total").font(.headline)
                if let f = model.fit { Text(String(format: "DAP: %.1f cm", f.diameterCm)) }
                if model.heightM > 0 { Text(String(format: "Altura: %.2f m", model.heightM)).font(.title2.bold()) }
                HStack {
                    Button("Marcar copa") { model.markTop() }.buttonStyle(.bordered)
                    Button("Guardar árbol") { showForm = true }.buttonStyle(.borderedProminent)
                }
            }
            if !model.message.isEmpty { Text(model.message).font(.caption).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        .padding()
    }
}

struct TreeFormView: View {
    let project: Project
    @ObservedObject var model: TreeMeasureModel
    var onSaved: () -> Void
    @Environment(\.modelContext) private var ctx
    @EnvironmentObject private var location: LocationService
    @AppStorage("dbhHeight") private var dbhHeight = 1.3
    @AppStorage("woodDensity") private var defRho = 0.55
    @AppStorage("rootShoot") private var defRS = 0.24
    @AppStorage("carbonFraction") private var defCF = 0.47

    @State private var code = ""
    @State private var lotID = ""
    @State private var species = "Mangifera indica"
    @State private var dbh = 0.0
    @State private var tape = 0.0
    @State private var height = 0.0
    @State private var crown = 0.0
    @State private var rho = 0.55
    @State private var rs = 0.24
    @State private var cf = 0.47
    @State private var equation = "chave2014"
    @State private var a = 0.1
    @State private var b = 2.4
    @State private var notes = ""
    @State private var savePLY = true

    private var agb: Double { Allometry.agb(equation: equation, dbhCm: dbh, heightM: height, rho: rho, a: a, b: b) }
    private var co2: Double { Allometry.co2(agbKg: agb, rootShoot: rs, carbonFraction: cf) }

    var body: some View {
        NavigationStack {
            Form {
                Section("Identificación") {
                    TextField("Código (ej. M-01)", text: $code)
                    LotPicker(projectID: project.id, lotID: $lotID)
                    TextField("Especie", text: $species)
                }
                Section("Medidas") {
                    NumberRow("DAP LiDAR (cm)", value: $dbh)
                    NumberRow("DAP con cinta (cm, opcional)", value: $tape)
                    if tape > 0 && dbh > 0 {
                        Text(String(format: "Error LiDAR vs cinta: %+.1f cm (%+.1f %%)", dbh - tape, (dbh - tape) / tape * 100))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    NumberRow("Altura total (m)", value: $height)
                    NumberRow("Diámetro de copa (m)", value: $crown)
                    Text(String(format: "Diámetro medido a %.2f m del suelo", dbhHeight)).font(.caption)
                }
                Section {
                    Picker("Ecuación", selection: $equation) {
                        Text("Chave 2014 (ρ·D²·H)").tag("chave2014")
                        Text("Potencial a·Dᵇ").tag("potencia")
                    }
                    if equation == "potencia" {
                        NumberRow("a", value: $a)
                        NumberRow("b", value: $b)
                    } else {
                        NumberRow("Densidad madera ρ (g/cm³)", value: $rho)
                    }
                    NumberRow("Relación raíz:tallo (R:S)", value: $rs)
                    NumberRow("Fracción de carbono", value: $cf)
                } header: { Text("Biomasa y carbono") } footer: {
                    Text("Valores por defecto editables. Verifica ρ para tu especie (Global Wood Density Database) y R:S/FC con IPCC 2006.")
                }
                Section("Resultado") {
                    LabeledContent("Biomasa aérea", value: String(format: "%.1f kg", agb))
                    LabeledContent("CO₂ equivalente", value: String(format: "%.1f kg", co2))
                    LabeledContent("Ubicación", value: location.accuracyText)
                }
                Section("Notas") {
                    TextField("Observaciones", text: $notes, axis: .vertical)
                    Toggle("Guardar nube de puntos del fuste (PLY)", isOn: $savePLY)
                }
            }
            .navigationTitle("Guardar árbol")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { onSaved() } }
                ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() }.disabled(dbh <= 0) }
            }
            .onAppear {
                dbh = ((model.fit?.diameterCm ?? 0) * 10).rounded() / 10
                height = (model.heightM * 100).rounded() / 100
                rho = defRho; rs = defRS; cf = defCF
            }
        }
    }

    private func save() {
        let t = TreeRecord(projectID: project.id)
        t.lotID = lotID
        t.code = code; t.species = species; t.dbhCm = dbh; t.dbhTapeCm = tape; t.heightM = height
        t.crownDiameterM = crown; t.measureHeightM = dbhHeight; t.woodDensity = rho; t.rootShoot = rs
        t.carbonFraction = cf; t.equation = equation; t.coefA = a; t.coefB = b; t.notes = notes
        t.latitude = location.lat; t.longitude = location.lon
        if let f = model.fit { t.fitRmseMm = f.rmse * 1000; t.arcCoverage = f.coverage; t.pointCount = f.n }
        t.recompute()
        ctx.insert(t)
        if savePLY, let file = model.savePointCloud(name: code.isEmpty ? "sin_codigo" : code) {
            let s = ScanRecord(projectID: project.id)
            s.name = "Fuste \(code)"; s.scanKind = "árbol"; s.fileName = file; s.pointCount = model.bandCount
            ctx.insert(s)
        }
        try? ctx.save()
        model.step = .trunk
        model.heightM = 0
        model.fit = nil
        onSaved()
    }
}

/// Fila de formulario numérica reutilizable.
struct NumberRow: View {
    let title: String
    @Binding var value: Double
    init(_ title: String, value: Binding<Double>) { self.title = title; self._value = value }
    var body: some View {
        HStack {
            Text(title)
            Spacer()
            TextField("0", value: $value, format: .number)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: 110)
        }
    }
}
