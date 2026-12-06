import ARKit
import RealityKit
import SwiftUI
import simd

/// Sesión AR compartida: LiDAR (sceneDepth), malla, planos horizontales (suelo) y estado de seguimiento.
final class LiDARSession: NSObject, ObservableObject, ARSessionDelegate {
    let arView: ARView
    @Published var trackingText = "Iniciando…"
    @Published var trackingOK = false
    @Published var centerDistance: Float?
    @Published var groundY: Float?
    @Published var groundManual = false
    /// Se llama en el hilo principal, con a lo sumo un cuadro pendiente (los demás se descartan).
    var frameHandler: ((ARFrame) -> Void)?
    private var frameIndex = 0
    private var handlerBusy = false
    private let arQueue = DispatchQueue(label: "lumetra.lidar", qos: .userInitiated)

    static var isSupported: Bool { ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) }

    override init() {
        arView = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
        super.init()
        // Callbacks de ARKit en una cola propia: el hilo principal queda libre para la interfaz
        // y no se acumulan ARFrames retenidos (eso congela la cámara).
        arView.session.delegateQueue = arQueue
        arView.session.delegate = self
        arView.renderOptions.insert(.disableMotionBlur)
    }

    func start(showMesh: Bool = false) {
        guard LiDARSession.isSupported else {
            trackingText = "Este dispositivo no tiene LiDAR"
            return
        }
        let config = ARWorldTrackingConfiguration()
        config.frameSemantics.insert(.sceneDepth)
        config.planeDetection = [.horizontal]
        if showMesh, ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) {
            config.sceneReconstruction = .mesh
            arView.debugOptions.insert(.showSceneUnderstanding)
        }
        groundY = nil
        groundManual = false
        trackingText = "Iniciando…"
        // Arranca en el siguiente ciclo, cuando la vista AR ya está en pantalla.
        DispatchQueue.main.async { [weak self] in
            self?.arView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
        }
    }

    func pause() {
        frameHandler = nil
        arView.session.pause()
    }

    var currentFrame: ARFrame? { arView.session.currentFrame }

    /// Fija el suelo en el punto al que apunta la mira.
    func setGroundAtCenter() -> Bool {
        guard let f = currentFrame, let p = DepthSampler.centerPoint(f) else { return false }
        groundY = p.y
        groundManual = true
        return true
    }

    // MARK: ARSessionDelegate (cola lumetra.lidar; lo publicado pasa al hilo principal)

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        frameIndex += 1
        if frameIndex % 6 == 0 {
            let d = DepthSampler.centerDepth(frame)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                if let d, let c = self.centerDistance, abs(c - d) < 0.005 { return }
                self.centerDistance = d
            }
        }
        guard !handlerBusy else { return }
        handlerBusy = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.frameHandler?(frame)
            self.arQueue.async { self.handlerBusy = false }
        }
    }

    func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        let ok: Bool
        let text: String
        switch camera.trackingState {
        case .normal:
            ok = true; text = "Seguimiento OK"
        case .notAvailable:
            ok = false; text = "Seguimiento no disponible"
        case .limited(let reason):
            ok = false
            switch reason {
            case .excessiveMotion: text = "Muévete más despacio"
            case .insufficientFeatures: text = "Poca textura: apunta a otra zona"
            case .initializing: text = "Iniciando: mueve el teléfono suavemente"
            case .relocalizing: text = "Relocalizando…"
            @unknown default: text = "Seguimiento limitado"
            }
        }
        DispatchQueue.main.async { [weak self] in
            self?.trackingOK = ok
            self?.trackingText = text
        }
    }

    func session(_ session: ARSession, didAdd anchors: [ARAnchor]) { updateGround(anchors) }
    func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) { updateGround(anchors) }

    func session(_ session: ARSession, didFailWithError error: Error) {
        let msg = "Error AR: \(error.localizedDescription)"
        DispatchQueue.main.async { [weak self] in self?.trackingText = msg }
    }

    func sessionWasInterrupted(_ session: ARSession) {
        DispatchQueue.main.async { [weak self] in
            self?.trackingOK = false
            self?.trackingText = "Cámara interrumpida"
        }
    }

    private func updateGround(_ anchors: [ARAnchor]) {
        var lowest: Float?
        for case let plane as ARPlaneAnchor in anchors where plane.alignment == .horizontal {
            let y = plane.transform.columns.3.y
            lowest = min(lowest ?? y, y)
        }
        guard let y = lowest else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.groundManual else { return }
            if let g = self.groundY, y >= g - 0.005 { return }
            self.groundY = y
        }
    }
}

// MARK: - Lectura del mapa de profundidad

struct Intrinsics { var fx: Float; var fy: Float; var cx: Float; var cy: Float }

enum DepthSampler {
    static func intrinsics(_ frame: ARFrame, w: Int, h: Int) -> Intrinsics {
        let K = frame.camera.intrinsics
        let res = frame.camera.imageResolution
        let sx = Float(w) / Float(res.width), sy = Float(h) / Float(res.height)
        return Intrinsics(fx: K[0][0] * sx, fy: K[1][1] * sy, cx: K[2][0] * sx, cy: K[2][1] * sy)
    }

    /// Recorre el mapa de profundidad y entrega cada punto en coordenadas de mundo (m, eje Y vertical).
    static func forEachPoint(_ frame: ARFrame, step: Int = 3, minConfidence: Int = 2, maxDepth: Float = 5.0,
                             _ body: (SIMD3<Float>) -> Void) {
        guard let sd = frame.sceneDepth else { return }
        let depthMap = sd.depthMap
        CVPixelBufferLockBaseAddress(depthMap, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(depthMap, .readOnly) }
        let w = CVPixelBufferGetWidth(depthMap), h = CVPixelBufferGetHeight(depthMap)
        let dRow = CVPixelBufferGetBytesPerRow(depthMap)
        guard let dBase = CVPixelBufferGetBaseAddress(depthMap) else { return }

        var cBase: UnsafeMutableRawPointer? = nil
        var cRow = 0
        if let conf = sd.confidenceMap {
            CVPixelBufferLockBaseAddress(conf, .readOnly)
            cBase = CVPixelBufferGetBaseAddress(conf)
            cRow = CVPixelBufferGetBytesPerRow(conf)
        }
        defer { if let conf = sd.confidenceMap { CVPixelBufferUnlockBaseAddress(conf, .readOnly) } }

        let K = intrinsics(frame, w: w, h: h)
        let T = frame.camera.transform
        for v in Swift.stride(from: 0, to: h, by: step) {
            let row = dBase.advanced(by: v * dRow).assumingMemoryBound(to: Float32.self)
            for u in Swift.stride(from: 0, to: w, by: step) {
                let d = row[u]
                if !(d > 0.05 && d < maxDepth) { continue }
                if let cb = cBase {
                    let c = cb.advanced(by: v * cRow).assumingMemoryBound(to: UInt8.self)[u]
                    if Int(c) < minConfidence { continue }
                }
                let x = (Float(u) + 0.5 - K.cx) * d / K.fx
                let y = -(Float(v) + 0.5 - K.cy) * d / K.fy
                let p = T * SIMD4<Float>(x, y, -d, 1)
                body(SIMD3<Float>(p.x, p.y, p.z))
            }
        }
    }

    /// Profundidad (mediana 5×5) en el centro de la imagen.
    static func centerDepth(_ frame: ARFrame) -> Float? {
        guard let sd = frame.sceneDepth else { return nil }
        let m = sd.depthMap
        CVPixelBufferLockBaseAddress(m, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(m, .readOnly) }
        let w = CVPixelBufferGetWidth(m), h = CVPixelBufferGetHeight(m), rb = CVPixelBufferGetBytesPerRow(m)
        guard let base = CVPixelBufferGetBaseAddress(m) else { return nil }
        var vals = [Float]()
        for v in (h / 2 - 2)...(h / 2 + 2) {
            let row = base.advanced(by: v * rb).assumingMemoryBound(to: Float32.self)
            for u in (w / 2 - 2)...(w / 2 + 2) where row[u] > 0.05 { vals.append(row[u]) }
        }
        guard !vals.isEmpty else { return nil }
        vals.sort()
        return vals[vals.count / 2]
    }

    /// Punto de mundo en el centro de la mira.
    static func centerPoint(_ frame: ARFrame) -> SIMD3<Float>? {
        guard let d = centerDepth(frame), let sd = frame.sceneDepth else { return nil }
        let w = CVPixelBufferGetWidth(sd.depthMap), h = CVPixelBufferGetHeight(sd.depthMap)
        let K = intrinsics(frame, w: w, h: h)
        let u = Float(w) / 2, v = Float(h) / 2
        let x = (u - K.cx) * d / K.fx, y = -(v - K.cy) * d / K.fy
        let p = frame.camera.transform * SIMD4<Float>(x, y, -d, 1)
        return SIMD3(p.x, p.y, p.z)
    }

    static func cameraPosition(_ frame: ARFrame) -> SIMD3<Float> {
        let c = frame.camera.transform.columns.3
        return SIMD3(c.x, c.y, c.z)
    }

    /// Ángulo de elevación (rad) de la dirección de vista de la cámara.
    static func elevation(_ frame: ARFrame) -> Float {
        let c = frame.camera.transform.columns.2
        let f = simd_normalize(SIMD3(-c.x, -c.y, -c.z))
        return asin(max(-1, min(1, f.y)))
    }
}

// MARK: - Exportación PLY (binario, compatible con CloudCompare)

enum PLYWriter {
    static func writePoints(_ pts: [SIMD3<Float>], to url: URL) throws {
        var data = Data("ply\nformat binary_little_endian 1.0\ncomment LiDAR Agro\nelement vertex \(pts.count)\nproperty float x\nproperty float y\nproperty float z\nend_header\n".utf8)
        data.reserveCapacity(data.count + pts.count * 12)
        for p in pts {
            var a = [p.x, p.y, p.z]
            a.withUnsafeBytes { data.append(contentsOf: $0) }
        }
        try data.write(to: url, options: .atomic)
    }

    /// Exporta las mallas reconstruidas por ARKit (coordenadas de mundo).
    static func writeMesh(_ anchors: [ARMeshAnchor], to url: URL) throws -> (vertices: Int, faces: Int) {
        var verts: [SIMD3<Float>] = []
        var faces: [UInt32] = []
        for a in anchors {
            let g = a.geometry
            let base = UInt32(verts.count)
            let vs = g.vertices
            let vptr = vs.buffer.contents()
            for i in 0..<vs.count {
                let p = vptr.advanced(by: vs.offset + vs.stride * i).assumingMemoryBound(to: Float.self)
                let w = a.transform * SIMD4<Float>(p[0], p[1], p[2], 1)
                verts.append(SIMD3(w.x, w.y, w.z))
            }
            let fe = g.faces
            let fptr = fe.buffer.contents()
            let ipf = fe.indexCountPerPrimitive
            for f in 0..<fe.count {
                for k in 0..<ipf {
                    let off = (f * ipf + k) * fe.bytesPerIndex
                    let idx: UInt32 = fe.bytesPerIndex == 2
                        ? UInt32(fptr.advanced(by: off).assumingMemoryBound(to: UInt16.self).pointee)
                        : fptr.advanced(by: off).assumingMemoryBound(to: UInt32.self).pointee
                    faces.append(base + idx)
                }
            }
        }
        let nFaces = faces.count / 3
        var data = Data("ply\nformat binary_little_endian 1.0\ncomment LiDAR Agro malla\nelement vertex \(verts.count)\nproperty float x\nproperty float y\nproperty float z\nelement face \(nFaces)\nproperty list uchar uint vertex_indices\nend_header\n".utf8)
        for p in verts {
            var a = [p.x, p.y, p.z]
            a.withUnsafeBytes { data.append(contentsOf: $0) }
        }
        for f in 0..<nFaces {
            data.append(3)
            var tri = [faces[f * 3], faces[f * 3 + 1], faces[f * 3 + 2]]
            tri.withUnsafeBytes { data.append(contentsOf: $0) }
        }
        try data.write(to: url, options: .atomic)
        return (verts.count, nFaces)
    }
}

// MARK: - Vistas AR reutilizables

/// La ARView va dentro de un UIView simple con tamaño fijado por SwiftUI: así SwiftUI nunca le
/// pregunta su tamaño a RealityKit (eso provocaba un ciclo infinito de layout que congelaba la app).
final class ARHostView: UIView {
    let arView: ARView
    init(arView: ARView) {
        self.arView = arView
        super.init(frame: .zero)
        backgroundColor = .black
        clipsToBounds = true
        arView.removeFromSuperview()
        arView.translatesAutoresizingMaskIntoConstraints = true
        arView.autoresizingMask = []
        addSubview(arView)
    }
    required init?(coder: NSCoder) { fatalError() }
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: UIView.noIntrinsicMetric) }
    override func layoutSubviews() {
        super.layoutSubviews()
        if arView.frame != bounds { arView.frame = bounds }
    }
}

struct ARViewContainer: UIViewRepresentable {
    let session: LiDARSession
    func makeUIView(context: Context) -> ARHostView { ARHostView(arView: session.arView) }
    func updateUIView(_ uiView: ARHostView, context: Context) {}
    @available(iOS 16.0, *)
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: ARHostView, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? UIScreen.main.bounds.width,
               height: proposal.height ?? UIScreen.main.bounds.height)
    }
}

struct Crosshair: View {
    var body: some View {
        ZStack {
            Circle().stroke(.white, lineWidth: 2).frame(width: 26, height: 26)
            Circle().fill(.red).frame(width: 5, height: 5)
        }
        .shadow(radius: 2)
        .allowsHitTesting(false)
    }
}

struct ARStatusBar: View {
    @ObservedObject var session: LiDARSession
    var extra: String = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Circle().fill(session.trackingOK ? .green : .orange).frame(width: 8, height: 8)
                Text(session.trackingText)
                Spacer()
                if let d = session.centerDistance { Text(String(format: "Mira: %.2f m", d)) }
            }
            HStack {
                Text(session.groundY == nil ? "Suelo: no detectado" : (session.groundManual ? "Suelo: fijado a mano" : "Suelo: detectado"))
                Spacer()
                if !extra.isEmpty { Text(extra) }
            }
        }
        .font(.caption.monospacedDigit())
        .padding(8)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 10))
        .padding(.horizontal)
    }
}

struct NoLiDARView: View {
    var body: some View {
        ContentUnavailableView("Se requiere LiDAR",
                               systemImage: "sensor",
                               description: Text("Esta herramienta necesita un iPhone Pro o iPad Pro con escáner LiDAR."))
    }
}
