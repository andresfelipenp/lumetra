import Foundation

// MARK: - Alometría y CO₂

enum Allometry {
    /// Chave et al. (2014), pantropical con altura: AGB[kg] = 0.0673·(ρ·D²·H)^0.976
    /// D en cm, H en m, ρ en g/cm³.
    static func chave2014(dbhCm D: Double, heightM H: Double, rho: Double) -> Double {
        guard D > 0, H > 0, rho > 0 else { return 0 }
        return 0.0673 * pow(rho * D * D * H, 0.976)
    }

    /// Ecuación potencial propia: AGB[kg] = a·D^b (D en cm). Úsala con coeficientes calibrados para mango.
    static func power(dbhCm D: Double, a: Double, b: Double) -> Double {
        guard D > 0 else { return 0 }
        return a * pow(D, b)
    }

    /// Dao et al. (2021), mango (Burkina Faso): ln(AGB) = −2,6554 + 2,2630·ln(D). Coeficientes de Kwak et al. (2025), Tabla 4.
    static func dao2021(dbhCm D: Double) -> Double { D > 0 ? exp(-2.6554 + 2.263 * log(D)) : 0 }

    /// Kuyah et al. (2024), mango injertado: AGB = 0,083·μDPB^2,184 (μDPB = diámetro medio de ramas primarias, cm).
    static func kuyah2024(branchCm Db: Double) -> Double { Db > 0 ? 0.083 * pow(Db, 2.184) : 0 }

    static func agb(equation: String, dbhCm: Double, heightM: Double, rho: Double, a: Double, b: Double, branchCm: Double = 0) -> Double {
        switch equation {
        case "potencia": return power(dbhCm: dbhCm, a: a, b: b)
        case "dao2021": return dao2021(dbhCm: dbhCm)
        case "kuyah2024": return kuyah2024(branchCm: branchCm)
        default: return chave2014(dbhCm: dbhCm, heightM: heightM, rho: rho)
        }
    }

    /// Relación raíz:tallo por zona ecológica, IPCC (2019) Vol. 4 Cap. 4 Tabla 4.4 (América, natural, AGB ≤ 125 t/ha).
    static let rootShootZones: [(String, Double)] = [
        ("Bosque seco tropical (Neiva)", 0.334), ("Tropical húmedo caducifolio", 0.2845),
        ("Tropical lluvioso", 0.221), ("Montaña tropical", 0.348),
    ]

    /// CO₂[kg] = AGB·(1 + R:S)·FC·44/12
    static func co2(agbKg: Double, rootShoot: Double, carbonFraction: Double) -> Double {
        agbKg * (1 + rootShoot) * carbonFraction * 44.0 / 12.0
    }
}

// MARK: - Hidráulica de secciones

struct ProfilePoint: Codable, Identifiable {
    var s: Double   // distancia horizontal desde el borde izquierdo [m]
    var z: Double   // cota relativa al borde más bajo [m]
    var id: Double { s }
}

struct SectionResult {
    var area = 0.0
    var wettedPerimeter = 0.0
    var topWidth = 0.0
    var maxDepth = 0.0
    var hydraulicRadius: Double { wettedPerimeter > 0 ? area / wettedPerimeter : 0 }
}

enum Hydraulics {
    /// Área, perímetro mojado y ancho superficial para un nivel de agua `wl` sobre el perfil.
    static func analyze(_ p: [ProfilePoint], waterLevel wl: Double) -> SectionResult {
        var r = SectionResult()
        guard p.count >= 2 else { return r }
        for i in 0..<(p.count - 1) {
            let (s1, z1, s2, z2) = (p[i].s, p[i].z, p[i + 1].s, p[i + 1].z)
            let h1 = wl - z1, h2 = wl - z2, ds = s2 - s1
            let L = hypot(ds, z2 - z1)
            r.maxDepth = max(r.maxDepth, h1, h2)
            if h1 <= 0 && h2 <= 0 { continue }
            if h1 > 0 && h2 > 0 {
                r.area += (h1 + h2) / 2 * ds; r.wettedPerimeter += L; r.topWidth += ds
            } else {
                let hp = max(h1, h2), hn = min(h1, h2)
                let f = hp / (hp - hn)
                r.area += hp / 2 * f * ds; r.wettedPerimeter += f * L; r.topWidth += f * ds
            }
        }
        return r
    }

    /// Manning (SI): Q = (1/n)·A·R^(2/3)·S^(1/2)  [m³/s]
    static func manning(area A: Double, radius R: Double, slope S: Double, n: Double) -> Double {
        guard A > 0, R > 0, S > 0, n > 0 else { return 0 }
        return A * pow(R, 2.0 / 3.0) * sqrt(S) / n
    }

    /// Sección trapezoidal: base b, talud z (H:V), tirante y.
    static func trapezoid(b: Double, z: Double, y: Double) -> SectionResult {
        var r = SectionResult()
        r.area = (b + z * y) * y
        r.wettedPerimeter = b + 2 * y * sqrt(1 + z * z)
        r.topWidth = b + 2 * z * y
        r.maxDepth = y
        return r
    }
}

// MARK: - Catálogo de cultivos

struct CropInfo: Identifiable, Hashable {
    let name: String
    let scientific: String
    let varieties: [String]
    let stages: [String]
    let commonProblems: [String]
    var id: String { name }
}

enum CropCatalog {
    static let all: [CropInfo] = [
        CropInfo(name: "Café", scientific: "Coffea arabica",
                 varieties: ["Castillo", "Cenicafé 1", "Colombia", "Caturra", "Tabi", "Geisha", "Otra"],
                 stages: ["Almácigo", "Levante", "Floración", "Fruto verde", "Maduración", "Cosecha", "Zoca"],
                 commonProblems: ["Broca", "Roya", "Mancha de hierro", "Llaga macana", "Minador", "Ojo de gallo"]),
        CropInfo(name: "Cacao", scientific: "Theobroma cacao",
                 varieties: ["CCN-51", "ICS-95", "FSV-41", "FEAR-5", "TCS-01", "Otra"],
                 stages: ["Vivero", "Crecimiento", "Floración", "Fructificación", "Cosecha"],
                 commonProblems: ["Monilia", "Escoba de bruja", "Mazorca negra", "Monalonion"]),
        CropInfo(name: "Mango", scientific: "Mangifera indica",
                 varieties: ["Tommy Atkins", "Keitt", "Kent", "Azúcar", "Hilacha", "Otra"],
                 stages: ["Vegetativo", "Inducción floral", "Floración", "Cuajado", "Llenado", "Cosecha"],
                 commonProblems: ["Antracnosis", "Mosca de la fruta", "Oídio", "Escoba de bruja (malformación)"]),
        CropInfo(name: "Arroz", scientific: "Oryza sativa",
                 varieties: ["Fedearroz 67", "Fedearroz 68", "Fedearroz 70", "Otra"],
                 stages: ["Germinación", "Plántula", "Macollamiento", "Primordio", "Floración", "Llenado", "Madurez"],
                 commonProblems: ["Piricularia", "Hoja blanca", "Sogata", "Añublo de la vaina", "Malezas"]),
        CropInfo(name: "Maíz", scientific: "Zea mays",
                 varieties: ["Híbrido amarillo", "Híbrido blanco", "Criollo", "Otra"],
                 stages: ["VE", "V3", "V6", "V10", "VT", "R1", "R3", "R6"],
                 commonProblems: ["Gusano cogollero", "Mancha de asfalto", "Roya", "Tizón foliar"]),
        CropInfo(name: "Plátano", scientific: "Musa AAB",
                 varieties: ["Hartón", "Dominico hartón", "FHIA-21", "Otra"],
                 stages: ["Colino", "Vegetativo", "Floración", "Llenado", "Cosecha"],
                 commonProblems: ["Sigatoka negra", "Moko", "Picudo", "Fusarium R4T"]),
        CropInfo(name: "Aguacate", scientific: "Persea americana",
                 varieties: ["Hass", "Lorena", "Choquette", "Otra"],
                 stages: ["Vegetativo", "Floración", "Cuajado", "Crecimiento de fruto", "Cosecha"],
                 commonProblems: ["Phytophthora", "Antracnosis", "Trips", "Monalonion"]),
        CropInfo(name: "Cítricos", scientific: "Citrus spp.",
                 varieties: ["Naranja Valencia", "Tahití", "Mandarina Oneco", "Otra"],
                 stages: ["Vegetativo", "Floración", "Cuajado", "Crecimiento de fruto", "Cosecha"],
                 commonProblems: ["HLB (sospecha)", "Ácaro tostador", "Gomosis", "Mosca de la fruta"]),
        CropInfo(name: "Tomate", scientific: "Solanum lycopersicum",
                 varieties: ["Chonto", "Milano", "Larga vida", "Cherry", "Otra"],
                 stages: ["Plántula", "Vegetativo", "Floración", "Cuajado", "Llenado", "Cosecha"],
                 commonProblems: ["Tizón tardío", "Tizón temprano", "Mancha bacteriana", "Moho foliar", "Mosca blanca"]),
        CropInfo(name: "Papa", scientific: "Solanum tuberosum",
                 varieties: ["Diacol Capiro", "Pastusa Suprema", "Criolla", "Otra"],
                 stages: ["Emergencia", "Vegetativo", "Tuberización", "Llenado", "Madurez"],
                 commonProblems: ["Gota (tizón tardío)", "Tizón temprano", "Polilla guatemalteca", "Punta morada"]),
        CropInfo(name: "Pimentón", scientific: "Capsicum annuum",
                 varieties: ["Nathalie", "California Wonder", "Otra"],
                 stages: ["Plántula", "Vegetativo", "Floración", "Fructificación", "Cosecha"],
                 commonProblems: ["Mancha bacteriana", "Antracnosis", "Ácaros", "Trips"]),
        CropInfo(name: "Frijol", scientific: "Phaseolus vulgaris",
                 varieties: ["Cargamanto", "Radical", "Otra"],
                 stages: ["V1", "V3", "R5", "R6", "R8", "R9"],
                 commonProblems: ["Antracnosis", "Mancha angular", "Mosca blanca"]),
        CropInfo(name: "Pasto", scientific: "Varios",
                 varieties: ["Brachiaria", "Kikuyo", "Estrella", "Otra"],
                 stages: ["Rebrote", "Crecimiento", "Punto de corte", "Sobremaduro"],
                 commonProblems: ["Salivazo", "Malezas", "Sobrepastoreo"]),
        CropInfo(name: "Otro", scientific: "",
                 varieties: ["Otra"], stages: ["Vegetativo", "Reproductivo", "Cosecha"],
                 commonProblems: []),
    ]

    static func info(_ name: String) -> CropInfo { all.first { $0.name == name } ?? all.last! }
    static let problemTypes = ["Ninguno", "Plaga", "Enfermedad", "Deficiencia nutricional",
                               "Estrés hídrico", "Maleza", "Daño mecánico"]
    static let severityScale = ["0 · Sano", "1 · Muy leve", "2 · Leve", "3 · Moderado", "4 · Severo", "5 · Muy severo"]
}

// Valores referenciales (FAO-56 y literatura general); edítalos por lote si tienes datos locales.
extension CropInfo {
    var baseTemp: Double {
        switch name {
        case "Plátano": return 14
        case "Cítricos": return 13
        default: return 10
        }
    }
    var kcMid: Double {
        switch name {
        case "Café": return 0.95
        case "Cacao": return 1.05
        case "Mango": return 0.80
        case "Arroz", "Maíz": return 1.20
        case "Plátano": return 1.10
        case "Aguacate": return 0.85
        case "Cítricos": return 0.70
        case "Frijol": return 1.15
        case "Pasto": return 0.95
        default: return 1.0
        }
    }
}
