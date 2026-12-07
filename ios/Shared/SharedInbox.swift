import Foundation

// MARK: - Archivos que llegan desde fuera de la app
//
// Caminos (todos terminan en la misma pantalla de importación de fotos de la web, window.lumetraDroneFiles):
//  1. «Compartir → Lumetra» (extensión) desde Fotos, Archivos, DJI Fly u otra app: la extensión copia los
//     archivos a la carpeta del App Group y abre la app con lumetra://compartido.
//  2. «Abrir en Lumetra LiDAR» / «Copiar a…» (tipos de documento): iOS entrega la URL a la app.
//  3. Archivos → En mi iPhone → Lumetra LiDAR → Importar: lo que se deje ahí se importa al abrir la app.
// Con la firma gratis el sideloader puede renombrar el App Group (ej. group.com.andres.lumetra.TEAMID):
// por eso el nombre real se lee del perfil de aprovisionamiento incrustado.

enum SharedInbox {
    static let baseGroup = "group.com.andres.lumetra"

    /// App Group real con el que se firmó la app (o nil si la firma no lo trae).
    static let groupID: String? = {
        var candidates: [String] = []
        if let alt = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] { candidates += alt }
        candidates += provisionedGroups()
        candidates.append(baseGroup)
        let ordered = candidates.filter { $0.hasPrefix(baseGroup) } + candidates.filter { !$0.hasPrefix(baseGroup) }
        for g in ordered where FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: g) != nil { return g }
        return nil
    }()

    /// Carpeta común entre la extensión y la app.
    static var groupInbox: URL? {
        guard let g = groupID, let c = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: g) else { return nil }
        let d = c.appendingPathComponent("Compartido", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    /// Grupos de embedded.mobileprovision (plist dentro de una firma CMS).
    private static func provisionedGroups() -> [String] {
        let url = Bundle.main.bundleURL.appendingPathComponent("embedded.mobileprovision")
        guard let data = try? Data(contentsOf: url),
              let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: data[start.lowerBound..<end.upperBound], format: nil) as? [String: Any],
              let ent = plist["Entitlements"] as? [String: Any],
              let groups = ent["com.apple.security.application-groups"] as? [String] else { return [] }
        return groups
    }

    /// Copia un archivo a una carpeta sin pisar otro con el mismo nombre.
    @discardableResult
    static func copy(_ src: URL, into dir: URL, name: String? = nil, move: Bool = false) -> URL? {
        let fm = FileManager.default
        var n = (name?.isEmpty == false ? name! : src.lastPathComponent)
        n = n.replacingOccurrences(of: "/", with: "_")
        var dst = dir.appendingPathComponent(n)
        let base = (n as NSString).deletingPathExtension, ext = (n as NSString).pathExtension
        var i = 1
        while fm.fileExists(atPath: dst.path) {
            i += 1
            dst = dir.appendingPathComponent(ext.isEmpty ? "\(base)-\(i)" : "\(base)-\(i).\(ext)")
        }
        do {
            if move { try fm.moveItem(at: src, to: dst) } else { try fm.copyItem(at: src, to: dst) }
            return dst
        } catch { return nil }
    }
}
