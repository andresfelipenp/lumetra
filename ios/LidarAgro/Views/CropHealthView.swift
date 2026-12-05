import SwiftUI
import SwiftData
import PhotosUI
import ARKit
import Charts

/// Observación de cultivo: catálogo de cultivos, índices RGB desde foto, altura con LiDAR
/// y monitoreo fitosanitario (incidencia / severidad).
struct CropHealthView: View {
    let project: Project
    @Environment(\.modelContext) private var ctx
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var location: LocationService
    @AppStorage("lastCrop") private var lastCrop = "Café"

    @State private var crop = "Café"
    @State private var variety = ""
    @State private var lot = ""
    @State private var lotID = ""
    @State private var stage = ""
    @State private var image: UIImage?
    @State private var indices: CropIndexResult?
    @State private var showCamera = false
    @State private var pickerItem: PhotosPickerItem?
    @State private var showHeight = false
    @State private var cropHeight = 0.0
    @State private var problemType = "Ninguno"
    @State private var problemName = ""
    @State private var incidence = 0.0
    @State private var severity = 0
    @State private var notes = ""
    @State private var showMask = false
    @State private var aiResults: [DiagnosisResult] = []
    @State private var aiBusy = false
    @State private var aiError: String?
    @State private var confirmed = false

    private var info: CropInfo { CropCatalog.info(crop) }

    var body: some View {
        Form {
            Section("Cultivo") {
                Picker("Cultivo", selection: $crop) {
                    ForEach(CropCatalog.all) { Text($0.name).tag($0.name) }
                }
                if !info.scientific.isEmpty { Text(info.scientific).italic().font(.caption) }
                Picker("Variedad", selection: $variety) {
                    Text("—").tag("")
                    ForEach(info.varieties, id: \.self) { Text($0).tag($0) }
                }
                Picker("Etapa fenológica", selection: $stage) {
                    Text("—").tag("")
                    ForEach(info.stages, id: \.self) { Text($0).tag($0) }
                }
                LotPicker(projectID: project.id, lotID: $lotID)
                TextField("Sitio de muestreo / planta", text: $lot)
            }

            Section {
                HStack {
                    Button { showCamera = true } label: { Label("Tomar foto", systemImage: "camera") }
                        .buttonStyle(.bordered)
                    PhotosPicker(selection: $pickerItem, matching: .images) {
                        Label("Galería", systemImage: "photo")
                    }.buttonStyle(.bordered)
                }
                if let img = image {
                    Image(uiImage: showMask ? (indices?.mask ?? img) : img)
                        .resizable().scaledToFit().frame(maxHeight: 240)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    Toggle("Ver máscara de vegetación", isOn: $showMask)
                }
                if let r = indices {
                    LabeledContent("Cobertura del dosel", value: String(format: "%.1f %%", r.canopyCoverPct))
                    LabeledContent("ExG (2g−r−b)", value: String(format: "%.3f", r.exg))
                    LabeledContent("VARI", value: String(format: "%.3f", r.vari))
                    LabeledContent("GLI", value: String(format: "%.3f", r.gli))
                    LabeledContent("Verdor", value: r.greenClass)
                }
            } header: { Text("Foto e índices RGB") } footer: {
                Text("Toma la foto cenital (desde arriba), a la misma altura y con luz pareja entre fechas. Los índices RGB no reemplazan al NDVI: úsalos para comparar lotes o fechas.")
            }

            Section {
                if DiseaseAI.isAvailable(for: crop) {
                    Button {
                        Task { await runAI() }
                    } label: {
                        HStack {
                            Label("Analizar la foto con IA", systemImage: "sparkles")
                            Spacer()
                            if aiBusy { ProgressView() }
                        }
                    }
                    .disabled(image == nil || aiBusy)
                    ForEach(aiResults) { r in
                        Button {
                            applyAI(r)
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(r.displayName).foregroundStyle(.primary)
                                    Spacer()
                                    Text(String(format: "%.0f %%", r.confidence * 100)).bold().monospacedDigit()
                                }
                                ProgressView(value: r.confidence)
                                    .tint(r.confidence >= 0.7 ? .green : (r.confidence >= 0.5 ? .orange : .red))
                            }
                        }
                    }
                    if let top = aiResults.first, top.confidence < 0.6 {
                        Label("Resultado incierto: toma otra foto de una sola hoja, de cerca, con buena luz y fondo simple.",
                              systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange)
                    }
                    if let m = DiseaseAI.metrics(for: crop), let acc = m.bestHonestAccuracy {
                        Text(String(format: "Exactitud medida del modelo: %.0f %% (%@).", acc.value * 100, acc.label))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if !aiResults.isEmpty {
                        Toggle("Diagnóstico confirmado en campo", isOn: $confirmed)
                    }
                    if let aiError { Text(aiError).font(.caption).foregroundStyle(.red) }
                } else {
                    Text("Aún no hay modelo de IA para \(crop). Se agregará automáticamente cuando haya datos de entrenamiento (incluidas tus fotos confirmadas).")
                        .font(.caption).foregroundStyle(.secondary)
                }
            } header: { Text("Diagnóstico con IA") } footer: {
                Text("Orientativo: toca un resultado para usarlo y confírmalo en campo. Las fotos que marques como confirmadas se usan para mejorar el modelo.")
            }

            Section("Altura del cultivo (LiDAR)") {
                NumberRow("Altura (m)", value: $cropHeight)
                if LiDARSession.isSupported {
                    Button { showHeight = true } label: { Label("Medir con LiDAR", systemImage: "ruler") }
                }
            }

            Section("Sanidad") {
                Picker("Tipo de problema", selection: $problemType) {
                    ForEach(CropCatalog.problemTypes, id: \.self) { Text($0) }
                }
                if problemType != "Ninguno" {
                    TextField("Nombre (plaga, enfermedad…)", text: $problemName)
                    if !info.commonProblems.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack {
                                ForEach(info.commonProblems, id: \.self) { p in
                                    Button(p) { problemName = p }.buttonStyle(.bordered).font(.caption)
                                }
                            }
                        }
                    }
                    NumberRow("Incidencia (% plantas afectadas)", value: $incidence)
                    Picker("Severidad", selection: $severity) {
                        ForEach(0..<CropCatalog.severityScale.count, id: \.self) { Text(CropCatalog.severityScale[$0]).tag($0) }
                    }
                }
            }

            Section("Notas") {
                TextField("Observaciones de campo", text: $notes, axis: .vertical)
                LabeledContent("Ubicación", value: location.accuracyText)
            }
        }
        .navigationTitle("Cultivo y sanidad")
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Guardar") { save() } } }
        .onAppear { crop = lastCrop; location.start() }
        .onChange(of: crop) { _, _ in variety = ""; stage = "" }
        .onChange(of: pickerItem) { _, item in
            Task {
                if let data = try? await item?.loadTransferable(type: Data.self), let img = UIImage(data: data) {
                    setImage(img)
                }
            }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { img in setImage(img) }.ignoresSafeArea()
        }
        .sheet(isPresented: $showHeight) {
            CropHeightView { h in cropHeight = h; showHeight = false }
        }
    }

    private func setImage(_ img: UIImage) {
        let up = img.upright()
        image = up
        indices = CropIndices.analyze(up)
        aiResults = []; aiError = nil; confirmed = false
        if DiseaseAI.isAvailable(for: crop) { Task { await runAI() } }
    }

    private func runAI() async {
        guard let img = image else { return }
        aiBusy = true; aiError = nil
        defer { aiBusy = false }
        do { aiResults = try await DiseaseAI.classify(img, crop: crop) }
        catch { aiError = error.localizedDescription }
    }

    private func applyAI(_ r: DiagnosisResult) {
        if r.label == "sana" {
            problemType = "Ninguno"; problemName = ""
        } else {
            let lower = r.displayName.lowercased()
            problemType = (lower.contains("ácaro") || lower.contains("minador") || lower.contains("araña")) ? "Plaga" : "Enfermedad"
            problemName = r.displayName
        }
    }

    private func save() {
        let o = CropObservation(projectID: project.id)
        o.lotID = lotID
        o.crop = crop; o.variety = variety; o.lot = lot; o.stage = stage
        o.cropHeightM = cropHeight; o.problemType = problemType
        o.problemName = problemType == "Ninguno" ? "" : problemName
        o.incidencePct = incidence; o.severity = problemType == "Ninguno" ? 0 : severity
        o.notes = notes; o.latitude = location.lat; o.longitude = location.lon
        if let top = aiResults.first { o.aiLabel = top.label; o.aiConfidence = top.confidence }
        o.diagnosisConfirmed = confirmed
        if let r = indices {
            o.canopyCoverPct = r.canopyCoverPct; o.exg = r.exg; o.vari = r.vari; o.gli = r.gli
            o.greenIndexClass = r.greenClass
        }
        if let img = image, let jpg = img.jpegData(compressionQuality: 0.8) {
            let file = "cultivo_\(UUID().uuidString.prefix(8)).jpg"
            if (try? jpg.write(to: FileStore.url(for: file))) != nil {
                o.photoFile = file
                let s = ScanRecord(projectID: project.id)
                s.name = "Foto \(crop) \(lot)"; s.scanKind = "foto"; s.fileName = file
                ctx.insert(s)
            }
        }
        ctx.insert(o)
        try? ctx.save()
        lastCrop = crop
        dismiss()
    }
}

// MARK: - Cámara

struct CameraPicker: UIViewControllerRepresentable {
    var onImage: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = UIImagePickerController.isSourceTypeAvailable(.camera) ? .camera : .photoLibrary
        p.delegate = context.coordinator
        return p
    }
    func updateUIViewController(_ vc: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ p: CameraPicker) { parent = p }
        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let img = info[.originalImage] as? UIImage { parent.onImage(img) }
            parent.dismiss()
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
    }
}

// MARK: - Altura del cultivo con LiDAR

final class CropHeightModel: ObservableObject {
    let session = LiDARSession()
    @Published var samples: [Double] = []
    @Published var message = "Fija el suelo (entre surcos) y luego apunta al tope del dosel en varias plantas."

    var mean: Double { samples.isEmpty ? 0 : samples.reduce(0, +) / Double(samples.count) }

    func addTop() {
        guard let g = session.groundY else { message = "Primero fija el suelo."; return }
        guard let f = session.currentFrame, let p = DepthSampler.centerPoint(f) else {
            message = "Sin lectura en la mira."; return
        }
        let h = Double(p.y - g)
        if h > 0.01 { samples.append(h); message = String(format: "Muestra %d: %.2f m", samples.count, h) }
        else { message = "El punto está al nivel del suelo; apunta al tope de la planta." }
    }
}

struct CropHeightView: View {
    var onDone: (Double) -> Void
    @StateObject private var model = CropHeightModel()

    var body: some View {
        ZStack {
            ARViewContainer(session: model.session).ignoresSafeArea()
            Crosshair()
            VStack {
                ARStatusBar(session: model.session)
                Spacer()
                VStack(alignment: .leading, spacing: 8) {
                    Text(model.message).font(.callout)
                    if !model.samples.isEmpty {
                        Text(String(format: "Promedio: %.2f m (n = %d)", model.mean, model.samples.count)).font(.title3.bold())
                    }
                    HStack {
                        Button("Fijar suelo") { _ = model.session.setGroundAtCenter() }.buttonStyle(.bordered)
                        Button("Tope de planta") { model.addTop() }.buttonStyle(.bordered)
                        Button("Usar") { onDone(model.mean) }.buttonStyle(.borderedProminent).disabled(model.samples.isEmpty)
                    }
                }
                .padding()
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
                .padding()
            }
        }
        .onAppear { model.session.start() }
        .onDisappear { model.session.pause() }
    }
}

// MARK: - Tendencia por lote

struct CropTrendChart: View {
    let observations: [CropObservation]
    var body: some View {
        Chart(observations.sorted { $0.createdAt < $1.createdAt }) { o in
            LineMark(x: .value("Fecha", o.createdAt), y: .value("Cobertura %", o.canopyCoverPct))
                .foregroundStyle(by: .value("Lote", o.lot.isEmpty ? o.crop : "\(o.crop) · \(o.lot)"))
                .symbol(by: .value("Lote", o.lot.isEmpty ? o.crop : "\(o.crop) · \(o.lot)"))
        }
        .chartYAxisLabel("Cobertura del dosel (%)")
        .frame(height: 180)
    }
}
