import SwiftUI
import SwiftData
import ARKit
import simd

/// Volumen de un acopio: grilla de alturas máximas (celdas de 5 cm) dentro de un círculo,
/// sobre el nivel de suelo estimado en un anillo exterior.
final class StockpileModel: ObservableObject {
    enum Step { case center, scanning }
    let session = LiDARSession()
    @Published var step: Step = .center
    @Published var radius: Float = 1.5
    @Published var result: HeightGrid.VolumeResult?
    @Published var message = ""
    private var center: SIMD2<Float>?
    private var grid = HeightGrid(cell: 0.05)
    private var counter = 0

    func start() {
        session.start()
        session.frameHandler = { [weak self] f in self?.process(f) }
    }
    func stop() { session.pause() }

    func setCenter() {
        guard let f = session.currentFrame, let p = DepthSampler.centerPoint(f) else {
            message = "Apunta la mira al centro del acopio."
            return
        }
        center = SIMD2(p.x, p.z)
        grid.reset(); result = nil
        step = .scanning
        message = "Rodea el acopio despacio, cubriendo también 30 cm de suelo alrededor."
    }

    func restart() { step = .center; grid.reset(); result = nil; center = nil }

    private func process(_ frame: ARFrame) {
        guard step == .scanning, let c = center else { return }
        counter += 1
        guard counter % 4 == 0 else { return }
        let lim = radius + 0.35
        DepthSampler.forEachPoint(frame, step: 3) { p in
            let dx = p.x - c.x, dz = p.z - c.y
            if dx * dx + dz * dz <= lim * lim { grid.add(x: p.x, y: p.y, z: p.z) }
        }
        if counter % 12 == 0 { recompute() }
    }

    func recompute() {
        guard let c = center else { return }
        result = grid.volume(center: c, radius: radius, fallbackGround: session.groundY)
    }

    func savePointCloud() -> (String, Int)? {
        guard let c = center else { return nil }
        let pts: [SIMD3<Float>] = grid.maxY.compactMap { k, y in
            let xz = grid.center(of: k)
            return simd_distance(xz, c) <= radius + 0.3 ? SIMD3(xz.x, y, xz.y) : nil
        }
        guard !pts.isEmpty else { return nil }
        let file = "acopio_\(UUID().uuidString.prefix(6)).ply"
        do { try PLYWriter.writePoints(pts, to: FileStore.url(for: file)); return (file, pts.count) } catch { return nil }
    }
}

struct StockpileView: View {
    let project: Project
    @StateObject private var model = StockpileModel()
    @EnvironmentObject private var location: LocationService
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @State private var showSave = false
    @State private var name = ""
    @State private var material = "Arena"
    @State private var density = 1.5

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
        .navigationTitle("Volumen de acopio")
        .navigationBarTitleDisplayMode(.inline)
        .alert("Guardar acopio", isPresented: $showSave) {
            TextField("Nombre", text: $name)
            TextField("Material", text: $material)
            Button("Guardar") { save() }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(String(format: "Volumen: %.3f m³", model.result?.volume ?? 0))
        }
    }

    private var panel: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(String(format: "Radio del área: %.1f m", model.radius))
                Slider(value: $model.radius, in: 0.3...6, step: 0.1)
                    .onChange(of: model.radius) { _, _ in model.recompute() }
            }
            switch model.step {
            case .center:
                Text("Apunta la mira al centro del montón y fíjalo. Ajusta el radio para que cubra toda la base.")
                    .font(.callout)
                HStack {
                    Button("Fijar suelo aquí") { _ = model.session.setGroundAtCenter() }.buttonStyle(.bordered)
                    Button("Fijar centro") { model.setCenter() }.buttonStyle(.borderedProminent)
                }
            case .scanning:
                if let r = model.result {
                    Text(String(format: "%.3f m³", r.volume)).font(.title.bold())
                    Text(String(format: "Altura máx. %.2f m · cobertura %.0f%%", r.maxHeight, r.coverage * 100)).font(.caption)
                    if r.coverage < 0.8 { Text("Cobertura baja: sigue rodeando el acopio.").font(.caption).foregroundStyle(.orange) }
                    HStack {
                        Text("Densidad aparente (t/m³)")
                        TextField("1.5", value: $density, format: .number).keyboardType(.decimalPad).frame(width: 60)
                        Spacer()
                        Text(String(format: "≈ %.2f t", r.volume * density)).bold()
                    }.font(.callout)
                } else {
                    Text("Recolectando puntos… (se necesita ver suelo alrededor)")
                }
                HStack {
                    Button("Reiniciar") { model.restart() }.buttonStyle(.bordered)
                    Button("Guardar") { showSave = true }.buttonStyle(.borderedProminent).disabled(model.result == nil)
                }
            }
            if !model.message.isEmpty { Text(model.message).font(.caption).foregroundStyle(.secondary) }
        }
        .padding()
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        .padding()
    }

    private func save() {
        guard let r = model.result else { return }
        let s = StockpileRecord(projectID: project.id)
        s.name = name.isEmpty ? "Acopio" : name
        s.material = material; s.volumeM3 = r.volume; s.radiusM = Double(model.radius)
        s.maxHeightM = r.maxHeight; s.coveragePct = r.coverage * 100
        s.bulkDensity = density; s.massT = r.volume * density
        s.latitude = location.lat; s.longitude = location.lon
        ctx.insert(s)
        if let saved = model.savePointCloud() {
            let scan = ScanRecord(projectID: project.id)
            scan.name = "Acopio \(s.name)"; scan.scanKind = "acopio"; scan.fileName = saved.0; scan.pointCount = saved.1
            ctx.insert(scan)
        }
        try? ctx.save()
        dismiss()
    }
}
