// Entrena un clasificador de imágenes con Create ML (transfer learning, Vision Scene Print)
// y mide su exactitud real con imágenes que el modelo nunca vio.
//
// Uso: entrenar <clave> <carpeta_datos> <salida.mlmodel> <metricas.json> <nombre_cultivo>
// La carpeta de datos tiene train/<clase>/, prueba/<clase>/ y opcionalmente campo/<clase>/.

import Foundation
import CreateML
import CoreML

let a = CommandLine.arguments
guard a.count >= 6 else {
    print("uso: entrenar <clave> <datos> <salida.mlmodel> <metricas.json> <nombre>")
    exit(1)
}
let clave = a[1]
let datos = URL(fileURLWithPath: a[2])
let salida = URL(fileURLWithPath: a[3])
let metricasURL = URL(fileURLWithPath: a[4])
let nombre = a[5]
let fm = FileManager.default

func listar(_ dir: URL) -> [(URL, String)] {
    var out: [(URL, String)] = []
    guard let clases = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey]) else { return out }
    for c in clases where c.hasDirectoryPath {
        let archivos = (try? fm.contentsOfDirectory(at: c, includingPropertiesForKeys: nil)) ?? []
        for f in archivos where !f.lastPathComponent.hasPrefix(".") { out.append((f, c.lastPathComponent)) }
    }
    return out
}

func evaluar(_ m: MLImageClassifier, _ dir: URL) -> [String: Any]? {
    let items = listar(dir)
    guard !items.isEmpty else { return nil }
    var ok = 0
    var tp: [String: Int] = [:], fp: [String: Int] = [:], total: [String: Int] = [:]
    var confusion: [String: [String: Int]] = [:]
    for (url, real) in items {
        total[real, default: 0] += 1
        guard let pred = try? m.prediction(from: url) else { continue }
        confusion[real, default: [:]][pred, default: 0] += 1
        if pred == real { ok += 1; tp[real, default: 0] += 1 } else { fp[pred, default: 0] += 1 }
    }
    var porClase: [String: Any] = [:]
    for (c, n) in total {
        let t = Double(tp[c] ?? 0)
        let p = t + Double(fp[c] ?? 0)
        porClase[c] = ["sensibilidad": t / Double(n), "precision": p > 0 ? t / p : 0, "n": n] as [String: Any]
    }
    return ["exactitud": Double(ok) / Double(items.count), "n": items.count, "por_clase": porClase, "confusion": confusion]
}

print("== Entrenando \(nombre) (\(clave))")
let inicio = Date()
var params = MLImageClassifier.ModelParameters()
params.maxIterations = 60
params.augmentationOptions = [.flip, .exposure, .blur]

let entrenamiento = datos.appendingPathComponent("train")
let clf = try MLImageClassifier(trainingData: .labeledDirectories(at: entrenamiento), parameters: params)

func exactitud(_ m: MLClassifierMetrics) -> Double { m.isValid ? 1 - m.classificationError : -1 }

var metricas: [String: Any] = [
    "clave": clave,
    "cultivo": nombre,
    "exactitud_entrenamiento": exactitud(clf.trainingMetrics),
    "exactitud_validacion": exactitud(clf.validationMetrics),
    "imagenes_entrenamiento": listar(entrenamiento).count,
    "clases": Array(Set(listar(entrenamiento).map { $0.1 })).sorted(),
    "fecha": ISO8601DateFormatter().string(from: Date()),
    "segundos": Int(Date().timeIntervalSince(inicio)),
]
if let lab = evaluar(clf, datos.appendingPathComponent("prueba")) { metricas["prueba"] = lab }
if let campo = evaluar(clf, datos.appendingPathComponent("campo")) { metricas["prueba_campo"] = campo }

let meta = MLModelMetadata(author: "Andrés Felipe Narváez Perdomo (Lumetra)",
                           shortDescription: "Diagnóstico orientativo de problemas fitosanitarios en \(nombre) a partir de fotos de hojas.",
                           license: "Entrenado con datos públicos citados en la app.",
                           version: "1")
try? fm.removeItem(at: salida)
try clf.write(to: salida, metadata: meta)
let json = try JSONSerialization.data(withJSONObject: metricas, options: [.prettyPrinted, .sortedKeys])
try json.write(to: metricasURL)
print(String(data: json, encoding: .utf8) ?? "")
