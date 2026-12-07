import SwiftUI
import SwiftData
import ARKit

/// Escáner 3D general: reconstrucción de malla con LiDAR y exportación PLY para CloudCompare.
struct Scanner3DView: View {
    let project: Project
    @StateObject private var session = LiDARSession()
    @Environment(\.modelContext) private var ctx
    @State private var meshCount = 0
    @State private var name = ""
    @State private var askName = false
    @State private var lastFile: URL?
    @State private var info = "Recorre la zona despacio; las áreas escaneadas se cubren con malla."
    private let timer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        Group {
            if LiDARSession.isSupported {
                ZStack {
                    ARViewContainer(session: session).ignoresSafeArea()
                    VStack {
                        ARStatusBar(session: session, extra: "Bloques de malla: \(meshCount)")
                        Spacer()
                        VStack(alignment: .leading, spacing: 8) {
                            Text(info).font(.callout)
                            HStack {
                                Button("Reiniciar") { session.start(showMesh: true) }.buttonStyle(.bordered)
                                Button("Guardar PLY") { askName = true }.buttonStyle(.borderedProminent).disabled(meshCount == 0)
                                if let url = lastFile {
                                    ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }.buttonStyle(.bordered)
                                    NavigationLink { Lazy(PointCloudViewer(initialURL: url)) } label: { Image(systemName: "rotate.3d") }.buttonStyle(.bordered)
                                }
                            }
                        }
                        .padding()
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
                        .padding()
                    }
                }
                .onAppear { session.start(showMesh: true) }
                .onDisappear { session.pause() }
                .onReceive(timer) { _ in
                    meshCount = session.currentFrame?.anchors.filter { $0 is ARMeshAnchor }.count ?? 0
                }
            } else { NoLiDARView() }
        }
        .navigationTitle("Escáner 3D")
        .navigationBarTitleDisplayMode(.inline)
        .alert("Nombre del escaneo", isPresented: $askName) {
            TextField("Ej. Mango M-01", text: $name)
            Button("Guardar") { export() }
            Button("Cancelar", role: .cancel) {}
        }
    }

    private func export() {
        let anchors = session.currentFrame?.anchors.compactMap { $0 as? ARMeshAnchor } ?? []
        let safe = name.isEmpty ? "escaneo" : name.replacingOccurrences(of: " ", with: "_")
        let file = "malla_\(safe)_\(UUID().uuidString.prefix(6)).ply"
        do {
            let r = try PLYWriter.writeMesh(anchors, to: FileStore.url(for: file))
            let s = ScanRecord(projectID: project.id)
            s.name = name.isEmpty ? "Escaneo 3D" : name
            s.scanKind = "malla"; s.fileName = file; s.pointCount = r.vertices; s.faceCount = r.faces
            ctx.insert(s)
            try? ctx.save()
            lastFile = FileStore.url(for: file)
            info = "Guardado: \(r.vertices) vértices, \(r.faces) caras. Se subirá al PC al sincronizar."
        } catch {
            info = "Error al guardar: \(error.localizedDescription)"
        }
    }
}
