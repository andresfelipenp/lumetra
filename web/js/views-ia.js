// Diagnóstico de enfermedades con IA (TF.js), en el navegador y sin señal: foto con la cámara → 3 diagnósticos
// más probables con su porcentaje, la exactitud real del modelo y una recomendación de manejo.
// Los modelos se entrenan en GitHub (ia/entrenar_web.py) con fotos públicas y con tus fotos confirmadas en campo.
import { esc, fmt, fmt0, toast, list, get, save, defaults, getGPS, kv } from './core.js';
import { kpi, empty, on } from './ui.js';
import { uploadFile } from './cloud.js';
import { fileToJpeg, lotAt, cameraButtons } from './views-agro.js';

// Recomendaciones generales de manejo (orientativas; productos con registro ICA y dosis de la etiqueta).
export const DIAG = {
  cafe: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Sigue monitoreando cada 15 días, sobre todo en lluvias.'],
    roya: ['Roya (Hemileia vastatrix)', 'Enfermedad', 'Mide la incidencia en 60 árboles por lote (Cenicafé). Si supera 5–10 % en cosecha principal, aplica fungicida (cúprico preventivo; triazol o estrobilurina curativo) y prioriza renovar con variedad resistente (Castillo, Cenicafé 1).'],
    minador: ['Minador de la hoja (Leucoptera coffeella)', 'Plaga', 'Cuenta minas vivas. Favorece enemigos naturales y evita insecticidas de amplio espectro; aplica solo si el daño supera el umbral en época seca.'],
    phoma: ['Phoma / mancha de hoja', 'Enfermedad', 'Común en zonas altas, frías y con viento. Usa barreras rompevientos, nutrición equilibrada y fungicida preventivo en brotes nuevos si es recurrente.'],
    mancha_de_hierro: ['Mancha de hierro (Cercospora coffeicola)', 'Enfermedad', 'Se asocia a estrés por exceso de sol y nutrición deficiente (N, K). Corrige fertilización según análisis de suelo y regula el sombrío.'],
    ojo_de_gallo: ['Ojo de gallo (Mycena citricolor)', 'Enfermedad', 'Favorecido por sombra densa y humedad. Regula sombrío, mejora la aireación con podas y retira hojas afectadas.'],
    arana_roja: ['Ácaro rojo (Oligonychus yothersi)', 'Plaga', 'Aumenta en verano. Revisa el envés; usa acaricida específico solo en focos y evita piretroides que eliminan sus depredadores.'],
  },
  maiz: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Monitorea cogollero y enfermedades foliares cada semana hasta la floración.'],
    roya_comun: ['Roya común (Puccinia sorghi)', 'Enfermedad', 'Usa híbridos tolerantes. Aplica fungicida (triazol + estrobilurina) solo si aparece antes de la floración y en hojas de la mazorca hacia arriba.'],
    tizon_foliar: ['Tizón foliar (Exserohilum turcicum)', 'Enfermedad', 'Rota con leguminosa y maneja residuos. Fungicida si las lesiones avanzan a la hoja de la mazorca antes del llenado.'],
    mancha_gris: ['Mancha gris (Cercospora zeae-maydis)', 'Enfermedad', 'Se favorece con siembra continua de maíz y residuos en superficie. Rota cultivos y usa híbridos tolerantes.'],
  },
  tomate: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Monitorea dos veces por semana en lluvias.'],
    tizon_temprano: ['Tizón temprano (Alternaria)', 'Enfermedad', 'Retira hojas bajas afectadas, evita mojar el follaje y aplica fungicida protector (clorotalonil o mancozeb) con rotación de grupo.'],
    tizon_tardio: ['Tizón tardío / gota (Phytophthora infestans)', 'Enfermedad', 'Avanza muy rápido con humedad. Aplica de inmediato fungicida sistémico + protector y elimina plantas muy afectadas.'],
    mancha_bacteriana: ['Mancha bacteriana (Xanthomonas)', 'Enfermedad', 'Usa semilla sana, evita trabajar el cultivo mojado y aplica productos cúpricos preventivos.'],
    septoria: ['Septoriosis (Septoria lycopersici)', 'Enfermedad', 'Elimina hojas bajas, mejora la ventilación y aplica fungicida protector.'],
    moho_foliar: ['Moho de la hoja (Passalora fulva)', 'Enfermedad', 'Típico de invernadero húmedo: ventila, baja la humedad relativa y usa fungicida si persiste.'],
    acaro: ['Ácaros (araña roja)', 'Plaga', 'Revisa el envés; acaricida específico en focos y manejo de malezas hospederas.'],
    virus_mosaico: ['Virus del mosaico', 'Enfermedad', 'No tiene cura: arranca plantas afectadas, desinfecta herramientas y lávate las manos entre plantas.'],
    virus_hoja_amarilla: ['Virus del enrollamiento amarillo (TYLCV)', 'Enfermedad', 'Lo transmite la mosca blanca: controla el vector, usa mallas y elimina plantas enfermas.'],
    mancha_diana: ['Mancha diana (Corynespora)', 'Enfermedad', 'Mejora la aireación y aplica fungicida protector rotando grupos.'],
  },
  papa: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Monitorea gota en épocas lluviosas cada 3–4 días.'],
    tizon_temprano: ['Tizón temprano (Alternaria solani)', 'Enfermedad', 'Fertilización equilibrada y fungicida protector cuando aparezcan las primeras lesiones.'],
    gota_tizon_tardio: ['Gota (Phytophthora infestans)', 'Enfermedad', 'Urgente: fungicida sistémico + protector y repetir según lluvia. Destruye residuos y tubérculos enfermos.'],
  },
  pimenton: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Monitorea trips y ácaros en floración.'],
    mancha_foliar: ['Mancha bacteriana (Xanthomonas)', 'Enfermedad', 'Semilla y plántulas sanas, evita el riego por aspersión y aplica cúpricos preventivos.'],
  },
};
const CROP_NAME = { cafe: 'Café', maiz: 'Maíz', tomate: 'Tomate', papa: 'Papa', pimenton: 'Pimentón', cacao: 'Cacao', platano: 'Plátano', arroz: 'Arroz', mango: 'Mango' };
export const diagInfo = (clave, clase) => DIAG[clave]?.[clase] || [clase.replace(/_/g, ' '), 'Enfermedad', 'Confirma con un agrónomo.'];

let tfReady = null;
function loadTF() {
  if (window.tf) return Promise.resolve(window.tf);
  if (!tfReady) tfReady = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'lib/tfjs/tf.min.js'; s.onload = () => res(window.tf); s.onerror = () => { tfReady = null; rej(new Error('No se pudo cargar el motor de IA.')); }; document.head.appendChild(s); });
  return tfReady;
}
let catalog = null;
export async function models() {
  if (catalog) return catalog;
  try { const r = await fetch('modelos/modelos.json', { cache: 'no-cache' }); catalog = r.ok ? await r.json() : []; kv.set('iaCatalog', catalog); }
  catch { catalog = kv.get('iaCatalog', []); }
  return catalog;
}
const loaded = new Map();
async function getModel(clave) {
  if (loaded.has(clave)) return loaded.get(clave);
  const tf = await loadTF(); await tf.ready();
  const m = await tf.loadGraphModel(`modelos/${clave}/model.json`); loaded.set(clave, m); return m;
}

/** Clasifica una imagen (ImageBitmap/canvas): recorte central cuadrado a 224 px. */
export async function classify(clave, bmp, meta) {
  const tf = await loadTF(), m = await getModel(clave), S = meta.tam || 224;
  const s = Math.min(bmp.width, bmp.height), cv = document.createElement('canvas'); cv.width = cv.height = S;
  cv.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, S, S);
  const probs = tf.tidy(() => { const x = tf.browser.fromPixels(cv).toFloat().expandDims(0); const y = m.execute(x); return (Array.isArray(y) ? y[0] : y).dataSync(); });
  return meta.clases.map((c, i) => ({ clase: c, p: probs[i] })).sort((a, b) => b.p - a.p);
}

const pct = (v) => (v == null ? '—' : fmt(v * 100, 1) + ' %');

export async function iaView({ pid } = {}) {
  const cat = await models();
  const lastCrop = kv.get('iaCrop', cat[0]?.clave || 'cafe');
  const pend = Object.keys(CROP_NAME).filter((k) => !cat.some((c) => c.clave === k));
  return {
    title: '🤖 Diagnóstico con IA', back: pid ? `#/p/${pid}` : '#/t',
    html: cat.length ? `<p class="muted">Toma la foto de <b>una hoja</b> (o fruto) llenando el cuadro, de día y sin sombra fuerte. La app funciona sin señal una vez descargado el modelo.</p>
<div class="frm"><label class="fld"><span>Cultivo</span><select data-crop>${cat.map((c) => `<option value="${c.clave}" ${c.clave === lastCrop ? 'selected' : ''}>${esc(c.cultivo)}</option>`).join('')}</select></label></div>
<div data-meta></div>
${cameraButtons()}
<div data-out></div>
<details class="panel"><summary>¿Qué tan confiable es?</summary><p class="muted">Cada modelo es una red MobileNetV2 entrenada con fotos públicas (BRACOL, RoCoLe, PlantVillage, PlantDoc) y con tus fotos confirmadas en campo. La <b>exactitud en prueba</b> se mide con fotos que el modelo no vio; la <b>exactitud en campo</b>, con fotos tomadas en finca, que es la cifra realista. Es una ayuda para priorizar, no reemplaza la confirmación de un agrónomo ni el análisis de laboratorio. Marca «Confirmado en campo» y tus fotos entran al reentrenamiento mensual.</p>${pend.length ? `<p class="muted">Sin modelo todavía (no hay fotos públicas accesibles; se entrena con tus fotos confirmadas): ${pend.map((k) => CROP_NAME[k]).join(', ')}.</p>` : ''}</details>`
      : `<div class="panel"><p class="orange">Los modelos de IA se están entrenando en GitHub con fotos públicas (café primero). Cuando terminen aparecen aquí solos; no hay que reinstalar nada.</p><p class="muted">Mientras tanto registra la sanidad a mano en Proyecto → Cultivo y sanidad.</p></div>`,
    mount(root) {
      if (!cat.length) return;
      const sel = root.querySelector('[data-crop]'), out = root.querySelector('[data-out]');
      const meta = () => cat.find((c) => c.clave === sel.value);
      const showMeta = () => {
        const m = meta(); kv.set('iaCrop', m.clave);
        root.querySelector('[data-meta]').innerHTML = `<div class="kpis">${kpi('Exactitud en prueba', pct(m.prueba?.exactitud), `${fmt0(m.prueba?.n || 0)} fotos no vistas`)}${kpi('Exactitud en campo', pct(m.prueba_campo?.exactitud), m.prueba_campo ? `${fmt0(m.prueba_campo.n)} fotos de finca` : 'sin fotos de campo aún')}${kpi('Clases', fmt0(m.clases.length), m.clases.map((c) => diagInfo(m.clave, c)[0].split(' (')[0]).join(', '))}</div>`;
        getModel(m.clave).catch(() => {}); // se descarga de una vez para usarlo sin señal
      };
      sel.addEventListener('change', showMeta); showMeta();
      let gps = null; getGPS(20000).then((g) => (gps = g)).catch(() => {});
      root.addEventListener('lumetra-photo', async (ev) => {
        const file = ev.detail; const m = meta(); out.innerHTML = '<p class="muted">Analizando la foto…</p>';
        try {
          const bmp = await createImageBitmap(file);
          const res = await classify(m.clave, bmp, m), top = res[0], [name, type, advice] = diagInfo(m.clave, top.clase);
          const low = top.p < 0.6;
          const prev = URL.createObjectURL(file);
          out.innerHTML = `<div class="panel diag"><img src="${prev}" alt="foto" class="thumb"><h3>${esc(name)} <small>${pct(top.p)}</small></h3>
${low ? '<p class="orange">Confianza baja: toma otra foto más cerca, con buena luz, o revisa las otras opciones.</p>' : ''}
<p>${esc(advice)}</p>
<table class="tbl"><tr><th>Diagnóstico</th><th>Probabilidad</th><th>Sensibilidad del modelo</th></tr>${res.slice(0, 3).map((r) => `<tr><td>${esc(diagInfo(m.clave, r.clase)[0])}</td><td>${pct(r.p)}</td><td>${pct(m.prueba?.por_clase?.[r.clase]?.sensibilidad)}</td></tr>`).join('')}</table>
${pid ? `<label class="row check"><input type="checkbox" data-conf> <span>Confirmado en campo (entra al reentrenamiento)</span></label><div class="btns"><button class="btn primary" data-save>Guardar en «Cultivo y sanidad»</button></div>` : '<p class="muted">Abre esta herramienta desde un proyecto para guardar el diagnóstico con GPS y lote.</p>'}
<p class="muted">Orientativo. Usa productos con registro ICA y la dosis de la etiqueta.</p></div>`;
          on(out, '[data-save]', 'click', async () => {
            const r = defaults('crop', pid), g = gps || (await getGPS().catch(() => null));
            const lot = g ? lotAt(pid, g.lat, g.lon) : null;
            Object.assign(r, { crop: CROP_NAME[m.clave] || m.cultivo, aiLabel: top.clase, aiConfidence: +top.p.toFixed(4), diagnosisConfirmed: !!out.querySelector('[data-conf]')?.checked,
              problemType: type, problemName: type === 'Ninguno' ? '' : name, lotID: lot?.id || '', lot: lot?.name || '', latitude: g?.lat || 0, longitude: g?.lon || 0, notes: `IA (${m.fecha}): ${res.slice(0, 3).map((x) => `${x.clase} ${fmt(x.p * 100, 0)} %`).join(', ')}` });
            const blob = await fileToJpeg(file); r.photoFile = `${r.id}.jpg`; await save(r);
            uploadFile(r.photoFile, blob).catch(() => {});
            toast('Guardado en Cultivo y sanidad'); location.hash = `#/p/${pid}/e/crop/${r.id}`;
          });
        } catch (e) { out.innerHTML = `<p class="red">${esc(e.message)}</p>`; }
      });
    },
  };
}
