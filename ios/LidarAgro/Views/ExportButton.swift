import SwiftUI
import UIKit

/// Botón de exportar que genera los archivos SOLO al tocarlo (no en cada redibujo de la vista)
/// para no escribir archivos en el hilo principal cada vez que SwiftUI redibuja.
struct ExportButton<Label: View>: View {
    let make: () -> [URL]
    @ViewBuilder var label: () -> Label
    @State private var urls: [URL] = []
    @State private var show = false

    var body: some View {
        Button {
            // Los modelos de SwiftData solo se leen en el hilo principal; los archivos son pequeños
            // y se generan una sola vez, al tocar el botón.
            let out = make()
            urls = out
            show = !out.isEmpty
        } label: {
            label()
        }
        .sheet(isPresented: $show) { ActivitySheet(items: urls).presentationDetents([.medium, .large]) }
    }
}

extension ExportButton {
    init(single: @escaping () -> URL, @ViewBuilder label: @escaping () -> Label) {
        self.make = { [single()] }
        self.label = label
    }
}

struct ActivitySheet: UIViewControllerRepresentable {
    let items: [URL]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}
