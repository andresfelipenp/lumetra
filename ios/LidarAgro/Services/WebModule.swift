import SwiftUI
import WebKit
import Network
import UserNotifications
import CoreLocation

// MARK: - Módulos web dentro de la app nativa
//
// Las herramientas que nacieron en la versión web (recorridos del tractor, pesajes, satélite con zonas,
// inspección térmica, SoilGrids, estadística…) se abren aquí mismo, en el mismo sitio del menú que en la web.
// La carpeta web/ va empaquetada dentro de la app y la sirve un servidor HTTP mínimo en 127.0.0.1:
// funciona sin internet, con módulos ES, IndexedDB, GPS y cámara (localhost es contexto seguro).
// La sesión de Supabase se comparte con la web, así que los datos se cruzan por la nube.

/// Muestra las notificaciones también con la app abierta (por defecto iOS las oculta en primer plano).
final class ForegroundNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = ForegroundNotifications()
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound, .list])
    }
}

final class LocalWebServer {
    static let shared = LocalWebServer()
    static let port: UInt16 = 8723
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "lumetra.web.server")
    /// Carpeta servida: la última versión descargada de GitHub o, si no hay, la que trae la app.
    var root: URL? = WebBundle.root

    var baseURL: String { "http://127.0.0.1:\(Self.port)/" }

    func start() {
        queue.sync {
            if let l = listener {
                switch l.state {
                case .failed, .cancelled: l.cancel(); listener = nil
                default: return
                }
            }
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            params.requiredInterfaceType = .loopback
            guard let port = NWEndpoint.Port(rawValue: Self.port), let l = try? NWListener(using: params, on: port) else { return }
            l.newConnectionHandler = { [weak self] c in self?.handle(c) }
            l.stateUpdateHandler = { [weak self] st in
                if case .failed = st { self?.queue.async { self?.listener?.cancel(); self?.listener = nil } }
            }
            root = WebBundle.root
            l.start(queue: queue)
            listener = l
        }
    }

    private func handle(_ c: NWConnection) {
        c.start(queue: queue)
        receive(c, buffer: Data())
    }

    private func receive(_ c: NWConnection, buffer: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, done, err in
            guard let self else { c.cancel(); return }
            var buf = buffer
            if let data { buf.append(data) }
            if let r = buf.range(of: Data("\r\n\r\n".utf8)) {
                self.respond(c, head: String(decoding: buf[buf.startIndex..<r.lowerBound], as: UTF8.self))
            } else if done || err != nil || buf.count > 1_000_000 {
                c.cancel()
            } else {
                self.receive(c, buffer: buf)
            }
        }
    }

    private func respond(_ c: NWConnection, head: String) {
        let first = head.components(separatedBy: "\r\n").first ?? ""
        let parts = first.split(separator: " ")
        var path = parts.count > 1 ? String(parts[1]) : "/"
        if let q = path.firstIndex(where: { $0 == "?" || $0 == "#" }) { path = String(path[path.startIndex..<q]) }
        path = path.removingPercentEncoding ?? path
        if path.hasSuffix("/") { path += "index.html" }
        var status = "200 OK", type = "text/plain; charset=utf-8", body = Data()
        if path == "/compartido-nativo/lista.json" {
            body = IncomingFiles.listJSON(); type = "application/json"
        } else if path.hasPrefix("/compartido-nativo/"), let f = IncomingFiles.file(String(path.dropFirst("/compartido-nativo/".count))),
                  let d = try? Data(contentsOf: f, options: .alwaysMapped) {
            // archivos compartidos desde Fotos, Archivos o DJI Fly (pueden pesar mucho: lectura mapeada)
            body = d; type = IncomingFiles.mime(f.lastPathComponent)
        } else if let root, !path.contains(".."),
           let d = try? Data(contentsOf: root.appendingPathComponent(String(path.dropFirst()))) {
            body = d; type = Self.mime(path)
        } else {
            status = "404 Not Found"; body = Data("No encontrado".utf8)
        }
        let h = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n"
        var out = Data(h.utf8)
        if !first.hasPrefix("HEAD") { out.append(body) }
        c.send(content: out, completion: .contentProcessed { _ in c.cancel() })
    }

    private static func mime(_ p: String) -> String {
        switch (p as NSString).pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json"
        case "webmanifest": return "application/manifest+json"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "svg": return "image/svg+xml"
        default: return "application/octet-stream"
        }
    }
}

final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
        target?.userContentController(u, didReceive: m)
    }
}

@MainActor
final class WebModuleController: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    @Published var title = ""
    @Published var canGoBack = false
    weak var webView: WKWebView?
    var route = ""
    var query = "embed=1"
    @Published var nativeRequest: NativeRequest?
    /// La página terminó de cargar (para entregarle archivos compartidos).
    var loaded = false
    var onLoaded: (() -> Void)?
    private var observers: [NSKeyValueObservation] = []
    private var retries = 0
    private var lastDownload: URL?
    private let geo = WebGeolocation()

    static let pool = WKProcessPool()

    func makeWebView() -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.processPool = Self.pool
        cfg.websiteDataStore = .default()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        let uc = WKUserContentController()
        uc.addUserScript(WKUserScript(source: Self.sessionScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        uc.addUserScript(WKUserScript(source: WebGeolocation.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        uc.add(WeakScriptHandler(self), name: "lumetra")
        cfg.userContentController = uc
        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.isOpaque = false
        wv.backgroundColor = UIColor(red: 0.06, green: 0.16, blue: 0.11, alpha: 1)
        wv.scrollView.backgroundColor = wv.backgroundColor
        if query.contains("app=1") { wv.scrollView.contentInsetAdjustmentBehavior = .never }
        wv.allowsBackForwardNavigationGestures = true
        observers = [
            wv.observe(\.title, options: [.new]) { [weak self] w, _ in
                let t = w.title ?? ""
                Task { @MainActor in self?.title = t }
            },
            wv.observe(\.canGoBack, options: [.new]) { [weak self] w, _ in
                let b = w.canGoBack
                Task { @MainActor in self?.canGoBack = b }
            },
        ]
        webView = wv
        geo.webView = wv
        if query.contains("app=1") {
            // receptores RTK, NTRIP y balizas (Perfil → Dispositivos) entregan sus datos a la web
            DeviceHub.shared.send = { [weak self] js in
                Task { @MainActor in self?.webView?.evaluateJavaScript(js, completionHandler: nil) }
            }
        }
        return wv
    }

    func load() {
        LocalWebServer.shared.start()
        guard let url = URL(string: LocalWebServer.shared.baseURL + "index.html?" + query + route) else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            self?.webView?.load(URLRequest(url: url))
        }
    }

    func goBack() { webView?.goBack() }

    // Configuración y sesión de la app nativa → web (solo si la de la app es más reciente).
    static func sessionScript() -> String {
        let ud = UserDefaults.standard
        var o: [String: Any] = ["url": AppConfig.supabaseURL, "key": AppConfig.supabaseAnonKey,
                                "cid": AppConfig.cdseClientID, "cs": AppConfig.cdseClientSecret]
        if ud.bool(forKey: "localMode") {
            o["user"] = ["id": "local", "email": "", "name": "Sin cuenta", "local": true] as [String: Any]
        } else if let uid = Keychain.read("sb_user"), let a = Keychain.read("sb_access"), let r = Keychain.read("sb_refresh") {
            let u = ud.data(forKey: "user").flatMap { try? JSONDecoder().decode(UserInfo.self, from: $0) }
            o["user"] = ["id": uid, "email": u?.email ?? "", "name": u?.name ?? ""]
            o["sb"] = ["access": a, "refresh": r, "exp": ud.double(forKey: "sb_expires") * 1000, "uid": uid] as [String: Any]
        }
        let json = (try? JSONSerialization.data(withJSONObject: o)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return """
        (function(){try{var n=\(json);var s=function(k,v){localStorage.setItem('lm_'+k,JSON.stringify(v));};
        if(n.url){s('cfg_supabaseURL',n.url);s('cfg_supabaseAnonKey',n.key);}
        if(n.cid){s('cfg_cdseClientID',n.cid);s('cfg_cdseClientSecret',n.cs);}
        if(n.user){var cu=JSON.parse(localStorage.getItem('lm_user')||'null');if(cu&&cu.id!==n.user.id){localStorage.removeItem('lm_profile');localStorage.removeItem('lm_access');localStorage.removeItem('lm_inbox');localStorage.removeItem('lm_msgSeen');localStorage.removeItem('lm_msgSeenInit');localStorage.removeItem('lm_sb');}
        s('user',n.user);
        if(n.sb){var cs=JSON.parse(localStorage.getItem('lm_sb')||'null');if(!cs||cs.uid!==n.sb.uid||(cs.exp||0)<n.sb.exp){s('sb',n.sb);}}
        else{localStorage.removeItem('lm_sb');}}
        }catch(e){}})();
        """
    }

    // La web renovó la sesión: Supabase invalida el refresh token anterior, así que la app guarda el nuevo.
    func userContentController(_ u: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let d = message.body as? [String: Any], let type = d["type"] as? String else { return }
        switch type {
        case "session":
            guard let access = d["access"] as? String, let refresh = d["refresh"] as? String else { return }
            let exp = (d["expiresIn"] as? NSNumber)?.doubleValue ?? 3600
            Keychain.save(access, key: "sb_access")
            Keychain.save(refresh, key: "sb_refresh")
            UserDefaults.standard.set(Date().addingTimeInterval(exp - 60).timeIntervalSince1970, forKey: "sb_expires")
            if let uid = d["uid"] as? String {
                Keychain.save(uid, key: "sb_user")
                let u = UserInfo(id: uid, name: d["name"] as? String ?? "", email: d["email"] as? String ?? "")
                if let data = try? JSONEncoder().encode(u) { UserDefaults.standard.set(data, forKey: "user") }
                UserDefaults.standard.removeObject(forKey: "localMode")
            }
            NotificationCenter.default.post(name: .lumetraBridge, object: nil, userInfo: ["type": "session"])
        case "logout", "local":
            NotificationCenter.default.post(name: .lumetraBridge, object: nil, userInfo: ["type": type])
        case "geo":
            if (d["op"] as? String) == "start" { geo.start() } else { geo.stop() }
        case "sharedTaken":
            IncomingFiles.remove(d["names"] as? [String] ?? [])
        case "device":
            DeviceHub.shared.handle(d)
        case "settings":
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
        case "haptic":
            // Censo palma a palma: vibra al llegar a la planta (funciona aunque Safari no tenga navigator.vibrate)
            let g = UINotificationFeedbackGenerator(); g.prepare(); g.notificationOccurred(.success)
        case "print":
            // Informe PDF: hoja de impresión de iOS (usa @media print); desde ahí se guarda o comparte como PDF
            guard let wv = webView else { return }
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = d["title"] as? String ?? "Lumetra"
            let pc = UIPrintInteractionController.shared
            pc.printInfo = info
            pc.printFormatter = wv.viewPrintFormatter()
            pc.present(animated: true, completionHandler: nil)
        case "notify":
            // Alertas del proyecto como notificación local (clima, plagas, tareas, inventario…)
            let title = d["title"] as? String ?? "Lumetra", body = d["body"] as? String ?? ""
            let center = UNUserNotificationCenter.current()
            center.delegate = ForegroundNotifications.shared
            center.requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in
                guard ok else { return }
                let c = UNMutableNotificationContent()
                c.title = title; c.body = body; c.sound = .default
                center.add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
            }
        case "open":
            nativeRequest = NativeRequest(key: d["key"] as? String ?? "", pid: d["pid"] as? String ?? "",
                                          projectName: d["projectName"] as? String ?? "")
        default: break
        }
    }

    /// Pide a la web que sincronice (después de medir con el LiDAR, por ejemplo).
    func webSync() { webView?.evaluateJavaScript("window.dispatchEvent(new Event('online'))", completionHandler: nil) }

    // MARK: Navegación

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        onLoaded?()
    }

    /// Entrega a la web los archivos que llegaron por «Compartir», «Abrir en…» o la carpeta Importar.
    func deliverShared() {
        guard loaded, !IncomingFiles.list().isEmpty else { return }
        webView?.evaluateJavaScript(IncomingFiles.deliverScript, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard retries < 3 else { return }
        retries += 1
        load()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        if let u = navigationAction.request.url, let h = u.host, h != "127.0.0.1",
           navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil {
            UIApplication.shared.open(u); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // MARK: Permisos (cámara, sensores de movimiento para el clinómetro)

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    // MARK: Descargas (CSV, KML, Shapefile…) → hoja de compartir

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(suggestedFilename.isEmpty ? "lumetra" : suggestedFilename)
        lastDownload = url
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = lastDownload, let wv = webView, let root = wv.window?.rootViewController else { return }
        var top = root
        while let p = top.presentedViewController { top = p }
        let a = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        a.popoverPresentationController?.sourceView = wv
        top.present(a, animated: true)
    }
}

struct WebModuleView: UIViewRepresentable {
    let route: String
    let controller: WebModuleController

    func makeUIView(context: Context) -> WKWebView {
        let wv = controller.makeWebView()
        controller.route = route
        controller.load()
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

/// Pantalla que abre una ruta de la web (ej. "#/p/<id>/recorridos") con la barra de navegación nativa.
struct WebModuleScreen: View {
    let route: String
    let fallbackTitle: String
    @StateObject private var ctl = WebModuleController()

    var body: some View {
        WebModuleView(route: route, controller: ctl)
            .navigationTitle(ctl.title.isEmpty || ctl.title == "Lumetra" ? fallbackTitle : ctl.title)
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(ctl.canGoBack)
            .toolbar {
                if ctl.canGoBack {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { ctl.goBack() } label: { Label("Atrás", systemImage: "chevron.backward") }
                    }
                }
            }
    }
}

/// Fila de menú con ícono y subtítulo, igual en todas las listas (proyecto y herramientas).
struct MenuRow: View {
    let title: String
    let sub: String
    let icon: String
    var body: some View {
        HStack(spacing: 12) {
            Text(icon).font(.title2).frame(width: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.semibold))
                if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(.secondary) }
            }
        }
        .padding(.vertical, 2)
    }
}

extension Notification.Name { static let lumetraBridge = Notification.Name("lumetraBridge") }

struct NativeRequest: Identifiable {
    let id = UUID()
    let key: String
    let pid: String
    let projectName: String
}

// MARK: - Actualización de la interfaz web sin reinstalar
//
// Al publicar la web, GitHub Actions escribe version.json con la lista de archivos. La app lo consulta
// cuando hay señal; si hay una versión nueva la descarga completa a Application Support y la usa la
// próxima vez que se abra (o al volver a primer plano). Sin señal sigue con la última descargada.

enum WebBundle {
    private static let fm = FileManager.default
    static var build: Int { UserDefaults.standard.integer(forKey: "webBundleBuild") }

    static var root: URL? {
        if let name = UserDefaults.standard.string(forKey: "webBundleDir") {
            let u = supportDir.appendingPathComponent(name)
            if fm.fileExists(atPath: u.appendingPathComponent("index.html").path) { return u }
        }
        return Bundle.main.url(forResource: "web", withExtension: nil)
    }

    private static var supportDir: URL {
        let u = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? fm.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    static var pagesURL: String {
        var repo = AppConfig.githubRepo
        if !repo.contains("/") { repo = "andresfelipenp/lumetra" }
        let p = repo.split(separator: "/")
        return "https://\(p[0]).github.io/\(p[1])/"
    }

    /// Devuelve true si descargó una versión nueva.
    static func update() async -> Bool {
        let base = pagesURL
        guard let u = URL(string: base + "version.json?t=\(Int(Date().timeIntervalSince1970))") else { return false }
        let req = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        guard let (d, r) = try? await URLSession.shared.data(for: req), (r as? HTTPURLResponse)?.statusCode == 200,
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let b = (j["build"] as? NSNumber)?.intValue, let files = j["files"] as? [[String: Any]],
              b > build, !files.isEmpty else { return false }
        let name = "web-\(b)"
        let dir = supportDir.appendingPathComponent(name)
        try? fm.removeItem(at: dir)
        for f in files {
            guard let path = f["path"] as? String, !path.contains(".."),
                  let fu = URL(string: base + path) else { try? fm.removeItem(at: dir); return false }
            let fr = URLRequest(url: fu, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
            guard let (data, resp) = try? await URLSession.shared.data(for: fr), (resp as? HTTPURLResponse)?.statusCode == 200 else {
                try? fm.removeItem(at: dir); return false
            }
            let dest = dir.appendingPathComponent(path)
            try? fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
            guard (try? data.write(to: dest)) != nil else { try? fm.removeItem(at: dir); return false }
        }
        try? d.write(to: dir.appendingPathComponent("version.json"))
        let old = UserDefaults.standard.string(forKey: "webBundleDir")
        UserDefaults.standard.set(name, forKey: "webBundleDir")
        UserDefaults.standard.set(b, forKey: "webBundleBuild")
        if let old, old != name { try? fm.removeItem(at: supportDir.appendingPathComponent(old)) }
        return true
    }

}


// MARK: - GPS nativo para la web
//
// navigator.geolocation dentro de WKWebView pide un SEGUNDO permiso («"127.0.0.1" would like to use your
// current location») encima del permiso de la app, y lo repite en cada pantalla con mapa (lo vio la prueba
// del simulador, 2026-12-07). La web recibe aquí las lecturas de CoreLocation con el permiso de la app.
final class WebGeolocation: NSObject, CLLocationManagerDelegate {
    weak var webView: WKWebView?
    private let manager = CLLocationManager()
    private var running = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }

    func start() {
        running = true
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .denied, .restricted: sendError(1, "Lumetra no tiene permiso de ubicación. Actívalo en Ajustes → Lumetra LiDAR → Ubicación.")
        default: break
        }
        manager.startUpdatingLocation()
        if let l = manager.location, Date().timeIntervalSince(l.timestamp) < 10 { send(l) }
    }

    func stop() {
        running = false
        manager.stopUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard running else { return }
        switch m.authorizationStatus {
        case .denied, .restricted: sendError(1, "Lumetra no tiene permiso de ubicación. Actívalo en Ajustes → Lumetra LiDAR → Ubicación.")
        case .authorizedWhenInUse, .authorizedAlways: m.startUpdatingLocation()
        default: break
        }
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard running, let l = locations.last, l.horizontalAccuracy >= 0 else { return }
        send(l)
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        guard running else { return }
        if (error as? CLError)?.code == .locationUnknown { return }
        if (error as? CLError)?.code == .denied { sendError(1, "Lumetra no tiene permiso de ubicación.") }
        else { sendError(2, "Sin señal GPS: " + error.localizedDescription) }
    }

    private func send(_ l: CLLocation) {
        func n(_ v: Double, _ ok: Bool) -> String { ok && v.isFinite ? String(v) : "null" }
        let js = "window.__lmGeo&&window.__lmGeo({lat:\(l.coordinate.latitude),lon:\(l.coordinate.longitude),acc:\(l.horizontalAccuracy)," +
            "alt:\(n(l.altitude, l.verticalAccuracy >= 0)),vacc:\(n(l.verticalAccuracy, l.verticalAccuracy >= 0))," +
            "hdg:\(n(l.course, l.course >= 0)),spd:\(n(l.speed, l.speed >= 0)),t:\(Int(l.timestamp.timeIntervalSince1970 * 1000))})"
        eval(js)
    }

    private func sendError(_ code: Int, _ msg: String) {
        let m = (try? JSONSerialization.data(withJSONObject: [msg])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        eval("window.__lmGeoErr&&window.__lmGeoErr(\(code),\(m)[0])")
    }

    private func eval(_ js: String) {
        DispatchQueue.main.async { [weak self] in self?.webView?.evaluateJavaScript(js, completionHandler: nil) }
    }

    /// Reemplaza navigator.geolocation por uno que pide las lecturas a la app (mismo contrato que el del navegador).
    static let script = """
    (function(){var h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.lumetra;if(!h)return;
    var post=function(o){try{h.postMessage(o)}catch(e){}};var W={},n=0,last=null,on=false;
    function pos(f){return{coords:{latitude:f.lat,longitude:f.lon,accuracy:f.acc,altitude:f.alt,altitudeAccuracy:f.vacc,heading:f.hdg,speed:f.spd},timestamp:f.t};}
    function idle(){if(on&&!Object.keys(W).length){on=false;post({type:'geo',op:'stop'});}}
    window.__lmGeo=function(f){last=f;var p=pos(f);Object.keys(W).forEach(function(k){var w=W[k];if(!w)return;clearTimeout(w.to);if(w.once)delete W[k];try{w.ok(p)}catch(e){}});idle();};
    window.__lmGeoErr=function(c,m){var e={code:c,message:m,PERMISSION_DENIED:1,POSITION_UNAVAILABLE:2,TIMEOUT:3};Object.keys(W).forEach(function(k){var w=W[k];if(!w)return;if(w.once||c===1){clearTimeout(w.to);delete W[k];}if(w.err)try{w.err(e)}catch(x){}});idle();};
    function add(ok,err,o,once){var id=++n;o=o||{};
    if(once&&last&&o.maximumAge&&Date.now()-last.t<=o.maximumAge){setTimeout(function(){ok(pos(last))},0);return id;}
    var w={ok:ok,err:err,once:once};W[id]=w;
    if(o.timeout>0&&o.timeout!==Infinity){w.to=setTimeout(function(){if(W[id]!==w)return;if(once)delete W[id];if(err)err({code:3,message:'Sin lectura GPS a tiempo. Sal a cielo abierto.',TIMEOUT:3});idle();},o.timeout);}
    if(!on){on=true;post({type:'geo',op:'start'});}return id;}
    var g={getCurrentPosition:function(a,b,c){add(a,b,c,true)},watchPosition:function(a,b,c){return add(a,b,c,false)},clearWatch:function(id){var w=W[id];if(w){clearTimeout(w.to);delete W[id];}idle();}};
    try{Object.defineProperty(navigator,'geolocation',{value:g,configurable:true});}catch(e){}
    window.addEventListener('pagehide',function(){W={};idle();});
    })();
    """
}
