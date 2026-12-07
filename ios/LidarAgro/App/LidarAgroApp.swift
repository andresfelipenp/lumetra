import SwiftUI
import SwiftData
import LocalAuthentication

@main
struct LidarAgroApp: App {
    @StateObject private var auth = AuthService()
    @StateObject private var sync = SyncService()
    // Sin @StateObject: si la App observara el GPS, cada lectura reconstruía TODA la interfaz
    // (bucle de actualización que congelaba cualquier pantalla, watchdog 0x8BADF00D).
    private let location = LocationService.shared
    @StateObject private var lock = AppLock()
    @State private var showSplash = true
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ZStack {
                RootView()
                if lock.isLocked && auth.isLoggedIn {
                    LockView(lock: lock).transition(.opacity).zIndex(2)
                }
                if showSplash {
                    SplashView { withAnimation(.easeOut(duration: 0.45)) { showSplash = false } }
                        .transition(.opacity)
                        .zIndex(1)
                }
            }
            .environmentObject(auth)
            .environmentObject(sync)
            .environmentObject(location)
            .tint(Brand.green)
            .onAppear { lock.lockIfEnabled() }
            .onChange(of: phase) { _, p in if p == .background { lock.lockIfEnabled(); location.stop() } }
        }
        .modelContainer(for: [Project.self, TreeRecord.self, StockpileRecord.self, SectionRecord.self,
                              CropObservation.self, ScanRecord.self, Lot.self, FieldActivity.self, SoilSample.self, ControlPoint.self])
    }
}

enum Brand {
    static let green = Color(red: 0.12, green: 0.46, blue: 0.26)
    static let dark = Color(red: 0.04, green: 0.20, blue: 0.14)
    static let leaf = Color(red: 0.55, green: 0.86, blue: 0.48)
    static let wave = Color(red: 0.60, green: 0.90, blue: 0.75)
    static let laser = Color(red: 0.93, green: 0.33, blue: 0.22)
}

// MARK: - Bloqueo con Face ID / código del iPhone

final class AppLock: ObservableObject {
    @Published var isLocked = false
    var enabled: Bool { UserDefaults.standard.bool(forKey: "faceIDLock") }

    func lockIfEnabled() { if enabled { isLocked = true } }

    @MainActor
    func unlock() async {
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { isLocked = false; return }
        do {
            if try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Desbloquear Lumetra") {
                isLocked = false
            }
        } catch { }
    }
}

struct LockView: View {
    @ObservedObject var lock: AppLock
    var body: some View {
        ZStack {
            LinearGradient(colors: [Brand.dark, Brand.green], startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            VStack(spacing: 16) {
                Image("Logo").resizable().scaledToFit().frame(width: 90, height: 90)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                Text(Creator.appName).font(.title.bold()).foregroundStyle(.white)
                Button { Task { await lock.unlock() } } label: {
                    Label("Desbloquear", systemImage: "faceid").font(.headline).padding(.horizontal, 24).padding(.vertical, 12)
                        .background(.white, in: Capsule()).foregroundStyle(Brand.green)
                }
            }
        }
        .task { await lock.unlock() }
    }
}

// MARK: - Animación de entrada

struct SplashView: View {
    var onFinish: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var logoScale: CGFloat = 0.55
    @State private var logoRotation: Double = -25
    @State private var logoOpacity: Double = 0
    @State private var pulse = false
    @State private var titleOpacity: Double = 0
    @State private var titleOffset: CGFloat = 18
    @State private var breathe = false

    var body: some View {
        ZStack {
            LinearGradient(colors: [Brand.dark, Brand.green], startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            GeometryReader { geo in
                let emitter = CGPoint(x: geo.size.width / 2, y: geo.size.height * 0.62)
                ForEach(0..<3, id: \.self) { i in
                    Circle()
                        .stroke(Brand.wave.opacity(pulse ? 0 : 0.55), lineWidth: 6)
                        .frame(width: 60, height: 60)
                        .scaleEffect(pulse ? 9 : 0.2)
                        .position(emitter)
                        .animation(reduceMotion ? nil :
                                   Animation.easeOut(duration: 1.6).delay(Double(i) * 0.35).repeatCount(2, autoreverses: false),
                                   value: pulse)
                }
                Circle().fill(Brand.laser).frame(width: 18, height: 18).position(emitter)
                    .opacity(logoOpacity)
            }
            VStack(spacing: 18) {
                Image("Logo")
                    .resizable().scaledToFit()
                    .frame(width: 170, height: 170)
                    .clipShape(RoundedRectangle(cornerRadius: 38, style: .continuous))
                    .shadow(color: .black.opacity(0.35), radius: 18, y: 8)
                    .scaleEffect(logoScale)
                    .scaleEffect(breathe ? 1.06 : 1)
                    .rotationEffect(.degrees(logoRotation))
                    .opacity(logoOpacity)
                VStack(spacing: 4) {
                    Text(Creator.appName).font(.system(size: 34, weight: .heavy, design: .rounded)).foregroundStyle(.white)
                    Text(Creator.tagline).font(.subheadline).foregroundStyle(.white.opacity(0.8))
                }
                .opacity(titleOpacity)
                .offset(y: titleOffset)
            }
            .offset(y: -60)
            VStack {
                Spacer()
                Text("por \(Creator.name)").font(.footnote).foregroundStyle(.white.opacity(0.7))
                    .opacity(titleOpacity).padding(.bottom, 24)
            }
        }
        .onAppear {
            if reduceMotion {
                logoScale = 1; logoRotation = 0; logoOpacity = 1; titleOpacity = 1; titleOffset = 0
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: onFinish)
                return
            }
            withAnimation(.spring(response: 0.7, dampingFraction: 0.55)) {
                logoScale = 1; logoRotation = 0; logoOpacity = 1
            }
            pulse = true
            withAnimation(.easeOut(duration: 0.6).delay(0.45)) { titleOpacity = 1; titleOffset = 0 }
            // latido del logo, igual que en la web
            withAnimation(.easeInOut(duration: 0.8).delay(0.9).repeatForever(autoreverses: true)) { breathe = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.3, execute: onFinish)
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var auth: AuthService
    var body: some View {
        // App híbrida: la interfaz (incluido el ingreso) es la web; LiDAR, IA y Face ID son nativos.
        HybridRootView()
    }
}

struct MainTabView: View {
    @EnvironmentObject private var sync: SyncService
    @Environment(\.modelContext) private var ctx
    @Environment(\.scenePhase) private var phase
    @State private var update: AppUpdate?
    @State private var globalMessage = ""
    @EnvironmentObject private var auth: AuthService

    var body: some View {
        VStack(spacing: 0) {
            // Avisos fuera del TabView (safeAreaInset sobre el TabView puede provocar ciclos de layout)
            if !globalMessage.isEmpty {
                Label(globalMessage, systemImage: "megaphone").font(.footnote).frame(maxWidth: .infinity).padding(8)
                    .background(.yellow.opacity(0.85)).foregroundStyle(.black)
            }
            if let u = update {
                Link(destination: u.url) {
                    Label("Nueva versión \(u.version) disponible · toca para descargar", systemImage: "arrow.down.app")
                        .font(.footnote.bold()).frame(maxWidth: .infinity).padding(8)
                        .background(Brand.green).foregroundStyle(.white)
                }
            }
            TabView {
                ProjectsView().tabItem { Label("Proyectos", systemImage: "folder") }
                NavigationStack { WebModuleScreen(route: "#/mapa", fallbackTitle: "Mapa") }.tabItem { Label("Mapa", systemImage: "map") }
                CalculatorsView().tabItem { Label("Herramientas", systemImage: "wrench.and.screwdriver") }
                SettingsView().tabItem { Label("Perfil", systemImage: "person.crop.circle") }
            }
        }
        .task {
            try? await auth.refreshProfile()
            guard auth.isLoggedIn else { return }
            await sync.autoSync(ctx)
            update = await UpdateChecker.check()
            if let cfg = try? await AdminService.config(), let m = cfg["mensaje_global"] as? String { globalMessage = m }
        }
        .onChange(of: phase) { _, p in
            if p == .active {
                Task {
                    try? await auth.refreshProfile()
                    if auth.isLoggedIn { await sync.autoSync(ctx) }
                }
            }
        }
    }
}

// MARK: - Ingreso / registro

struct LoginView: View {
    @EnvironmentObject private var auth: AuthService
    @EnvironmentObject private var sync: SyncService
    @State private var isRegister = false
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @State private var info: String?
    @State private var busy = false
    @State private var showConfig = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 8) {
                        Image("Logo").resizable().scaledToFit().frame(width: 96, height: 96)
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                        Text(Creator.appName).font(.largeTitle.bold())
                        Text("Árboles y CO₂ · NDVI satelital · Diagnóstico con IA · Lotes · Suelos · Riego")
                            .font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }.frame(maxWidth: .infinity).padding(.vertical)
                }
                Section {
                    Picker("", selection: $isRegister) {
                        Text("Ingresar").tag(false)
                        Text("Crear cuenta").tag(true)
                    }.pickerStyle(.segmented)
                    if isRegister { TextField("Nombre", text: $name).textContentType(.name) }
                    TextField("Correo", text: $email)
                        .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .textContentType(.username)
                    SecureField("Contraseña (mín. 6)", text: $password)
                        .textContentType(isRegister ? .newPassword : .password)
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack {
                            Spacer()
                            if busy { ProgressView() } else { Text(isRegister ? "Crear cuenta" : "Ingresar").bold() }
                            Spacer()
                        }
                    }
                    .disabled(busy || email.isEmpty || password.count < (isRegister ? 8 : 6) || (isRegister && name.isEmpty))
                    if let error { Text(error).foregroundStyle(.red).font(.caption) }
                    if let info { Text(info).font(.caption) }
                    if let n = auth.notice { Text(n).foregroundStyle(.orange).font(.caption) }
                    if !isRegister {
                        Button("¿Olvidaste tu contraseña?") {
                            Task {
                                do { try await auth.resetPassword(email: email); info = "Te enviamos un correo para restablecerla." }
                                catch { self.error = error.localizedDescription }
                            }
                        }.font(.caption).disabled(email.isEmpty)
                    }
                } footer: {
                    Text(isRegister ? "Contraseña de mínimo 8 caracteres con letras y números." :
                         "Tus datos se guardan en el teléfono y se respaldan en la nube cuando hay internet.")
                }
                Section {
                    Button("Usar sin cuenta (solo en este teléfono)") { auth.useLocally() }
                    Button("Probar conexión") { Task { info = await sync.testConnection() } }
                    if !AppConfig.isSupabaseConfigured {
                        Button("Configurar conexiones") { showConfig = true }
                    }
                } footer: {
                    Text("Sin cuenta todo funciona y se guarda en el teléfono. Cuando crees tu cuenta, los datos se suben a la nube.")
                }
            }
            .sheet(isPresented: $showConfig) { NavigationStack { ConnectionsView() } }
        }
    }

    private func submit() async {
        busy = true; error = nil; info = nil; auth.notice = nil
        defer { busy = false }
        do {
            if isRegister {
                if let msg = try await auth.register(name: name, email: email, password: password) {
                    info = msg; isRegister = false
                }
            } else {
                try await auth.login(email: email, password: password)
            }
        } catch { self.error = error.localizedDescription }
    }
}
