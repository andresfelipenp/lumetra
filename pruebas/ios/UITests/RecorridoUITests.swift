import XCTest

/// Recorrido completo de Lumetra LiDAR (app híbrida) en el Simulador de iOS.
/// Toca de verdad, como una persona: cada botón de la barra inferior, los íconos de arriba,
/// cada tarjeta/herramienta de cada pantalla, y vuelve con «‹ Atrás» (o «Volver» en las pantallas nativas).
/// Detecta: cierres (crash), cuelgues (la app no responde), pantallas vacías y enlaces rotos.
/// Lee la pantalla con «snapshots» (una foto del árbol de accesibilidad): rápido y sin elementos viejos.
final class RecorridoUITests: XCTestCase {
    var app: XCUIApplication!
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var log: [String] = []
    var fallos: [String] = []
    var n = 0
    let capturas = ProcessInfo.processInfo.environment["CAPTURAS"] ?? ""
    var nav: [String] = []
    let arriba = ["Inicio", "Herramientas", "Perfil"]
    let omitir = ["Eliminar", "Borrar", "Salir", "Cerrar sesión", "Restaurar", "Sincronizar", "Ingresar", "Crear cuenta", "Atrás",
                  "Promediar", "Conectar", "Dictar", "Imprimir",
                  // enlaces que salen de la app (créditos del mapa, rutas de Google)
                  "Leaflet", "Esri", "Maxar", "OpenStreetMap", "OpenTopoMap", "Google", "Cómo llegar", "GitHub"]

    struct El { let label: String; let frame: CGRect; let type: XCUIElement.ElementType }

    override func setUpWithError() throws {
        continueAfterFailure = true
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(es)", "-AppleLocale", "es_CO"]
    }

    // MARK: lectura de pantalla

    var alto: CGFloat { app.windows.firstMatch.frame.height }
    var ancho: CGFloat { app.windows.firstMatch.frame.width }

    func elementos() -> [El] {
        guard let s = try? app.snapshot() else { return [] }
        var out: [El] = []
        func walk(_ x: XCUIElementSnapshot, _ enWeb: Bool) {
            let w = enWeb || x.elementType == .webView
            if w && [.link, .button, .staticText, .textField].contains(x.elementType) {
                out.append(El(label: x.label, frame: x.frame, type: x.elementType))
            }
            for c in x.children { walk(c, w) }
        }
        walk(s, false)
        return out
    }
    func textosNativos() -> [String] {
        guard let s = try? app.snapshot() else { return [] }
        var out: [String] = []
        func walk(_ x: XCUIElementSnapshot) { if x.elementType == .staticText, !x.label.isEmpty { out.append(x.label) }; x.children.forEach(walk) }
        walk(s); return out
    }
    func limpio(_ s: String) -> String {
        s.components(separatedBy: CharacterSet.letters.union(.decimalDigits).union(CharacterSet(charactersIn: "₂")).inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }
    func enContenido(_ f: CGRect) -> Bool { f.minY > 105 && f.maxY < alto - 92 && f.width > 10 && f.height > 10 }
    func tocar(_ f: CGRect) {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: f.midX, dy: f.midY)).tap()
    }
    func titulo() -> String {
        elementos().first { $0.type == .staticText && $0.frame.minY < 110 && $0.frame.minY > 30 && $0.label.count > 1 }?.label ?? ""
    }

    // MARK: utilidades

    func nota(_ s: String) { log.append(s); print("RECORRIDO: " + s) }
    func falla(_ s: String) { fallos.append(s); nota("FALLO " + s) }

    func captura(_ nombre: String) {
        let img = XCUIScreen.main.screenshot()
        n += 1
        let fn = String(format: "%03d-%@", n, String(limpio(nombre).replacingOccurrences(of: " ", with: "_").prefix(50)))
        let a = XCTAttachment(screenshot: img); a.name = fn; a.lifetime = .keepAlways; add(a)
        if !capturas.isEmpty { try? img.pngRepresentation.write(to: URL(fileURLWithPath: capturas).appendingPathComponent(fn + ".png")) }
    }

    /// Acepta las alertas del sistema (ubicación, cámara, fotos) como lo haría Andrés.
    func permisos() {
        let a = springboard.alerts.firstMatch
        guard a.exists else { return }
        nota("alerta del sistema: \(a.label)")
        for b in ["Allow While Using App", "Permitir al usarse la app", "Permitir mientras se usa la app", "Allow", "Permitir", "Allow Full Access", "OK", "Aceptar"] {
            let x = a.buttons[b]
            if x.exists { x.tap(); sleep(1); return }
        }
    }

    /// La app sigue abierta y responde (si el hilo principal se congela, XCTest no logra leer la pantalla).
    @discardableResult
    func viva(_ donde: String) -> Bool {
        if app.state == .runningBackground || app.state == .runningBackgroundSuspended {
            nota("\(donde): se abrió otra app; se vuelve a Lumetra")
            app.activate(); _ = app.wait(for: .runningForeground, timeout: 15)
        }
        if app.state != .runningForeground {
            falla("\(donde): LA APP SE CERRÓ (estado \(app.state.rawValue))")
            captura("cierre \(donde)")
            app.launch(); sleep(6); permisos()
            return false
        }
        // Un diálogo DENTRO de la app (p. ej. «"127.0.0.1" would like to use your current location» de WKWebView)
        // tapa la pantalla: es un fallo, porque Andrés lo vería en el iPhone.
        let al = app.alerts.firstMatch
        if al.exists {
            falla("\(donde): diálogo dentro de la app: \(al.label)")
            captura("dialogo \(donde)")
            for b in ["Allow", "Permitir", "OK", "Aceptar", "Cerrar"] where al.buttons[b].exists { al.buttons[b].tap(); sleep(1); break }
        }
        let t0 = Date()
        _ = try? app.snapshot()
        let dt = Date().timeIntervalSince(t0)
        if dt > 10 { falla("\(donde): la app tardó \(Int(dt)) s en responder (posible cuelgue)") }
        return true
    }

    func tocarNav(_ nombre: String) -> Bool {
        let els = elementos().filter { $0.type == .link }
        let esNav = nav.contains(nombre)
        let c = els.first { limpio($0.label) == nombre && (esNav ? $0.frame.midY > alto - 92 : $0.frame.midY < 110) }
            ?? els.first { $0.label == nombre && $0.frame.midY < 110 }
        guard let e = c else { falla("no se encontró «\(nombre)» en la barra"); captura("sin barra \(nombre)"); return false }
        tocar(e.frame); sleep(2); return true
    }

    func etiquetasEnPantalla() -> [String] {
        var vistas: [String] = []
        var previas: [String] = []
        for _ in 0..<10 {
            let ahora = elementos().filter { $0.type == .link && enContenido($0.frame) && !$0.label.isEmpty }.map { $0.label }
            for l in ahora where !vistas.contains(l) { vistas.append(l) }
            if ahora == previas { break }
            previas = ahora
            app.swipeUp(velocity: .default); usleep(600_000)
        }
        for _ in 0..<10 { app.swipeDown(velocity: .fast) }
        usleep(500_000)
        return vistas.filter { l in !omitir.contains(where: { l.localizedCaseInsensitiveContains($0) }) }
    }

    func buscar(_ label: String) -> CGRect? {
        for i in 0..<10 {
            if let e = elementos().first(where: { $0.type == .link && $0.label == label && enContenido($0.frame) }) { return e.frame }
            if i < 9 { app.swipeUp(velocity: .default); usleep(500_000) }
        }
        return nil
    }

    func volver(raiz: String) {
        let volverNativo = app.navigationBars.buttons["Volver"]
        if volverNativo.exists { volverNativo.tap(); sleep(2); return }
        if let b = elementos().first(where: { $0.type == .link && $0.label.contains("Atrás") && $0.frame.midY < 110 }) { tocar(b.frame); sleep(2) }
        else { _ = tocarNav(raiz) }
    }

    // MARK: prueba principal

    func testRecorridoCompleto() throws {
        let t0 = Date()
        app.launch()
        var tInterfaz: Double = -1
        for _ in 0..<60 {
            permisos()
            if elementos().contains(where: { $0.label.hasPrefix("Usar sin cuenta") || $0.type == .link }) { tInterfaz = Date().timeIntervalSince(t0); break }
            usleep(500_000)
        }
        nota("arranque hasta ver la interfaz: \(String(format: "%.1f", tInterfaz)) s (incluye la alerta de ubicación)")
        if tInterfaz < 0 { falla("la interfaz no apareció en 30 s") }
        sleep(1); permisos()
        captura("arranque")

        // sin cuenta (los datos quedan en el teléfono)
        if let b = elementos().first(where: { $0.label.hasPrefix("Usar sin cuenta") }) { tocar(b.frame); sleep(3) }
        captura("sin cuenta")

        // proyecto de prueba
        if elementos().first(where: { $0.label.contains("Nuevo proyecto") }) == nil { _ = tocarNav("Inicio") }
        if let b = elementos().first(where: { $0.label.contains("Nuevo proyecto") }) {
            tocar(b.frame); sleep(1)
            let campo = app.webViews.textFields.firstMatch
            if campo.waitForExistence(timeout: 5) { campo.tap(); campo.typeText("Finca simulador") }
            // ocultar el teclado (tapa «Guardar»)
            if let t = elementos().first(where: { $0.label == "Nuevo proyecto" && $0.type == .staticText }) { tocar(t.frame); sleep(1) }
            if let g = elementos().first(where: { $0.label == "Guardar" && $0.type == .button }) { tocar(g.frame); sleep(3) }
            else { falla("no apareció «Guardar» al crear el proyecto") }
            captura("proyecto creado")
            if elementos().contains(where: { $0.label == "Guardar" && $0.type == .button }) {
                falla("el formulario de proyecto no se cerró al tocar «Guardar»")
                if let x = elementos().first(where: { $0.label == "Cerrar" }) { tocar(x.frame); sleep(1) }
            }
        } else { falla("no se encontró «＋ Nuevo proyecto»") }
        viva("crear proyecto")

        // barra inferior real (así entran los bloques nuevos)
        nav = elementos().filter { $0.type == .link && $0.frame.midY > alto - 92 && $0.frame.height < 90 }.map { limpio($0.label) }.filter { !$0.isEmpty }
        nota("barra inferior: \(nav.joined(separator: " · "))")
        if nav.count < 4 { falla("la barra inferior tiene \(nav.count) botones") }
        for e in elementos() where e.type == .link && e.frame.midY > alto - 92 {
            if e.frame.maxX > ancho + 1 || e.frame.width < 30 { falla("barra inferior: «\(e.label)» queda cortado (\(Int(e.frame.width)) pt)") }
        }

        var visitadas = 0
        for raiz in nav + arriba {
            guard tocarNav(raiz) else { continue }
            viva(raiz)
            let tituloRaiz = titulo()
            captura(raiz)
            if elementos().filter({ $0.type == .staticText }).count < 3 { falla("\(raiz): pantalla vacía") }

            let items = etiquetasEnPantalla()
            nota("\(raiz) (\(tituloRaiz)): \(items.count) accesos → \(items.map(limpio).joined(separator: " | "))")
            for item in items {
                guard let f = buscar(item) else { nota("\(raiz) › \(limpio(item)): no visible, se omite"); continue }
                let t1 = Date()
                tocar(f)
                sleep(2)
                permisos()
                guard viva("\(raiz) › \(limpio(item))") else { continue }
                let dt = Date().timeIntervalSince(t1)
                visitadas += 1
                let nativa = app.navigationBars.buttons["Volver"].exists
                if nativa {
                    let textos = textosNativos()
                    nota("\(raiz) › \(limpio(item)): PANTALLA NATIVA → \(textos.prefix(5).joined(separator: " / "))")
                    if textos.count < 2 { falla("\(raiz) › \(limpio(item)): pantalla nativa vacía") }
                } else {
                    let els = elementos()
                    let textos = els.filter { $0.type == .staticText }.map { $0.label }
                    if textos.count < 3 { falla("\(raiz) › \(limpio(item)): pantalla vacía") }
                    if let e = textos.first(where: { $0.hasPrefix("Error:") || $0 == "Página no encontrada." }) { falla("\(raiz) › \(limpio(item)): «\(e)»") }
                }
                nota("\(raiz) › \(limpio(item)): \(String(format: "%.1f", dt)) s · \(nativa ? "nativa" : titulo())")
                captura("\(raiz) \(item)")
                volver(raiz: raiz)
                viva("volver de \(limpio(item))")
                if titulo() != tituloRaiz { _ = tocarNav(raiz) }
            }
        }

        // vueltas rápidas por todas las pestañas (memoria)
        for _ in 0..<3 { for raiz in nav + arriba { _ = tocarNav(raiz); viva("vuelta \(raiz)") } }

        // fondo y regreso
        XCUIDevice.shared.press(.home); sleep(2); app.activate()
        _ = app.wait(for: .runningForeground, timeout: 15); sleep(3)
        viva("volver del fondo"); captura("regreso del fondo")
        if elementos().filter({ $0.type == .link }).count < 3 { falla("al volver del fondo la pantalla quedó vacía") }

        nota("TOTAL: \(visitadas) pantallas tocadas, \(n) capturas, \(fallos.count) fallos, \(String(format: "%.0f", Date().timeIntervalSince(t0))) s")
        if !capturas.isEmpty { try? (log.joined(separator: "\n") + "\n").write(toFile: capturas + "/recorrido.txt", atomically: true, encoding: .utf8) }
        XCTAssertTrue(fallos.isEmpty, "Fallos:\n" + fallos.joined(separator: "\n"))
    }
}
