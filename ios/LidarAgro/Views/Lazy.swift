import SwiftUI

/// Destino de NavigationLink que se construye solo al abrirlo. Antes cada redibujo de una lista
/// creaba todas las pantallas destino (con sus consultas @Query), lo que cargaba el hilo principal.
struct Lazy<Content: View>: View {
    private let build: () -> Content
    init(_ build: @autoclosure @escaping () -> Content) { self.build = build }
    var body: some View { build() }
}
