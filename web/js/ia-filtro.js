// Filtro previo de la IA de enfermedades: decide si la foto puede ser de una hoja o fruto ANTES de diagnosticar.
// Un clasificador de enfermedades siempre elige una de sus clases (no sabe decir «esto no es una planta»),
// así que una foto de grava o de noche no debe llegar al modelo. Se mide sobre el mismo recorte central que usa el modelo.
//   brillo:  luminancia media (0–1). De noche o a contraluz no hay color confiable.
//   nitidez: varianza del laplaciano (0–255²) en gris. Una foto movida o desenfocada no muestra lesiones.
//   verde:   fracción de píxeles de vegetación (tono 55–175°, saturación ≥ 0,16, valor ≥ 0,14) y exceso de verde ExG > 0.
//   color:   fracción de píxeles con color propio (saturación ≥ 0,35): frutos rojos, amarillos o pardos (cacao, tomate, fresa…).
//   gris:    fracción de píxeles casi sin color (saturación < 0,12): suelo, grava, cemento, cielo nublado.

/** Cultivos cuyo modelo también se entrenó con frutos o mazorcas (pueden tener poco verde). */
export const CON_FRUTO = new Set(['papaya', 'guayaba', 'cacao', 'tomate', 'fresa', 'mango', 'citricos', 'pimenton', 'cafe']);

export const UMBRALES = { brilloMin: 0.16, nitidezMin: 18, verdeMin: 0.22, verdeFruto: 0.08, colorFruto: 0.3, grisMax: 0.62 };

/** Medidas de la imagen (ImageBitmap, canvas o imagen) sobre el recorte central cuadrado reducido a 128 px. */
export function medir(img) {
  const S = 128, w = img.width, h = img.height, s = Math.min(w, h);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, S, S);
  return medirDatos(g.getImageData(0, 0, S, S).data, S);
}

/** Igual que medir() pero con los píxeles RGBA ya leídos (sirve para pruebas). */
export function medirDatos(px, S) {
  const N = S * S, gris = new Float32Array(N);
  let lum = 0, verde = 0, color = 0, sinColor = 0;
  for (let k = 0; k < N; k++) {
    const r = px[k * 4] / 255, gg = px[k * 4 + 1] / 255, b = px[k * 4 + 2] / 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), v = mx, sat = mx ? (mx - mn) / mx : 0;
    const L = 0.299 * r + 0.587 * gg + 0.114 * b; lum += L; gris[k] = L * 255;
    let hue = 0; if (mx > mn) { const d = mx - mn; hue = mx === r ? 60 * (((gg - b) / d) % 6) : mx === gg ? 60 * ((b - r) / d + 2) : 60 * ((r - gg) / d + 4); if (hue < 0) hue += 360; }
    const exg = 2 * gg - r - b;
    if (hue >= 55 && hue <= 175 && sat >= 0.16 && v >= 0.14 && exg > 0) verde++;
    if (sat >= 0.35 && v >= 0.18) color++;
    if (sat < 0.12) sinColor++;
  }
  let sum = 0, sq = 0, n = 0; // laplaciano 4-vecinos
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) { const k = y * S + x, l = 4 * gris[k] - gris[k - 1] - gris[k + 1] - gris[k - S] - gris[k + S]; sum += l; sq += l * l; n++; }
  const mean = sum / n;
  return { brillo: lum / N, nitidez: sq / n - mean * mean, verde: verde / N, color: color / N, gris: sinColor / N };
}

/** ¿Se puede diagnosticar? Devuelve { ok, motivo, m } con un motivo claro para mostrar al usuario. */
export function evaluar(m, clave) {
  const U = UMBRALES, fruto = CON_FRUTO.has(clave);
  if (m.brillo < U.brilloMin) return { ok: false, motivo: 'La foto está muy oscura. Tómala de día o con buena luz, sin contraluz.', m };
  if (m.nitidez < U.nitidezMin) return { ok: false, motivo: 'La foto está movida o desenfocada. Acércate, toca la pantalla para enfocar y no muevas el teléfono.', m };
  const planta = m.verde >= U.verdeMin || (fruto && m.verde >= U.verdeFruto && m.color >= U.colorFruto);
  if (!planta || m.gris > U.grisMax) return { ok: false, motivo: 'No se detecta una hoja ni un fruto en el centro de la foto. Toma una sola hoja de cerca, llenando el cuadro.', m };
  return { ok: true, motivo: '', m };
}
