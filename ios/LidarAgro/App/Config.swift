import Foundation

/// Configuración de servicios externos.
/// GitHub Actions reemplaza los marcadores __…__ con los secretos del repositorio al compilar.
/// Copernicus NO se inyecta: la cuenta del negocio vive en el servidor (Edge Function «servicios»);
/// aquí solo queda la opción de que el usuario ponga su propia cuenta.
/// También se pueden escribir a mano en Perfil → Conexiones (tienen prioridad).
enum AppConfig {
    private static let defaults: [String: String] = [
        "supabaseURL": "__SUPABASE_URL__",
        "supabaseAnonKey": "__SUPABASE_ANON_KEY__",
        "cdseClientID": "__CDSE_CLIENT_ID__",
        "cdseClientSecret": "__CDSE_CLIENT_SECRET__",
        "githubRepo": "__GITHUB_REPO__",
    ]

    static func value(_ key: String) -> String {
        if let v = UserDefaults.standard.string(forKey: "cfg_" + key)?.trimmingCharacters(in: .whitespacesAndNewlines),
           !v.isEmpty { return v }
        let d = defaults[key] ?? ""
        return d.hasPrefix("__") ? "" : d
    }

    static func set(_ key: String, _ v: String) { UserDefaults.standard.set(v, forKey: "cfg_" + key) }

    static var supabaseURL: String {
        var s = value("supabaseURL")
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }
    static var supabaseAnonKey: String { value("supabaseAnonKey") }
    static var cdseClientID: String { value("cdseClientID") }
    static var cdseClientSecret: String { value("cdseClientSecret") }
    static var githubRepo: String { value("githubRepo") }
    static var isSupabaseConfigured: Bool { !supabaseURL.isEmpty && !supabaseAnonKey.isEmpty }
    static var isCopernicusConfigured: Bool { !cdseClientID.isEmpty && !cdseClientSecret.isEmpty }

    static var appVersion: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(v) (\(b))"
    }
    static var buildNumber: Int { Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1") ?? 1 }
}

/// Datos del creador mostrados en la app.
enum Creator {
    static let name = "Andrés Felipe Narváez Perdomo"
    static let role = "Estudiante de Ingeniería Agrícola · Universidad Surcolombiana"
    static let company = "Cofundador de MANDingeniería · Dueño y administrador de la app"
    static let place = "Neiva, Huila, Colombia"
    static let appName = "Lumetra"
    static let tagline = "Agricultura de precisión con LiDAR, satélite e IA"
}
