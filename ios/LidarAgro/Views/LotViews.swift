import SwiftUI
import SwiftData
import MapKit
import Charts

extension Color {
    init(hex: String) {
        var v: UInt64 = 0
        Scanner(string: hex.replacingOccurrences(of: "#", with: "")).scanHexInt64(&v)
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

let lotColors = ["2E9E4F", "E0A100", "1F77B4", "D62728", "9467BD", "8C564B", "17BECF", "FF7F0E"]

// MARK: - Mapa y lista de lotes del proyecto

struct LotsMapView: View {
    let project: Project
    @Query private var lots: [Lot]
    @Query private var crops: [CropObservation]
    @Query private var trees: [TreeRecord]
    @Query private var soils: [SoilSample]
    @State private var position: MapCameraPosition = .userLocation(fallback: .automatic)
    @State private var editing: Lot?
    @State private var creating = false

    init(project: Project) {
        self.project = project
        let pid = project.id
        _lots = Query(filter: #Predicate<Lot> { $0.projectID == pid && !$0.removed }, sort: \.name)
        _crops = Query(filter: #Predicate<CropObservation> { $0.projectID == pid && !$0.removed })
        _trees = Query(filter: #Predicate<TreeRecord> { $0.projectID == pid && !$0.removed })
        _soils = Query(filter: #Predicate<SoilSample> { $0.projectID == pid && !$0.removed })
    }

    var body: some View {
        VStack(spacing: 0) {
            Map(position: $position) {
                UserAnnotation()
                ForEach(lots) { lot in
                    if lot.boundary.count >= 3 {
                        MapPolygon(coordinates: lot.boundary.map(\.coordinate))
                            .foregroundStyle(Color(hex: lot.colorHex).opacity(0.25))
                            .stroke(Color(hex: lot.colorHex), lineWidth: 2)
                        Annotation(lot.name, coordinate: CLLocationCoordinate2D(latitude: lot.centerLat, longitude: lot.centerLon)) {
                            Text(String(format: "%.2f ha", lot.areaHa)).font(.caption2.bold())
                                .padding(3).background(.white.opacity(0.8), in: Capsule())
                        }
                    }
                }
                ForEach(trees.filter { $0.latitude != 0 }) { t in
                    Marker(t.code.isEmpty ? "Árbol" : t.code, systemImage: "tree",
                           coordinate: CLLocationCoordinate2D(latitude: t.latitude, longitude: t.longitude)).tint(.green)
                }
                ForEach(crops.filter { $0.latitude != 0 }) { c in
                    Marker(c.problemType == "Ninguno" ? c.crop : c.problemName, systemImage: c.problemType == "Ninguno" ? "leaf" : "exclamationmark.triangle",
                           coordinate: CLLocationCoordinate2D(latitude: c.latitude, longitude: c.longitude))
                        .tint(c.severity >= 3 ? .red : (c.problemType == "Ninguno" ? .mint : .orange))
                }
                ForEach(soils.filter { $0.latitude != 0 }) { s in
                    Marker(s.sampleCode.isEmpty ? "Suelo" : s.sampleCode, systemImage: "square.stack.3d.down.right",
                           coordinate: CLLocationCoordinate2D(latitude: s.latitude, longitude: s.longitude)).tint(.brown)
                }
            }
            .mapStyle(.hybrid(elevation: .flat))
            .mapControls { MapUserLocationButton(); MapCompass(); MapScaleView() }
            .frame(height: 320)

            List {
                Section {
                    ForEach(lots) { lot in
                        NavigationLink { Lazy(LotDetailView(lot: lot, project: project)) } label: {
                            HStack {
                                RoundedRectangle(cornerRadius: 3).fill(Color(hex: lot.colorHex)).frame(width: 14, height: 14)
                                VStack(alignment: .leading) {
                                    Text(lot.name).bold()
                                    Text("\(lot.crop)\(lot.variety.isEmpty ? "" : " · \(lot.variety)")").font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(String(format: "%.2f ha", lot.areaHa)).monospacedDigit()
                            }
                        }
                        .swipeActions {
                            Button(role: .destructive) { lot.removed = true; lot.touch() } label: { Label("Eliminar", systemImage: "trash") }
                            Button { editing = lot } label: { Label("Editar", systemImage: "pencil") }
                        }
                    }
                } header: {
                    Text(String(format: "%d lotes · %.2f ha", lots.count, lots.reduce(0) { $0 + $1.areaHa }))
                }
            }
        }
        .navigationTitle("Lotes y mapa")
        .toolbar { Button { creating = true } label: { Label("Nuevo lote", systemImage: "plus") } }
        .sheet(isPresented: $creating) { LotEditorView(project: project, lot: nil, colorIndex: lots.count) }
        .sheet(item: $editing) { l in LotEditorView(project: project, lot: l, colorIndex: 0) }
    }
}

// MARK: - Crear / editar lote (dibujo en mapa o caminando el perímetro)

struct LotEditorView: View {
    let project: Project
    let lot: Lot?
    let colorIndex: Int
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var location: LocationService

    @State private var name = ""
    @State private var code = ""
    @State private var crop = "Café"
    @State private var variety = ""
    @State private var hasPlanting = false
    @State private var planting = Date()
    @State private var spacing = ""
    @State private var irrigation = "Ninguno"
    @State private var soilType = ""
    @State private var notes = ""
    @State private var points: [GeoPoint] = []
    @State private var mode = 0           // 0 = tocar mapa, 1 = caminar
    @State private var walking = false
    @State private var position: MapCameraPosition = .userLocation(fallback: .automatic)
    @State private var color = "2E9E4F"
    @State private var baseTemp = 10.0
    @State private var kc = 1.0

    private var measure: (areaM2: Double, perimeterM: Double, center: GeoPoint) { GeoMath.measure(points) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    MapReader { proxy in
                        Map(position: $position) {
                            UserAnnotation()
                            if points.count >= 3 {
                                MapPolygon(coordinates: points.map(\.coordinate))
                                    .foregroundStyle(Color(hex: color).opacity(0.3)).stroke(Color(hex: color), lineWidth: 2)
                            } else if points.count == 2 {
                                MapPolyline(coordinates: points.map(\.coordinate)).stroke(Color(hex: color), lineWidth: 2)
                            }
                            ForEach(Array(points.enumerated()), id: \.offset) { item in
                                Annotation("", coordinate: item.element.coordinate) {
                                    Circle().fill(.white).frame(width: 10, height: 10).overlay(Circle().stroke(Color(hex: color), lineWidth: 2))
                                }
                            }
                        }
                        .mapStyle(.hybrid(elevation: .flat))
                        .onTapGesture { pt in
                            guard mode == 0, let c = proxy.convert(pt, from: .local) else { return }
                            points.append(GeoPoint(lat: c.latitude, lon: c.longitude))
                        }
                    }
                    .frame(height: 300)
                    .listRowInsets(EdgeInsets())

                    Picker("Modo", selection: $mode) {
                        Text("Tocar en el mapa").tag(0)
                        Text("Caminar el borde (GPS)").tag(1)
                    }.pickerStyle(.segmented)
                    if mode == 1 {
                        Button(walking ? "Detener registro" : "Iniciar registro caminando") {
                            walking.toggle(); location.start()
                        }
                        Text(location.accuracyText + " · se agrega un vértice cada 3 m").font(.caption)
                    }
                    HStack {
                        Button("Deshacer") { if !points.isEmpty { points.removeLast() } }.disabled(points.isEmpty)
                        Spacer()
                        Button("Borrar todo", role: .destructive) { points.removeAll() }.disabled(points.isEmpty)
                    }.buttonStyle(.borderless)
                    LabeledContent("Área", value: String(format: "%.4f ha  (%.0f m²)", measure.areaM2 / 10_000, measure.areaM2))
                    LabeledContent("Perímetro", value: String(format: "%.1f m · %d vértices", measure.perimeterM, points.count))
                } header: { Text("Límite del lote") } footer: {
                    Text("Precisión limitada por el GPS del teléfono (±3–5 m). Para linderos oficiales usa GNSS/RTK.")
                }

                Section("Datos del lote") {
                    TextField("Nombre (ej. Lote 3 – La Vega)", text: $name)
                    TextField("Código", text: $code)
                    Picker("Cultivo", selection: $crop) { ForEach(CropCatalog.all) { Text($0.name).tag($0.name) } }
                    Picker("Variedad", selection: $variety) {
                        Text("—").tag("")
                        ForEach(CropCatalog.info(crop).varieties, id: \.self) { Text($0).tag($0) }
                    }
                    Toggle("Fecha de siembra", isOn: $hasPlanting)
                    if hasPlanting { DatePicker("Siembra", selection: $planting, displayedComponents: .date) }
                    TextField("Distancia de siembra (ej. 8 x 8 m)", text: $spacing)
                    Picker("Riego", selection: $irrigation) {
                        ForEach(["Ninguno", "Goteo", "Microaspersión", "Aspersión", "Surcos", "Inundación"], id: \.self) { Text($0) }
                    }
                    TextField("Tipo de suelo / textura", text: $soilType)
                    Picker("Color", selection: $color) {
                        ForEach(lotColors, id: \.self) { c in Text("■ \(c)").foregroundStyle(Color(hex: c)).tag(c) }
                    }
                }
                Section {
                    NumberRow("Temperatura base (°C)", value: $baseTemp)
                    NumberRow("Kc (etapa media)", value: $kc)
                } header: { Text("Parámetros agroclimáticos") } footer: {
                    Text("Valores referenciales por cultivo (FAO-56). Ajústalos con datos locales.")
                }
                Section("Notas") { TextField("Notas", text: $notes, axis: .vertical) }
            }
            .navigationTitle(lot == nil ? "Nuevo lote" : "Editar lote")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() }.disabled(name.isEmpty) }
            }
            .onAppear(perform: load)
            .onChange(of: crop) { _, c in
                if lot == nil { baseTemp = CropCatalog.info(c).baseTemp; kc = CropCatalog.info(c).kcMid }
            }
            .onChange(of: location.location) { _, loc in
                guard walking, mode == 1, let loc, loc.horizontalAccuracy < 15 else { return }
                let p = GeoPoint(lat: loc.coordinate.latitude, lon: loc.coordinate.longitude)
                if let last = points.last, GeoMath.distance(last, p) < 3 { return }
                points.append(p)
            }
        }
    }

    private func load() {
        location.start()
        if let l = lot {
            name = l.name; code = l.code; crop = l.crop; variety = l.variety
            hasPlanting = l.plantingDate != nil; planting = l.plantingDate ?? Date()
            spacing = l.plantSpacing; irrigation = l.irrigation; soilType = l.soilType; notes = l.notes
            points = l.boundary; color = l.colorHex; baseTemp = l.baseTempC; kc = l.kc
            if let first = points.first {
                position = .region(MKCoordinateRegion(center: first.coordinate, latitudinalMeters: 400, longitudinalMeters: 400))
            }
        } else {
            color = lotColors[colorIndex % lotColors.count]
            baseTemp = CropCatalog.info(crop).baseTemp; kc = CropCatalog.info(crop).kcMid
        }
    }

    private func save() {
        let l = lot ?? Lot(projectID: project.id)
        l.name = name; l.code = code; l.crop = crop; l.variety = variety
        l.plantingDate = hasPlanting ? planting : nil
        l.plantSpacing = spacing; l.irrigation = irrigation; l.soilType = soilType; l.notes = notes
        l.colorHex = color; l.baseTempC = baseTemp; l.kc = kc
        l.boundary = points
        l.touch()
        if lot == nil { ctx.insert(l) }
        try? ctx.save()
        dismiss()
    }
}

// MARK: - Detalle del lote

struct LotDetailView: View {
    let lot: Lot
    let project: Project
    @Query private var activities: [FieldActivity]
    @Query private var soils: [SoilSample]
    @Query private var crops: [CropObservation]
    @Query private var trees: [TreeRecord]
    @State private var showActivity = false
    @State private var showSoil = false
    @State private var showEdit = false

    init(lot: Lot, project: Project) {
        self.lot = lot; self.project = project
        let lid = lot.id.uuidString
        _activities = Query(filter: #Predicate<FieldActivity> { $0.lotID == lid && !$0.removed }, sort: \.date, order: .reverse)
        _soils = Query(filter: #Predicate<SoilSample> { $0.lotID == lid && !$0.removed }, sort: \.date, order: .reverse)
        _crops = Query(filter: #Predicate<CropObservation> { $0.lotID == lid && !$0.removed }, sort: \.createdAt, order: .reverse)
        _trees = Query(filter: #Predicate<TreeRecord> { $0.lotID == lid && !$0.removed })
    }

    private var totalCost: Double { activities.reduce(0) { $0 + $1.costCOP } }
    private var treesCO2t: Double { trees.reduce(0) { $0 + $1.co2Kg } / 1000 }
    private var harvests: [FieldActivity] { activities.filter { $0.type == "Cosecha" } }
    private var seasons: [FieldActivity] { activities.filter { $0.type == "Siembra" || $0.type == "Cosecha" }.sorted { $0.date < $1.date } }

    var body: some View {
        List {
            Section("Lote") {
                LabeledContent("Cultivo", value: "\(lot.crop) \(lot.variety)")
                LabeledContent("Área", value: String(format: "%.3f ha", lot.areaHa))
                LabeledContent("Perímetro", value: String(format: "%.0f m", lot.perimeterM))
                if let p = lot.plantingDate {
                    LabeledContent("Siembra", value: p.formatted(date: .abbreviated, time: .omitted))
                    LabeledContent("Edad", value: "\(Calendar.current.dateComponents([.day], from: p, to: Date()).day ?? 0) días")
                }
                if !lot.plantSpacing.isEmpty { LabeledContent("Distancia", value: lot.plantSpacing) }
                LabeledContent("Riego", value: lot.irrigation)
                if !trees.isEmpty {
                    LabeledContent("Árboles medidos", value: String(format: "%d · CO₂ %.2f t", trees.count, treesCO2t))
                }
            }

            NDVISection(lot: lot)

            WeatherSection(lot: lot)

            Section("Suelo y satélite") {
                NavigationLink { Lazy(WebModuleScreen(route: "#/p/\(project.id.uuidString)/suelo/\(lot.id.uuidString)", fallbackTitle: "Suelo del lote")) } label: {
                    MenuRow(title: "Suelo del lote (SoilGrids)", sub: "Textura, agua útil y carbono 0–30 cm", icon: "🟫")
                }
                NavigationLink { Lazy(WebModuleScreen(route: "#/p/\(project.id.uuidString)/sat/\(lot.id.uuidString)", fallbackTitle: "Satélite del lote")) } label: {
                    MenuRow(title: "Satélite, zonas y dosis variable", sub: "Índices por fecha, zonas y prescripción", icon: "🛰️")
                }
            }

            Section {
                ForEach(activities) { a in
                    VStack(alignment: .leading) {
                        HStack {
                            Text(a.type).bold()
                            Spacer()
                            Text(a.date.formatted(date: .abbreviated, time: .omitted)).font(.caption)
                        }
                        Text([a.product, a.dose > 0 ? String(format: "%.2f %@", a.dose, a.unit) : "",
                              a.costCOP > 0 ? "$\(Int(a.costCOP).formatted())" : "",
                              a.yieldT > 0 ? String(format: "%.2f t", a.yieldT) : ""]
                            .filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                    }
                    .swipeActions { Button(role: .destructive) { a.removed = true; a.touch() } label: { Label("Eliminar", systemImage: "trash") } }
                }
                Button { showActivity = true } label: { Label("Registrar labor", systemImage: "plus.circle") }
            } header: { Text("Cuaderno de campo") } footer: {
                if totalCost > 0 {
                    Text("Costo acumulado: $\(Int(totalCost).formatted()) COP" + (lot.areaHa > 0 ? " · $\(Int(totalCost / lot.areaHa).formatted())/ha" : ""))
                }
            }

            if !seasons.isEmpty {
                Section("Rotación y rendimiento") {
                    ForEach(seasons) { s in
                        HStack {
                            Image(systemName: s.type == "Siembra" ? "arrow.down.to.line" : "basket")
                            Text("\(s.type) · \(s.crop.isEmpty ? lot.crop : s.crop)")
                            Spacer()
                            if s.type == "Cosecha", s.yieldT > 0, lot.areaHa > 0 {
                                Text(String(format: "%.2f t/ha", s.yieldT / lot.areaHa)).bold()
                            }
                            Text(s.date.formatted(.dateTime.month(.abbreviated).year())).font(.caption)
                        }
                    }
                }
            }

            Section {
                ForEach(soils) { s in
                    VStack(alignment: .leading) {
                        Text("\(s.sampleCode.isEmpty ? "Muestra" : s.sampleCode) · \(Int(s.depthCm)) cm").bold()
                        Text(String(format: "pH %.1f (%@) · MO %.1f%% · P %.0f ppm · Sat. Al %.0f%%",
                                    s.pH, s.pHClass, s.organicMatterPct, s.pPpm, s.alSaturation))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                Button { showSoil = true } label: { Label("Agregar muestra de suelo", systemImage: "plus.circle") }
            } header: { Text("Suelo") }

            if !crops.isEmpty {
                Section("Monitoreo del cultivo") {
                    if crops.count > 1 { CropTrendChart(observations: crops) }
                    ForEach(crops.prefix(10)) { c in
                        HStack {
                            Circle().fill(c.severity >= 3 ? .red : (c.problemType == "Ninguno" ? .green : .orange)).frame(width: 8)
                            Text(c.problemType == "Ninguno" ? "Sin problemas" : "\(c.problemName) · sev. \(c.severity)")
                            Spacer()
                            Text(String(format: "%.0f%% cob.", c.canopyCoverPct)).font(.caption)
                        }
                    }
                }
            }
        }
        .navigationTitle(lot.name)
        .toolbar { Button("Editar") { showEdit = true } }
        .sheet(isPresented: $showActivity) { ActivityFormView(project: project, lot: lot) }
        .sheet(isPresented: $showSoil) { SoilSampleFormView(project: project, lot: lot) }
        .sheet(isPresented: $showEdit) { LotEditorView(project: project, lot: lot, colorIndex: 0) }
    }
}

// MARK: - NDVI satelital (Sentinel-2)

struct NDVISection: View {
    let lot: Lot
    @State private var series: [NDVIPoint] = []
    @State private var image: UIImage?
    @State private var error: String?
    @State private var loading = false
    @State private var loaded = false

    static let legend: [(String, Color)] = [
        ("Suelo", Color.brown), ("Escasa", Color.yellow),
        ("Moderada", Color(red: 0.65, green: 0.85, blue: 0.42)),
        ("Densa", Color(red: 0.11, green: 0.37, blue: 0.13)), ("Nube", Color.gray),
    ]

    private var last: NDVIPoint? { series.last }
    private var change30: Double? {
        guard let l = last else { return nil }
        let ref = series.last { $0.date <= l.date.addingTimeInterval(-25 * 86400) }
        return ref.map { l.mean - $0.mean }
    }

    var body: some View {
        Section {
            if lot.boundary.count < 3 {
                Text("Dibuja el límite del lote para ver el NDVI satelital.").foregroundStyle(.secondary)
            } else if !loaded {
                Button {
                    Task { await load() }
                } label: {
                    HStack {
                        Label("Consultar NDVI de Sentinel-2", systemImage: "globe.americas")
                        Spacer()
                        if loading { ProgressView() }
                    }
                }.disabled(loading)
                if let error { Text(error).font(.caption).foregroundStyle(.red) }
            } else {
                if let l = last {
                    HStack(alignment: .firstTextBaseline) {
                        Text(String(format: "%.2f", l.mean)).font(.system(size: 34, weight: .bold, design: .rounded))
                        VStack(alignment: .leading) {
                            Text(NDVIClass.label(l.mean)).font(.callout.bold())
                            Text("\(l.date.formatted(date: .abbreviated, time: .omitted)) · \(Int(l.validPct)) % despejado")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if let c = change30 {
                        Label(String(format: "%+.2f frente a hace ~1 mes", c),
                              systemImage: c < -0.05 ? "arrow.down.right" : (c > 0.05 ? "arrow.up.right" : "arrow.right"))
                            .foregroundStyle(c < -0.05 ? .red : (c > 0.05 ? .green : .secondary))
                            .font(.callout)
                    }
                    Chart(series) { p in
                        AreaMark(x: .value("Fecha", p.date), yStart: .value("Mín", p.min), yEnd: .value("Máx", p.max))
                            .foregroundStyle(.green.opacity(0.18))
                        LineMark(x: .value("Fecha", p.date), y: .value("NDVI medio", p.mean))
                            .foregroundStyle(.green)
                        PointMark(x: .value("Fecha", p.date), y: .value("NDVI medio", p.mean))
                            .foregroundStyle(.green).symbolSize(18)
                    }
                    .chartYScale(domain: -0.1...1.0)
                    .frame(height: 170)
                } else {
                    Text("No hay fechas despejadas en el último año para este lote.").foregroundStyle(.secondary)
                }
                if let img = image {
                    Image(uiImage: img).resizable().interpolation(.none).scaledToFit()
                        .frame(maxHeight: 240).clipShape(RoundedRectangle(cornerRadius: 10))
                    HStack(spacing: 4) {
                        ForEach(Self.legend, id: \.0) { item in
                            Circle().fill(item.1).frame(width: 9)
                            Text(item.0).font(.caption2)
                        }
                    }
                }
                Button("Actualizar") { Task { await load() } }.disabled(loading)
            }
        } header: {
            Text("NDVI satelital")
        } footer: {
            Text("Sentinel-2 L2A (10 m), nubes filtradas con la capa SCL. Pasa cada ~5 días; en temporada de lluvias puede haber semanas sin imagen despejada. En lotes < 0,3 ha hay pocos píxeles.")
        }
    }

    private func load() async {
        loading = true; error = nil
        defer { loading = false }
        do {
            series = try await SatelliteService.ndviSeries(for: lot)
            image = try? await SatelliteService.ndviImage(for: lot)
            loaded = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Clima del lote

struct WeatherSection: View {
    let lot: Lot
    @State private var report: WeatherReport?
    @State private var error: String?
    @State private var loading = false

    var body: some View {
        Section {
            if lot.centerLat == 0 {
                Text("Dibuja el límite del lote para ver el clima.").foregroundStyle(.secondary)
            } else if let r = report {
                if let w = r.nextSprayWindow {
                    Label("Próxima ventana de aplicación: \(w.time.formatted(.dateTime.weekday().hour()))", systemImage: "checkmark.seal")
                        .foregroundStyle(.green)
                } else {
                    Label("Sin ventana de aplicación favorable en 48 h", systemImage: "xmark.seal").foregroundStyle(.orange)
                }
                Chart(r.forecast) { d in
                    BarMark(x: .value("Día", d.date, unit: .day), y: .value("Lluvia (mm)", d.rain)).foregroundStyle(.blue)
                    LineMark(x: .value("Día", d.date, unit: .day), y: .value("ET₀ (mm)", d.et0)).foregroundStyle(.orange)
                }
                .frame(height: 120)
                Text("Barras: lluvia · Línea: ET₀ (pronóstico 7 días)").font(.caption2).foregroundStyle(.secondary)
                ForEach(r.forecast.prefix(3)) { d in
                    HStack {
                        Text(d.date.formatted(.dateTime.weekday(.wide)))
                        Spacer()
                        Text(String(format: "%.0f–%.0f °C · %.1f mm", d.tmin, d.tmax, d.rain)).monospacedDigit()
                    }.font(.callout)
                }
                let b = r.balance(lastDays: 7, kc: lot.kc)
                LabeledContent("Últimos 7 días", value: String(format: "Lluvia %.0f · ETc %.0f mm", b.rain, b.etc))
                LabeledContent("Balance hídrico", value: String(format: "%+.0f mm", b.balance))
                    .foregroundStyle(b.balance < -15 ? .red : .primary)
                if let g = r.gdd(since: lot.plantingDate, base: lot.baseTempC) {
                    LabeledContent("Grados-día (Tb \(Int(lot.baseTempC)) °C)",
                                   value: String(format: "%.0f °C·d%@", g.value, g.truncated ? " (últ. 92 d)" : ""))
                }
            } else if let error {
                Text(error).foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        } header: {
            HStack {
                Text("Clima y riego")
                Spacer()
                Button { Task { await load() } } label: { Image(systemName: "arrow.clockwise") }.disabled(loading)
            }
        } footer: {
            Text("Datos de Open-Meteo. Ventana de aplicación: guía general (viento 3–15 km/h, T < 30 °C, HR ≥ 50 %, sin lluvia en 3 h); sigue siempre la etiqueta del producto.")
        }
        .task { if report == nil { await load() } }
    }

    private func load() async {
        guard lot.centerLat != 0 else { return }
        loading = true
        defer { loading = false }
        do { report = try await WeatherService.fetch(lat: lot.centerLat, lon: lot.centerLon); error = nil }
        catch { self.error = error.localizedDescription }
    }
}

// MARK: - Formularios

struct ActivityFormView: View {
    let project: Project
    let lot: Lot
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @State private var type = "Fertilización"
    @State private var date = Date()
    @State private var crop = ""
    @State private var product = ""
    @State private var dose = 0.0
    @State private var unit = "kg/ha"
    @State private var area = 0.0
    @State private var hours = 0.0
    @State private var cost = 0.0
    @State private var yieldT = 0.0
    @State private var notes = ""

    var body: some View {
        NavigationStack {
            Form {
                Picker("Labor", selection: $type) { ForEach(FieldActivity.types, id: \.self) { Text($0) } }
                DatePicker("Fecha", selection: $date, displayedComponents: .date)
                if type == "Siembra" || type == "Cosecha" {
                    Picker("Cultivo", selection: $crop) { ForEach(CropCatalog.all) { Text($0.name).tag($0.name) } }
                }
                TextField(type == "Siembra" ? "Material / semilla" : "Producto / insumo", text: $product)
                NumberRow("Dosis", value: $dose)
                Picker("Unidad", selection: $unit) {
                    ForEach(["kg/ha", "L/ha", "g/planta", "cc/L", "m³/ha", "plantas/ha", "mm"], id: \.self) { Text($0) }
                }
                NumberRow("Área aplicada (ha)", value: $area)
                NumberRow("Jornales / horas", value: $hours)
                NumberRow("Costo total (COP)", value: $cost)
                if type == "Cosecha" {
                    NumberRow("Producción (t)", value: $yieldT)
                    if yieldT > 0, area > 0 { Text(String(format: "Rendimiento: %.2f t/ha", yieldT / area)).bold() }
                }
                TextField("Notas", text: $notes, axis: .vertical)
            }
            .navigationTitle("Registrar labor")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() } }
            }
            .onAppear { area = lot.areaHa; crop = lot.crop }
        }
    }

    private func save() {
        let a = FieldActivity(projectID: project.id)
        a.lotID = lot.id.uuidString; a.type = type; a.date = date; a.crop = crop; a.product = product
        a.dose = dose; a.unit = unit; a.areaHa = area; a.laborHours = hours; a.costCOP = cost
        a.yieldT = type == "Cosecha" ? yieldT : 0; a.notes = notes
        ctx.insert(a)
        if type == "Siembra" {
            lot.crop = crop; lot.plantingDate = date
            lot.baseTempC = CropCatalog.info(crop).baseTemp; lot.kc = CropCatalog.info(crop).kcMid
            lot.touch()
        }
        try? ctx.save()
        dismiss()
    }
}

struct SoilSampleFormView: View {
    let project: Project
    let lot: Lot
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var location: LocationService
    @State private var s = SoilDraft()

    struct SoilDraft {
        var code = "", depth = 20.0, date = Date(), pH = 0.0, mo = 0.0, p = 0.0, k = 0.0, ca = 0.0, mg = 0.0
        var al = 0.0, cec = 0.0, ec = 0.0, texture = "", da = 0.0, moisture = 0.0, lab = "", notes = ""
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Muestra") {
                    TextField("Código", text: $s.code)
                    NumberRow("Profundidad (cm)", value: $s.depth)
                    DatePicker("Fecha", selection: $s.date, displayedComponents: .date)
                    LabeledContent("Ubicación", value: location.accuracyText)
                    TextField("Laboratorio", text: $s.lab)
                }
                Section("Resultados") {
                    NumberRow("pH", value: $s.pH)
                    NumberRow("Materia orgánica (%)", value: $s.mo)
                    NumberRow("P disponible (ppm)", value: $s.p)
                    NumberRow("K (cmol⁺/kg)", value: $s.k)
                    NumberRow("Ca (cmol⁺/kg)", value: $s.ca)
                    NumberRow("Mg (cmol⁺/kg)", value: $s.mg)
                    NumberRow("Al (cmol⁺/kg)", value: $s.al)
                    NumberRow("CIC (cmol⁺/kg)", value: $s.cec)
                    NumberRow("CE (dS/m)", value: $s.ec)
                    TextField("Textura (ej. Franco arcilloso)", text: $s.texture)
                    NumberRow("Densidad aparente (g/cm³)", value: $s.da)
                    NumberRow("Humedad gravimétrica (%)", value: $s.moisture)
                }
                Section { TextField("Notas", text: $s.notes, axis: .vertical) }
            }
            .navigationTitle("Muestra de suelo")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() } }
            }
            .onAppear { location.start() }
        }
    }

    private func save() {
        let m = SoilSample(projectID: project.id)
        m.lotID = lot.id.uuidString; m.sampleCode = s.code; m.depthCm = s.depth; m.date = s.date
        m.latitude = location.lat; m.longitude = location.lon
        m.pH = s.pH; m.organicMatterPct = s.mo; m.pPpm = s.p; m.kCmol = s.k; m.caCmol = s.ca; m.mgCmol = s.mg
        m.alCmol = s.al; m.cecCmol = s.cec; m.ecDsM = s.ec; m.texture = s.texture; m.bulkDensity = s.da
        m.moisturePct = s.moisture; m.lab = s.lab; m.notes = s.notes
        ctx.insert(m)
        try? ctx.save()
        dismiss()
    }
}

// MARK: - Selector de lote (con detección automática por GPS)

struct LotPicker: View {
    let projectID: UUID
    @Binding var lotID: String
    @Query private var lots: [Lot]
    @EnvironmentObject private var location: LocationService

    init(projectID: UUID, lotID: Binding<String>) {
        self.projectID = projectID
        self._lotID = lotID
        _lots = Query(filter: #Predicate<Lot> { $0.projectID == projectID && !$0.removed }, sort: \.name)
    }

    var body: some View {
        Picker("Lote", selection: $lotID) {
            Text("Sin lote").tag("")
            ForEach(lots) { Text($0.name).tag($0.id.uuidString) }
        }
        .onAppear(perform: autoDetect)
        .onChange(of: location.location) { _, _ in autoDetect() }
    }

    private func autoDetect() {
        guard lotID.isEmpty, let loc = location.location else { return }
        let p = GeoPoint(lat: loc.coordinate.latitude, lon: loc.coordinate.longitude)
        if let l = lots.first(where: { GeoMath.contains($0.boundary, p) }) { lotID = l.id.uuidString }
    }
}
