#!/usr/bin/env python3
"""Une las métricas de los modelos web en web/modelos/modelos.json (lo lee la pantalla «Diagnóstico con IA»)."""
import json
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
WEB = RAIZ.parent / "web" / "modelos"
orden = [c["clave"] for c in json.loads((RAIZ / "fuentes.json").read_text())["cultivos"]]
salida = []
for m in WEB.glob("*/metricas.json"):
    if (m.parent / "model.json").exists():
        full = json.loads(m.read_text())
        salida.append({k: full.get(k) for k in ("clave", "cultivo", "clases", "tam", "entrenamiento", "fecha", "modelo", "fuentes")} |
                      {"prueba": {k: (full.get("prueba") or {}).get(k) for k in ("n", "exactitud", "top2", "por_clase")} if full.get("prueba") else None,
                       "prueba_campo": {k: (full.get("prueba_campo") or {}).get(k) for k in ("n", "exactitud", "top2")} if full.get("prueba_campo") else None,
                       "bytes": sum(f.stat().st_size for f in m.parent.iterdir())})
salida.sort(key=lambda x: orden.index(x["clave"]) if x["clave"] in orden else 99)
(WEB / "modelos.json").write_text(json.dumps(salida, ensure_ascii=False, indent=1))
for s in salida:
    p, c = s["prueba"], s["prueba_campo"]
    print(f"{s['cultivo']}: prueba {p and p['exactitud']} · campo {c and c['exactitud']}")
