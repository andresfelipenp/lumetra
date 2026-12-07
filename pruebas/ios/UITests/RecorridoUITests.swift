import XCTest

/// Recorrido completo de Lumetra LiDAR (app híbrida) en el Simulador de iOS.
/// Toca de verdad, como una persona: cada pestaña de la barra inferior, los íconos de arriba,
/// cada tarjeta/herramienta de cada pantalla, y vuelve con «‹ Atrás» (o «Volver» en las pantallas nativas).
/// Detecta: cierres (crash), cuelgues (la app no responde), pantallas vacías y botones que no llevan a ningún sitio.
/// Guarda una captura por pantalla (adjuntos del xcresult y, si existe la variable CAPTURAS, PNG en esa carpeta).
final class RecorridoUITests: XCTestCase {
    var app: XCUIApplication!
    var web: XCUIElement { app.webViews.firstMatch }
    var log: [String] = []
    var fallos: [String] = []
    var n = 0
    let capturas = ProcessInfo.processInfo.environment["CAPTURAS"] ?? ""
    /// botones de la barra inferior: se leen de la pantalla (así entran los bloques nuevos, ej. «Obra»)
    var nav = ["Lotes", "Campo", "Maquinaria", "Satélite", "Análisis", "Obra"]
    let arriba = ["Inicio", "Herramientas", "Perfil"]
    let peligro = ["Eliminar", "Borrar", "Salir", "Cerrar sesión", "Restaurar", "Sincronizar", "Ingresar", "Crear cuenta",
                   // enlaces que salen de la app a Safari (créditos del mapa, rutas de Google): se prueban aparte
                   "Leaflet", "Esri", "Maxar", "OpenStreetMap", "OpenTopoMap", "Google", "Cómo llegar", "GitHub"]

    override func setUpWithError() throws {
        continueAfterFailure = true
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(es)", "-AppleLocale", "es_CO"]
        addUIInterruptionMonitor(withDescription: "Permisos") { a in
            for b in ["Permitir mientras se usa la app", "Allow While Using App", "Permitir", "Allow", "OK", "Aceptar"] where a.buttons[b].exists {
                a.buttons[b].tap(); return true
            }
            return false
        }
    }

    // MARK: utilidades

    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var volcado = false

    /// Acepta las alertas del sistema (ubicación, cámara, fotos) como lo haría Andrés.
    func permisos() {
        let a = springboard.alerts.firstMatch
        guard a.exists else { return }
        nota("alerta del sistema: \(a.label)")
        for b in ["Allow While Using App", "Permitir mientras se usa la app", "Allow", "Permitir", "Allow Full Access", "OK", "Aceptar"] {
            let x = a.buttons[b]
            if x.exists { x.tap(); sleep(1); return }
        }
    }

    func nota(_ s: String) { log.append(s); print("RECORRIDO: " + s) }
    func falla(_ s: String) { fallos.append(s); nota("FALLO " + s) }

    func captura(_ nombre: String) {
        let img = XCUIScreen.main.screenshot()
        n += 1
        let limpio = nombre.replacingOccurrences(of: "[^A-Za-z0-9áéíóúñÁÉÍÓÚÑ_-]+", with: "_", options: .regularExpression)
        let fn = String(format: "%03d-%@", n, String(limpio.prefix(50)))
        let a = XCTAttachment(screenshot: img); a.name = fn; a.lifetime = .keepAlways; add(a)
        if !capturas.isEmpty {
            try? img.pngRepresentation.write(to: URL(fileURLWithPath: capturas).appendingPathComponent(fn + ".png"))
        }
    }

    /// La app sigue abierta y responde (si el hilo principal se congela, XCTest no logra leer la pantalla).
    @discardableResult
    func viva(_ donde: String) -> Bool {
        if app.state == .runningBackground || app.state == .runningBackgroundSuspended {
            // salió a otra app (por ejemplo Safari por un enlace externo): se vuelve sin contarlo como cierre
            nota("\(donde): la app quedó en segundo plano (se abrió otra app); se vuelve a Lumetra")
            app.activate(); _ = app.wait(for: .runningForeground, timeout: 15)
        }
        if app.state != .runningForeground {
            falla("\(donde): LA APP SE CERRÓ (estado \(app.state.rawValue))")
            captura("cierre-\(donde)")
            app.launch(); _ = web.waitForExistence(timeout: 30)
            return false
        }
        let t0 = Date()
        _ = app.staticTexts.count   // fuerza una lectura completa de la pantalla
        let dt = Date().timeIntervalSince(t0)
        if dt > 8 { falla("\(donde): la app tardó \(Int(dt)) s en responder (posible cuelgue)") }
        return true
    }

    func titulo() -> String {
        // el título de la pantalla es el primer encabezado de la web
        let h = web.staticTexts.allElementsBoundByIndex.prefix(3).map { $0.label }
        return h.first ?? ""
    }

    func enContenido(_ f: CGRect) -> Bool {
        let h = app.windows.firstMatch.frame.height
        return f.midY > 115 && f.midY < h - 95 && f.width > 10
    }

    func etiquetasEnPantalla() -> [String] {
        var vistas: [String] = []
        var anteriores = Set<String>()
        for _ in 0..<8 {
            let nuevas = web.links.allElementsBoundByIndex
                .filter { enContenido($0.frame) && !$0.label.isEmpty }
                .map { $0.label }
            for l in nuevas where !vistas.contains(l) { vistas.append(l) }
            if Set(nuevas) == anteriores { break }
            anteriores = Set(nuevas)
            web.swipeUp()
        }
        for _ in 0..<8 { web.swipeDown() }
        return vistas.filter { l in !peligro.contains(where: { l.localizedCaseInsensitiveContains($0) }) && l != "Atrás" && l != "‹ Atrás" }
    }

    func buscar(_ label: String) -> XCUIElement? {
        for i in 0..<9 {
            if let e = web.links.matching(NSPredicate(format: "label == %@", label)).allElementsBoundByIndex
                .first(where: { enContenido($0.frame) && $0.isHittable }) { return e }
            if i < 8 { web.swipeUp() }
        }
        return nil
    }

    func tocarNav(_ nombre: String) -> Bool {
        let h = app.windows.firstMatch.frame.height
        let cand = web.links.matching(NSPredicate(format: "label CONTAINS %@", nombre)).allElementsBoundByIndex
        let esNav = nav.contains(nombre)
        permisos()
        if let e = cand.first(where: { esNav ? $0.frame.midY > h - 110 : $0.frame.midY < 115 }) ?? cand.first(where: { _ in !esNav }) {
            e.tap(); sleep(1); return true
        }
        // íconos de arriba: su etiqueta accesible es el title (Inicio/Herramientas/Perfil)
        let b = web.links[nombre]
        if b.exists { b.tap(); sleep(1); return true }
        falla("no se encontró «\(nombre)» en la barra")
        if !volcado { volcado = true; nota("enlaces visibles: " + web.links.allElementsBoundByIndex.map { "\($0.label)@\(Int($0.frame.midY))" }.joined(separator: " | ")); captura("sin-barra-\(nombre)") }
        return false
    }

    func volver(desde: String, raiz: String) {
        // pantalla nativa (LiDAR, IA, ajustes): botón «Volver» de la barra de navegación
        let volverNativo = app.navigationBars.buttons["Volver"]
        if volverNativo.exists { volverNativo.tap(); sleep(1); return }
        let atras = web.links.matching(NSPredicate(format: "label CONTAINS 'Atrás'")).firstMatch
        if atras.exists && atras.isHittable { atras.tap(); sleep(1) }
        else { _ = tocarNav(raiz) }
    }

    // MARK: prueba principal

    func testRecorridoCompleto() throws {
        let t0 = Date()
        app.launch()
        for _ in 0..<20 { permisos(); if web.links.count + web.buttons.count > 0 { break }; sleep(1) }
        XCTAssertTrue(web.waitForExistence(timeout: 40), "La app no mostró la interfaz web")
        nota("arranque hasta ver la interfaz: \(String(format: "%.1f", Date().timeIntervalSince(t0))) s")
        sleep(2); permisos()
        captura("arranque")

        // sin cuenta (los datos quedan en el teléfono)
        let local = web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Usar sin cuenta'")).firstMatch
        if local.waitForExistence(timeout: 15) { local.tap(); sleep(2) }
        captura("sin-cuenta")

        // proyecto de prueba
        let nuevo = web.buttons.matching(NSPredicate(format: "label CONTAINS 'Nuevo proyecto'")).firstMatch
        if !nuevo.exists { _ = tocarNav("Inicio") }
        if nuevo.waitForExistence(timeout: 8) {
            nuevo.tap(); sleep(1)
            let campo = web.textFields.firstMatch
            if campo.waitForExistence(timeout: 5) { campo.tap(); campo.typeText("Finca simulador") }
            // ocultar el teclado tocando el título del formulario (el teclado tapa «Guardar»)
            let tit = web.staticTexts["Nuevo proyecto"]
            if tit.exists { tit.tap(); sleep(1) }
            let guardar = web.buttons["Guardar"]
            if guardar.exists { guardar.tap(); sleep(2) } else { falla("no apareció «Guardar» al crear el proyecto") }
            captura("proyecto-creado")
            if web.buttons["Guardar"].exists { falla("el formulario de proyecto no se cerró al tocar «Guardar»"); if web.buttons["Cerrar"].exists { web.buttons["Cerrar"].tap(); sleep(1) } }
        } else { falla("no se encontró «＋ Nuevo proyecto»") }
        viva("crear proyecto")

        // barra inferior real
        let alto = app.windows.firstMatch.frame.height
        let barra = web.links.allElementsBoundByIndex.filter { $0.frame.midY > alto - 110 && !$0.label.isEmpty }
            .map { $0.label.components(separatedBy: CharacterSet.letters.inverted).filter { !$0.isEmpty }.joined(separator: " ") }
        if !barra.isEmpty { nav = barra }
        nota("barra inferior: \(nav.joined(separator: " · "))")
        // ningún botón de la barra debe quedar fuera de la pantalla o tapado
        for e in web.links.allElementsBoundByIndex where e.frame.midY > alto - 110 {
            if e.frame.maxX > app.windows.firstMatch.frame.width + 1 || e.frame.width < 30 { falla("barra inferior: «\(e.label)» queda cortado (\(Int(e.frame.width)) pt)") }
        }
        // recorrido: cada pestaña/ícono y, dentro, cada tarjeta, ida y vuelta
        for raiz in nav + arriba {
            guard tocarNav(raiz) else { continue }
            viva(raiz)
            let tituloRaiz = titulo()
            captura("\(raiz)")
            if web.staticTexts.count < 3 { falla("\(raiz): pantalla vacía") }

            // sub-pestañas de los bloques (Herramientas · Historial · Resumen · Más)
            for sub in ["Historial", "Resumen", "Más", "Herramientas"] where nav.contains(raiz) {
                let b = web.buttons[sub]
                if b.exists && b.isHittable { b.tap(); sleep(1); viva("\(raiz)/\(sub)"); captura("\(raiz)-\(sub)") }
            }

            let items = etiquetasEnPantalla()
            nota("\(raiz): \(items.count) accesos → \(items.joined(separator: " | "))")
            for item in items {
                guard let e = buscar(item) else { nota("\(raiz) › \(item): no visible, se omite"); continue }
                let antes = titulo()
                let t1 = Date()
                e.tap()
                sleep(2)
                permisos()
                guard viva("\(raiz) › \(item)") else { continue }
                let dt = Date().timeIntervalSince(t1)
                let nativa = app.navigationBars.buttons["Volver"].exists
                if nativa {
                    // pantalla nativa: debe mostrar algo (en el simulador, el aviso de que falta el LiDAR/la cámara)
                    let textos = app.staticTexts.allElementsBoundByIndex.map { $0.label }.filter { !$0.isEmpty }
                    nota("\(raiz) › \(item): NATIVA, textos: \(textos.prefix(4).joined(separator: " / "))")
                    if textos.isEmpty { falla("\(raiz) › \(item): pantalla nativa vacía") }
                } else {
                    let ahora = titulo()
                    if web.staticTexts.count < 2 { falla("\(raiz) › \(item): pantalla vacía") }
                    if web.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Error'")).count > 0 { falla("\(raiz) › \(item): muestra un error") }
                    if web.staticTexts["Página no encontrada."].exists { falla("\(raiz) › \(item): enlace roto") }
                    if ahora == antes && !app.otherElements["modal"].exists { nota("\(raiz) › \(item): el título no cambió (\(ahora))") }
                }
                nota("\(raiz) › \(item): \(String(format: "%.1f", dt)) s\(nativa ? " (nativa)" : "")")
                captura("\(raiz)-\(item)")
                volver(desde: item, raiz: raiz)
                viva("volver de \(item)")
                if titulo() != tituloRaiz { _ = tocarNav(raiz) }
            }
        }

        // segunda vuelta rápida (memoria / fugas): todas las pestañas 3 veces
        for _ in 0..<3 { for raiz in nav + arriba { _ = tocarNav(raiz); viva("vuelta \(raiz)") } }

        // fondo y regreso (Face ID desactivado, la interfaz debe seguir viva)
        XCUIDevice.shared.press(.home); sleep(2); app.activate()
        _ = app.wait(for: .runningForeground, timeout: 15); sleep(2)
        viva("volver del fondo"); captura("regreso-del-fondo")

        nota("TOTAL: \(n) capturas, \(fallos.count) fallos, \(String(format: "%.0f", Date().timeIntervalSince(t0))) s")
        if !capturas.isEmpty {
            try? (log.joined(separator: "\n") + "\n").write(toFile: capturas + "/recorrido.txt", atomically: true, encoding: .utf8)
        }
        XCTAssertTrue(fallos.isEmpty, "Fallos:\n" + fallos.joined(separator: "\n"))
    }
}
