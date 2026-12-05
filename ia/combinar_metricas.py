#!/usr/bin/env python3
"""Une las métricas de cada modelo y el resumen de datos en ios/LidarAgro/Modelos/modelos.json (lo lee la app)."""
import json
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
MODELOS = RAIZ.parent / "ios" / "LidarAgro" / "Modelos"
salida = []
for m in sorted(MODELOS.glob("metricas_*.json")):
    met = json.loads(m.read_text())
    clave = met["clave"]
    if not (MODELOS / f"Diagnostico_{clave}.mlmodel").exists():
        continue
    resumen_p = RAIZ / "datos" / clave / "resumen.json"
    resumen = json.loads(resumen_p.read_text()) if resumen_p.exists() else {}
    if resumen.get("fuentes"):
        met["fuentes"] = resumen["fuentes"]
    met.setdefault("fuentes", [])
    salida.append(met)
orden = [c["clave"] for c in json.loads((RAIZ / "fuentes.json").read_text())["cultivos"]]
salida.sort(key=lambda x: orden.index(x["clave"]) if x["clave"] in orden else 99)
(MODELOS / "modelos.json").write_text(json.dumps(salida, ensure_ascii=False, indent=1))
for s in salida:
    p = s.get("prueba", {}).get("exactitud")
    c = s.get("prueba_campo", {}).get("exactitud")
    print(f"{s['cultivo']}: prueba {p if p is None else round(p*100,1)} % · campo {c if c is None else round(c*100,1)} %")
