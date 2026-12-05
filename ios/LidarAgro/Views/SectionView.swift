import SwiftUI
import SwiftData
import ARKit
import Charts
import simd

/// Sección transversal de surco o canal: puntos dentro de una franja vertical de ±1,5 cm
/// entre los dos bordes, perfil por bins de 1 cm y cálculo hidráulico (Manning).
final class SectionModel: ObservableObject {
    enum Step { case left, right, scanning }
    let session = LiDARSession()
    @Published var step: Step = .left
    @Published var profile: [ProfilePoint] = []
    @Published var message = ""
    private var A: SIMD3<Float>?
    private var B: SIMD3<Float>?
    private var bins: [Int: [Float]] = [:]
    private var counter = 0
    var refY: Float = 0
    var length: Float = 0

    func start() {
        session.start()
        session.frameHandler = { [weak self] f in self?.process(f) }
    }
    func stop() { session.pause() }

    func mark() {
        guard let f = session.currentFrame, let p = DepthSampler.centerPoint(f) else {
            message = "Sin lectura en la mira; acércate (0,3–3 m)."
            return
        }
        if step == .left {
            A = p; step = .right; message = "Ahora apunta al borde derecho."
        } else if step == .right, let A {
            B = p
            length = simd_distance(SIMD2(A.x, A.z), SIMD2(p.x, p.z))
            guard length > 0.05 else { message = "Los bordes están muy cerca."; step = .left; return }
            refY = min(A.y, p.y)
            bins.removeAll(); profile = []
            step = .scanning
            message = "Pasa el teléfono despacio a lo largo de la sección, de lado a lado."
        }
    }

    func restart() { step = .left; A = nil; B = nil; bins.removeAll(); profile = []; message = "" }

    private func process(_ frame: ARFrame) {
        guard step == .scanning, let A, let B else { return }
        counter += 1
        guard counter % 3 == 0 else { return }
        let u2 = simd_normalize(SIMD2(B.x - A.x, B.z - A.z))
        let n2 = SIMD2(-u2.y, u2.x)
        let L = length
        DepthSampler.forEachPoint(frame, step: 2, maxDepth: 3.5) { p in
            let v = SIMD2(p.x - A.x, p.z - A.z)
            guard abs(simd_dot(v, n2)) < 0.015 else { return }
            let s = simd_dot(v, u2)
            guard s > -0.15, s < L + 0.15 else { return }
            let k = Int((s * 100).rounded(.down))
            if (bins[k]?.count ?? 0) < 200 { bins[k, default: []].append(p.y) }
        }
        if counter % 9 == 0 { buildProfile() }
    }

    func buildProfile() {
        profile = bins.keys.sorted().compactMap { k in
            guard let ys = bins[k], ys.count >= 2 else { return nil }
            let med = Geometry.median(ys.map { Double($0) })
            return ProfilePoint(s: (Double(k) + 0.5) / 100, z: med - Double(refY))
        }
    }

    func savePointCloud() -> String? {
        guard let A, let B, !profile.isEmpty else { return nil }
        let u = simd_normalize(SIMD2(B.x - A.x, B.z - A.z))
        let pts = profile.map { p in
            SIMD3<Float>(A.x + u.x * Float(p.s), refY + Float(p.z), A.z + u.y * Float(p.s))
        }
        let file = "seccion_\(UUID().uuidString.prefix(6)).ply"
        do { try PLYWriter.writePoints(pts, to: FileStore.url(for: file)); return file } catch { return nil }
    }
}

struct SectionView: View {
    let project: Project
    @StateObject private var model = SectionModel()
    @EnvironmentObject private var location: LocationService
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @State private var showResult = false

    var body: some View {
        Group {
            if LiDARSession.isSupported {
                ZStack {
                    ARViewContainer(session: model.session).ignoresSafeArea()
                    Crosshair()
                    VStack {
                        ARStatusBar(session: model.session)
                        Spacer()
                        panel
                    }
                }
                .onAppear { model.start(); location.start() }
                .onDisappear { model.stop() }
            } else { NoLiDARView() }
        }
        .navigationTitle("Sección de surco / canal")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showResult) {
            SectionResultView(project: project, model: model) { showResult = false; dismiss() }
        }
    }

    private var panel: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch model.step {
            case .left:
                Text("Ubícate de frente a la sección. Apunta la mira al **borde izquierdo** (corona).")
                Button("Marcar borde izquierdo") { model.mark() }.buttonStyle(.borderedProminent)
            case .right:
                Text("Apunta la mira al **borde derecho**.")
                Button("Marcar borde derecho") { model.mark() }.buttonStyle(.borderedProminent)
            case .scanning:
                if model.profile.count > 3 {
                    ProfileChart(profile: model.profile, waterLevel: nil).frame(height: 130)
                }
                Text("\(model.profile.count) cm de perfil capturados").font(.caption)
                HStack {
                    Button("Reiniciar") { model.restart() }.buttonStyle(.bordered)
                    Button("Calcular") { model.buildProfile(); showResult = true }
                        .buttonStyle(.borderedProminent).disabled(model.profile.count < 5)
                }
            }
            if !model.message.isEmpty { Text(model.message).font(.caption).foregroundStyle(.secondary) }
        }
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        .padding()
    }
}

struct ProfileChart: View {
    let profile: [ProfilePoint]
    let waterLevel: Double?
    var body: some View {
        Chart {
            ForEach(profile) { p in
                LineMark(x: .value("Distancia (m)", p.s), y: .value("Cota (m)", p.z))
                    .foregroundStyle(.brown)
            }
            if let wl = waterLevel {
                RuleMark(y: .value("Nivel de agua", wl)).foregroundStyle(.blue).lineStyle(StrokeStyle(dash: [4, 3]))
            }
        }
        .chartXAxisLabel("s (m)")
        .chartYAxisLabel("z (m)")
    }
}

struct SectionResultView: View {
    let project: Project
    @ObservedObject var model: SectionModel
    var onDone: () -> Void
    @Environment(\.modelContext) private var ctx
    @EnvironmentObject private var location: LocationService
    @State private var name = ""
    @State private var lotID = ""
    @State private var type = "Surco"
    @State private var waterDepth = 0.0
    @State private var slope = 0.002
    @State private var n = 0.04
    @State private var notes = ""

    private var minZ: Double { model.profile.map(\.z).min() ?? 0 }
    private var fullDepth: Double { -minZ }
    private var waterLevel: Double { minZ + (waterDepth > 0 ? waterDepth : fullDepth) }
    private var r: SectionResult { Hydraulics.analyze(model.profile, waterLevel: waterLevel) }
    private var q: Double { Hydraulics.manning(area: r.area, radius: r.hydraulicRadius, slope: slope, n: n) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ProfileChart(profile: model.profile, waterLevel: waterLevel).frame(height: 180)
                }
                Section("Datos") {
                    TextField("Nombre (ej. Surco 3, lote 2)", text: $name)
                    LotPicker(projectID: project.id, lotID: $lotID)
                    Picker("Tipo", selection: $type) {
                        ForEach(["Surco", "Canal en tierra", "Canal revestido", "Cauce", "Cuneta"], id: \.self) { Text($0) }
                    }
                    NumberRow("Tirante de agua (m, 0 = lleno)", value: $waterDepth)
                    NumberRow("Pendiente S (m/m)", value: $slope)
                    NumberRow("n de Manning", value: $n)
                }
                Section {
                    LabeledContent("Profundidad total", value: String(format: "%.3f m", fullDepth))
                    LabeledContent("Ancho superficial T", value: String(format: "%.3f m", r.topWidth))
                    LabeledContent("Área hidráulica A", value: String(format: "%.4f m²", r.area))
                    LabeledContent("Perímetro mojado P", value: String(format: "%.3f m", r.wettedPerimeter))
                    LabeledContent("Radio hidráulico R", value: String(format: "%.4f m", r.hydraulicRadius))
                    LabeledContent("Caudal Q (Manning)", value: String(format: "%.2f L/s", q * 1000))
                    LabeledContent("Velocidad media", value: String(format: "%.3f m/s", r.area > 0 ? q / r.area : 0))
                } header: { Text("Resultados") } footer: {
                    Text("Q = (1/n)·A·R^(2/3)·S^(1/2). n típico: surco en tierra 0,03–0,05; concreto 0,013–0,017.")
                }
                Section("Notas") { TextField("Observaciones", text: $notes, axis: .vertical) }
            }
            .navigationTitle("Resultado de la sección")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Volver") { onDone() } }
                ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() } }
            }
        }
    }

    private func save() {
        let s = SectionRecord(projectID: project.id)
        s.name = name.isEmpty ? "Sección" : name
        s.lotID = lotID
        s.sectionType = type; s.topWidthM = r.topWidth; s.depthM = fullDepth
        s.waterDepthM = waterLevel - minZ; s.areaM2 = r.area; s.wettedPerimeterM = r.wettedPerimeter
        s.hydraulicRadiusM = r.hydraulicRadius; s.slope = slope; s.manningN = n
        s.flowLs = q * 1000; s.velocityMs = r.area > 0 ? q / r.area : 0
        s.notes = notes; s.latitude = location.lat; s.longitude = location.lon
        if let data = try? JSONEncoder().encode(model.profile), let str = String(data: data, encoding: .utf8) {
            s.profileJSON = str
        }
        ctx.insert(s)
        if let file = model.savePointCloud() {
            let scan = ScanRecord(projectID: project.id)
            scan.name = "Perfil \(s.name)"; scan.scanKind = "sección"; scan.fileName = file
            scan.pointCount = model.profile.count
            ctx.insert(scan)
        }
        try? ctx.save()
        onDone()
    }
}
