import SwiftUI
import SwiftData
import AVFoundation

// MARK: - App híbrida
//
// Toda la interfaz es la app web de Lumetra (la misma de GitHub Pages), servida desde el teléfono y
// actualizada sola desde GitHub. Solo lo que Safari no puede hacer se abre como pantalla nativa,
// desde el mismo botón que en la web: LiDAR (árbol, acopio, sección, escáner 3D), IA de enfermedades
// con Core ML y Face ID.

struct HybridRootView: View {
    @StateObject private var ctl: WebModuleController = {
        let c = WebModuleController()
        c.query = "app=1"
        return c
    }()
    @EnvironmentObject private var sync: SyncService
    @EnvironmentObject private var auth: AuthService
    @Environment(\.modelContext) private var ctx
    @Environment(\.scenePhase) private var phase
    @State private var newWeb = false

    var body: some View {
        WebModuleView(route: "", controller: ctl)
            .ignoresSafeArea()
            .background(Color(red: 0.06, green: 0.16, blue: 0.11).ignoresSafeArea())
            .sheet(item: $ctl.nativeRequest, onDismiss: { Task { await afterNative() } }) { req in
                NativeScreen(req: req)
            }
            .onReceive(NotificationCenter.default.publisher(for: .lumetraBridge)) { n in
                switch n.userInfo?["type"] as? String {
                case "session": auth.reloadFromStorage()
                case "logout": auth.logout()
                case "local": auth.useLocally()
                default: break
                }
            }
            .onOpenURL { url in
                // «Abrir en Lumetra LiDAR» (un archivo) o lumetra://compartido (desde la extensión)
                if url.isFileURL { IncomingFiles.accept(url) }
                IncomingFiles.collect()
                ctl.deliverShared()
            }
            .task {
                ctl.onLoaded = { IncomingFiles.collect(); ctl.deliverShared() }
                // permisos al primer uso: cámara (fotos, clinómetro, LiDAR) y ubicación (GPS de cada registro)
                if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
                    _ = await AVCaptureDevice.requestAccess(for: .video)
                }
                LocationService.shared.requestPermission()
                newWeb = await WebBundle.update()
                if auth.isLoggedIn && !auth.isLocalMode { await sync.autoSync(ctx) }
            }
            .onChange(of: phase) { _, p in
                guard p == .active else { return }
                if IncomingFiles.collect() > 0 { ctl.deliverShared() }
                if newWeb {
                    // versión nueva de la interfaz descargada: se aplica al volver a la app
                    newWeb = false
                    LocalWebServer.shared.root = WebBundle.root
                    ctl.webView?.reload()
                }
                Task { if await WebBundle.update() { newWeb = true } }
            }
    }

    private func afterNative() async {
        if auth.isLoggedIn && !auth.isLocalMode { await sync.syncAll(ctx) }
        ctl.webSync()
    }
}

struct NativeScreen: View {
    let req: NativeRequest
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @State private var project: Project?
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            content
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { dismiss() } label: { Label("Volver", systemImage: "chevron.backward") }
                    }
                }
        }
        .onAppear {
            if !loaded { project = findOrCreate(); loaded = true }
        }
    }

    @ViewBuilder private var content: some View {
        if req.key == "ajustes" || req.key == "faceid" {
            NativeSettingsView()
        } else if let p = project {
            switch req.key {
            case "arbol": TreeMeasureView(project: p)
            case "acopio": StockpileView(project: p)
            case "seccion": SectionView(project: p)
            case "escaner": Scanner3DView(project: p)
            case "ia": CropHealthView(project: p)
            default: ContentUnavailableView("Función no disponible", systemImage: "questionmark.app")
            }
        } else if loaded {
            ContentUnavailableView("Abre primero un proyecto", systemImage: "folder", description: Text("Esta medición se guarda dentro de un proyecto."))
        } else {
            ProgressView()
        }
    }

    /// El proyecto de la web en la base del teléfono (si aún no llegó por la nube, se crea con el mismo id).
    private func findOrCreate() -> Project? {
        guard let id = UUID(uuidString: req.pid) else { return nil }
        let d = FetchDescriptor<Project>(predicate: #Predicate<Project> { $0.id == id })
        if let p = try? ctx.fetch(d).first { return p }
        let p = Project(id: id, name: req.projectName.isEmpty ? "Proyecto" : req.projectName)
        p.synced = true   // ya existe en la web: no se sobrescribe en la nube
        ctx.insert(p)
        try? ctx.save()
        return p
    }
}

/// Ajustes que solo existen en el iPhone.
struct NativeSettingsView: View {
    @AppStorage("dbhHeight") private var dbhHeight = 1.3
    @AppStorage("woodDensity") private var rho = 0.55
    @AppStorage("rootShoot") private var rs = 0.24
    @AppStorage("carbonFraction") private var cf = 0.47
    @AppStorage("faceIDLock") private var faceIDLock = false

    var body: some View {
        Form {
            Section("Seguridad") {
                Toggle("Bloquear la app con Face ID", isOn: $faceIDLock)
            }
            Section {
                NumberRow("Altura de medición del diámetro (m)", value: $dbhHeight)
                NumberRow("Densidad de madera ρ (g/cm³)", value: $rho)
                NumberRow("Relación raíz:tallo", value: $rs)
                NumberRow("Fracción de carbono", value: $cf)
            } header: { Text("Valores por defecto – medición con LiDAR") }
            Section {
                NavigationLink { Lazy(ModelsInfoView()) } label: { Label("Modelos de IA", systemImage: "brain") }
                LabeledContent("Versión de la app", value: AppConfig.appVersion)
                LabeledContent("Versión de la interfaz", value: WebBundle.build > 0 ? "web \(WebBundle.build)" : "la incluida en la app")
            }
        }
        .navigationTitle("Ajustes del iPhone")
    }
}
