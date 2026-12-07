import UIKit
import UniformTypeIdentifiers

/// «Compartir → Lumetra» desde Fotos, Archivos, DJI Fly o cualquier app: copia los archivos a la carpeta
/// común (App Group) y abre Lumetra, que los pasa a la importación de fotos de dron.
final class ShareViewController: UIViewController {
    private let label = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)
    private let button = UIButton(type: .system)
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.06, green: 0.16, blue: 0.11, alpha: 1)
        label.textColor = .white
        label.numberOfLines = 0
        label.textAlignment = .center
        label.font = .preferredFont(forTextStyle: .headline)
        label.text = "Enviando a Lumetra…"
        spinner.color = .white
        spinner.startAnimating()
        button.setTitle("Listo", for: .normal)
        button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        button.tintColor = UIColor(red: 0.55, green: 0.86, blue: 0.48, alpha: 1)
        button.isHidden = true
        button.addTarget(self, action: #selector(done), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [spinner, label, button])
        stack.axis = .vertical
        stack.spacing = 18
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { await receive() }
    }

    private func receive() async {
        guard let inbox = SharedInbox.groupInbox else {
            finish("No se pudo abrir la carpeta compartida de Lumetra.\nUsa «Abrir en Lumetra LiDAR» o copia los archivos en Archivos → En mi iPhone → Lumetra LiDAR → Importar.", open: false)
            return
        }
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        var count = 0
        for p in providers {
            if await save(p, into: inbox) { count += 1 }
            let c = count, total = providers.count
            await MainActor.run { label.text = "Enviando a Lumetra… \(c) de \(total)" }
        }
        if count == 0 {
            finish("No llegó ningún archivo que Lumetra pueda importar.", open: false)
        } else {
            finish("\(count) archivo\(count == 1 ? "" : "s") enviado\(count == 1 ? "" : "s") a Lumetra.\nSe abren en Fotos de dron y cámara.", open: true)
        }
    }

    /// Guarda un adjunto: archivo (foto, video, .MRK, .SRT, .KMZ, .ZIP…) o URL de archivo.
    private func save(_ p: NSItemProvider, into dir: URL) async -> Bool {
        let types = p.registeredTypeIdentifiers
        // URL de archivo (Archivos a veces la entrega así)
        if types.contains(UTType.fileURL.identifier) {
            if let url = try? await loadURL(p), url.isFileURL {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                if SharedInbox.copy(url, into: dir) != nil { return true }
            }
        }
        // el tipo más concreto que sea un archivo de datos (jpeg/heic antes que public.image genérico)
        let fileTypes = types.filter { id in
            guard let t = UTType(id) else { return false }
            return t.conforms(to: .data) || t.conforms(to: .package) || t.conforms(to: .directory)
        }
        for id in fileTypes {
            if await loadFile(p, type: id, into: dir) { return true }
        }
        return false
    }

    private func loadURL(_ p: NSItemProvider) async throws -> URL? {
        try await withCheckedThrowingContinuation { cont in
            _ = p.loadObject(ofClass: URL.self) { url, err in
                if let err { cont.resume(throwing: err) } else { cont.resume(returning: url) }
            }
        }
    }

    private func loadFile(_ p: NSItemProvider, type id: String, into dir: URL) async -> Bool {
        await withCheckedContinuation { cont in
            p.loadFileRepresentation(forTypeIdentifier: id) { url, _ in
                // el archivo temporal solo existe dentro de este bloque: se copia aquí mismo
                guard let url else { cont.resume(returning: false); return }
                var name = p.suggestedName ?? url.deletingPathExtension().lastPathComponent
                let ext = url.pathExtension.isEmpty ? (UTType(id)?.preferredFilenameExtension ?? "") : url.pathExtension
                if !ext.isEmpty && (name as NSString).pathExtension.lowercased() != ext.lowercased() { name += "." + ext }
                cont.resume(returning: SharedInbox.copy(url, into: dir, name: name) != nil)
            }
        }
    }

    @MainActor
    private func finish(_ text: String, open: Bool) {
        spinner.stopAnimating()
        spinner.isHidden = true
        label.text = text
        button.isHidden = false
        guard open, let url = URL(string: "lumetra://compartido") else { return }
        // abrir la app desde la extensión: se busca UIApplication en la cadena de respuesta
        var r: UIResponder? = self
        let sel = NSSelectorFromString("openURL:options:completionHandler:")
        while let x = r {
            if x.responds(to: sel), x !== self, NSStringFromClass(type(of: x)).contains("Application") {
                typealias OpenURL = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, (@convention(block) (Bool) -> Void)?) -> Void
                let openFn = unsafeBitCast(x.method(for: sel), to: OpenURL.self)
                openFn(x, sel, url as NSURL, NSDictionary(), nil)
                break
            }
            r = x.next
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in self?.done() }
    }

    @objc private func done() {
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
}
