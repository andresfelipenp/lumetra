import Foundation
import UIKit
import Vision
import CoreML

/// Métricas de un modelo (generadas por ia/entrenar.swift en GitHub Actions).
struct ModelMetrics: Decodable, Identifiable {
    struct Eval: Decodable {
        let exactitud: Double
        let n: Int
        let por_clase: [String: ClassEval]?
    }
    struct ClassEval: Decodable {
        let sensibilidad: Double
        let precision: Double
        let n: Int
    }
    let clave: String
    let cultivo: String
    let clases: [String]
    let exactitud_validacion: Double?
    let imagenes_entrenamiento: Int?
    let prueba: Eval?
    let prueba_campo: Eval?
    let fecha: String?
    let fuentes: [String]?
    var id: String { clave }

    /// Exactitud más exigente disponible: primero con fotos de campo, si no con el 20 % reservado.
    var bestHonestAccuracy: (value: Double, label: String)? {
        if let c = prueba_campo, c.n >= 20 { return (c.exactitud, "fotos de campo, n = \(c.n)") }
        if let p = prueba { return (p.exactitud, "imágenes reservadas, n = \(p.n)") }
        return nil
    }
}

struct DiagnosisResult: Identifiable {
    let label: String
    let confidence: Double
    var id: String { label }
    var displayName: String { DiseaseAI.displayName(label) }
}

enum DiseaseAI {
    static let catalog: [ModelMetrics] = {
        guard let url = Bundle.main.url(forResource: "modelos", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let list = try? JSONDecoder().decode([ModelMetrics].self, from: data) else { return [] }
        return list
    }()

    static func key(_ crop: String) -> String {
        crop.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es"))
            .lowercased().filter { $0.isLetter || $0.isNumber }
    }

    static func metrics(for crop: String) -> ModelMetrics? { catalog.first { $0.clave == key(crop) } }

    private static var cache: [String: VNCoreMLModel] = [:]

    static func model(for crop: String) -> VNCoreMLModel? {
        let k = key(crop)
        if let m = cache[k] { return m }
        guard let url = Bundle.main.url(forResource: "Diagnostico_\(k)", withExtension: "mlmodelc"),
              let ml = try? MLModel(contentsOf: url),
              let vn = try? VNCoreMLModel(for: ml) else { return nil }
        cache[k] = vn
        return vn
    }

    static func isAvailable(for crop: String) -> Bool {
        Bundle.main.url(forResource: "Diagnostico_\(key(crop))", withExtension: "mlmodelc") != nil
    }

    /// Clasifica una foto y devuelve las 3 clases más probables.
    static func classify(_ image: UIImage, crop: String) async throws -> [DiagnosisResult] {
        guard let model = model(for: crop) else {
            throw APIError(message: "Aún no hay modelo de IA para \(crop).")
        }
        guard let cg = image.upright().cgImage else { throw APIError(message: "Imagen no válida.") }
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                let req = VNCoreMLRequest(model: model)
                req.imageCropAndScaleOption = .centerCrop
                do {
                    try VNImageRequestHandler(cgImage: cg, orientation: .up).perform([req])
                    let obs = (req.results as? [VNClassificationObservation]) ?? []
                    let top = obs.sorted { $0.confidence > $1.confidence }.prefix(3)
                        .map { DiagnosisResult(label: $0.identifier, confidence: Double($0.confidence)) }
                    cont.resume(returning: Array(top))
                } catch {
                    cont.resume(throwing: error)
                }
            }
        }
    }

    static func displayName(_ label: String) -> String {
        let names: [String: String] = [
            "sana": "Sana (sin síntomas)",
            "roya": "Roya (Hemileia vastatrix)",
            "minador": "Minador de la hoja (Leucoptera coffeella)",
            "phoma": "Phoma / mancha parda",
            "mancha_de_hierro": "Mancha de hierro (Cercospora coffeicola)",
            "ojo_de_gallo": "Ojo de gallo (Mycena citricolor)",
            "arana_roja": "Ácaro / araña roja",
            "roya_comun": "Roya común (Puccinia sorghi)",
            "tizon_foliar": "Tizón foliar (Exserohilum turcicum)",
            "mancha_gris": "Mancha gris (Cercospora zeae-maydis)",
            "tizon_temprano": "Tizón temprano (Alternaria solani)",
            "tizon_tardio": "Tizón tardío (Phytophthora infestans)",
            "gota_tizon_tardio": "Gota / tizón tardío (Phytophthora infestans)",
            "mancha_bacteriana": "Mancha bacteriana (Xanthomonas spp.)",
            "mancha_foliar": "Mancha foliar",
            "septoria": "Septoriosis (Septoria lycopersici)",
            "moho_foliar": "Moho foliar (Passalora fulva)",
            "acaro": "Ácaro de dos manchas (Tetranychus urticae)",
            "virus_mosaico": "Virus del mosaico",
            "virus_hoja_amarilla": "Virus del rizado amarillo (TYLCV)",
            "mancha_diana": "Mancha diana (Corynespora cassiicola)",
            "monilia": "Monilia (Moniliophthora roreri)",
            "escoba_de_bruja": "Escoba de bruja",
            "mazorca_negra": "Mazorca negra (Phytophthora spp.)",
            "monalonion": "Monalonion",
            "sigatoka_negra": "Sigatoka negra (Pseudocercospora fijiensis)",
            "moko": "Moko (Ralstonia solanacearum)",
            "fusarium": "Fusarium",
            "piricularia": "Piricularia (Pyricularia oryzae)",
            "hoja_blanca": "Virus de la hoja blanca",
            "anublo_vaina": "Añublo de la vaina (Rhizoctonia solani)",
            "antracnosis": "Antracnosis (Colletotrichum spp.)",
            "oidio": "Oídio",
            "malformacion": "Malformación / escoba de bruja",
        ]
        return names[label] ?? label.replacingOccurrences(of: "_", with: " ").capitalized
    }
}
