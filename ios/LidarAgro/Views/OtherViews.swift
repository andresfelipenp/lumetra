import SwiftUI
import SwiftData

// MARK: - Nube (sincronización)

struct SyncView: View {
    @EnvironmentObject private var sync: SyncService
    @Environment(\.modelContext) private var ctx
    @State private var connection: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    LabeledContent("Pendientes por subir", value: "\(sync.pendingCount(ctx))")
                    if let d = sync.lastSync {
                        LabeledContent("Última sincronización", value: d.formatted(date: .abbreviated, time: .shortened))
                    }
                    Button {
                        Task { await sync.syncAll(ctx) }
                    } label: {
                        HStack {
                            Label("Sincronizar ahora", systemImage: "arrow.triangle.2.circlepath.icloud")
                            Spacer()
                            if sync.isSyncing { ProgressView() }
                        }
                    }.disabled(sync.isSyncing)
                    Button("Probar conexión") { Task { connection = await sync.testConnection() } }
                    if let connection { Text(connection).font(.caption) }
                } footer: {
                    Text("La app funciona sin internet. Cuando hay señal, sincroniza sola al abrirla: sube mediciones, fotos y nubes de puntos (hasta 48 MB por archivo) a tu nube privada.")
                }
                if !sync.log.isEmpty {
                    Section("Registro") { ForEach(Array(sync.log.enumerated()), id: \.offset) { Text($0.element).font(.caption) } }
                }
            }
            .navigationTitle("Nube")
        }
    }
}

// MARK: - Perfil, conexiones y créditos

struct SettingsView: View {
    @EnvironmentObject private var auth: AuthService
    @EnvironmentObject private var sync: SyncService
    @Environment(\.modelContext) private var ctx
    @AppStorage("dbhHeight") private var dbhHeight = 1.3
    @AppStorage("woodDensity") private var rho = 0.55
    @AppStorage("rootShoot") private var rs = 0.24
    @AppStorage("carbonFraction") private var cf = 0.47
    @AppStorage("faceIDLock") private var faceIDLock = false
    @State private var confirmLogout = false
    @State private var showPassword = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Usuario") {
                    LabeledContent("Nombre", value: auth.user?.name ?? "")
                    LabeledContent("Correo", value: auth.user?.email ?? "")
                    LabeledContent("Rol", value: auth.user?.isAdmin == true ? "Administrador (dueño)" : (auth.isLocalMode ? "Local" : "Usuario"))
                }
                if !auth.isLocalMode {
                    Section {
                        LabeledContent("Pendientes por subir", value: "\(sync.pendingCount(ctx))")
                        if let d = sync.lastSync {
                            LabeledContent("Última sincronización", value: d.formatted(date: .abbreviated, time: .shortened))
                        }
                        Button {
                            Task { await sync.syncAll(ctx) }
                        } label: {
                            HStack {
                                Label("Sincronizar ahora", systemImage: "arrow.triangle.2.circlepath.icloud")
                                Spacer()
                                if sync.isSyncing { ProgressView() }
                            }
                        }.disabled(sync.isSyncing)
                        if !sync.log.isEmpty {
                            DisclosureGroup("Registro") { ForEach(Array(sync.log.enumerated()), id: \.offset) { Text($0.element).font(.caption) } }
                        }
                    } header: { Text("Nube") } footer: {
                        Text("La app funciona sin internet y sincroniza sola cuando hay señal.")
                    }
                }
                if auth.user?.isAdmin == true {
                    Section {
                        NavigationLink { Lazy(AdminView()) } label: { Label("Administración de cuentas", systemImage: "person.badge.shield.checkmark") }
                    }
                }
                Section("Seguridad") {
                    Toggle("Bloquear la app con Face ID", isOn: $faceIDLock)
                    if !auth.isLocalMode {
                        Button("Cambiar contraseña") { showPassword = true }
                    }
                }
                Section {
                    NumberRow("Altura de medición del diámetro (m)", value: $dbhHeight)
                    NumberRow("Densidad de madera ρ (g/cm³)", value: $rho)
                    NumberRow("Relación raíz:tallo", value: $rs)
                    NumberRow("Fracción de carbono", value: $cf)
                } header: { Text("Valores por defecto – árboles") } footer: {
                    Text("DAP estándar a 1,30 m. En mango injertado que ramifica bajo, define una altura fija (ej. 0,30 m) y úsala en todo el muestreo.")
                }
                Section {
                    if auth.user?.isAdmin == true || auth.isLocalMode || !AppConfig.isSupabaseConfigured {
                        NavigationLink("Conexiones (nube y satélite)") { ConnectionsView() }
                    }
                    NavigationLink("Modelos de IA") { ModelsInfoView() }
                    NavigationLink("Acerca de \(Creator.appName)") { AboutView() }
                }
                Section {
                    if auth.isLocalMode {
                        Button("Crear cuenta / activar nube") { auth.logout() }
                    } else {
                        Button("Cerrar sesión", role: .destructive) { confirmLogout = true }
                    }
                }
            }
            .navigationTitle("Perfil")
            .sheet(isPresented: $showPassword) { ChangePasswordView() }
            .confirmationDialog("¿Cerrar sesión? Los datos no sincronizados se conservan en el teléfono.",
                                isPresented: $confirmLogout, titleVisibility: .visible) {
                Button("Cerrar sesión", role: .destructive) { auth.logout() }
            }
        }
    }
}

struct ConnectionsView: View {
    @State private var url = AppConfig.supabaseURL
    @State private var key = AppConfig.supabaseAnonKey
    @State private var cid = AppConfig.cdseClientID
    @State private var secret = AppConfig.cdseClientSecret
    @State private var saved = false

    var body: some View {
        Form {
            Section {
                TextField("https://xxxx.supabase.co", text: $url)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField("Clave anon (pública)", text: $key)
            } header: { Text("Nube · Supabase") } footer: {
                Text("Normalmente viene incluida al compilar desde GitHub. Solo escríbela si quieres cambiarla.")
            }
            Section {
                TextField("Client ID", text: $cid).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField("Client secret", text: $secret)
            } header: { Text("Satélite · Copernicus Data Space") } footer: {
                Text("Cuenta gratuita en dataspace.copernicus.eu → Sentinel Hub → User settings → OAuth clients.")
            }
            Button("Guardar") {
                AppConfig.set("supabaseURL", url); AppConfig.set("supabaseAnonKey", key)
                AppConfig.set("cdseClientID", cid); AppConfig.set("cdseClientSecret", secret)
                saved = true
            }
            if saved { Text("Guardado ✅").font(.caption) }
        }
        .navigationTitle("Conexiones")
    }
}

struct AboutView: View {
    var body: some View {
        List {
            Section {
                VStack(spacing: 10) {
                    Image("Logo").resizable().scaledToFit().frame(width: 110, height: 110)
                        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                    Text(Creator.appName).font(.title.bold())
                    Text(Creator.tagline).font(.subheadline).foregroundStyle(.secondary)
                    Text("Versión \(AppConfig.appVersion)").font(.caption).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            Section("Creador, dueño y administrador") {
                LabeledContent("Nombre", value: Creator.name)
                Text(Creator.role)
                Text(Creator.company)
                Text(Creator.place)
            }
            Section("Datos y créditos") {
                Text("Imágenes satelitales: contiene datos modificados de Copernicus Sentinel (\(Calendar.current.component(.year, from: Date()))), procesados con Sentinel Hub – Copernicus Data Space Ecosystem.")
                Text("Clima: Open-Meteo.com (CC BY 4.0).")
                Text("Modelos de IA entrenados con datos públicos: BRACOL, RoCoLe, Coffee leaf dataset by phytosanitary class, PlantVillage y PlantDoc. Ver Perfil → Modelos de IA.")
                Text("Alometría: Chave et al. (2014). Coeficientes de cultivo: FAO-56.")
            }
            Section {
                Text("Las mediciones con LiDAR del iPhone son de corto alcance (≤ 5 m) y los diagnósticos de IA son orientativos: confírmalos en campo con un agrónomo. No reemplazan levantamientos topográficos oficiales ni análisis de laboratorio.")
                    .font(.caption)
            }
        }
        .navigationTitle("Acerca de")
    }
}

// MARK: - Calculadoras (sin LiDAR)

struct CalculatorsView: View {
    var body: some View {
        NavigationStack {
            List {
                Section {
                    web("#/t/clino", "Clinómetro", "Altura de árboles con la cámara y el sensor de inclinación", "📐")
                    NavigationLink { Lazy(MeasureMapView()) } label: { MenuRow(title: "Medir distancia y área en el mapa", sub: "Toca puntos sobre el mapa satelital", icon: "📏") }
                    web("#/t/coords", "Coordenadas EPSG 9377", "WGS84 → MAGNA-SIRGAS Origen-Nacional", "🧭")
                } header: { Text("Medir") } footer: { Text("Calculadoras que no necesitan proyecto. Lo que se guarda (árboles, lotes, recorridos…) está dentro de cada proyecto.") }
                Section("Árboles y cultivo") {
                    NavigationLink { Lazy(CO2Calculator()) } label: { MenuRow(title: "Biomasa y CO₂", sub: "Chave 2014 o ecuación propia, con fustes múltiples", icon: "🌳") }
                    NavigationLink { Lazy(PlantingDensityCalculator()) } label: { MenuRow(title: "Densidad de siembra", sub: "Plantas por hectárea en cuadro o tresbolillo", icon: "🌱") }
                    web("#/t/rgb", "Índices RGB de una foto", "Cobertura, ExG, VARI y GLI", "🍃")
                    web("#/t/muestra", "Tamaño de muestra", "Población finita, nivel de confianza y error", "🎯")
                }
                Section("Agua y aplicación") {
                    NavigationLink { Lazy(IrrigationCalculator()) } label: { MenuRow(title: "Requerimiento de riego (ETc)", sub: "FAO-56: ETc, lámina bruta, volumen y caudal", icon: "☔") }
                    web("#/t/riego", "Riego por goteo", "Lámina, tiempo de riego y caudal del sistema", "💧")
                    NavigationLink { Lazy(ManningCalculator()) } label: { MenuRow(title: "Canal trapezoidal (Manning)", sub: "Caudal, velocidad, Froude y tirante normal", icon: "🌊") }
                    web("#/t/calib", "Calibración de aspersora", "Volumen por hectárea y producto por tanque", "🧴")
                }
                Section("Drones y nubes de puntos") {
                    web("#/t/vuelo", "Planificación de vuelo", "LiDAR L2, GSD fotogrametría, aspersión tipo Agras", "🚁")
                    NavigationLink { Lazy(PointCloudViewer()) } label: { MenuRow(title: "Visor de nubes de puntos", sub: "LAS 1.0–1.4 y PLY · color por altura, clase, RGB o intensidad", icon: "🛰️") }
                }
            }
            .navigationTitle("Herramientas")
        }
    }

    private func web(_ route: String, _ title: String, _ sub: String, _ icon: String) -> some View {
        NavigationLink { Lazy(WebModuleScreen(route: route, fallbackTitle: title)) } label: { MenuRow(title: title, sub: sub, icon: icon) }
    }
}

struct CO2Calculator: View {
    @State private var d = 20.0
    @State private var h = 6.0
    @State private var rho = 0.55
    @State private var rs = 0.24
    @State private var cf = 0.47
    @State private var n = 1.0
    var body: some View {
        let agb = Allometry.chave2014(dbhCm: d, heightM: h, rho: rho)
        let co2 = Allometry.co2(agbKg: agb, rootShoot: rs, carbonFraction: cf)
        Form {
            Section("Datos") {
                NumberRow("DAP (cm)", value: $d); NumberRow("Altura (m)", value: $h)
                NumberRow("ρ (g/cm³)", value: $rho); NumberRow("R:S", value: $rs); NumberRow("FC", value: $cf)
                NumberRow("Número de árboles", value: $n)
            }
            Section {
                LabeledContent("AGB por árbol", value: String(format: "%.1f kg", agb))
                LabeledContent("CO₂ por árbol", value: String(format: "%.1f kg", co2))
                LabeledContent("CO₂ total", value: String(format: "%.3f t", co2 * n / 1000))
            } header: { Text("Resultado") } footer: {
                Text("AGB = 0,0673·(ρD²H)^0,976 (Chave et al., 2014). CO₂ = AGB·(1+R:S)·FC·44/12.")
            }
        }.navigationTitle("Biomasa y CO₂")
    }
}

struct ManningCalculator: View {
    @State private var b = 0.3
    @State private var z = 1.0
    @State private var y = 0.2
    @State private var s = 0.001
    @State private var n = 0.025
    var body: some View {
        let r = Hydraulics.trapezoid(b: b, z: z, y: y)
        let q = Hydraulics.manning(area: r.area, radius: r.hydraulicRadius, slope: s, n: n)
        Form {
            Section("Geometría") {
                NumberRow("Base b (m)", value: $b); NumberRow("Talud z (H:V)", value: $z)
                NumberRow("Tirante y (m)", value: $y); NumberRow("Pendiente S (m/m)", value: $s)
                NumberRow("n de Manning", value: $n)
            }
            Section("Resultado") {
                LabeledContent("Área A", value: String(format: "%.4f m²", r.area))
                LabeledContent("Perímetro P", value: String(format: "%.4f m", r.wettedPerimeter))
                LabeledContent("Radio R", value: String(format: "%.4f m", r.hydraulicRadius))
                LabeledContent("Espejo T", value: String(format: "%.3f m", r.topWidth))
                LabeledContent("Caudal Q", value: String(format: "%.4f m³/s (%.1f L/s)", q, q * 1000))
                LabeledContent("Velocidad", value: String(format: "%.3f m/s", r.area > 0 ? q / r.area : 0))
                let v = r.area > 0 ? q / r.area : 0
                let froude = r.topWidth > 0 ? v / sqrt(9.81 * r.area / r.topWidth) : 0
                LabeledContent("Froude", value: String(format: "%.2f (%@)", froude, froude < 1 ? "subcrítico" : "supercrítico"))
            }
        }.navigationTitle("Canal trapezoidal")
    }
}

struct IrrigationCalculator: View {
    @State private var crop = "Café"
    @State private var et0 = 4.0
    @State private var kc = 0.95
    @State private var rain = 0.0
    @State private var eff = 0.9
    @State private var area = 1.0
    @State private var hours = 8.0
    var body: some View {
        let etc = et0 * kc
        let net = max(0, etc - 0.8 * rain)
        let gross = eff > 0 ? net / eff : 0
        let volume = gross * area * 10        // mm·ha → m³ (1 mm sobre 1 ha = 10 m³)
        Form {
            Section("Datos diarios") {
                Picker("Cultivo", selection: $crop) { ForEach(CropCatalog.all) { Text($0.name).tag($0.name) } }
                NumberRow("ET₀ (mm/día)", value: $et0)
                NumberRow("Kc", value: $kc)
                NumberRow("Lluvia (mm/día)", value: $rain)
                NumberRow("Eficiencia del sistema", value: $eff)
                NumberRow("Área (ha)", value: $area)
                NumberRow("Horas de riego por día", value: $hours)
            }
            Section {
                LabeledContent("ETc = Kc·ET₀", value: String(format: "%.2f mm/día", etc))
                LabeledContent("Lámina neta", value: String(format: "%.2f mm/día", net))
                LabeledContent("Lámina bruta", value: String(format: "%.2f mm/día", gross))
                LabeledContent("Volumen diario", value: String(format: "%.1f m³/día", volume))
                LabeledContent("Caudal requerido", value: String(format: "%.2f L/s", hours > 0 ? volume * 1000 / (hours * 3600) : 0))
            } header: { Text("Resultado") } footer: {
                Text("Lluvia efectiva aproximada como 80 % de la lluvia diaria. Kc referencial FAO-56; ajústalo por etapa.")
            }
        }
        .navigationTitle("Requerimiento de riego")
        .onChange(of: crop) { _, c in kc = CropCatalog.info(c).kcMid }
    }
}

struct PlantingDensityCalculator: View {
    @State private var row = 8.0
    @State private var plant = 8.0
    @State private var area = 1.0
    @State private var triangular = false
    var body: some View {
        let perHa: Double = triangular ? (plant > 0 ? 10_000 / (0.866025 * plant * plant) : 0)
                                       : (row * plant > 0 ? 10_000 / (row * plant) : 0)
        Form {
            Section("Arreglo") {
                NumberRow("Distancia entre surcos (m)", value: $row)
                NumberRow("Distancia entre plantas (m)", value: $plant)
                Toggle("Tresbolillo (usa solo distancia entre plantas)", isOn: $triangular)
                NumberRow("Área (ha)", value: $area)
            }
            Section("Resultado") {
                LabeledContent("Plantas por hectárea", value: String(format: "%.0f", perHa))
                LabeledContent("Plantas en el área", value: String(format: "%.0f", perHa * area))
            }
        }.navigationTitle("Densidad de siembra")
    }
}

// MARK: - Modelos de IA (transparencia de métricas)

struct ModelsInfoView: View {
    var body: some View {
        List {
            if DiseaseAI.catalog.isEmpty {
                ContentUnavailableView("Modelos en entrenamiento", systemImage: "sparkles",
                                       description: Text("Los modelos se entrenan automáticamente en GitHub («Entrenar IA»). Aparecerán aquí en la siguiente actualización de la app."))
            }
            ForEach(DiseaseAI.catalog) { m in
                Section(m.cultivo) {
                    if let acc = m.bestHonestAccuracy {
                        LabeledContent("Exactitud medida", value: String(format: "%.1f %%", acc.value * 100))
                        Text(acc.label).font(.caption).foregroundStyle(.secondary)
                    }
                    if let p = m.prueba, let c = m.prueba_campo {
                        Text(String(format: "Imágenes reservadas: %.1f %% · Fotos de campo: %.1f %%", p.exactitud * 100, c.exactitud * 100))
                            .font(.caption)
                    }
                    if let n = m.imagenes_entrenamiento { LabeledContent("Imágenes de entrenamiento", value: "\(n)") }
                    if let pc = (m.prueba_campo ?? m.prueba)?.por_clase {
                        ForEach(pc.keys.sorted(), id: \.self) { k in
                            if let e = pc[k] {
                                HStack {
                                    Text(DiseaseAI.displayName(k)).font(.caption)
                                    Spacer()
                                    Text(String(format: "sens. %.0f %% · prec. %.0f %% · n %d", e.sensibilidad * 100, e.precision * 100, e.n))
                                        .font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                    if let f = m.fuentes, !f.isEmpty {
                        Text("Datos: " + f.joined(separator: "; ")).font(.caption2).foregroundStyle(.secondary)
                    }
                    if let d = m.fecha { Text("Entrenado: \(String(d.prefix(10)))").font(.caption2).foregroundStyle(.secondary) }
                }
            }
            Section {
                Text("La exactitud se mide con imágenes que el modelo nunca vio. Con fotos de campo (fondo, luz y ángulo variables) suele ser menor que con imágenes de laboratorio. Marca tus diagnósticos confirmados para que el modelo aprenda de tus propios cultivos.")
                    .font(.caption)
            }
        }
        .navigationTitle("Modelos de IA")
    }
}


// MARK: - Cambiar contraseña

struct ChangePasswordView: View {
    @EnvironmentObject private var auth: AuthService
    @Environment(\.dismiss) private var dismiss
    @State private var p1 = ""
    @State private var p2 = ""
    @State private var msg: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                SecureField("Nueva contraseña", text: $p1).textContentType(.newPassword)
                SecureField("Repetir contraseña", text: $p2).textContentType(.newPassword)
                Text("Mínimo 8 caracteres, con letras y números.").font(.caption).foregroundStyle(.secondary)
                if let msg { Text(msg).font(.caption) }
            }
            .navigationTitle("Cambiar contraseña")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Guardar") {
                        guard p1 == p2 else { msg = "Las contraseñas no coinciden."; return }
                        busy = true
                        Task {
                            do { try await auth.changePassword(p1); dismiss() }
                            catch { msg = error.localizedDescription }
                            busy = false
                        }
                    }.disabled(busy || p1.isEmpty)
                }
            }
        }
    }
}

// MARK: - Panel de administración (solo el dueño)

struct AdminView: View {
    @State private var users: [AdminUser] = []
    @State private var search = ""
    @State private var openRegistration = true
    @State private var message = ""
    @State private var error: String?
    @State private var loading = false
    @State private var toDelete: AdminUser?

    private var filtered: [AdminUser] {
        search.isEmpty ? users : users.filter { $0.email.localizedCaseInsensitiveContains(search) || $0.name.localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        List {
            Section {
                Toggle("Permitir que se registren cuentas nuevas", isOn: $openRegistration)
                    .onChange(of: openRegistration) { _, v in Task { await save("registros_abiertos", v) } }
                TextField("Mensaje para todos los usuarios (vacío = ninguno)", text: $message, axis: .vertical)
                Button("Publicar mensaje") { Task { await save("mensaje_global", message) } }
            } header: { Text("Configuración de la app") } footer: {
                Text("Solo tú puedes cambiar esto. Los usuarios no pueden modificar la configuración, el catálogo ni los modelos de la app.")
            }
            Section {
                LabeledContent("Cuentas", value: "\(users.count)")
                LabeledContent("Activas", value: "\(users.filter { $0.status == "active" }.count)")
                LabeledContent("Restringidas", value: "\(users.filter { $0.status == "suspended" }.count)")
            }
            Section("Usuarios") {
                ForEach(filtered) { u in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text(u.name.isEmpty ? u.email : u.name).bold()
                            if u.role == "admin" { Text("ADMIN").font(.caption2.bold()).padding(3).background(Brand.green.opacity(0.2), in: Capsule()) }
                            Spacer()
                            Text(u.status == "active" ? "Activa" : "Restringida")
                                .font(.caption).foregroundStyle(u.status == "active" ? .green : .red)
                        }
                        Text(u.email).font(.caption).foregroundStyle(.secondary)
                        Text("\(u.records) registros · última vez: \(u.lastSeen?.formatted(date: .abbreviated, time: .shortened) ?? "nunca")")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                    .swipeActions(edge: .trailing) {
                        if u.role != "admin" {
                            Button(role: .destructive) { toDelete = u } label: { Label("Eliminar", systemImage: "trash") }
                            Button { Task { await setStatus(u, suspended: u.status == "active") } } label: {
                                Label(u.status == "active" ? "Restringir" : "Reactivar",
                                      systemImage: u.status == "active" ? "hand.raised" : "checkmark.circle")
                            }.tint(u.status == "active" ? .orange : .green)
                        }
                    }
                }
            }
            if let error { Text(error).foregroundStyle(.red).font(.caption) }
        }
        .searchable(text: $search, prompt: "Buscar por nombre o correo")
        .navigationTitle("Administración")
        .refreshable { await load() }
        .overlay { if loading && users.isEmpty { ProgressView() } }
        .task { await load() }
        .confirmationDialog("¿Eliminar la cuenta \(toDelete?.email ?? "")? Se borran sus datos y archivos en la nube. No se puede deshacer.",
                            isPresented: Binding(get: { toDelete != nil }, set: { if !$0 { toDelete = nil } }),
                            titleVisibility: .visible) {
            Button("Eliminar definitivamente", role: .destructive) {
                if let u = toDelete { Task { await delete(u) } }
            }
        }
    }

    private func load() async {
        loading = true; error = nil
        defer { loading = false }
        do {
            users = try await AdminService.listUsers()
            let cfg = try await AdminService.config()
            openRegistration = (cfg["registros_abiertos"] as? Bool) ?? true
            message = (cfg["mensaje_global"] as? String) ?? ""
        } catch { self.error = error.localizedDescription }
    }

    private func save(_ key: String, _ value: Any) async {
        do { try await AdminService.setConfig(key, value) } catch { self.error = error.localizedDescription }
    }

    private func setStatus(_ u: AdminUser, suspended: Bool) async {
        do { try await AdminService.setStatus(u.id, suspended: suspended); await load() }
        catch { self.error = error.localizedDescription }
    }

    private func delete(_ u: AdminUser) async {
        do { try await AdminService.deleteUser(u.id); toDelete = nil; await load() }
        catch { self.error = error.localizedDescription }
    }
}
