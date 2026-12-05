import SwiftUI
import SceneKit
import UniformTypeIdentifiers

// MARK: - Lectura de nubes de puntos (LAS 1.2–1.4 sin comprimir y PLY binario/ASCII)

struct PointCloud {
    var xyz: [SIMD3<Float>] = []
    var cls: [UInt8] = []
    var rgb: [SIMD3<Float>] = []
    var total = 0
    var origin = SIMD3<Double>(0, 0, 0)
    var info = ""
}

enum PointCloudReader {
    static let maxPoints = 1_500_000

    static func read(_ url: URL) throws -> PointCloud {
        let ext = url.pathExtension.lowercased()
        if ext == "laz" { throw APIError(message: "LAZ está comprimido. Ábrelo en el análisis (nube_clasificada.laz se puede convertir a .las con el análisis o CloudCompare).") }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        if ext == "las" { return try readLAS(data) }
        if ext == "ply" { return try readPLY(data) }
        throw APIError(message: "Formato no soportado (usa .las o .ply).")
    }

    // Lectores little-endian sin genéricos (compatibles con Swift 5 y 6)
    private static func u8(_ d: Data, _ o: Int) -> UInt64 { UInt64(d[d.startIndex + o]) }
    private static func u16(_ d: Data, _ o: Int) -> UInt16 { UInt16(u8(d, o) | u8(d, o + 1) << 8) }
    private static func u32(_ d: Data, _ o: Int) -> UInt32 { UInt32(u8(d, o) | u8(d, o + 1) << 8 | u8(d, o + 2) << 16 | u8(d, o + 3) << 24) }
    private static func u64(_ d: Data, _ o: Int) -> UInt64 { UInt64(u32(d, o)) | UInt64(u32(d, o + 4)) << 32 }
    private static func i32(_ d: Data, _ o: Int) -> Int32 { Int32(bitPattern: u32(d, o)) }
    private static func f64(_ d: Data, _ o: Int) -> Double { Double(bitPattern: u64(d, o)) }
    private static func f32(_ d: Data, _ o: Int) -> Float { Float(bitPattern: u32(d, o)) }

    static func readLAS(_ d: Data) throws -> PointCloud {
        guard d.count > 227, String(data: d.prefix(4), encoding: .ascii) == "LASF" else { throw APIError(message: "No es un archivo LAS válido.") }
        let minor = Int(u8(d, 25))
        let offset = Int(u32(d, 96))
        let format = Int(u8(d, 104) & 0x3F)
        let recLen = Int(u16(d, 105))
        var n = Int(u32(d, 107))
        if minor >= 4 && d.count > 255 { let n64 = Int(u64(d, 247)); if n64 > 0 { n = n64 } }
        let sx = f64(d, 131), sy = f64(d, 139), sz = f64(d, 147)
        let ox = f64(d, 155), oy = f64(d, 163), oz = f64(d, 171)
        let minX = f64(d, 187), minY = f64(d, 203), minZ = f64(d, 219)
        let rgbOffset: Int? = [2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30][format]
        let clsOffset = format >= 6 ? 16 : 15
        let step = max(1, n / maxPoints)
        var pc = PointCloud()
        pc.total = n; pc.origin = SIMD3(minX, minY, minZ)
        pc.xyz.reserveCapacity(n / step + 1)
        var i = 0
        while i < n {
            let o = offset + i * recLen
            if o + recLen > d.count { break }
            let x = Double(i32(d, o)) * sx + ox - minX
            let y = Double(i32(d, o + 4)) * sy + oy - minY
            let z = Double(i32(d, o + 8)) * sz + oz - minZ
            pc.xyz.append(SIMD3(Float(x), Float(z), Float(-y)))       // Y arriba en SceneKit
            pc.cls.append(format >= 6 ? UInt8(u8(d, o + clsOffset)) : (UInt8(u8(d, o + clsOffset)) & 0x1F))
            if let ro = rgbOffset {
                let r = Float(u16(d, o + ro)), g = Float(u16(d, o + ro + 2)), b = Float(u16(d, o + ro + 4))
                let s: Float = max(r, g, b) > 255 ? 65535 : 255
                pc.rgb.append(SIMD3(r / s, g / s, b / s))
            }
            i += step
        }
        pc.info = "LAS 1.\(minor) · formato \(format) · \(n) puntos (se muestran \(pc.xyz.count))"
        return pc
    }

    static func readPLY(_ d: Data) throws -> PointCloud {
        guard let endRange = d.range(of: Data("end_header\n".utf8)),
              let header = String(data: d[..<endRange.lowerBound], encoding: .ascii) else { throw APIError(message: "PLY inválido.") }
        var n = 0; var props: [(String, String)] = []; var inVertex = false; var binary = true
        for line in header.split(separator: "\n") {
            let t = line.split(separator: " ").map(String.init)
            if t.first == "format" { binary = t.count > 1 && t[1] == "binary_little_endian" }
            if t.first == "element" { inVertex = t.count > 2 && t[1] == "vertex"; if inVertex { n = Int(t[2]) ?? 0 } }
            if t.first == "property", inVertex, t.count >= 3, t[1] != "list" { props.append((t[1], t[2])) }
        }
        let size: [String: Int] = ["float": 4, "float32": 4, "double": 8, "float64": 8, "uchar": 1, "uint8": 1, "char": 1,
                                   "short": 2, "ushort": 2, "int": 4, "uint": 4, "int32": 4, "uint32": 4]
        var pc = PointCloud(); pc.total = n
        let step = max(1, n / maxPoints)
        let start = endRange.upperBound - d.startIndex
        var raw: [SIMD3<Double>] = []
        if binary {
            let rec = props.reduce(0) { $0 + (size[$1.0] ?? 4) }
            var offs: [String: (Int, String)] = [:]; var acc = 0
            for (t, name) in props { offs[name] = (acc, t); acc += size[t] ?? 4 }
            func val(_ o: Int, _ name: String) -> Double {
                guard let entry = offs[name] else { return 0 }
                let off = entry.0, t = entry.1
                switch t {
                case "double", "float64": return f64(d, o + off)
                case "uchar", "uint8": return Double(u8(d, o + off))
                default: return Double(f32(d, o + off))
                }
            }
            var i = 0
            while i < n {
                let o = start + i * rec
                if o + rec > d.count { break }
                raw.append(SIMD3(val(o, "x"), val(o, "y"), val(o, "z")))
                if offs["red"] != nil { pc.rgb.append(SIMD3(Float(val(o, "red") / 255), Float(val(o, "green") / 255), Float(val(o, "blue") / 255))) }
                i += step
            }
        } else {
            let body = String(decoding: d[(d.startIndex + start)...], as: UTF8.self).split(separator: "\n", maxSplits: n, omittingEmptySubsequences: true)
            for (k, line) in body.prefix(n).enumerated() where k % step == 0 {
                let v = line.split(separator: " ").compactMap { Double($0) }
                if v.count >= 3 { raw.append(SIMD3(v[0], v[1], v[2])) }
            }
        }
        guard !raw.isEmpty else { throw APIError(message: "El PLY no tiene puntos.") }
        let mn = raw.reduce(SIMD3(Double.infinity, .infinity, .infinity)) { pointwiseMin($0, $1) }
        pc.origin = mn
        // Las nubes del iPhone (ARKit) ya tienen Y vertical; las de dron/LAS, Z vertical
        let yUp = (raw.map { $0.y }.max()! - mn.y) < (raw.map { $0.z }.max()! - mn.z) * 0.5 ? false : true
        pc.xyz = raw.map { p in
            let q = p - mn
            return yUp ? SIMD3(Float(q.x), Float(q.y), Float(q.z)) : SIMD3(Float(q.x), Float(q.z), Float(-q.y))
        }
        pc.info = "PLY · \(n) puntos (se muestran \(pc.xyz.count))"
        return pc
    }
}

// MARK: - Visor 3D

enum CloudColor: String, CaseIterable, Identifiable {
    case altura = "Altura", clase = "Clasificación", rgb = "RGB"
    var id: String { rawValue }
}

struct PointCloudViewer: View {
    var initialURL: URL?
    @State private var cloud: PointCloud?
    @State private var error: String?
    @State private var colorMode: CloudColor = .altura
    @State private var pointSize: Double = 2
    @State private var importing = false
    @State private var scene = SCNScene()

    var body: some View {
        VStack(spacing: 0) {
            if let c = cloud {
                SceneView(scene: scene, options: [.allowsCameraControl, .autoenablesDefaultLighting])
                    .background(Color.black)
                VStack(alignment: .leading, spacing: 6) {
                    Text(c.info).font(.caption)
                    Picker("Color", selection: $colorMode) {
                        ForEach(CloudColor.allCases) { m in
                            if m != .clase || !c.cls.isEmpty, m != .rgb || !c.rgb.isEmpty { Text(m.rawValue).tag(m) }
                        }
                    }.pickerStyle(.segmented)
                    HStack { Text("Tamaño"); Slider(value: $pointSize, in: 1...8) }
                    Text("Pellizca para acercar · arrastra para girar · dos dedos para mover").font(.caption2).foregroundStyle(.secondary)
                }.padding()
            } else if let error {
                ContentUnavailableView("No se pudo abrir", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ContentUnavailableView("Visor de nubes de puntos", systemImage: "cube.transparent",
                                       description: Text("Abre un archivo .las (sin comprimir) o .ply: escaneos del iPhone, nubes de DJI Terra o resultados del análisis."))
            }
        }
        .navigationTitle("Nube de puntos")
        .toolbar { Button { importing = true } label: { Label("Abrir", systemImage: "folder") } }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data], allowsMultipleSelection: false) { r in
            if case .success(let urls) = r, let u = urls.first { load(u) }
        }
        .onChange(of: colorMode) { _, _ in rebuild() }
        .onChange(of: pointSize) { _, _ in rebuild() }
        .task { if let u = initialURL, cloud == nil { load(u) } }
    }

    private func load(_ url: URL) {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        do { cloud = try PointCloudReader.read(url); error = nil; rebuild() }
        catch { self.error = error.localizedDescription; cloud = nil }
    }

    private func rebuild() {
        guard let c = cloud, !c.xyz.isEmpty else { return }
        let maxY = c.xyz.map(\.y).max() ?? 1
        let colors: [SIMD3<Float>] = c.xyz.indices.map { i in
            switch colorMode {
            case .rgb where i < c.rgb.count: return c.rgb[i]
            case .clase where i < c.cls.count:
                switch c.cls[i] { case 2: return SIMD3(0.6, 0.45, 0.3); case 3, 4, 5: return SIMD3(0.2, 0.75, 0.25); case 6: return SIMD3(0.9, 0.3, 0.3); case 7, 18: return SIMD3(1, 0, 1); default: return SIMD3(0.75, 0.75, 0.75) }
            default:
                let t = maxY > 0 ? c.xyz[i].y / maxY : 0
                return SIMD3(min(1, 2 * t), min(1, 2 * (1 - abs(t - 0.5))), max(0, 1 - 2 * t))
            }
        }
        let vSrc = SCNGeometrySource(vertices: c.xyz.map { SCNVector3($0.x, $0.y, $0.z) })
        let cData = colors.withUnsafeBufferPointer { Data(buffer: $0) }
        let cSrc = SCNGeometrySource(data: cData, semantic: .color, vectorCount: colors.count, usesFloatComponents: true,
                                     componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: MemoryLayout<SIMD3<Float>>.stride)
        let idx = (0..<Int32(c.xyz.count)).map { $0 }
        let el = SCNGeometryElement(indices: idx, primitiveType: .point)
        el.pointSize = CGFloat(pointSize)
        el.minimumPointScreenSpaceRadius = CGFloat(pointSize)
        el.maximumPointScreenSpaceRadius = CGFloat(pointSize * 2)
        let geo = SCNGeometry(sources: [vSrc, cSrc], elements: [el])
        geo.firstMaterial?.lightingModel = .constant
        let s = SCNScene()
        s.background.contents = UIColor.black
        s.rootNode.addChildNode(SCNNode(geometry: geo))
        scene = s
    }
}
