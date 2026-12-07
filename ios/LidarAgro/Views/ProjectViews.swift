import SwiftUI
import SwiftData

// MARK: - Lista de proyectos (fincas / clientes / estudios)

struct ProjectsView: View {
    @Environment(\.modelContext) private var ctx
    @Query(filter: #Predicate<Project> { !$0.removed }, sort: \Project.createdAt, order: .reverse) private var projects: [Project]
    @State private var showNew = false
    @State private var name = ""
    @State private var place = ""

    var body: some View {
        NavigationStack {
            List {
                if projects.isEmpty {
                    ContentUnavailableView("Sin proyectos", systemImage: "folder.badge.plus",
                                           description: Text("Crea un proyecto por finca, cliente o estudio (ej. Tesis mango – Finca X)."))
                }
                ForEach(projects) { p in
                    NavigationLink { Lazy(ProjectDetailView(project: p)) } label: {
                        VStack(alignment: .leading) {
                            Text(p.name).bold()
                            Text(p.location.isEmpty ? p.createdAt.formatted(date: .abbreviated, time: .omitted) : p.location)
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .swipeActions { Button(role: .destructive) { p.removed = true; p.touch(); try? ctx.save() } label: { Label("Eliminar", systemImage: "trash") } }
                }
            }
            .navigationTitle("Proyectos")
            .toolbar { Button { showNew = true } label: { Image(systemName: "plus") } }
            .alert("Nuevo proyecto", isPresented: $showNew) {
                TextField("Nombre", text: $name)
                TextField("Ubicación (vereda, municipio)", text: $place)
                Button("Crear") {
                    ctx.insert(Project(name: name.isEmpty ? "Proyecto" : name, location: place))
                    try? ctx.save(); name = ""; place = ""
                }
                Button("Cancelar", role: .cancel) {}
            }
        }
    }
}

// MARK: - Panel del proyecto

struct ProjectDetailView: View {
    let project: Project
    @Query private var trees: [TreeRecord]
    @Query private var piles: [StockpileRecord]
    @Query private var sections: [SectionRecord]
    @Query private var crops: [CropObservation]
    @Query private var scans: [ScanRecord]
    @Query private var lots: [Lot]

    init(project: Project) {
        self.project = project
        let pid = project.id
        _trees = Query(filter: #Predicate<TreeRecord> { $0.projectID == pid && !$0.removed }, sort: \.createdAt, order: .reverse)
        _piles = Query(filter: #Predicate<StockpileRecord> { $0.projectID == pid && !$0.removed }, sort: \.createdAt, order: .reverse)
        _sections = Query(filter: #Predicate<SectionRecord> { $0.projectID == pid && !$0.removed }, sort: \.createdAt, order: .reverse)
        _crops = Query(filter: #Predicate<CropObservation> { $0.projectID == pid && !$0.removed }, sort: \.createdAt, order: .reverse)
        _scans = Query(filter: #Predicate<ScanRecord> { $0.projectID == pid && !$0.removed }, sort: \.createdAt, order: .reverse)
        _lots = Query(filter: #Predicate<Lot> { $0.projectID == pid && !$0.removed })
    }

    private var co2t: Double { trees.reduce(0) { $0 + $1.co2Kg } / 1000 }

    var body: some View {
        List {
            Section {
                HStack {
                    Stat(title: "Lotes", value: "\(lots.count)", sub: String(format: "%.2f ha", lots.reduce(0) { $0 + $1.areaHa }))
                    Stat(title: "Árboles", value: "\(trees.count)", sub: String(format: "%.2f t CO₂", co2t))
                    Stat(title: "Monitoreos", value: "\(crops.count)", sub: "\(crops.filter { $0.severity >= 3 }.count) alertas")
                }
            }

            Section("Campo") {
                NavigationLink { Lazy(LotsMapView(project: project)) } label: { Label("Lotes y mapa", systemImage: "map") }
                NavigationLink { Lazy(CropHealthView(project: project)) } label: { Label("Cultivo y sanidad (foto + índices)", systemImage: "leaf") }
            }

            Section("Tesis y análisis de nubes de puntos") {
                NavigationLink { Lazy(AdvisorView(project: project)) } label: { Label("Consejos", systemImage: "lightbulb") }
                NavigationLink { Lazy(FieldProtocolView(project: project)) } label: { Label("Protocolo de campo (inventario, muestra, GCP)", systemImage: "list.clipboard") }
                NavigationLink { Lazy(FlightPlannerView(project: project)) } label: { Label("Planificación de vuelo (LiDAR, foto, aspersión)", systemImage: "airplane") }
                NavigationLink { Lazy(ResultsImportView(project: project)) } label: { Label("Importar resultados del análisis", systemImage: "square.and.arrow.down") }
                NavigationLink { Lazy(PointCloudViewer()) } label: { Label("Visor de nubes (LAS/PLY)", systemImage: "cube.transparent.fill") }
                NavigationLink { Lazy(MeasureMapView()) } label: { Label("Medir distancia y área en el mapa", systemImage: "ruler") }
                ExportButton(make: { GISExport.shapefilePoints(trees: trees, name: project.name) }) { Label("Exportar Shapefile de árboles (ArcGIS, QGIS)", systemImage: "square.and.arrow.up") }
                ExportButton(make: { GISExport.shapefileLots(lots: lots, name: project.name) }) { Label("Exportar Shapefile de lotes", systemImage: "square.and.arrow.up") }
                ExportButton(single: { GISExport.kml(lots: lots, trees: trees, name: project.name) }) { Label("Exportar KML (Google Earth)", systemImage: "square.and.arrow.up") }
            }

            Section("Herramientas LiDAR") {
                NavigationLink { Lazy(TreeMeasureView(project: project)) } label: { Label("Medir árbol (DAP, altura, CO₂)", systemImage: "tree") }
                NavigationLink { Lazy(StockpileView(project: project)) } label: { Label("Volumen de acopio", systemImage: "cone") }
                NavigationLink { Lazy(SectionView(project: project)) } label: { Label("Sección de surco / canal", systemImage: "water.waves") }
                NavigationLink { Lazy(Scanner3DView(project: project)) } label: { Label("Escáner 3D (malla PLY)", systemImage: "cube.transparent") }
            }

            if !trees.isEmpty {
                Section {
                    ForEach(trees) { t in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(t.code.isEmpty ? t.species : t.code).bold()
                                Text(String(format: "DAP %.1f cm · H %.1f m", t.dbhCm, t.heightM)).font(.caption)
                            }
                            Spacer()
                            Text(String(format: "%.0f kg CO₂", t.co2Kg)).monospacedDigit()
                        }
                        .swipeActions { Button(role: .destructive) { t.removed = true; t.touch() } label: { Label("Eliminar", systemImage: "trash") } }
                    }
                } header: {
                    HStack {
                        Text("Árboles")
                        Spacer()
                        ExportButton(single: { CSVExport.trees(trees, project: project.name) }) { Label("CSV", systemImage: "square.and.arrow.up") }
                    }
                }
            }

            if !crops.isEmpty {
                Section {
                    ForEach(crops.prefix(15)) { c in
                        HStack {
                            Circle().fill(c.severity >= 3 ? .red : (c.problemType == "Ninguno" ? .green : .orange)).frame(width: 8)
                            VStack(alignment: .leading) {
                                Text("\(c.crop) \(c.variety)").bold()
                                Text(c.problemType == "Ninguno" ? "Sin problemas · \(c.stage)" : "\(c.problemName) · inc. \(Int(c.incidencePct))% · sev. \(c.severity)")
                                    .font(.caption)
                            }
                            Spacer()
                            Text(String(format: "%.0f%%", c.canopyCoverPct)).font(.caption)
                        }
                    }
                } header: {
                    HStack {
                        Text("Cultivos")
                        Spacer()
                        ExportButton(single: { CSVExport.crops(crops, project: project.name) }) { Label("CSV", systemImage: "square.and.arrow.up") }
                    }
                }
            }

            if !piles.isEmpty {
                Section("Acopios") {
                    ForEach(piles) { s in
                        LabeledContent("\(s.name) (\(s.material))", value: String(format: "%.3f m³ · %.2f t", s.volumeM3, s.massT))
                    }
                }
            }

            if !sections.isEmpty {
                Section("Secciones") {
                    ForEach(sections) { s in
                        VStack(alignment: .leading) {
                            Text("\(s.name) · \(s.sectionType)").bold()
                            Text(String(format: "A %.4f m² · P %.3f m · R %.4f m · Q %.2f L/s", s.areaM2, s.wettedPerimeterM, s.hydraulicRadiusM, s.flowLs))
                                .font(.caption)
                        }
                    }
                }
            }

            if !scans.isEmpty {
                Section("Archivos 3D y fotos") {
                    ForEach(scans) { s in
                        HStack {
                            Image(systemName: s.uploaded ? "checkmark.icloud" : "icloud.and.arrow.up").foregroundStyle(s.uploaded ? .green : .orange)
                            VStack(alignment: .leading) {
                                Text(s.name).bold()
                                Text("\(s.scanKind) · \(s.pointCount) pts").font(.caption)
                            }
                            Spacer()
                            if FileStore.exists(s.fileName) {
                                ShareLink(item: s.fileURL) { Image(systemName: "square.and.arrow.up") }
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(project.name)
        .toolbar {
            ExportButton(single: { CSVExport.geojson(lots: lots, trees: trees, crops: crops, project: project.name) }) {
                Label("GeoJSON", systemImage: "map")
            }
        }
    }
}

struct Stat: View {
    let title: String, value: String, sub: String
    var body: some View {
        VStack {
            Text(value).font(.title2.bold())
            Text(title).font(.caption)
            Text(sub).font(.caption2).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity)
    }
}

// MARK: - Exportación

enum CSVExport {
    private static func write(_ text: String, _ name: String) -> URL {
        let safe = name.replacingOccurrences(of: " ", with: "_").replacingOccurrences(of: "/", with: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(safe)
        try? ("\u{FEFF}" + text).write(to: url, atomically: true, encoding: .utf8)
        return url
    }
    private static func n(_ x: Double, _ d: Int = 3) -> String { String(format: "%.\(d)f", x) }

    static func trees(_ t: [TreeRecord], project: String) -> URL {
        var s = "codigo;especie;lat;lon;dap_lidar_cm;dap_cinta_cm;altura_medicion_m;altura_m;copa_m;ecuacion;rho;rs;fc;agb_kg;co2_kg;rmse_mm;cobertura;puntos;fecha;notas\n"
        for r in t {
            s += [r.code, r.species, n(r.latitude, 7), n(r.longitude, 7), n(r.dbhCm, 1), n(r.dbhTapeCm, 1), n(r.measureHeightM, 2),
                  n(r.heightM, 2), n(r.crownDiameterM, 2), r.equation, n(r.woodDensity), n(r.rootShoot), n(r.carbonFraction),
                  n(r.agbKg, 2), n(r.co2Kg, 2), n(r.fitRmseMm, 1), n(r.arcCoverage, 2), "\(r.pointCount)",
                  ISO.string(r.createdAt), r.notes.replacingOccurrences(of: ";", with: ",")].joined(separator: ";") + "\n"
        }
        return write(s, "arboles_\(project).csv")
    }

    static func crops(_ c: [CropObservation], project: String) -> URL {
        var s = "cultivo;variedad;sitio;etapa;lat;lon;cobertura_pct;exg;vari;gli;verdor;altura_m;tipo_problema;problema;incidencia_pct;severidad;fecha;notas\n"
        for o in c {
            s += [o.crop, o.variety, o.lot, o.stage, n(o.latitude, 7), n(o.longitude, 7), n(o.canopyCoverPct, 1), n(o.exg),
                  n(o.vari), n(o.gli), o.greenIndexClass, n(o.cropHeightM, 2), o.problemType, o.problemName,
                  n(o.incidencePct, 1), "\(o.severity)", ISO.string(o.createdAt),
                  o.notes.replacingOccurrences(of: ";", with: ",")].joined(separator: ";") + "\n"
        }
        return write(s, "cultivos_\(project).csv")
    }

    /// GeoJSON (WGS84) con polígonos de lotes y puntos de árboles/observaciones, para QGIS.
    static func geojson(lots: [Lot], trees: [TreeRecord], crops: [CropObservation], project: String) -> URL {
        var feats: [[String: Any]] = []
        for l in lots where l.boundary.count >= 3 {
            var ring = l.boundary.map { [$0.lon, $0.lat] }
            ring.append(ring[0])
            feats.append(["type": "Feature",
                          "properties": ["tipo": "lote", "nombre": l.name, "cultivo": l.crop, "area_ha": l.areaHa] as [String: Any],
                          "geometry": ["type": "Polygon", "coordinates": [ring]] as [String: Any]])
        }
        for t in trees where t.latitude != 0 {
            feats.append(["type": "Feature",
                          "properties": ["tipo": "arbol", "codigo": t.code, "dap_cm": t.dbhCm, "altura_m": t.heightM, "co2_kg": t.co2Kg] as [String: Any],
                          "geometry": ["type": "Point", "coordinates": [t.longitude, t.latitude]] as [String: Any]])
        }
        for c in crops where c.latitude != 0 {
            feats.append(["type": "Feature",
                          "properties": ["tipo": "monitoreo", "cultivo": c.crop, "problema": c.problemName,
                                         "severidad": c.severity, "cobertura": c.canopyCoverPct] as [String: Any],
                          "geometry": ["type": "Point", "coordinates": [c.longitude, c.latitude]] as [String: Any]])
        }
        let obj: [String: Any] = ["type": "FeatureCollection", "features": feats]
        let data = (try? JSONSerialization.data(withJSONObject: obj, options: .prettyPrinted)) ?? Data()
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("campo_\(project.replacingOccurrences(of: " ", with: "_")).geojson")
        try? data.write(to: url)
        return url
    }
}
