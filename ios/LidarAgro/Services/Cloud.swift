import Foundation
import SwiftData

// MARK: - Errores

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

// MARK: - Cliente REST de Supabase (sin dependencias externas)

final class SupabaseClient {
    static let shared = SupabaseClient()

    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        c.timeoutIntervalForResource = 600
        return URLSession(configuration: c)
    }()

    private func base(_ path: String) throws -> URL {
        guard AppConfig.isSupabaseConfigured, let u = URL(string: AppConfig.supabaseURL + path) else {
            throw APIError(message: "Falta configurar Supabase (Perfil → Conexiones).")
        }
        return u
    }

    // MARK: Sesión (tokens en Keychain)

    var accessToken: String? { Keychain.read("sb_access") }
    var userID: String? { Keychain.read("sb_user") }

    func storeSession(_ r: [String: Any]) throws -> UserInfo {
        guard let access = r.str("access_token"), let refresh = r.str("refresh_token"),
              let user = r["user"] as? [String: Any], let uid = user.str("id") else {
            throw APIError(message: "Respuesta de sesión incompleta.")
        }
        let expiresIn = r.dbl("expires_in") ?? 3600
        Keychain.save(access, key: "sb_access")
        Keychain.save(refresh, key: "sb_refresh")
        Keychain.save(uid, key: "sb_user")
        UserDefaults.standard.set(Date().addingTimeInterval(expiresIn - 60).timeIntervalSince1970, forKey: "sb_expires")
        let meta = user["user_metadata"] as? [String: Any] ?? [:]
        return UserInfo(id: uid, name: meta.str("name") ?? "", email: user.str("email") ?? "")
    }

    func clearSession() {
        ["sb_access", "sb_refresh", "sb_user"].forEach { Keychain.delete($0) }
        UserDefaults.standard.removeObject(forKey: "sb_expires")
    }

    /// Renueva el token si venció (o está por vencer).
    func validToken() async throws -> String {
        let exp = UserDefaults.standard.double(forKey: "sb_expires")
        if let t = accessToken, Date().timeIntervalSince1970 < exp { return t }
        guard let refresh = Keychain.read("sb_refresh") else {
            throw APIError(message: "Sesión vencida. Vuelve a ingresar.")
        }
        let r = try await raw("/auth/v1/token?grant_type=refresh_token", method: "POST",
                              json: ["refresh_token": refresh], token: nil)
        _ = try storeSession(r as? [String: Any] ?? [:])
        guard let t = accessToken else { throw APIError(message: "No se pudo renovar la sesión.") }
        return t
    }

    // MARK: Peticiones

    @discardableResult
    func raw(_ path: String, method: String = "GET", json: Any? = nil, token: String?,
             headers: [String: String] = [:]) async throws -> Any {
        var req = URLRequest(url: try base(path))
        req.httpMethod = method
        req.setValue(AppConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token ?? AppConfig.supabaseAnonKey)", forHTTPHeaderField: "Authorization")
        headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
        if let json {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: json)
        }
        return try await send(req)
    }

    func authed(_ path: String, method: String = "GET", json: Any? = nil, headers: [String: String] = [:]) async throws -> Any {
        try await raw(path, method: method, json: json, token: try await validToken(), headers: headers)
    }

    func uploadFile(_ localURL: URL, remoteName: String, contentType: String) async throws {
        guard let uid = userID else { throw APIError(message: "Sin sesión.") }
        let safe = remoteName.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? remoteName
        var req = URLRequest(url: try base("/storage/v1/object/archivos/\(uid)/\(safe)"))
        req.httpMethod = "POST"
        req.setValue(AppConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(try await validToken())", forHTTPHeaderField: "Authorization")
        req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        req.setValue("true", forHTTPHeaderField: "x-upsert")
        req.httpBody = try Data(contentsOf: localURL)
        _ = try await send(req)
    }

    func downloadFile(remoteName: String, to localURL: URL) async throws {
        guard let uid = userID else { throw APIError(message: "Sin sesión.") }
        let safe = remoteName.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? remoteName
        var req = URLRequest(url: try base("/storage/v1/object/authenticated/archivos/\(uid)/\(safe)"))
        req.setValue(AppConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(try await validToken())", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await session.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw APIError(message: "Archivo no disponible en la nube.") }
        try data.write(to: localURL, options: .atomic)
    }

    private func send(_ req: URLRequest) async throws -> Any {
        let data: Data, resp: URLResponse
        do { (data, resp) = try await session.data(for: req) }
        catch { throw APIError(message: "Sin conexión a internet. Los datos quedan guardados en el teléfono. (\(error.localizedDescription))") }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let obj = data.isEmpty ? nil : try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        guard (200..<300).contains(code) else {
            let d = obj as? [String: Any] ?? [:]
            let msg = d.str("msg") ?? d.str("message") ?? d.str("error_description") ?? d.str("error") ?? "Error \(code)"
            throw APIError(message: Self.translate(msg))
        }
        return obj ?? [:]
    }

    private static func translate(_ m: String) -> String {
        let l = m.lowercased()
        if l.contains("invalid login") { return "Correo o contraseña incorrectos." }
        if l.contains("banned") || l.contains("user is banned") { return "Tu acceso fue restringido por el administrador." }
        if l.contains("registros están cerrados") || l.contains("database error saving new user") { return "Los registros de nuevas cuentas están cerrados por el administrador." }
        if l.contains("solo el administrador") { return "Solo el administrador puede hacer esto." }
        if l.contains("already registered") { return "Ese correo ya tiene cuenta. Usa «Ingresar»." }
        if l.contains("email not confirmed") { return "Confirma tu correo (revisa la bandeja de entrada) y vuelve a ingresar." }
        if l.contains("password") && l.contains("6") { return "La contraseña debe tener al menos 6 caracteres." }
        if l.contains("jwt") { return "Sesión vencida. Vuelve a ingresar." }
        if l.contains("payload too large") || l.contains("maximum allowed size") { return "Archivo demasiado grande para la nube (máx. 50 MB)." }
        return m
    }
}

// MARK: - Usuario

struct UserInfo: Codable, Equatable {
    var id: String
    var name: String
    var email: String
    var role: String? = nil
    var status: String? = nil
    var isAdmin: Bool { role == "admin" }
}

/// Valida la contraseña: mínimo 8 caracteres, con letras y números.
enum PasswordRules {
    static func problem(_ p: String) -> String? {
        if p.count < 8 { return "La contraseña debe tener al menos 8 caracteres." }
        if !p.contains(where: \.isLetter) || !p.contains(where: \.isNumber) { return "Usa letras y números en la contraseña." }
        return nil
    }
}

final class AuthService: ObservableObject {
    @Published var user: UserInfo?
    @Published var notice: String?

    init() {
        if SupabaseClient.shared.userID != nil || UserDefaults.standard.bool(forKey: "localMode"),
           let d = UserDefaults.standard.data(forKey: "user"),
           let u = try? JSONDecoder().decode(UserInfo.self, from: d) {
            user = u
        }
    }

    var isLoggedIn: Bool { user != nil }

    @MainActor
    func login(email: String, password: String) async throws {
        let r = try await SupabaseClient.shared.raw("/auth/v1/token?grant_type=password", method: "POST",
                                                    json: ["email": email.trimmingCharacters(in: .whitespaces).lowercased(),
                                                           "password": password], token: nil)
        try keep(SupabaseClient.shared.storeSession(r as? [String: Any] ?? [:]))
        try await refreshProfile()
    }

    /// Lee rol y estado desde la nube. Si la cuenta fue suspendida o eliminada, cierra la sesión.
    @MainActor
    func refreshProfile() async throws {
        guard SupabaseClient.shared.userID != nil, var u = user else { return }
        let r: Any
        do {
            r = try await SupabaseClient.shared.authed("/rest/v1/rpc/my_profile", method: "POST", json: [String: Any]())
        } catch let e as APIError where e.message.contains("Sesión") || e.message.contains("restringido") {
            forceLogout("Tu acceso fue restringido por el administrador o tu sesión venció. Vuelve a ingresar.")
            throw e
        }
        guard let p = r as? [String: Any], p.str("id") != nil else {
            forceLogout("Tu cuenta ya no existe o fue eliminada por el administrador.")
            throw APIError(message: "Cuenta no encontrada.")
        }
        if p.str("status") == "suspended" {
            forceLogout("Tu acceso fue restringido por el administrador.")
            throw APIError(message: "Acceso restringido.")
        }
        u.role = p.str("role"); u.status = p.str("status")
        if let n = p.str("name"), !n.isEmpty { u.name = n }
        try keep(u)
    }

    @MainActor
    private func forceLogout(_ message: String) {
        logout()
        notice = message
    }

    func resetPassword(email: String) async throws {
        _ = try await SupabaseClient.shared.raw("/auth/v1/recover", method: "POST",
                                                json: ["email": email.trimmingCharacters(in: .whitespaces).lowercased()], token: nil)
    }

    func changePassword(_ newPassword: String) async throws {
        if let p = PasswordRules.problem(newPassword) { throw APIError(message: p) }
        _ = try await SupabaseClient.shared.authed("/auth/v1/user", method: "PUT", json: ["password": newPassword])
    }

    /// Devuelve un mensaje si la cuenta necesita confirmación por correo.
    @MainActor
    func register(name: String, email: String, password: String) async throws -> String? {
        if let p = PasswordRules.problem(password) { throw APIError(message: p) }
        let r = try await SupabaseClient.shared.raw("/auth/v1/signup", method: "POST",
                                                    json: ["email": email.trimmingCharacters(in: .whitespaces).lowercased(),
                                                           "password": password, "data": ["name": name]] as [String: Any], token: nil)
        let d = r as? [String: Any] ?? [:]
        if d["access_token"] == nil {
            return "Cuenta creada. Revisa tu correo para confirmarla y luego toca «Ingresar»."
        }
        try keep(SupabaseClient.shared.storeSession(d))
        try await refreshProfile()
        return nil
    }

    @MainActor
    private func keep(_ u: UserInfo) throws {
        UserDefaults.standard.removeObject(forKey: "localMode")
        UserDefaults.standard.set(try JSONEncoder().encode(u), forKey: "user")
        user = u
    }

    /// Usar la app solo en este teléfono (sin nube). Al crear cuenta después, todo se sube.
    func useLocally() {
        let u = UserInfo(id: "local", name: "Usuario local", email: "")
        if let d = try? JSONEncoder().encode(u) { UserDefaults.standard.set(d, forKey: "user") }
        UserDefaults.standard.set(true, forKey: "localMode")
        user = u
    }

    var isLocalMode: Bool { UserDefaults.standard.bool(forKey: "localMode") }

    /// La interfaz web (app híbrida) inició sesión: tomar el usuario guardado por el puente.
    func reloadFromStorage() {
        if let d = UserDefaults.standard.data(forKey: "user"), let u = try? JSONDecoder().decode(UserInfo.self, from: d) { user = u }
    }

    func logout() {
        UserDefaults.standard.removeObject(forKey: "localMode")
        SupabaseClient.shared.clearSession()
        UserDefaults.standard.removeObject(forKey: "user")
        UserDefaults.standard.removeObject(forKey: "lastPull")
        user = nil
    }
}

// MARK: - Sincronización con la nube

@MainActor
final class SyncService: ObservableObject {
    @Published var isSyncing = false
    @Published var log: [String] = []
    @Published var lastSync: Date? = UserDefaults.standard.object(forKey: "lastSync") as? Date

    private func add(_ s: String) { log.insert(s, at: 0); if log.count > 40 { log.removeLast() } }

    private func unsynced<T: PersistentModel & SyncableRecord>(_ t: T.Type, _ ctx: ModelContext) throws -> [T] {
        try ctx.fetch(FetchDescriptor<T>()).filter { !$0.synced }
    }

    private func allPending(_ ctx: ModelContext) throws -> [any SyncableRecord] {
        var p: [any SyncableRecord] = []
        p += try unsynced(Project.self, ctx) as [any SyncableRecord]
        p += try unsynced(Lot.self, ctx) as [any SyncableRecord]
        p += try unsynced(TreeRecord.self, ctx) as [any SyncableRecord]
        p += try unsynced(StockpileRecord.self, ctx) as [any SyncableRecord]
        p += try unsynced(SectionRecord.self, ctx) as [any SyncableRecord]
        p += try unsynced(CropObservation.self, ctx) as [any SyncableRecord]
        p += try unsynced(FieldActivity.self, ctx) as [any SyncableRecord]
        p += try unsynced(SoilSample.self, ctx) as [any SyncableRecord]
        p += try unsynced(ScanRecord.self, ctx) as [any SyncableRecord]
        p += try unsynced(ControlPoint.self, ctx) as [any SyncableRecord]
        return p
    }

    func pendingCount(_ ctx: ModelContext) -> Int { (try? allPending(ctx).count) ?? 0 }

    func testConnection() async -> String {
        guard AppConfig.isSupabaseConfigured else { return "Falta configurar Supabase (Perfil → Conexiones)." }
        do {
            _ = try await SupabaseClient.shared.raw("/rest/v1/rpc/ping", method: "POST", json: [String: Any](), token: nil)
            return "Conexión correcta con la nube ✅"
        } catch { return error.localizedDescription }
    }

    /// Sincronización silenciosa (al abrir la app o al volver a primer plano).
    func autoSync(_ ctx: ModelContext) async {
        guard SupabaseClient.shared.userID != nil, AppConfig.isSupabaseConfigured else { return }
        if let l = lastSync, Date().timeIntervalSince(l) < 120 { return }
        await syncAll(ctx)
    }

    func syncAll(_ ctx: ModelContext) async {
        guard !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            // 1. Subir registros pendientes (en lotes de 200)
            let pending = try allPending(ctx)
            var sent = 0
            var i = 0
            while i < pending.count {
                let chunk = Array(pending[i..<min(i + 200, pending.count)])
                _ = try await SupabaseClient.shared.authed("/rest/v1/rpc/upsert_records", method: "POST",
                                                           json: ["recs": chunk.map { $0.payload() }])
                chunk.forEach { $0.synced = true }
                try ctx.save()
                sent += chunk.count
                i += 200
            }
            if sent > 0 { add("Subidos \(sent) registros") }

            // 2. Subir archivos (fotos, nubes de puntos)
            let files = try ctx.fetch(FetchDescriptor<ScanRecord>()).filter { !$0.uploaded && !$0.removed }
            var nFiles = 0, skipped = 0
            for f in files where FileStore.exists(f.fileName) {
                let size = (try? FileManager.default.attributesOfItem(atPath: f.fileURL.path)[.size] as? Int) ?? 0
                if size > 48_000_000 { skipped += 1; continue }
                let type = f.fileName.hasSuffix(".jpg") ? "image/jpeg" : "application/octet-stream"
                try await SupabaseClient.shared.uploadFile(f.fileURL, remoteName: f.fileName, contentType: type)
                f.uploaded = true
                try ctx.save()
                nFiles += 1
            }
            if nFiles > 0 { add("Subidos \(nFiles) archivos") }
            if skipped > 0 { add("\(skipped) archivo(s) > 48 MB quedan solo en el teléfono (compártelos con el botón Exportar)") }

            // 3. Descargar cambios de otros dispositivos
            var since = UserDefaults.standard.string(forKey: "lastPull") ?? "1970-01-01T00:00:00Z"
            var nIn = 0
            index = [:]
            defer { index = [:] }
            while true {
                let q = since.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? since
                let r = try await SupabaseClient.shared.authed(
                    "/rest/v1/records?select=data,updated_at&updated_at=gt.\(q)&order=updated_at.asc&limit=500")
                let rows = r as? [[String: Any]] ?? []
                for row in rows {
                    if let d = row["data"] as? [String: Any], try upsert(d, ctx) { nIn += 1 }
                    if let u = row.str("updated_at") { since = u }
                }
                try ctx.save()
                UserDefaults.standard.set(since, forKey: "lastPull")
                if rows.count < 500 { break }
            }
            if nIn > 0 { add("Descargados \(nIn) registros") }

            lastSync = Date()
            UserDefaults.standard.set(lastSync, forKey: "lastSync")
            add("Sincronización completa ✅")
        } catch {
            add("⚠️ \(error.localizedDescription)")
        }
    }

    private func upsert(_ d: [String: Any], _ ctx: ModelContext) throws -> Bool {
        guard let kind = d.str("kind"), let id = d.uuid("id") else { return false }
        let pid = d.uuid("projectID") ?? id
        switch kind {
        case Project.kind: return try merge(Project.self, d, id, ctx) { Project(id: id) }
        case Lot.kind: return try merge(Lot.self, d, id, ctx) { Lot(projectID: pid, id: id) }
        case TreeRecord.kind: return try merge(TreeRecord.self, d, id, ctx) { TreeRecord(projectID: pid, id: id) }
        case StockpileRecord.kind: return try merge(StockpileRecord.self, d, id, ctx) { StockpileRecord(projectID: pid, id: id) }
        case SectionRecord.kind: return try merge(SectionRecord.self, d, id, ctx) { SectionRecord(projectID: pid, id: id) }
        case CropObservation.kind: return try merge(CropObservation.self, d, id, ctx) { CropObservation(projectID: pid, id: id) }
        case FieldActivity.kind: return try merge(FieldActivity.self, d, id, ctx) { FieldActivity(projectID: pid, id: id) }
        case SoilSample.kind: return try merge(SoilSample.self, d, id, ctx) { SoilSample(projectID: pid, id: id) }
        case ControlPoint.kind: return try merge(ControlPoint.self, d, id, ctx) { ControlPoint(projectID: pid, id: id) }
        case ScanRecord.kind:
            return try merge(ScanRecord.self, d, id, ctx) {
                let s = ScanRecord(projectID: pid, id: id)
                s.uploaded = true
                return s
            }
        default: return false
        }
    }

    /// Registros locales por tipo e id, leídos una sola vez por sincronización (antes se leía toda la tabla por cada fila).
    private var index: [ObjectIdentifier: [UUID: any PersistentModel]] = [:]

    private func lookup<T: PersistentModel & SyncableRecord>(_ t: T.Type, _ id: UUID, _ ctx: ModelContext) throws -> T? {
        let key = ObjectIdentifier(t)
        if index[key] == nil {
            var m: [UUID: any PersistentModel] = [:]
            for r in try ctx.fetch(FetchDescriptor<T>()) { m[r.id] = r }
            index[key] = m
        }
        return index[key]?[id] as? T
    }

    private func merge<T: PersistentModel & SyncableRecord>(_ t: T.Type, _ d: [String: Any], _ id: UUID,
                                                            _ ctx: ModelContext, make: () -> T) throws -> Bool {
        let remoteDate = ISO.date(d["updatedAt"]) ?? Date()
        if let existing = try lookup(t, id, ctx) {
            if existing.updatedAt >= remoteDate || !existing.synced { return false }
            existing.apply(d)
            existing.removed = d.bool("removed") ?? existing.removed
            existing.updatedAt = remoteDate
            existing.synced = true
            return true
        }
        let obj = make()
        obj.apply(d)
        obj.removed = d.bool("removed") ?? false
        obj.updatedAt = remoteDate
        obj.synced = true
        ctx.insert(obj)
        index[ObjectIdentifier(t), default: [:]][id] = obj
        return true
    }
}

// MARK: - Buscar actualizaciones (GitHub Releases)

struct AppUpdate {
    let version: String
    let build: Int
    let url: URL
    let notes: String
}

enum UpdateChecker {
    /// Compara el número de compilación con la última versión publicada en GitHub Releases.
    static func check() async -> AppUpdate? {
        let repo = AppConfig.githubRepo
        guard !repo.isEmpty, let url = URL(string: "https://api.github.com/repos/\(repo)/releases/latest") else { return nil }
        var req = URLRequest(url: url)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        guard let result = try? await URLSession.shared.data(for: req),
              (result.1 as? HTTPURLResponse)?.statusCode == 200,
              let d = (try? JSONSerialization.jsonObject(with: result.0)) as? [String: Any],
              let tag = d.str("tag_name"), let page = d.str("html_url").flatMap(URL.init(string:)) else { return nil }
        // Etiquetas con formato v1.1.<build>
        let build = Int(tag.split(separator: ".").last ?? "") ?? 0
        guard build > AppConfig.buildNumber else { return nil }
        return AppUpdate(version: tag, build: build, url: page, notes: d.str("body") ?? "")
    }
}


// MARK: - Administración (solo el dueño)

struct AdminUser: Identifiable {
    let id: String
    let email: String
    let name: String
    let role: String
    let status: String
    let createdAt: Date?
    let lastSeen: Date?
    let records: Int
}

enum AdminService {
    private static let tsFmt: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f
    }()
    private static func date(_ s: String?) -> Date? {
        guard let s else { return nil }
        return tsFmt.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }

    static func listUsers() async throws -> [AdminUser] {
        let r = try await SupabaseClient.shared.authed("/rest/v1/rpc/admin_list_users", method: "POST", json: [String: Any]())
        return (r as? [[String: Any]] ?? []).map {
            AdminUser(id: $0.str("id") ?? "", email: $0.str("email") ?? "", name: $0.str("name") ?? "",
                      role: $0.str("role") ?? "user", status: $0.str("status") ?? "active",
                      createdAt: date($0.str("created_at")), lastSeen: date($0.str("last_seen")),
                      records: $0.int("registros") ?? 0)
        }
    }

    static func setStatus(_ id: String, suspended: Bool) async throws {
        _ = try await SupabaseClient.shared.authed("/rest/v1/rpc/admin_set_status", method: "POST",
                                                   json: ["target": id, "nuevo": suspended ? "suspended" : "active"])
    }

    /// Elimina la cuenta, sus registros y sus archivos en la nube.
    static func deleteUser(_ id: String) async throws {
        let list = try await SupabaseClient.shared.authed("/storage/v1/object/list/archivos", method: "POST",
                                                          json: ["prefix": id, "limit": 1000] as [String: Any])
        let names = (list as? [[String: Any]] ?? []).compactMap { $0.str("name") }.map { "\(id)/\($0)" }
        if !names.isEmpty {
            _ = try await SupabaseClient.shared.authed("/storage/v1/object/archivos", method: "DELETE", json: ["prefixes": names])
        }
        _ = try await SupabaseClient.shared.authed("/rest/v1/rpc/admin_delete_user", method: "POST", json: ["target": id])
    }

    static func config() async throws -> [String: Any] {
        let r = try await SupabaseClient.shared.authed("/rest/v1/app_config?select=key,value")
        var out: [String: Any] = [:]
        for row in r as? [[String: Any]] ?? [] { if let k = row.str("key") { out[k] = row["value"] } }
        return out
    }

    static func setConfig(_ key: String, _ value: Any) async throws {
        let q = key.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? key
        _ = try await SupabaseClient.shared.authed("/rest/v1/app_config?key=eq.\(q)", method: "PATCH",
                                                   json: ["value": value, "updated_at": ISO.string(Date())] as [String: Any],
                                                   headers: ["Prefer": "return=minimal"])
    }
}
