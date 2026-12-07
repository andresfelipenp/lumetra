import Foundation
import Security
import CoreLocation
import SwiftData

// MARK: - Keychain (token de sesión)

enum Keychain {
    private static let service = "com.andres.lumetra"

    static func save(_ value: String, key: String) {
        delete(key)
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service, kSecAttrAccount as String: key,
                                kSecValueData as String: Data(value.utf8),
                                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]
        SecItemAdd(q as CFDictionary, nil)
    }

    static func read(_ key: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service, kSecAttrAccount as String: key,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func delete(_ key: String) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service, kSecAttrAccount as String: key]
        SecItemDelete(q as CFDictionary)
    }
}

// (cliente de nube en Cloud.swift)

// MARK: - GPS

final class LocationService: NSObject, ObservableObject, CLLocationManagerDelegate {
    static let shared = LocationService()
    private let manager = CLLocationManager()
    @Published var location: CLLocation?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }

    private var running = false

    func start() {
        guard !running else { return }
        running = true
        manager.requestWhenInUseAuthorization()
        manager.startUpdatingLocation()
    }

    func stop() {
        running = false
        manager.stopUpdatingLocation()
    }

    /// Solo pide el permiso (sin encender el GPS).
    func requestPermission() {
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
    }

    /// Publica solo cambios útiles (≥ 0,5 m, mejor precisión o cada 2 s). Cada publicación redibuja
    /// todas las pantallas que muestran el GPS; publicar cada lectura trababa la interfaz.
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        if let old = location,
           l.distance(from: old) < 0.5,
           l.horizontalAccuracy >= old.horizontalAccuracy - 0.5,
           l.timestamp.timeIntervalSince(old.timestamp) < 2 { return }
        if Thread.isMainThread { location = l } else { DispatchQueue.main.async { self.location = l } }
    }

    var lat: Double { location?.coordinate.latitude ?? 0 }
    var lon: Double { location?.coordinate.longitude ?? 0 }
    var accuracyText: String {
        guard let l = location else { return "GPS: sin señal" }
        return String(format: "GPS ±%.0f m", l.horizontalAccuracy)
    }
}
