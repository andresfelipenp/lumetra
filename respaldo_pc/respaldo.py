#!/usr/bin/env python3
"""
Respaldo opcional en tu PC: descarga todo lo que la app guardó en la nube (Supabase).
No hace falta tenerlo corriendo; úsalo cuando quieras una copia local.

Crea la carpeta respaldo_AAAA-MM-DD con:
  - un CSV por tipo de registro (proyectos, lotes, árboles, cultivos, suelo, labores…), separado por ';' para Excel
  - campo.geojson (lotes y puntos) para QGIS
  - mapa.html (ábrelo en el navegador)
  - archivos/ (fotos y nubes de puntos)

Uso (Windows: doble clic en respaldo.bat):  python respaldo.py
Solo usa la librería estándar de Python.
"""
import csv, getpass, json, os, sys, urllib.parse, urllib.request
from datetime import date
from pathlib import Path

CFG = Path(__file__).with_name("config.json")
NOMBRES = {"project": "proyectos", "lot": "lotes", "tree": "arboles", "crop": "cultivos", "soil": "suelo",
           "activity": "labores", "stockpile": "acopios", "section": "secciones", "scan": "archivos_3d"}


def pedir_config():
    if CFG.exists():
        return json.loads(CFG.read_text())
    print("Primera vez: datos de tu proyecto Supabase (Settings → API).")
    cfg = {"url": input("Project URL (https://xxxx.supabase.co): ").strip().rstrip("/"),
           "anon": input("anon public key: ").strip()}
    CFG.write_text(json.dumps(cfg))
    return cfg


def pedir(url, headers, data=None, method=None):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 headers={"Content-Type": "application/json", **headers}, method=method)
    with urllib.request.urlopen(req, timeout=120) as r:
        cuerpo = r.read()
        return json.loads(cuerpo) if cuerpo[:1] in (b"{", b"[") else cuerpo


def main():
    cfg = pedir_config()
    email = input("Correo de la app: ").strip()
    clave = getpass.getpass("Contraseña: ")
    h = {"apikey": cfg["anon"]}
    s = pedir(f"{cfg['url']}/auth/v1/token?grant_type=password", h, {"email": email, "password": clave}, "POST")
    h["Authorization"] = f"Bearer {s['access_token']}"
    uid = s["user"]["id"]

    filas, desde = [], 0
    while True:
        lote = pedir(f"{cfg['url']}/rest/v1/records?select=kind,data&removed=eq.false&order=updated_at.asc"
                     f"&offset={desde}&limit=1000", h)
        filas += lote
        if len(lote) < 1000:
            break
        desde += 1000
    print(f"{len(filas)} registros descargados")

    out = Path(f"respaldo_{date.today().isoformat()}")
    (out / "archivos").mkdir(parents=True, exist_ok=True)
    por_tipo = {}
    for f in filas:
        por_tipo.setdefault(f["kind"], []).append(f["data"])
    for kind, datos in por_tipo.items():
        cols = []
        for d in datos:
            cols += [c for c in d if c not in cols and c not in ("boundaryJSON", "profileJSON")]
        with open(out / f"{NOMBRES.get(kind, kind)}.csv", "w", newline="", encoding="utf-8-sig") as fh:
            w = csv.DictWriter(fh, fieldnames=cols, delimiter=";", extrasaction="ignore")
            w.writeheader()
            w.writerows(datos)

    feats = []
    for f in filas:
        d = f["data"]
        props = {k: v for k, v in d.items() if k not in ("boundaryJSON", "profileJSON")}
        if f["kind"] == "lot":
            ring = [[p[1], p[0]] for p in json.loads(d.get("boundaryJSON") or "[]")]
            if len(ring) >= 3:
                feats.append({"type": "Feature", "properties": props,
                              "geometry": {"type": "Polygon", "coordinates": [ring + [ring[0]]]}})
        elif d.get("latitude") and d.get("longitude"):
            feats.append({"type": "Feature", "properties": props,
                          "geometry": {"type": "Point", "coordinates": [d["longitude"], d["latitude"]]}})
    gj = {"type": "FeatureCollection", "features": feats}
    (out / "campo.geojson").write_text(json.dumps(gj, ensure_ascii=False))
    (out / "mapa.html").write_text(MAPA.replace("__GEOJSON__", json.dumps(gj, ensure_ascii=False)), encoding="utf-8")

    n = 0
    for d in por_tipo.get("scan", []):
        nombre = d.get("fileName")
        if not nombre or (out / "archivos" / nombre).exists():
            continue
        try:
            datos = pedir(f"{cfg['url']}/storage/v1/object/authenticated/archivos/{uid}/{urllib.parse.quote(nombre)}", h)
            (out / "archivos" / nombre).write_bytes(datos if isinstance(datos, bytes) else json.dumps(datos).encode())
            n += 1
        except Exception as e:
            print("  no disponible:", nombre, e)
    print(f"{n} archivos descargados → {out.resolve()}")


MAPA = """<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Lumetra · mapa</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0;font-family:system-ui}</style></head><body><div id="m"></div><script>
const g=__GEOJSON__;const m=L.map('m');
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:20,attribution:'Esri'}).addTo(m);
const c={tree:'#1b7a2f',crop:'#d98b00',soil:'#7a4b1b'};
const l=L.geoJSON(g,{style:f=>({color:'#'+(f.properties.colorHex||'2E9E4F'),weight:2,fillOpacity:.25}),
pointToLayer:(f,ll)=>L.circleMarker(ll,{radius:6,color:c[f.properties.kind]||'#333'}),
onEachFeature:(f,x)=>x.bindPopup(Object.entries(f.properties).filter(e=>typeof e[1]!=='object').slice(0,14).map(e=>'<b>'+e[0]+'</b>: '+e[1]).join('<br>'))}).addTo(m);
if(l.getLayers().length){m.fitBounds(l.getBounds(),{maxZoom:18})}else{m.setView([2.93,-75.28],12)}
</script></body></html>"""

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("Error:", e)
    if os.name == "nt":
        input("\nPresiona Enter para cerrar…")
