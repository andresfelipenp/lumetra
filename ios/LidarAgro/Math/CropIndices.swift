import UIKit

/// Índices de vegetación en el visible (RGB). El iPhone no tiene banda NIR: esto NO es NDVI.
/// Sirven para comparar lotes o fechas tomadas con la misma luz y a la misma altura.
struct CropIndexResult {
    var canopyCoverPct: Double     // % de píxeles clasificados como vegetación (criterio tipo Canopeo)
    var exg: Double                // ExG medio (2g − r − b, coordenadas cromáticas) en vegetación
    var vari: Double               // VARI = (G − R)/(G + R − B)
    var gli: Double                // GLI = (2G − R − B)/(2G + R + B)
    var greenClass: String
    var mask: UIImage?
}

enum CropIndices {
    static func analyze(_ image: UIImage, maxSide: CGFloat = 320) -> CropIndexResult? {
        guard let cg = image.cgImage else { return nil }
        let scale = min(1, maxSide / CGFloat(max(cg.width, cg.height)))
        let w = max(1, Int(CGFloat(cg.width) * scale)), h = max(1, Int(CGFloat(cg.height) * scale))
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let raw = ctx.data else { return nil }
        let rowBytes = ctx.bytesPerRow
        var px = [UInt8](repeating: 0, count: w * h * 4)
        for row in 0..<h {
            let src = raw.advanced(by: row * rowBytes).assumingMemoryBound(to: UInt8.self)
            for i in 0..<(w * 4) { px[row * w * 4 + i] = src[i] }
        }

        var maskPx = [UInt8](repeating: 0, count: w * h * 4)
        var veg = 0, sumExg = 0.0, sumVari = 0.0, sumGli = 0.0, sumG = 0.0, nVari = 0
        for i in 0..<(w * h) {
            let R = Double(px[i * 4]), G = Double(px[i * 4 + 1]), B = Double(px[i * 4 + 2])
            let isVeg = G > 0 && R / G < 0.95 && B / G < 0.95 && (2 * G - R - B) > 20
            if isVeg {
                veg += 1
                let t = R + G + B
                if t > 0 {
                    let r = R / t, g = G / t, b = B / t
                    sumExg += 2 * g - r - b
                    sumG += g
                }
                let dv = G + R - B
                if abs(dv) > 1 { sumVari += (G - R) / dv; nVari += 1 }
                let dg = 2 * G + R + B
                if dg > 0 { sumGli += (2 * G - R - B) / dg }
                maskPx[i * 4] = 40; maskPx[i * 4 + 1] = 200; maskPx[i * 4 + 2] = 70; maskPx[i * 4 + 3] = 255
            } else {
                let gray = UInt8((R + G + B) / 3 * 0.5)
                maskPx[i * 4] = gray; maskPx[i * 4 + 1] = gray; maskPx[i * 4 + 2] = gray; maskPx[i * 4 + 3] = 255
            }
        }
        let n = Double(max(veg, 1))
        let meanG = sumG / n
        let cls: String
        if veg == 0 { cls = "Sin vegetación detectada" }
        else if meanG > 0.40 { cls = "Verde intenso (referencial)" }
        else if meanG > 0.36 { cls = "Verde moderado (referencial)" }
        else { cls = "Verde pálido / posible clorosis (referencial)" }

        var maskImage: UIImage? = nil
        if let provider = CGDataProvider(data: Data(maskPx) as CFData),
           let mcg = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                             space: CGColorSpaceCreateDeviceRGB(),
                             bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                             provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) {
            maskImage = UIImage(cgImage: mcg)
        }
        return CropIndexResult(canopyCoverPct: Double(veg) / Double(w * h) * 100,
                               exg: sumExg / n, vari: nVari > 0 ? sumVari / Double(nVari) : 0,
                               gli: sumGli / n, greenClass: cls, mask: maskImage)
    }
}

extension UIImage {
    /// Normaliza la orientación (las fotos de cámara vienen rotadas en metadatos).
    func upright() -> UIImage {
        if imageOrientation == .up { return self }
        let r = UIGraphicsImageRenderer(size: size)
        return r.image { _ in draw(in: CGRect(origin: .zero, size: size)) }
    }
}
