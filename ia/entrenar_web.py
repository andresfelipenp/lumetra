#!/usr/bin/env python3
"""
Entrena el modelo de diagnóstico de un cultivo para la app web (y la app híbrida) de Lumetra.

Transferencia de aprendizaje con MobileNetV2 (ImageNet): primero solo la capa final, después se
afinan las últimas capas. La exactitud se mide con imágenes que el modelo nunca vio (prueba/) y,
si hay, con fotos tomadas en campo (campo/), que es la cifra que importa en la práctica.

Exporta a TF.js (modelo de grafo, pesos cuantizados a 8 bits, ~3,5 MB) en web/modelos/<clave>/.

Uso: python3 entrenar_web.py <clave> <carpeta_datos> <salida> "<Nombre del cultivo>" [--epocas 8 --afinar 4]
La carpeta de datos tiene train/<clase>/, prueba/<clase>/ y opcionalmente campo/<clase>/ (la arma preparar_datos.py).
"""
import argparse, json, os, shutil, subprocess, sys, tempfile, time
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
import numpy as np
import tensorflow as tf

TAM = 224
LOTE = 32
EXT = (".jpg", ".jpeg", ".png", ".bmp", ".webp")


def listar(d):
    d = Path(d)
    if not d.exists():
        return [], []
    rutas, etiquetas = [], []
    for c in sorted(p.name for p in d.iterdir() if p.is_dir()):
        for f in sorted((d / c).iterdir()):
            if f.suffix.lower() in EXT:
                rutas.append(str(f)); etiquetas.append(c)
    return rutas, etiquetas


def cargar(ruta):
    img = tf.io.decode_image(tf.io.read_file(ruta), channels=3, expand_animations=False)
    img = tf.image.resize(img, (TAM, TAM))
    return tf.cast(img, tf.float32)


AUMENTO = tf.keras.Sequential([
    tf.keras.layers.RandomFlip("horizontal_and_vertical"),
    tf.keras.layers.RandomRotation(0.15),
    tf.keras.layers.RandomZoom((-0.35, 0.15)),
    tf.keras.layers.RandomContrast(0.2),
    tf.keras.layers.RandomBrightness(0.15, value_range=(0, 255)),
    tf.keras.layers.RandomTranslation(0.1, 0.1),
])


def color(x):
    """Variación de tono y saturación: luz de campo, sombras y cámaras distintas."""
    x = tf.image.random_hue(x / 255.0, 0.04)
    x = tf.image.random_saturation(x, 0.75, 1.3)
    return tf.clip_by_value(x, 0, 1) * 255.0


def conjunto(rutas, ids, entrenar=False):
    ds = tf.data.Dataset.from_tensor_slices((rutas, ids))
    if entrenar:
        ds = ds.shuffle(len(rutas), seed=42, reshuffle_each_iteration=True)
    ds = ds.map(lambda r, y: (cargar(r), y), num_parallel_calls=tf.data.AUTOTUNE)
    if entrenar:
        ds = ds.map(lambda x, y: (color(tf.clip_by_value(AUMENTO(x, training=True), 0, 255)), y), num_parallel_calls=tf.data.AUTOTUNE)
    return ds.batch(LOTE).prefetch(tf.data.AUTOTUNE)


def paridad(modelo, salida, rutas, etiquetas, clases, maximo=240):
    """Compara Keras contra el modelo TF.js convertido en las mismas imágenes de prueba (muestra estratificada)."""
    idx = {c: i for i, c in enumerate(clases)}
    pares = [(r, idx[e]) for r, e in zip(rutas, etiquetas) if e in idx]
    rng = np.random.default_rng(7); rng.shuffle(pares); pares = pares[:maximo]
    if not pares:
        return {"n": 0, "coincidencia": 0.0}
    r, y = zip(*pares)
    imgs = np.stack([cargar(x).numpy() for x in r]).round().clip(0, 255).astype(np.uint8)
    pk = modelo.predict(imgs.astype(np.float32), verbose=0)
    tmpd = Path(tempfile.mkdtemp()); (tmpd / "x.bin").write_bytes(imgs.tobytes())
    subprocess.run(["node", str(Path(__file__).parent / "paridad.mjs"), str(salida), str(tmpd / "x.bin"), str(len(r)), str(TAM), str(tmpd / "p.json")], check=True)
    pj = np.array(json.loads((tmpd / "p.json").read_text()))
    y = np.array(y); planta = y != idx["no_planta"] if "no_planta" in idx else np.ones(len(y), bool)
    return {"n": int(len(y)), "coincidencia": round(float((pk.argmax(1) == pj.argmax(1)).mean()), 4),
            "exactitud_keras": round(float((pk.argmax(1) == y)[planta].mean()), 4),
            "exactitud_tfjs": round(float((pj.argmax(1) == y)[planta].mean()), 4),
            "no_planta_tfjs": round(float((pj.argmax(1) == idx.get("no_planta", -1)).mean()), 4)}


def evaluar(modelo, rutas, etiquetas, clases):
    if not rutas:
        return None
    idx = {c: i for i, c in enumerate(clases)}
    pares = [(r, idx[e]) for r, e in zip(rutas, etiquetas) if e in idx]
    if not pares:
        return None
    r, y = zip(*pares)
    p = modelo.predict(conjunto(list(r), list(y)), verbose=0)
    pred, y = p.argmax(1), np.array(y)
    n = len(clases)
    conf = np.zeros((n, n), int)
    for a, b in zip(y, pred):
        conf[a, b] += 1
    por_clase = {}
    for i, c in enumerate(clases):
        tp, real, dicho = conf[i, i], conf[i].sum(), conf[:, i].sum()
        if real:
            por_clase[c] = {"n": int(real), "sensibilidad": round(float(tp / real), 4),
                            "precision": round(float(tp / dicho), 4) if dicho else None}
    top2 = np.mean([yy in np.argsort(-pp)[:2] for yy, pp in zip(y, p)])
    # umbral «no seguro»: la confianza mínima con la que las respuestas aciertan ≥ 90 % (lo demás se marca no seguro)
    conf_max, ok = p.max(1), (pred == y)
    umbral, cobertura = 0.99, 0.0
    for t in np.arange(0.30, 0.995, 0.01):
        sel = conf_max >= t
        if sel.sum() >= max(5, 0.05 * len(y)) and ok[sel].mean() >= 0.90:
            umbral, cobertura = float(t), float(sel.mean())
            break
    # calibración (ECE, 10 tramos): diferencia media entre la confianza que da el modelo y su acierto real
    ece = 0.0
    for lo in np.arange(0, 1, 0.1):
        sel = (conf_max > lo) & (conf_max <= lo + 0.1)
        if sel.any():
            ece += sel.mean() * abs(ok[sel].mean() - conf_max[sel].mean())
    # la exactitud que se reporta es solo sobre hojas y frutos: la clase «no_planta» (texturas) es fácil e inflaría la cifra
    planta = y != idx["no_planta"] if "no_planta" in idx else np.ones(len(y), bool)
    return {"n": int(planta.sum()), "exactitud": round(float(ok[planta].mean()), 4) if planta.any() else 0.0, "top2": round(float(top2), 4),
            "por_clase": por_clase, "confusion": conf.tolist(), "umbral": round(umbral, 2), "cobertura": round(cobertura, 4), "ece": round(float(ece), 4)}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("clave"); a.add_argument("datos"); a.add_argument("salida"); a.add_argument("nombre")
    a.add_argument("--epocas", type=int, default=8); a.add_argument("--afinar", type=int, default=10)
    a.add_argument("--sin-pesos", action="store_true", help="solo para pruebas sin internet")
    o = a.parse_args()
    t0 = time.time()
    datos, salida = Path(o.datos), Path(o.salida)
    rt, et = listar(datos / "train")
    clases = sorted(set(et))
    if len(clases) < 2:
        sys.exit(f"{o.clave}: se necesitan al menos 2 clases con imágenes (hay {clases})")
    idx = {c: i for i, c in enumerate(clases)}
    y = np.array([idx[e] for e in et])
    # 10 % de train para detener a tiempo (estratificado)
    rng = np.random.default_rng(42)
    val = np.zeros(len(y), bool)
    for i in range(len(clases)):
        k = np.where(y == i)[0]
        rng.shuffle(k)
        val[k[:max(1, len(k) // 10)]] = True
    rt = np.array(rt)
    tr_ds = conjunto(list(rt[~val]), list(y[~val]), entrenar=True)
    va_ds = conjunto(list(rt[val]), list(y[val]))
    cuenta = np.bincount(y[~val], minlength=len(clases))
    pesos = {i: float(len(y[~val]) / (len(clases) * max(1, c))) for i, c in enumerate(cuenta)}
    print(f"{o.nombre}: {len(clases)} clases, {int((~val).sum())} de entrenamiento, {int(val.sum())} de validación", flush=True)

    entrada = tf.keras.Input((TAM, TAM, 3), name="imagen")  # píxeles RGB 0–255
    x = tf.keras.layers.Rescaling(1 / 127.5, offset=-1)(entrada)
    base = tf.keras.applications.MobileNetV2(input_shape=(TAM, TAM, 3), include_top=False,
                                             weights=None if o.sin_pesos else "imagenet")
    base.trainable = False
    x = base(x, training=False)
    x = tf.keras.layers.GlobalAveragePooling2D()(x)
    x = tf.keras.layers.Dropout(0.25)(x)
    salida_capa = tf.keras.layers.Dense(len(clases), activation="softmax", name="probabilidades")(x)
    modelo = tf.keras.Model(entrada, salida_capa)
    alto = [tf.keras.callbacks.EarlyStopping(monitor="val_accuracy", patience=3, restore_best_weights=True)]
    modelo.compile(tf.keras.optimizers.Adam(1e-3), "sparse_categorical_crossentropy", ["accuracy"])  # pérdida estándar; la calibración se mide con ECE
    modelo.fit(tr_ds, validation_data=va_ds, epochs=o.epocas, class_weight=pesos, callbacks=alto, verbose=2)
    if o.afinar > 0:
        base.trainable = True
        for capa in base.layers[:-60]:
            capa.trainable = False
        for capa in base.layers:
            if isinstance(capa, tf.keras.layers.BatchNormalization):
                capa.trainable = False
        modelo.compile(tf.keras.optimizers.Adam(3e-5), "sparse_categorical_crossentropy", ["accuracy"])
        modelo.fit(tr_ds, validation_data=va_ds, epochs=o.afinar, class_weight=pesos, callbacks=alto, verbose=2)

    metricas = {"clave": o.clave, "cultivo": o.nombre, "clases": clases, "tam": TAM,
                "entrenamiento": {c: int(n) for c, n in zip(clases, np.bincount(y, minlength=len(clases)))},
                "prueba": evaluar(modelo, *listar(datos / "prueba"), clases),
                "prueba_campo": evaluar(modelo, *listar(datos / "campo"), clases),
                "modelo": "MobileNetV2 (ImageNet) + capa propia, TF.js 8 bits",
                "fecha": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                "minutos": round((time.time() - t0) / 60, 1)}
    resumen = datos / "resumen.json"
    if resumen.exists():
        metricas["fuentes"] = json.loads(resumen.read_text()).get("fuentes", [])

    # exportar: SavedModel con firma fija → TF.js (grafo, 8 bits)
    tmp = Path(tempfile.mkdtemp())
    firma = tf.function(lambda x: {"probabilidades": modelo(x, training=False)},
                        input_signature=[tf.TensorSpec([None, TAM, TAM, 3], tf.float32, name="imagen")])
    tf.saved_model.save(modelo, str(tmp / "sm"), signatures={"serving_default": firma})
    if salida.exists():
        shutil.rmtree(salida)
    salida.mkdir(parents=True)
    subprocess.run(["tensorflowjs_converter", "--input_format=tf_saved_model", "--output_format=tfjs_graph_model",
                    "--signature_name=serving_default", "--quantize_uint8=*", str(tmp / "sm"), str(salida)], check=True)
    # PARIDAD: el modelo convertido (el que corre en la app) se evalúa sobre la prueba; si no coincide con Keras,
    # se prueba sin cuantizar a 8 bits (float16). La exactitud publicada es la de TF.js.
    for cuant in ("--quantize_uint8=*", "--quantize_float16=*"):
        if cuant != "--quantize_uint8=*":
            shutil.rmtree(salida); salida.mkdir(parents=True)
            subprocess.run(["tensorflowjs_converter", "--input_format=tf_saved_model", "--output_format=tfjs_graph_model",
                            "--signature_name=serving_default", cuant, str(tmp / "sm"), str(salida)], check=True)
        par = paridad(modelo, salida, *listar(datos / "prueba"), clases)
        print(f"   paridad Keras↔TF.js ({cuant}): {par}", flush=True)
        if par["coincidencia"] >= 0.97:
            break
    metricas["paridad_tfjs"] = par
    metricas["modelo"] = "MobileNetV2 (ImageNet) + capa propia, TF.js " + ("8 bits" if "uint8" in cuant else "16 bits")
    (salida / "metricas.json").write_text(json.dumps(metricas, ensure_ascii=False, indent=1))
    p, c = metricas["prueba"], metricas["prueba_campo"]
    print(f"✓ {o.nombre}: exactitud en prueba {p and round(p['exactitud'] * 100, 1)} % · en campo {c and round(c['exactitud'] * 100, 1)} %"
          f" · {sum(f.stat().st_size for f in salida.iterdir()) / 1e6:.1f} MB · {metricas['minutos']} min", flush=True)


if __name__ == "__main__":
    main()
