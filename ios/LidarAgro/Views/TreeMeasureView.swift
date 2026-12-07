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
    /// Resultado del método v2 (mismo código que la web, validado por simulación)
    @Published var dbhResult: SharedJS.DbhResult?
    @Published var computing = false
    /// Visuales a la punta de la copa: altura por tangente y tan θ de cada una
    @Published var sightings: [(h: Double, tanTheta: Double)] = []
    @Published var crownBaseM: Double = 0
    var measureHeight: Float = 1.3
    private var seed: SIMD3<Float>?
    private var band: [SIMD2<Double>] = []
    /// Puntos para el método v2: (x, altura sobre el suelo, z, tiempo)
    private var cloud: [SIMD4<Float>] = []
    private var bandPoints3D: [SIMD3<Float>] = []
    private var counter = 0
    private var scanStart: TimeInterval = 0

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
        band.removeAll(); bandPoints3D.removeAll(); cloud.removeAll(); fit = nil; dbhResult = nil; bandCount = 0
        scanStart = f.timestamp
        step = .scanning
        message = "Camina despacio alrededor del tronco a 0,8–1,5 m, manteniéndolo en la mira. Ideal: más de media vuelta."
    }

    private func process(_ frame: ARFrame) {
        guard step == .scanning, let seed, let g = session.groundY else { return }
        counter += 1
        guard counter % 3 == 0 else { return }
        let yb = g + measureHeight
        let t = Float(frame.timestamp - scanStart)
        DepthSampler.forEachPoint(frame, step: 2, maxDepth: 4.0) { p in
            let hRel = p.y - g
            guard hRel > measureHeight - 0.35, hRel < measureHeight + 0.35 else { return }
            let dx = p.x - seed.x, dz = p.z - seed.z
            guard dx * dx + dz * dz < 1.0 else { return }
            if cloud.count < 120000 { cloud.append(SIMD4(p.x, hRel, p.z, t)) }
            if abs(p.y - yb) < 0.02, band.count < 60000 {
                band.append(SIMD2(Double(p.x), Double(p.z)))
                bandPoints3D.append(p)
            }
        }
        bandCount = band.count
        if counter % 15 == 0 { fit = Geometry.fitCircle(band) }
    }

    func finishScan() {
        fit = Geometry.fitCircle(band)
        computing = true
        message = "Calculando el DAP con el método validado (franjas, fustes y deriva)…"
        // tiempo normalizado 0–1 para la compensación de deriva
        let tMax = max(0.001, cloud.map { $0.w }.max() ?? 1)
        let pts = cloud.map { SIMD4($0.x, $0.y, $0.z, $0.w / tMax) }
        SharedJS.shared.dbh(pts, center: Double(measureHeight)) { [weak self] r in
            guard let self else { return }
            self.computing = false
            self.dbhResult = r
            if r == nil && self.fit == nil { self.message = "No se pudo ajustar el tronco. Escanea más ángulos o ingresa el DAP a mano." }
            else { self.message = "Aléjate a 1,5 veces la altura del árbol (o más), apunta a la punta de la copa y toca «Marcar copa». Repite desde otro lado (90°) y marca también la base de la copa." }
            self.step = .height
        }
    }

    private func horizontalDistance(_ f: ARFrame) -> Float? {
        let cam = DepthSampler.cameraPosition(f)
        let target: SIMD2<Float>
        if let fit { target = SIMD2(Float(fit.cx), Float(fit.cz)) }
        else if let seed { target = SIMD2(seed.x, seed.z) }
        else { return nil }
        return simd_distance(SIMD2(cam.x, cam.z), target)
    }

    /// Clinómetro AR: altura = (y_cámara + d·tan θ) − y_suelo, con d = distancia horizontal al eje del tronco.
    func markTop() {
        guard let f = session.currentFrame, let g = session.groundY, let d = horizontalDistance(f) else { return }
        let cam = DepthSampler.cameraPosition(f)
        let theta = Double(DepthSampler.elevation(f))
        let h = TreeHeight.tangent(camY: Double(cam.y), groundY: Double(g), d: Double(d), theta: theta)
        sightings.append((h, tan(theta)))
        heightM = sightings.map { $0.h }.reduce(0, +) / Double(sightings.count)
        message = String(format: "Visual %d: %.2f m a %.1f m de distancia. %@", sightings.count, h, d,
                         Double(d) < 1.3 * h ? "Estás cerca: aléjate para no sobreestimar." : "Marca otra desde otro lado y la base de la copa.")
    }

    /// Base de la copa (primera rama): se usa para corregir la altura en copas anchas.
    func markCrownBase() {
        guard let f = session.currentFrame, let g = session.groundY, let d = horizontalDistance(f) else { return }
        let cam = DepthSampler.cameraPosition(f)
        crownBaseM = TreeHeight.tangent(camY: Double(cam.y), groundY: Double(g), d: Double(d), theta: Double(DepthSampler.elevation(f)))
        message = String(format: "Base de la copa: %.2f m.", crownBaseM)
    }

    /// Altura final: promedio de las visuales corregidas por copa ancha (si hay radio de copa y base de copa).
    func correctedHeight(crownDiameter: Double) -> Double {
        guard !sightings.isEmpty else { return heightM }
        guard crownDiameter > 0, crownBaseM > 0 else { return heightM }
        let hs = sightings.map { TreeHeight.crownCorrected($0.h, tanTheta: $0.tanTheta, crownRadius: crownDiameter / 2, crownBase: crownBaseM) }
        return hs.reduce(0, +) / Double(hs.count)
    }

    func savePointCloud(name: String) -> String? {
        guard !bandPoints3D.isEmpty else { return nil }
        let file = "arbol_\(name)_\(UUID().uuidString.prefix(6)).ply"
        do { try PLYWriter.writePoints(bandPoints3D, to: FileStore.url(for: file)); return file } catch { return nil }
    }

    func reset() {
        step = .trunk; heightM = 0; fit = nil; dbhResult = nil; sightings = []; crownBaseM = 0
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
                Button("Terminar escaneo") { model.finishScan() }.buttonStyle(.borderedProminent).disabled(model.computing)
                if model.computing { ProgressView() }
            case .height, .done:
                Text("4 · Altura total").font(.headline)
                if let r = model.dbhResult {
                    Text(String(format: "DAP: %.1f ± %.1f cm%@", r.dbhCm, r.sigmaCm, r.stems.count > 1 ? " (\(r.stems.count) fustes, √Σd²)" : ""))
                    ForEach(r.warnings, id: \.self) { w in Text("⚠️ " + w).font(.caption).foregroundStyle(.orange) }
                } else if let f = model.fit { Text(String(format: "DAP: %.1f cm", f.diameterCm)) }
                if model.heightM > 0 {
                    Text(String(format: "Altura: %.2f m (%d visuales)", model.heightM, model.sightings.count)).font(.title2.bold())
                }
                if model.crownBaseM > 0 { Text(String(format: "Base de copa: %.2f m", model.crownBaseM)).font(.caption) }
                HStack {
                    Button("Marcar copa") { model.markTop() }.buttonStyle(.bordered)
                    Button("Base de copa") { model.markCrownBase() }.buttonStyle(.bordered)
                    Button("Guardar") { showForm = true }.buttonStyle(.borderedProminent)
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
    @AppStorage("rootShoot2019") private var defRS = 0.334
    @AppStorage("carbonFraction") private var defCF = 0.47

    @State private var code = ""
    @State private var lotID = ""
    @State private var species = "Mangifera indica"
    @State private var dbh = 0.0
    @State private var tape = 0.0
    @State private var height = 0.0
    @State private var crown = 0.0
    @State private var rho = 0.55
    @State private var rs = 0.334
    @State private var branch = 0.0
    @State private var sigmaD = 0.0
    @State private var cf = 0.47
    @State private var equation = "chave2014"
    @State private var a = 0.1
    @State private var b = 2.4
    @State private var notes = ""
    @State private var savePLY = true

    private var agb: Double { Allometry.agb(equation: equation, dbhCm: dbh, heightM: height, rho: rho, a: a, b: b, branchCm: branch) }
    private var co2: Double { Allometry.co2(agbKg: agb, rootShoot: rs, carbonFraction: cf) }
    private var ci: SharedJS.CarbonResult? {
        SharedJS.shared.carbon(eq: equation, D: dbh, sD: sigmaD > 0 ? sigmaD : 1.4, H: height, sH: 0.05 * height + 0.15, rho: rho,
                               Dbranch: branch, a: a, b: b, R: rs, CF: cf)
    }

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
                        Text("Chave et al. 2014 (ρ·D²·H)").tag("chave2014")
                        Text("Dao et al. 2021 · mango (DAP)").tag("dao2021")
                        Text("Kuyah et al. 2024 · mango (ramas)").tag("kuyah2024")
                        Text("Potencial propia a·Dᵇ").tag("potencia")
                    }
                    if equation == "potencia" {
                        NumberRow("a", value: $a)
                        NumberRow("b", value: $b)
                    } else if equation == "kuyah2024" {
                        NumberRow("μDPB ramas primarias (cm)", value: $branch)
                    } else if equation == "chave2014" {
                        NumberRow("Densidad madera ρ (g/cm³)", value: $rho)
                    }
                    Picker("Zona ecológica (R)", selection: $rs) {
                        ForEach(Allometry.rootShootZones, id: \.1) { z in Text("\(z.0) · \(String(format: "%.3f", z.1))").tag(z.1) }
                    }
                    NumberRow("Relación raíz:tallo (R)", value: $rs)
                    NumberRow("Fracción de carbono", value: $cf)
                } header: { Text("Biomasa y carbono") } footer: {
                    Text("R: IPCC (2019) Vol. 4 Cap. 4 Tabla 4.4. FC: IPCC (2006) Tabla 4.3 (0,47). ρ mango 0,52–0,70 g/cm³. Chave et al. (2014) Global Change Biology 20: 3177–3190; Dao et al. (2021) Environmental Challenges 3: 100051; Kuyah et al. (2024).")
                }
                Section("Resultado") {
                    LabeledContent("Biomasa aérea", value: String(format: "%.1f kg", agb))
                    LabeledContent("CO₂ equivalente", value: String(format: "%.1f kg", co2))
                    if let c = ci, c.co2Kg > 0 {
                        LabeledContent("IC95 % (Monte Carlo)", value: String(format: "%.0f–%.0f kg", c.lo95, c.hi95))
                        Text(c.formula).font(.caption)
                    }
                    if crown > 0 && model.crownBaseM > 0 && !model.sightings.isEmpty {
                        Button(String(format: "Usar altura corregida por copa: %.2f m", model.correctedHeight(crownDiameter: crown))) {
                            height = (model.correctedHeight(crownDiameter: crown) * 100).rounded() / 100
                        }
                    }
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
                dbh = ((model.dbhResult?.dbhCm ?? model.fit?.diameterCm ?? 0) * 10).rounded() / 10
                sigmaD = model.dbhResult?.sigmaCm ?? 0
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
        t.branchDiamCm = branch; t.dbhSigmaCm = sigmaD; t.crownBaseM = model.crownBaseM
        if let r = model.dbhResult, r.stems.count > 1 { t.stems = r.stems.map { ($0.d * 10).rounded() / 10 } }
        t.latitude = location.lat; t.longitude = location.lon
        if let r = model.dbhResult, let s0 = r.stems.first { t.fitRmseMm = s0.rmseMm; t.arcCoverage = r.coverage; t.pointCount = model.bandCount }
        else if let f = model.fit { t.fitRmseMm = f.rmse * 1000; t.arcCoverage = f.coverage; t.pointCount = f.n }
        t.recompute()
        ctx.insert(t)
        if savePLY, let file = model.savePointCloud(name: code.isEmpty ? "sin_codigo" : code) {
            let s = ScanRecord(projectID: project.id)
            s.name = "Fuste \(code)"; s.scanKind = "árbol"; s.fileName = file; s.pointCount = model.bandCount
            ctx.insert(s)
        }
        try? ctx.save()
        model.reset()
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
