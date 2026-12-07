import Foundation
import CoreBluetooth
import CoreLocation
import Network

/// Dispositivos externos para la interfaz web (Perfil → Dispositivos):
/// - Receptor GNSS/RTK por Bluetooth LE con perfil UART (Nordic NUS: u-blox ZED-F9P con módulo BT, ArduSimple,
///   Emlid, Bad Elf…). Las líneas NMEA se pasan a la web con window.lumetraNMEA(línea, nombre).
/// - Cliente NTRIP 1.0 (caster RTK): envía GGA cada 10 s y reenvía las correcciones RTCM al receptor por BLE.
/// - Balizas iBeacon: distancias por RSSI con window.lumetraBeacons([...]).
/// Extensible: báscula, estación o sonda que hablen texto por NUS llegan por el mismo canal.
final class DeviceHub: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate, CLLocationManagerDelegate {
    static let shared = DeviceHub()

    /// Recibe código JS para ejecutar en la web (lo fija WebModuleController).
    var send: ((String) -> Void)?

    private let nus = CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    private let nusRX = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E") // escribir (RTCM)
    private let nusTX = CBUUID(string: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E") // notificaciones (NMEA)
    private var central: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var rxChar: CBCharacteristic?
    private var wantName = ""
    private var buffer = ""
    private var lastGGA = ""

    private var ntrip: NWConnection?
    private var ntripTimer: Timer?
    private var ntripHeaderDone = false

    private var beaconManager: CLLocationManager?

    // MARK: Puente

    func handle(_ d: [String: Any]) {
        let action = d["action"] as? String ?? ""
        let dev = d["device"] as? [String: Any] ?? [:]
        let type = dev["type"] as? String ?? ""
        switch action {
        case "connect":
            if type == "ntrip" { startNTRIP(dev) }
            else if type == "beacon" { startBeacons(uuid: dev["uuid"] as? String ?? "") }
            else { connectBLE(name: dev["name"] as? String ?? "") }
        case "disconnect": disconnectAll()
        default: break
        }
    }

    private func status(_ message: String, connected: Bool) {
        let o: [String: Any] = ["message": message, "connected": connected]
        guard let data = try? JSONSerialization.data(withJSONObject: o), let s = String(data: data, encoding: .utf8) else { return }
        emit("window.lumetraDevice && window.lumetraDevice(\(s))")
    }

    private func emit(_ js: String) { DispatchQueue.main.async { self.send?(js) } }

    private func jsString(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s]), var t = String(data: data, encoding: .utf8) else { return "\"\"" }
        t.removeFirst(); t.removeLast()
        return t
    }

    // MARK: Bluetooth LE (NUS)

    private func connectBLE(name: String) {
        wantName = name
        if central == nil { central = CBCentralManager(delegate: self, queue: nil) }
        else if central?.state == .poweredOn { scan() }
        status("Buscando receptor Bluetooth…", connected: false)
    }

    private func scan() {
        central?.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, self.peripheral == nil else { return }
            self.central?.stopScan()
            self.status("No se encontró el receptor. Enciéndelo, activa su Bluetooth y vuelve a intentar.", connected: false)
        }
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        switch c.state {
        case .poweredOn: scan()
        case .unauthorized: status("Permiso de Bluetooth denegado: actívalo en Ajustes → Lumetra LiDAR → Bluetooth.", connected: false)
        case .poweredOff: status("Activa el Bluetooth del iPhone.", connected: false)
        default: break
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
        let advName = (ad[CBAdvertisementDataLocalNameKey] as? String) ?? p.name ?? ""
        let services = (ad[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? []
        let nameMatch = !wantName.isEmpty && advName.localizedCaseInsensitiveContains(wantName)
        guard services.contains(nus) || nameMatch else { return }
        c.stopScan()
        peripheral = p
        p.delegate = self
        c.connect(p, options: nil)
        status("Conectando a \(advName.isEmpty ? "receptor" : advName)…", connected: false)
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        p.discoverServices([nus])
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        peripheral = nil
        status("No se pudo conectar: \(error?.localizedDescription ?? "")", connected: false)
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        peripheral = nil; rxChar = nil
        status("Receptor desconectado.", connected: false)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard let s = p.services?.first(where: { $0.uuid == nus }) else {
            status("El equipo no tiene el servicio UART (NUS). Configúralo para enviar NMEA por Bluetooth LE.", connected: false); return
        }
        p.discoverCharacteristics([nusRX, nusTX], for: s)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        for ch in s.characteristics ?? [] {
            if ch.uuid == nusTX { p.setNotifyValue(true, for: ch) }
            if ch.uuid == nusRX { rxChar = ch }
        }
        status("Receptor conectado: esperando NMEA…", connected: true)
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
        guard let data = ch.value, let s = String(data: data, encoding: .ascii) else { return }
        buffer += s
        while let r = buffer.firstIndex(of: "\n") {
            let line = String(buffer[..<r]).trimmingCharacters(in: .whitespacesAndNewlines)
            buffer = String(buffer[buffer.index(after: r)...])
            guard !line.isEmpty else { continue }
            if line.contains("GGA,") { lastGGA = line }
            emit("window.lumetraNMEA && window.lumetraNMEA(\(jsString(line)), \(jsString(p.name ?? "BLE")))")
        }
        if buffer.count > 4096 { buffer = "" }
    }

    /// Escribe correcciones RTCM al receptor en trozos del tamaño que acepta el enlace BLE.
    private func writeRTCM(_ data: Data) {
        guard let p = peripheral, let ch = rxChar else { return }
        let type: CBCharacteristicWriteType = ch.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse
        let mtu = max(20, p.maximumWriteValueLength(for: type))
        var i = 0
        while i < data.count {
            let j = min(data.count, i + mtu)
            p.writeValue(data.subdata(in: i..<j), for: ch, type: type)
            i = j
        }
    }

    // MARK: NTRIP 1.0

    private func startNTRIP(_ dev: [String: Any]) {
        ntrip?.cancel()
        let host = dev["host"] as? String ?? ""
        let port = (dev["port"] as? NSNumber)?.uint16Value ?? 2101
        let mount = dev["mount"] as? String ?? ""
        guard !host.isEmpty, !mount.isEmpty, let nwPort = NWEndpoint.Port(rawValue: port) else {
            status("Faltan servidor o punto de montaje NTRIP.", connected: false); return
        }
        let user = dev["user"] as? String ?? "", pass = dev["pass"] as? String ?? ""
        let auth = Data("\(user):\(pass)".utf8).base64EncodedString()
        var req = "GET /\(mount) HTTP/1.0\r\nUser-Agent: NTRIP LumetraLiDAR/1.0\r\nAccept: */*\r\n"
        if !user.isEmpty { req += "Authorization: Basic \(auth)\r\n" }
        req += "\r\n"
        let c = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: .tcp)
        ntrip = c
        ntripHeaderDone = false
        c.stateUpdateHandler = { [weak self] st in
            guard let self else { return }
            switch st {
            case .ready:
                c.send(content: Data(req.utf8), completion: .contentProcessed { _ in })
                self.receive(c)
                DispatchQueue.main.async {
                    self.ntripTimer?.invalidate()
                    self.ntripTimer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in self?.sendGGA() }
                }
                self.status("Conectado al caster NTRIP \(host)/\(mount).", connected: true)
            case .failed(let e): self.status("NTRIP falló: \(e.localizedDescription)", connected: false)
            default: break
            }
        }
        c.start(queue: .global(qos: .userInitiated))
        if peripheral == nil { status("Conecta también el receptor Bluetooth para enviarle las correcciones.", connected: false) }
    }

    private func sendGGA() {
        guard let c = ntrip, !lastGGA.isEmpty else { return }
        c.send(content: Data((lastGGA + "\r\n").utf8), completion: .contentProcessed { _ in })
    }

    private func receive(_ c: NWConnection) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, done, err in
            guard let self else { return }
            if var d = data, !d.isEmpty {
                if !self.ntripHeaderDone {
                    // respuesta «ICY 200 OK» (NTRIP 1.0) o «HTTP/1.x 200»; después vienen bytes RTCM
                    if let r = d.range(of: Data("\r\n\r\n".utf8)) ?? d.range(of: Data("\r\n".utf8)) {
                        let head = String(data: d.subdata(in: d.startIndex..<r.lowerBound), encoding: .ascii) ?? ""
                        if !head.contains("200") {
                            self.status("El caster rechazó la conexión: \(head.prefix(60)). Revisa usuario, contraseña y punto de montaje.", connected: false)
                            c.cancel(); return
                        }
                        self.ntripHeaderDone = true
                        d = d.subdata(in: r.upperBound..<d.endIndex)
                    }
                }
                if self.ntripHeaderDone, !d.isEmpty { DispatchQueue.main.async { self.writeRTCM(d) } }
            }
            if done || err != nil { self.status("NTRIP desconectado.", connected: false); return }
            self.receive(c)
        }
    }

    // MARK: iBeacon

    private func startBeacons(uuid: String) {
        guard let u = UUID(uuidString: uuid) else { status("UUID de baliza no válido.", connected: false); return }
        let m = CLLocationManager()
        m.delegate = self
        beaconManager = m
        m.requestWhenInUseAuthorization()
        m.startRangingBeacons(satisfying: CLBeaconIdentityConstraint(uuid: u))
        status("Buscando balizas…", connected: true)
    }

    func locationManager(_ m: CLLocationManager, didRange beacons: [CLBeacon], satisfying c: CLBeaconIdentityConstraint) {
        let list: [[String: Any]] = beacons.filter { $0.rssi != 0 }.map {
            ["major": $0.major.intValue, "minor": $0.minor.intValue, "rssi": $0.rssi, "accuracy": $0.accuracy]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: list), let s = String(data: data, encoding: .utf8) else { return }
        emit("window.lumetraBeacons && window.lumetraBeacons(\(s))")
    }

    // MARK: Cerrar

    func disconnectAll() {
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
        ntrip?.cancel(); ntrip = nil
        ntripTimer?.invalidate(); ntripTimer = nil
        if let m = beaconManager { for c in m.rangedBeaconConstraints { m.stopRangingBeacons(satisfying: c) } }
        beaconManager = nil
        status("Dispositivos desconectados.", connected: false)
    }
}
