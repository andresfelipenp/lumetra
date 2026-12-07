#!/usr/bin/env python3
"""Une las métricas de los modelos web en web/modelos/modelos.json (lo lee la pantalla «Diagnóstico con IA»).

Control de calidad: solo se publica un modelo que pasa las pruebas con fotos que no vio al entrenar
(exactitud ≥ 90 % en prueba Y en fotos de campo cuando las hay, al menos 30 fotos de prueba
y ninguna clase con sensibilidad < 40 %).
Los que no pasan quedan en web/modelos/descartados.json con el motivo.
"""
import json
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
WEB = RAIZ.parent / "web" / "modelos"
MIN_EXACTITUD, MIN_N, MIN_SENS = 0.90, 30, 0.40  # Andrés 2026-12-07: solo se publica con ≥ 90 %
orden = [c["clave"] for c in json.loads((RAIZ / "fuentes.json").read_text())["cultivos"]]
salida, descartados = [], []
for m in WEB.glob("*/metricas.json"):
    if not (m.parent / "model.json").exists():
        continue
    full = json.loads(m.read_text())
    p = full.get("prueba") or {}
    motivo = None
    par = full.get("paridad_tfjs") or {}
    if not par:
        motivo = "sin prueba de paridad Keras↔TF.js (el modelo que corre en la app no fue verificado)"
    elif par.get("coincidencia", 0) < 0.97:
        motivo = f"el modelo convertido no coincide con Keras (coincidencia {par.get('coincidencia')})"
    elif par.get("exactitud_tfjs", 0) < MIN_EXACTITUD:
        motivo = f"en la app acierta {round(par['exactitud_tfjs'] * 100, 1)} % (< 90 %)"
    elif (p.get("n") or 0) < MIN_N:
        motivo = f"solo {p.get('n') or 0} fotos de prueba (mínimo {MIN_N})"
    elif p.get("exactitud", 0) < MIN_EXACTITUD:
        motivo = f"exactitud {p.get('exactitud')} < {MIN_EXACTITUD}"
    elif (full.get("prueba_campo") or {}).get("n", 0) >= 8 and full["prueba_campo"]["exactitud"] < MIN_EXACTITUD:
        motivo = f"en fotos de campo acierta {round(full['prueba_campo']['exactitud'] * 100, 1)} % (< 90 %)"
    else:
        malas = [c for c, v in (p.get("por_clase") or {}).items() if v.get("sensibilidad", 0) < MIN_SENS]
        if malas:
            motivo = f"clases con sensibilidad < {MIN_SENS}: {', '.join(malas)}"
    if motivo:
        descartados.append({"clave": full.get("clave"), "cultivo": full.get("cultivo"), "motivo": motivo, "fecha": full.get("fecha")})
        continue
    salida.append({k: full.get(k) for k in ("clave", "cultivo", "clases", "tam", "entrenamiento", "fecha", "modelo", "fuentes")} |
                  {"prueba": {k: p.get(k) for k in ("n", "exactitud", "top2", "por_clase", "confusion", "umbral", "cobertura", "ece")},
                   "prueba_campo": {k: (full.get("prueba_campo") or {}).get(k) for k in ("n", "exactitud", "top2", "umbral", "cobertura")} if full.get("prueba_campo") else None,
                   "bytes": sum(f.stat().st_size for f in m.parent.iterdir())})
salida.sort(key=lambda x: orden.index(x["clave"]) if x["clave"] in orden else 99)
(WEB / "modelos.json").write_text(json.dumps(salida, ensure_ascii=False, indent=1))
(WEB / "descartados.json").write_text(json.dumps(descartados, ensure_ascii=False, indent=1))
for s in salida:
    p, c = s["prueba"], s["prueba_campo"]
    print(f"✓ {s['cultivo']}: prueba {p['exactitud']} (umbral {p.get('umbral')}, cobertura {p.get('cobertura')}) · campo {c and c['exactitud']}")
for d in descartados:
    print(f"✗ {d['cultivo']}: no se publica — {d['motivo']}")
