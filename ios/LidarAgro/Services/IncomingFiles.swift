import Foundation

/// Bandeja de la app: reúne lo compartido (extensión, «Abrir en…», carpeta Importar) y lo sirve a la web
/// por el servidor local en /compartido-nativo/ para que la web lo importe con window.lumetraDroneFiles.
enum IncomingFiles {
    static var dir: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Compartido", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    /// Carpeta visible en la app Archivos (En mi iPhone → Lumetra LiDAR → Importar).
    static var importFolder: URL {
        let d = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Importar", isDirectory: true)
        if !FileManager.default.fileExists(atPath: d.path) {
            try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
            let note = "Copia aquí las fotos, videos, .MRK, .SRT, .KMZ o .ZIP del dron (o la carpeta DCIM completa).\nAl abrir Lumetra se importan solas y se quitan de esta carpeta.\n"
            try? note.write(to: d.appendingPathComponent("LEEME.txt"), atomically: true, encoding: .utf8)
        }
        return d
    }

    /// Archivo abierto desde otra app («Abrir en Lumetra LiDAR», «Copiar a…»).
    static func accept(_ url: URL) {
        guard url.isFileURL else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        // iOS deja las copias en Documents/Inbox: se mueven (no se duplican)
        let inInbox = url.path.contains("/Documents/Inbox/")
        addTree(url, move: inInbox)
    }

    /// Recoge lo que dejó la extensión y lo de la carpeta Importar. Devuelve cuántos archivos hay pendientes.
    @discardableResult
    static func collect() -> Int {
        let fm = FileManager.default
        if let g = SharedInbox.groupInbox, let items = try? fm.contentsOfDirectory(at: g, includingPropertiesForKeys: nil) {
            for u in items { addTree(u, move: true) }
        }
        if let items = try? fm.contentsOfDirectory(at: importFolder, includingPropertiesForKeys: nil) {
            for u in items where u.lastPathComponent != "LEEME.txt" { addTree(u, move: true) }
        }
        let docsInbox = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Inbox")
        if let items = try? fm.contentsOfDirectory(at: docsInbox, includingPropertiesForKeys: nil) {
            for u in items { addTree(u, move: true) }
        }
        return list().count
    }

    /// Carpetas (DCIM completas) se aplanan: la web ordena por equipo, hora y GPS.
    private static func addTree(_ url: URL, move: Bool) {
        let fm = FileManager.default
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else { return }
        if isDir.boolValue {
            if let e = fm.enumerator(at: url, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles]) {
                for case let f as URL in e where (try? f.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true {
                    SharedInbox.copy(f, into: dir, move: move)
                }
            }
            if move { try? fm.removeItem(at: url) }
        } else if !url.lastPathComponent.hasPrefix(".") {
            SharedInbox.copy(url, into: dir, move: move)
        }
    }

    struct Item: Codable { let name: String; let size: Int; let mod: Double; let type: String }

    static func list() -> [Item] {
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey]
        let items = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])) ?? []
        return items.compactMap { u in
            guard let v = try? u.resourceValues(forKeys: Set(keys)), v.isRegularFile == true else { return nil }
            return Item(name: u.lastPathComponent, size: v.fileSize ?? 0,
                        mod: (v.contentModificationDate ?? Date()).timeIntervalSince1970 * 1000, type: mime(u.lastPathComponent))
        }.sorted { $0.name < $1.name }
    }

    static func listJSON() -> Data { (try? JSONEncoder().encode(list())) ?? Data("[]".utf8) }

    static func file(_ name: String) -> URL? {
        let n = (name as NSString).lastPathComponent
        let u = dir.appendingPathComponent(n)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    /// La web ya los tomó: se borran (las fotos originales pesan mucho).
    static func remove(_ names: [String]) {
        for n in names { if let u = file(n) { try? FileManager.default.removeItem(at: u) } }
    }

    static func mime(_ name: String) -> String {
        switch (name as NSString).pathExtension.lowercased() {
        case "jpg", "jpeg": return "image/jpeg"
        case "png": return "image/png"
        case "heic": return "image/heic"
        case "heif": return "image/heif"
        case "tif", "tiff": return "image/tiff"
        case "dng": return "image/x-adobe-dng"
        case "mp4": return "video/mp4"
        case "mov": return "video/quicktime"
        case "zip": return "application/zip"
        case "kmz": return "application/vnd.google-earth.kmz"
        case "kml": return "application/vnd.google-earth.kml+xml"
        case "srt", "mrk", "txt", "csv", "obs", "nav": return "text/plain"
        default: return "application/octet-stream"
        }
    }

    /// JavaScript que la app ejecuta en la web para entregarle los archivos.
    static let deliverScript = """
    (async function(){try{
      if(window.__lmTaking)return;window.__lmTaking=1;
      var l=await (await fetch('/compartido-nativo/lista.json',{cache:'no-store'})).json();
      if(!l.length){window.__lmTaking=0;return;}
      for(var i=0;i<150&&!window.lumetraDroneFiles;i++)await new Promise(function(r){setTimeout(r,200)});
      if(!window.lumetraDroneFiles){window.__lmTaking=0;return;}
      var fs=[];
      for(var f of l){var b=await (await fetch('/compartido-nativo/'+encodeURIComponent(f.name),{cache:'no-store'})).blob();
        fs.push(new File([b],f.name,{type:f.type||b.type,lastModified:f.mod}));}
      window.lumetraDroneFiles(fs);
      window.webkit.messageHandlers.lumetra.postMessage({type:'sharedTaken',names:l.map(function(x){return x.name})});
      window.__lmTaking=0;
    }catch(e){window.__lmTaking=0;}})();
    """
}
