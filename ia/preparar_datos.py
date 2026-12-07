#!/usr/bin/env python3
"""
Descarga y organiza las imágenes públicas (y las fotos propias confirmadas) para entrenar
los modelos de diagnóstico de Lumetra.

Salida por cultivo:
  datos/<cultivo>/train/<clase>/*.jpg
  datos/<cultivo>/prueba/<clase>/*.jpg      (20 % reservado, nunca visto en entrenamiento)
  datos/<cultivo>/campo/<clase>/*.jpg       (prueba con fotos de campo, si hay)
  datos/<cultivo>/resumen.json

Cada fuente es opcional: si una descarga falla se registra y se sigue con las demás.
Uso: python3 preparar_datos.py [--solo cafe,maiz] [--max 600]
"""
import argparse, csv, hashlib, json, os, random, re, shutil, subprocess, sys, tempfile, time, urllib.error, urllib.request, zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
CACHE = RAIZ / "cache"
DATOS = RAIZ / "datos"
EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
random.seed(42)


def log(*a):
    print(*a, flush=True)


# ------------------------------------------------------------------ descargas
def descargar(url, destino, headers=None, intentos=4):
    """Descarga con reintentos: Mendeley responde a veces 502/503 por unos segundos."""
    for i in range(intentos):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Lumetra/1.0", **(headers or {})})
            with urllib.request.urlopen(req, timeout=300) as r, open(destino, "wb") as f:
                shutil.copyfileobj(r, f)
            return
        except urllib.error.HTTPError as e:
            if e.code < 500 or i == intentos - 1:
                raise
            log(f"   reintento {i + 1} ({e.code})")
            time.sleep(10 * (i + 1))


def leer_json(url, intentos=4):
    for i in range(intentos):
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "Lumetra/1.0"})
            return json.load(urllib.request.urlopen(req, timeout=120))
        except urllib.error.HTTPError as e:
            if e.code < 500 or i == intentos - 1:
                raise
            time.sleep(10 * (i + 1))


def lista_valida(x):
    return isinstance(x, list) and len(x) > 0 and isinstance(x[0], dict)


def extraer_zips(carpeta):
    for arch in list(Path(carpeta).rglob("*")):
        n = arch.name.lower()
        if n.endswith((".rar", ".7z", ".tar.gz", ".tgz", ".tar")):
            destino = arch.parent / re.sub(r"\.(rar|7z|tar\.gz|tgz|tar)$", "", arch.name, flags=re.I)
            destino.mkdir(exist_ok=True)
            herramienta = ["unar", "-q", "-f", "-o", str(destino), str(arch)] if shutil.which("unar") else \
                          ["7z", "x", "-y", f"-o{destino}", str(arch)]
            try:
                subprocess.run(herramienta, check=True)
                arch.unlink()
            except Exception as e:
                log("   no se pudo extraer", arch.name, e)
    hecho = True
    while hecho:
        hecho = False
        for z in list(Path(carpeta).rglob("*.zip")):
            try:
                with zipfile.ZipFile(z) as zf:
                    zf.extractall(z.parent / z.stem)
                z.unlink()
                hecho = True
            except zipfile.BadZipFile:
                log("   zip dañado:", z.name)
                z.unlink()


def fuente_git(f):
    """Clona solo las carpetas necesarias (sparse checkout) de un repositorio público."""
    nombre = re.sub(r"\W+", "_", f["url"].split("github.com/")[-1])
    dest = CACHE / nombre
    if not (dest / ".git").exists():
        subprocess.run(["git", "clone", "--filter=blob:none", "--no-checkout", "--depth", "1", f["url"], str(dest)], check=True)
        subprocess.run(["git", "-C", str(dest), "sparse-checkout", "init", "--no-cone"], check=True)
    # carpetas de PlantVillage de todos los cultivos que se usan (se amplía sola si se agrega uno)
    pv = ["/raw/color/" + c + "*" for c in ("Corn", "Tomato", "Potato", "Pepper", "Strawberry", "Orange", "Grape", "Soybean", "Squash")]
    subprocess.run(["git", "-C", str(dest), "sparse-checkout", "set", "--no-cone", *pv, "/train/", "/test/"], check=True)
    subprocess.run(["git", "-C", str(dest), "checkout"], check=True)
    base = dest / f["ruta"]
    patron = re.compile(f.get("filtro", "."), re.I)
    for d in sorted(base.iterdir()) if base.exists() else []:
        if d.is_dir() and patron.search(d.name):
            for img in d.rglob("*"):
                if img.suffix.lower() in EXT:
                    yield img, d.name


def fuente_gdrive(f):
    dest = CACHE / f"gdrive_{f['id']}"
    sin_imagenes(dest)
    if not dest.exists():
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "gdown"], check=True)
        dest.mkdir(parents=True)
        subprocess.run([sys.executable, "-m", "gdown", "--folder", f["id"], "-O", str(dest), "--remaining-ok"], check=True)
        extraer_zips(dest)
    yield from etiquetas_genericas(dest)


def sin_imagenes(dest):
    """Una caché que quedó vacía por una descarga fallida se borra para volver a bajarla."""
    if dest.exists() and not any(p.suffix.lower() in EXT for p in dest.rglob("*")):
        log("   caché vacía: se descarga de nuevo")
        shutil.rmtree(dest, ignore_errors=True)


def fuente_zip(f):
    """Archivos comprimidos públicos por URL directa (p. ej. los de TensorFlow Datasets)."""
    dest = CACHE / ("zip_" + re.sub(r"\W+", "_", f["nombre"])[:40])
    sin_imagenes(dest)
    if not dest.exists():  # se arma en una carpeta temporal: si falla no queda una caché vacía
        tmp = dest.with_name(dest.name + ".parcial")
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir(parents=True)
        for url in f["urls"]:
            out = tmp / url.rstrip("/").split("/")[-1]
            log("   ↓", out.name)
            descargar(url, out)
        extraer_zips(tmp)
        reducir_imagenes(tmp)
        tmp.rename(dest)
    yield from etiquetas_genericas(dest)


def fuente_parquet(f):
    """Datasets de Hugging Face en parquet (columna de imagen en bytes + etiqueta entera)."""
    dest = CACHE / ("pq_" + re.sub(r"\W+", "_", f["nombre"])[:40])
    sin_imagenes(dest)
    if not dest.exists():
        import pyarrow.parquet as pq
        final, dest = dest, dest.with_name(dest.name + ".parcial")
        shutil.rmtree(dest, ignore_errors=True)
        dest.mkdir(parents=True)
        nombres = f["etiquetas"]
        tope = f.get("max_por_clase", 10**9)
        n, cuenta = 0, {}
        for url in f["urls"]:
            if all(cuenta.get(e, 0) >= tope for e in nombres if e != "__fila"):
                break
            tmp = dest / "tmp.parquet"
            log("   ↓", url.split("/")[-1])
            descargar(url, tmp)
            pf = pq.ParquetFile(tmp)
            ci, ce = f.get("col_imagen", "image"), f.get("col_etiqueta", "labels")
            for lote in pf.iter_batches(batch_size=256, columns=[ci, ce]):  # por partes: no carga 500 MB en memoria
                for fila in lote.to_pylist():
                    fila_n = cuenta.setdefault("__fila", -1) + 1
                    cuenta["__fila"] = fila_n
                    if f.get("filas_pares") and fila_n % 2:
                        continue
                    img = fila.get(ci) or {}
                    b = img.get("bytes") if isinstance(img, dict) else img
                    lab = fila.get(ce)
                    if not b or lab is None:
                        continue
                    et = nombres[int(lab)]
                    if cuenta.get(et, 0) >= tope:
                        continue
                    cuenta[et] = cuenta.get(et, 0) + 1
                    carpeta = dest / et
                    carpeta.mkdir(exist_ok=True)
                    (carpeta / f"{n}.jpg").write_bytes(b)
                    n += 1
            tmp.unlink()
        cuenta.pop("__fila", None)
        log("   por clase:", cuenta)
        reducir_imagenes(dest)
        dest.rename(final)
        dest = final
    yield from etiquetas_genericas(dest)


def fuente_hf(f):
    """Dataset de Hugging Face por su nombre: el servidor de datasets da los parquet y los nombres de las clases."""
    ds = f["dataset"]
    info = leer_json(f"https://datasets-server.huggingface.co/info?dataset={ds}")
    cfg = info["dataset_info"].get(f.get("config", "default")) or next(iter(info["dataset_info"].values()))
    feats = cfg["features"]
    ce = f.get("col_etiqueta") or next(k for k, v in feats.items() if isinstance(v, dict) and v.get("_type") == "ClassLabel")
    ci = f.get("col_imagen") or next(k for k, v in feats.items() if isinstance(v, dict) and v.get("_type") == "Image")
    urls = [x["url"] for x in leer_json(f"https://datasets-server.huggingface.co/parquet?dataset={ds}")["parquet_files"]
            if x.get("config", "default") == f.get("config", x.get("config")) and (not f.get("splits") or x.get("split") in f["splits"])]
    g = dict(f, urls=urls, etiquetas=feats[ce]["names"], col_etiqueta=ce, col_imagen=ci, max_por_clase=f.get("max_por_clase", 900))
    yield from fuente_parquet(g)


def fuente_mendeley(f):
    dest = CACHE / f"mendeley_{f['id']}"
    sin_imagenes(dest)
    if dest.exists():
        yield from etiquetas_genericas(dest)
        return
    tmp = dest.with_name(dest.name + ".parcial")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    base = f"https://data.mendeley.com/public-api/datasets/{f['id']}"
    if "version" not in f:  # versión desconocida: usa la más reciente que tenga archivos o carpetas
        for v in range(6, 0, -1):
            try:
                if lista_valida(leer_json(f"{base}/files?folder_id=root&version={v}")) or lista_valida(leer_json(f"{base}/folders/{v}")):
                    f["version"] = v
                    break
            except Exception:
                continue
        log("   versión", f.get("version", 1))
    ver = f.get("version", 1)
    completo = False
    # 1) el zip completo del dataset («Download All»): trae todas las carpetas de una vez
    try:
        out = tmp / "todo.zip"
        log("   ↓ zip completo")
        descargar(f"https://data.mendeley.com/public-api/zip/{f['id']}/download/{ver}", out)
        if zipfile.is_zipfile(out):
            completo = True
        else:
            out.unlink()
    except Exception as e:
        log("   (sin zip completo)", e)
    # 2) si no, archivo por archivo, carpeta por carpeta
    if not completo:
        def listar(url, carpeta):
            items = leer_json(url)
            for it in (items if lista_valida(items) else []):
                cd = it.get("content_details") or {}
                link = cd.get("download_url") or it.get("download_url")
                nombre_arch = it.get("filename", it.get("id", "archivo"))
                if re.search(r"voc|coco|segment|mask", nombre_arch, re.I):
                    continue  # anotaciones de segmentación: no se necesitan para clasificar
                if link:
                    log("   ↓", nombre_arch)
                    descargar(link, carpeta / nombre_arch)
        try:
            listar(f"{base}/files?folder_id=root&version={ver}", tmp)
            carpetas = leer_json(f"{base}/folders/{ver}")
            for fo in (carpetas if lista_valida(carpetas) else []):
                sub = tmp / fo.get("name", fo["id"])
                sub.mkdir(exist_ok=True)
                listar(f"{base}/files?folder_id={fo['id']}&version={ver}", sub)
            completo = True
        except Exception as e:
            log("   ⚠️ descarga incompleta (se reintenta en la próxima corrida):", e)
    extraer_zips(tmp)
    reducir_imagenes(tmp)
    if completo:
        tmp.rename(dest)
        yield from etiquetas_genericas(dest)
    else:
        yield from etiquetas_genericas(tmp)


def reducir_imagenes(carpeta, lado=512):
    """Reduce las fotos grandes a 512 px de lado mayor (Create ML usa 299 px) para ahorrar disco y caché."""
    try:
        from PIL import Image
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "pillow"], check=False)
        from PIL import Image
    n = 0
    for p in Path(carpeta).rglob("*"):
        if p.suffix.lower() in EXT:
            try:
                with Image.open(p) as im:
                    # TensorFlow solo decodifica JPEG, PNG, GIF y BMP: lo demás (WEBP, TIFF, MPO…) se pasa a JPEG
                    if max(im.size) > lado or im.format not in ("JPEG", "PNG", "GIF", "BMP") or p.suffix.lower() == ".webp":
                        im = im.convert("RGB")
                        im.thumbnail((lado, lado))
                        im.save(p.with_suffix(".jpg"), "JPEG", quality=90)
                        if p.suffix.lower() != ".jpg":
                            p.unlink()
                        n += 1
            except Exception:
                p.unlink(missing_ok=True)  # archivo dañado o que no es imagen: rompería el entrenamiento
    log(f"   {n} imágenes reducidas a {lado} px")


def etiquetas_genericas(carpeta):
    """Asigna etiqueta original a cada imagen: primero por tablas (CSV/XLSX) con nombre de archivo,
    si no, por el nombre de la carpeta que la contiene."""
    carpeta = Path(carpeta)
    imgs = {p.stem.lower(): p for p in carpeta.rglob("*") if p.suffix.lower() in EXT}
    usados = set()
    tablas = list(carpeta.rglob("*.csv")) + list(carpeta.rglob("*.xlsx"))
    for t in tablas:
        try:
            filas = leer_tabla(t)
        except Exception as e:
            log("   tabla ilegible", t.name, e)
            continue
        for fila in filas:
            llaves = {k.lower().strip(): (str(v).strip() if v is not None else "") for k, v in fila.items() if k}
            nombre = next((v for k, v in llaves.items() if k in ("id", "image", "file", "filename", "image_id", "photo", "external id")), "")
            stem = Path(nombre).stem.lower()
            if stem not in imgs:
                continue
            if "predominant_stress" in llaves:
                etiqueta = f"predominant_stress={llaves['predominant_stress']}"
            else:
                etiqueta = ""
                for clave_pref in ("multiclass", "class", "clase", "stress", "label"):
                    etiqueta = next((v for k, v in llaves.items() if clave_pref in k and "binary" not in k), "")
                    if etiqueta:
                        break
            if etiqueta:
                usados.add(stem)
                yield imgs[stem], etiqueta
    for stem, p in imgs.items():
        if stem not in usados:
            yield p, p.parent.name


def leer_tabla(t):
    if t.suffix == ".csv":
        with open(t, newline="", encoding="utf-8-sig", errors="ignore") as fh:
            return list(csv.DictReader(fh))
    import openpyxl  # noqa
    wb = openpyxl.load_workbook(t, read_only=True)
    ws = wb.active
    filas = list(ws.iter_rows(values_only=True))
    cab = [str(c) for c in filas[0]]
    return [dict(zip(cab, f)) for f in filas[1:]]


def fuente_propias(f, cultivo):
    """Fotos confirmadas en campo desde Supabase (requiere SUPABASE_URL y SUPABASE_SERVICE_KEY)."""
    url, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        log("   (sin credenciales de Supabase: se omiten fotos propias)")
        return
    h = {"apikey": key, "Authorization": f"Bearer {key}"}
    q = f"{url}/rest/v1/records?select=user_id,data&kind=eq.crop&removed=eq.false&data->>diagnosisConfirmed=eq.true"
    filas = json.load(urllib.request.urlopen(urllib.request.Request(q, headers=h), timeout=120))
    dest = CACHE / "propias"
    dest.mkdir(parents=True, exist_ok=True)
    for fila in filas:
        d = fila["data"]
        if CLAVE(d.get("crop", "")) != cultivo or not d.get("photoFile"):
            continue
        etiqueta = "sana" if d.get("problemType") == "Ninguno" else (d.get("problemName") or "")
        out = dest / d["photoFile"]
        if not out.exists():
            try:
                descargar(f"{url}/storage/v1/object/authenticated/archivos/{fila['user_id']}/{d['photoFile']}", out, h)
            except Exception as e:
                log("   foto no descargada", d["photoFile"], e)
                continue
        yield out, etiqueta


def CLAVE(nombre):
    import unicodedata
    s = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)


# ------------------------------------------------------------------ armado de conjuntos
def clase_auto(etiqueta):
    """Clase a partir de la etiqueta original del dataset (reglas «auto»): minúsculas, sin tildes, con _."""
    import unicodedata
    e = unicodedata.normalize("NFD", etiqueta.lower()).encode("ascii", "ignore").decode()
    e = re.sub(r"^(leaf|fruit|plant)[ _-]+|[ _-]+(leaf|leaves|disease)$", "", e.strip())
    if re.search(r"(?<!un)health|sana|sano|normal|fresh", e):
        return "sana"
    return re.sub(r"[^a-z0-9]+", "_", e).strip("_")[:40] or None


def clase_de(etiqueta, reglas):
    if reglas == "auto":
        return clase_auto(etiqueta)
    formas = [etiqueta.lower().strip(), etiqueta.lower().replace("_", " ").strip()]
    for clase, patron in reglas:
        if any(re.search(patron, e, re.I) for e in formas):
            return clase
    return None


def huella(p):
    h = hashlib.md5()
    with open(p, "rb") as fh:
        h.update(fh.read(1 << 16))
    return h.hexdigest()


def preparar(c, maximo):
    clave = c["clave"]
    log(f"\n=== {c['nombre']} ({clave}) ===")
    salida = DATOS / clave
    shutil.rmtree(salida, ignore_errors=True)
    por_uso = {"train": {}, "campo": {}}
    vistos = set()
    fuentes_ok = []
    # clase «no_planta» en todos los cultivos: texturas, suelo, grava, telas… (DTD, filas pares; la prueba usa las impares)
    # así el modelo puede decir «esto no es una hoja» en vez de forzar una enfermedad
    NO_PLANTA = {"tipo": "hf", "dataset": "cansa/Describable-Textures-Dataset-DTD", "nombre": "Fotos que no son plantas (DTD, texturas)",
                 "uso": "train", "filas_pares": True, "max_por_clase": 14, "clase_fija": "no_planta", "excluir": ["veined", "leafy"]}
    for f in c["fuentes"] + ([NO_PLANTA] if c.get("no_planta", True) else []):
        log(" fuente:", f["nombre"])
        try:
            if f["tipo"] == "git":
                gen = fuente_git(f)
            elif f["tipo"] == "gdrive_carpeta":
                gen = fuente_gdrive(f)
            elif f["tipo"] == "mendeley":
                gen = fuente_mendeley(f)
            elif f["tipo"] == "zip":
                gen = fuente_zip(f)
            elif f["tipo"] == "parquet":
                gen = fuente_parquet(f)
            elif f["tipo"] == "hf":
                gen = fuente_hf(f)
            elif f["tipo"] == "propias":
                gen = fuente_propias(f, clave)
            else:
                continue
            n = 0
            for img, etiqueta in gen:
                if any(x in str(etiqueta).lower() for x in f.get("excluir", [])):
                    continue
                cl = f.get("clase_fija") or clase_de(etiqueta, c["reglas"])
                if not cl:
                    continue
                hh = huella(img)
                if hh in vistos:  # evita duplicados entre fuentes (y fuga entre entrenamiento y prueba)
                    continue
                vistos.add(hh)
                prioridad = 0 if (f["tipo"] == "propias" or f.get("campo_real")) else 1
                por_uso[f["uso"]].setdefault(cl, []).append((prioridad, random.random(), img))
                n += 1
            log(f"   {n} imágenes útiles")
            if n:
                fuentes_ok.append(f["nombre"])
        except Exception as e:
            log("   ⚠️ fuente no disponible:", e)

    clases = {k: v for k, v in por_uso["train"].items() if len(v) >= 15}
    if len(clases) < 2:
        log("   ✗ datos insuficientes (se necesitan ≥ 2 clases con ≥ 15 imágenes)")
        return None
    resumen = {"cultivo": c["nombre"], "clave": clave, "fuentes": fuentes_ok, "clases": {}}
    for cl, lst in clases.items():
        # primero fotos de campo reales (propias, PlantDoc, smartphone), luego imágenes de laboratorio
        imgs = [(pr, p) for pr, _, p in sorted(lst)][: int(maximo / 0.8)]
        random.shuffle(imgs)
        corte = max(3, int(len(imgs) * 0.2))
        for parte, lista in (("prueba", imgs[:corte]), ("train", imgs[corte:])):
            d = salida / parte / cl
            d.mkdir(parents=True, exist_ok=True)
            for i, (pr, p) in enumerate(lista):
                shutil.copy(p, d / f"{i:05d}{p.suffix.lower()}")
                # las fotos de campo pesan el triple al entrenar (el aumento de datos las hace distintas en cada época);
                # se copian DESPUÉS de separar la prueba, así que no hay fuga entre entrenamiento y prueba
                if parte == "train" and pr == 0:
                    for r in ("a", "b"):
                        shutil.copy(p, d / f"{i:05d}{r}{p.suffix.lower()}")
        resumen["clases"][cl] = {"train": len(imgs) - corte, "prueba": corte}
    for cl, imgs in por_uso["campo"].items():
        if cl in clases:
            d = salida / "campo" / cl
            d.mkdir(parents=True, exist_ok=True)
            for i, (_, _, p) in enumerate(sorted(imgs)[:300]):
                shutil.copy(p, d / f"{i:05d}{p.suffix.lower()}")
            resumen["clases"][cl]["campo"] = min(len(imgs), 300)
    reducir_imagenes(salida)  # deja solo imágenes que TensorFlow puede leer (convierte WEBP/TIFF, borra dañadas)
    (salida / "resumen.json").write_text(json.dumps(resumen, ensure_ascii=False, indent=1))
    log("   ✓", json.dumps(resumen["clases"], ensure_ascii=False))
    return resumen


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--solo", default="")
    ap.add_argument("--max", type=int, default=0)
    a = ap.parse_args()
    cfg = json.loads((RAIZ / "fuentes.json").read_text())
    maximo = a.max or cfg.get("por_clase_max", 600)
    solo = {s.strip() for s in a.solo.split(",") if s.strip()}
    CACHE.mkdir(exist_ok=True)
    DATOS.mkdir(exist_ok=True)
    listos = []
    for c in cfg["cultivos"]:
        if solo and c["clave"] not in solo:
            continue
        if preparar(c, maximo):
            listos.append(c["clave"])
    (DATOS / "listos.txt").write_text("\n".join(listos))
    log("\nCultivos con datos suficientes:", ", ".join(listos) or "ninguno")


if __name__ == "__main__":
    main()
