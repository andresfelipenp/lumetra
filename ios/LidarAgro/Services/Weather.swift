import Foundation

/// Clima por lote con Open-Meteo (gratis, sin clave): pronóstico 7 días, últimos 92 días,
/// ventana de aplicación, grados-día y balance hídrico (ET₀ FAO-56).
struct WeatherHour: Identifiable {
    let time: Date
    let temp: Double
    let rh: Double
    let rainProb: Double
    let rain: Double
    let wind: Double
    var sprayOK = false
    var id: Date { time }
}

struct WeatherDay: Identifiable {
    let date: Date
    let tmax: Double
    let tmin: Double
    let rain: Double
    let et0: Double
    var id: Date { date }
    var tmean: Double { (tmax + tmin) / 2 }
}

struct WeatherReport {
    var hours: [WeatherHour] = []
    var past: [WeatherDay] = []
    var forecast: [WeatherDay] = []
    var fetchedAt = Date()

    func gdd(since start: Date?, base: Double) -> (value: Double, days: Int, truncated: Bool)? {
        guard let start else { return nil }
        let days = past.filter { $0.date >= Calendar.current.startOfDay(for: start) }
        let v = days.reduce(0) { $0 + max(0, $1.tmean - base) }
        let truncated = (past.first.map { start < $0.date }) ?? true
        return (v, days.count, truncated)
    }

    /// Últimos n días: lluvia, ET₀, ETc = Kc·ET₀ y balance (lluvia − ETc), en mm.
    func balance(lastDays n: Int, kc: Double) -> (rain: Double, et0: Double, etc: Double, balance: Double) {
        let d = past.suffix(n)
        let rain = d.reduce(0) { $0 + $1.rain }, et0 = d.reduce(0) { $0 + $1.et0 }
        return (rain, et0, et0 * kc, rain - et0 * kc)
    }

    var nextSprayWindow: WeatherHour? { hours.first { $0.sprayOK && $0.time > Date() } }
}

enum WeatherService {
    static func fetch(lat: Double, lon: Double) async throws -> WeatherReport {
        var c = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        c.queryItems = [
            .init(name: "latitude", value: String(format: "%.5f", lat)),
            .init(name: "longitude", value: String(format: "%.5f", lon)),
            .init(name: "hourly", value: "temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,wind_speed_10m"),
            .init(name: "daily", value: "temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration"),
            .init(name: "past_days", value: "92"),
            .init(name: "forecast_days", value: "7"),
            .init(name: "timezone", value: "auto"),
            .init(name: "wind_speed_unit", value: "kmh"),
        ]
        let (data, resp) = try await URLSession.shared.data(from: c.url!)
        guard (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw APIError(message: "No se pudo obtener el clima (¿hay internet?).")
        }
        let tz = TimeZone(identifier: root["timezone"] as? String ?? "") ?? .current
        let fHour = DateFormatter(); fHour.dateFormat = "yyyy-MM-dd'T'HH:mm"; fHour.timeZone = tz
        let fDay = DateFormatter(); fDay.dateFormat = "yyyy-MM-dd"; fDay.timeZone = tz
        func arr(_ obj: [String: Any]?, _ k: String) -> [Double] {
            (obj?[k] as? [Any] ?? []).map { ($0 as? NSNumber)?.doubleValue ?? 0 }
        }

        var report = WeatherReport()
        let h = root["hourly"] as? [String: Any]
        let ht = (h?["time"] as? [String]) ?? []
        let T = arr(h, "temperature_2m"), RH = arr(h, "relative_humidity_2m"), PP = arr(h, "precipitation_probability")
        let P = arr(h, "precipitation"), W = arr(h, "wind_speed_10m")
        let now = Date().addingTimeInterval(-3600), limit = Date().addingTimeInterval(48 * 3600)
        var hours: [WeatherHour] = []
        for i in ht.indices where i < T.count && i < W.count {
            guard let t = fHour.date(from: ht[i]), t >= now, t <= limit else { continue }
            hours.append(WeatherHour(time: t, temp: T[i], rh: i < RH.count ? RH[i] : 0,
                                     rainProb: i < PP.count ? PP[i] : 0, rain: i < P.count ? P[i] : 0, wind: W[i]))
        }
        // Ventana de aplicación (guía general): viento 3–15 km/h, T < 30 °C, HR ≥ 50 %,
        // sin lluvia esa hora y probabilidad < 30 % en las 3 horas siguientes.
        for i in hours.indices {
            let next = hours[i..<min(hours.count, i + 4)]
            let dry = next.allSatisfy { $0.rainProb < 30 && $0.rain < 0.1 }
            let x = hours[i]
            hours[i].sprayOK = x.wind >= 3 && x.wind <= 15 && x.temp < 30 && x.rh >= 50 && dry
        }
        report.hours = hours

        let d = root["daily"] as? [String: Any]
        let dt = (d?["time"] as? [String]) ?? []
        let tx = arr(d, "temperature_2m_max"), tn = arr(d, "temperature_2m_min")
        let pr = arr(d, "precipitation_sum"), et = arr(d, "et0_fao_evapotranspiration")
        let today = Calendar.current.startOfDay(for: Date())
        for i in dt.indices where i < tx.count && i < tn.count {
            guard let day = fDay.date(from: dt[i]) else { continue }
            let w = WeatherDay(date: day, tmax: tx[i], tmin: tn[i], rain: i < pr.count ? pr[i] : 0, et0: i < et.count ? et[i] : 0)
            if day < today { report.past.append(w) } else { report.forecast.append(w) }
        }
        return report
    }
}
