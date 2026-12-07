"""Baja hojas reales de cultivos PUBLICADOS en la IA (café y plátano, Project-AgML en Hugging Face) para fotos.mjs.
Nombre: <Cultivo>___<clase>__<n>.jpg (Coffee → café, Banana → plátano). Uso: python pruebas/web/bajar-hojas.py fotos"""
import json, sys, urllib.parse, urllib.request
from pathlib import Path

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "fotos"); OUT.mkdir(parents=True, exist_ok=True)
API = "https://datasets-server.huggingface.co"


def get(url):
    return json.load(urllib.request.urlopen(url, timeout=60))


for pref, ds in [("Coffee", "Project-AgML/arabica_coffee_leaf_disease_classification"),
                 ("Banana", "Project-AgML/banana_disease_classification_tanzania")]:
    try:
        q = urllib.parse.quote(ds, safe="")
        sp = get(f"{API}/splits?dataset={q}")["splits"][0]
        cfg, split = sp["config"], sp["split"]
        info = get(f"{API}/info?dataset={q}&config={urllib.parse.quote(cfg)}")
        feats = info["dataset_info"]["features"]
        lab_key = next((k for k, v in feats.items() if v.get("_type") == "ClassLabel"), None)
        nombres = feats[lab_key]["names"] if lab_key else []
        total = info["dataset_info"]["splits"][split]["num_examples"]
        n = 0
        for off in [int(total * f) for f in (0.1, 0.35, 0.6, 0.85)]:
            filas = get(f"{API}/rows?dataset={q}&config={urllib.parse.quote(cfg)}&split={split}&offset={off}&length=1")["rows"]
            for r in filas:
                row = r["row"]
                img = next((v for v in row.values() if isinstance(v, dict) and v.get("src")), None)
                if not img:
                    continue
                lab = row.get(lab_key)
                cls = (nombres[lab] if nombres and isinstance(lab, int) and lab < len(nombres) else str(lab)).replace(" ", "_")
                n += 1
                urllib.request.urlretrieve(img["src"], OUT / f"{pref}___{cls}__{n}.jpg")
        print(f"{pref}: {n} fotos")
    except Exception as e:  # sin red a Hugging Face: fotos.mjs avisa que no hubo hojas de cultivos publicados
        print(f"{pref}: no se pudo bajar ({e})")
