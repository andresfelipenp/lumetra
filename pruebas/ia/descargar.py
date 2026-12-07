"""Fotos reales para probar que la IA NO diagnostica lo que no es una planta.
no_planta/: texturas del mundo real (DTD, Oxford VGG: grava, grietas, telas, metal, cielo…) sin la categoría «veined»
            (que incluye hojas), las mismas oscurecidas (fotos de noche) y las fotos de Andrés (grava y camino de noche).
planta/:    hojas reales de campo (PlantDoc, Singh et al. 2020) y de fríjol (iBeans), para medir cuántas pasa el filtro.
Uso: python pruebas/ia/descargar.py pruebas/ia/datos"""
import io, json, random, shutil, sys, urllib.request
from pathlib import Path
from PIL import Image, ImageEnhance
import pyarrow.parquet as pq

random.seed(7)
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "pruebas/ia/datos")
shutil.rmtree(OUT, ignore_errors=True)
(OUT / "no_planta").mkdir(parents=True); (OUT / "planta").mkdir(parents=True)


def parquets(ds):
    d = json.load(urllib.request.urlopen(f"https://datasets-server.huggingface.co/parquet?dataset={ds}", timeout=60))
    return [f["url"] for f in d["parquet_files"]]


def filas(ds, maximo):
    for url in parquets(ds):
        tmp = Path("/tmp/x.parquet")
        urllib.request.urlretrieve(url, tmp)
        pf = pq.ParquetFile(tmp)
        for lote in pf.iter_batches(batch_size=64):
            for f in lote.to_pylist():
                yield f
                maximo -= 1
                if maximo <= 0:
                    return


def guardar(img_bytes, ruta, lado=640):
    im = Image.open(io.BytesIO(img_bytes)).convert("RGB")
    im.thumbnail((lado, lado)); im.save(ruta, quality=88)
    return im


# --- no plantas: DTD ---
nombres = None
n = 0
for i, f in enumerate(filas("cansa/Describable-Textures-Dataset-DTD", 5640)):
    if i % 2 == 0:  # las filas pares entrenan la clase «no_planta» (ia/preparar_datos.py): la prueba usa solo las impares
        continue
    lab = f.get("label")
    img = (f.get("image") or {}).get("bytes")
    if img is None:
        continue
    if nombres is None:
        try:
            info = json.load(urllib.request.urlopen("https://datasets-server.huggingface.co/info?dataset=cansa/Describable-Textures-Dataset-DTD", timeout=60))
            feats = next(iter(info["dataset_info"].values()))["features"]
            nombres = feats["label"]["names"]
        except Exception:
            nombres = []
    cat = nombres[lab] if nombres and lab is not None and lab < len(nombres) else str(lab)
    if cat in ("veined",):
        continue
    if random.random() > 0.12:  # ~330 de las 2 760 impares
        continue
    im = guardar(img, OUT / "no_planta" / f"dtd_{cat}_{n}.jpg")
    if n % 4 == 0:  # versión de noche
        ImageEnhance.Brightness(im).enhance(0.12).save(OUT / "no_planta" / f"noche_dtd_{cat}_{n}.jpg", quality=88)
    n += 1
for p in Path(__file__).parent.joinpath("fijas").glob("*.jpg"):
    shutil.copy(p, OUT / "no_planta" / p.name)

# --- plantas: PlantDoc (campo) + iBeans ---
m = 0
for f in filas("Project-AgML/plant_doc_classification", 2600):
    img = (f.get("image") or {}).get("bytes")
    if img and random.random() < 0.14:
        guardar(img, OUT / "planta" / f"plantdoc_{m}.jpg"); m += 1
for f in filas("AI-Lab-Makerere/beans", 140):
    img = (f.get("image") or {}).get("bytes")
    if img:
        guardar(img, OUT / "planta" / f"beans_{m}.jpg"); m += 1
print(f"no_planta: {len(list((OUT / 'no_planta').iterdir()))} · planta: {len(list((OUT / 'planta').iterdir()))}")
