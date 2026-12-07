// Diagnóstico de enfermedades con IA (TF.js), en el navegador y sin señal: foto con la cámara → 3 diagnósticos
// más probables con su porcentaje, la exactitud real del modelo y una recomendación de manejo.
// Los modelos se entrenan en GitHub (ia/entrenar_web.py) con fotos públicas y con tus fotos confirmadas en campo.
import { medir, evaluar } from './ia-filtro.js';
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
    virus_rayado: ['Virosis (rayado / necrosis letal)', 'Enfermedad', 'Saca plantas afectadas, controla chicharritas y trips vectores, usa semilla certificada y confírmalo con el ICA.'],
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
  cacao: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Cosecha cada 8–15 días y revisa mazorcas jóvenes en lluvias.'],
    monilia: ['Monilia (Moniliophthora roreri)', 'Enfermedad', 'Retira cada semana las mazorcas enfermas ANTES de que esporulen (polvo crema): córtalas, déjalas en el suelo cubiertas con hojarasca o entiérralas. Poda para airear, regula la sombra y cosecha a tiempo. Es la base del manejo; los fungicidas solos no la controlan.'],
    escoba_de_bruja: ['Escoba de bruja (Moniliophthora perniciosa)', 'Enfermedad', 'Poda sanitaria de escobas y cojines afectados en época seca, sácalas del lote o entiérralas, y repite cada 3–4 meses.'],
    mazorca_negra: ['Mazorca negra (Phytophthora spp.)', 'Enfermedad', 'Retira mazorcas afectadas, mejora el drenaje y la aireación, y aplica cúpricos preventivos en lluvias intensas.'],
    monalonion: ['Monalonion (chinche)', 'Plaga', 'Revisa brotes y mazorcas jóvenes; poda y regulación de sombra; control dirigido solo en focos.'],
  },
  platano: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Haz deshoje sanitario y revisa la hoja más joven manchada cada semana.'],
    sigatoka_negra: ['Sigatoka negra (Pseudocercospora fijiensis)', 'Enfermedad', 'Deshoje y despunte sanitario semanal, drenaje y nutrición. Si el lote es comercial, alterna fungicidas protectantes y sistémicos según el plan técnico y registra cada aplicación (exigencia ICA).'],
    cordana: ['Cordana (Neocordana musae)', 'Enfermedad', 'Suele acompañar a la sigatoka en hojas viejas: deshoje sanitario y fertilización equilibrada.'],
    moko: ['Moko (Ralstonia solanacearum)', 'Enfermedad', 'Enfermedad de control oficial: reporta el foco al ICA, erradica la planta y las vecinas según protocolo, desinfecta herramientas entre plantas y no saques colinos del lote.'],
    fusarium: ['Marchitez por Fusarium (Foc R4T)', 'Enfermedad', 'Plaga cuarentenaria: reporta de inmediato al ICA, no muevas suelo, plantas ni herramientas fuera del lote y desinfecta calzado y vehículos.'],
  },
  arroz: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Revisa en máximo macollamiento y embuchamiento, los momentos críticos.'],
    piricularia: ['Piricularia / quemazón (Pyricularia oryzae)', 'Enfermedad', 'Variedad tolerante, sin exceso de nitrógeno y lámina de agua estable. Si avanza en hoja antes del embuchamiento, aplica fungicida específico en los momentos críticos (guías Fedearroz).'],
    mancha_parda: ['Mancha parda (Bipolaris oryzae)', 'Enfermedad', 'Indica estrés nutricional (potasio, silicio) o suelos pobres: corrige la fertilización según análisis y usa semilla sana.'],
    anublo_bacteriano: ['Lesión bacteriana (Xanthomonas / Burkholderia glumae)', 'Enfermedad', 'Confirma en laboratorio (en Colombia es más común Burkholderia glumae en panícula). Semilla certificada, nitrógeno fraccionado y evita altas temperaturas nocturnas con excesos de N.'],
    anublo_vaina: ['Añublo de la vaina (Rhizoctonia solani)', 'Enfermedad', 'Densidad de siembra adecuada, nitrógeno fraccionado y fungicida si las lesiones suben por la vaina antes de la floración.'],
    hoja_blanca: ['Hoja blanca (virus RHBV)', 'Enfermedad', 'Lo transmite el sogata (Tagosodes orizicolus): variedad tolerante, siembras escalonadas y manejo del insecto vector.'],
    mancha_estrecha: ['Mancha lineal / estrecha (Cercospora janseana)', 'Enfermedad', 'Variedades tolerantes (Fedearroz) y nutrición balanceada con potasio.'],
    falso_carbon: ['Falso carbón (Ustilaginoidea virens)', 'Enfermedad', 'Evita exceso de nitrógeno, usa semilla limpia; confirma con Fedearroz antes de aplicar fungicida en embuchamiento.'],
  },
  mango: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Vigila antracnosis y oídio desde la floración.'],
    antracnosis: ['Antracnosis (Colletotrichum)', 'Enfermedad', 'Poda de aireación, retira ramas y frutos enfermos y protege la floración y el cuajado con fungicida si llueve. En poscosecha, tratamiento hidrotérmico.'],
    oidio: ['Oídio (Pseudoidium anacardii)', 'Enfermedad', 'Ataca la flor en clima seco y fresco: azufre o fungicida específico en floración.'],
    muerte_descendente: ['Muerte descendente (Lasiodiplodia)', 'Enfermedad', 'Poda 15–20 cm por debajo del tejido dañado, sella los cortes y desinfecta la herramienta entre árboles.'],
    fumagina: ['Fumagina', 'Enfermedad', 'Es un hongo sobre la melaza de escamas y cochinillas: controla el insecto chupador y lava con jabón agrícola.'],
    cancro_bacteriano: ['Cancro bacteriano (Xanthomonas)', 'Enfermedad', 'Poda y retira órganos afectados, evita heridas y aplica cúpricos preventivos en lluvias.'],
    malformacion: ['Malformación (Fusarium mangiferae)', 'Enfermedad', 'Poda y destruye panículas y brotes malformados; usa material de siembra sano.'],
  },
  aguacate: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Revisa drenaje y trips en floración.'],
    antracnosis: ['Antracnosis (Colletotrichum)', 'Enfermedad', 'Poda de aireación, cosecha a tiempo y fungicida protector en floración y cuajado si llueve.'],
    phytophthora: ['Tristeza / pudrición de raíz (Phytophthora cinnamomi)', 'Enfermedad', 'Drenaje, siembra en camellón, patrón tolerante, no encharcar y fosfitos según asesoría técnica.'],
    trips: ['Trips', 'Plaga', 'Monitorea flores y frutos pequeños; control en focos y manejo de malezas hospederas. Ojo con frutos de exportación (Hass).'],
    monalonion: ['Monalonion (chinche)', 'Plaga', 'Revisa brotes y frutos jóvenes; control dirigido en focos.'],
  },
  frijol: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Revisa el envés en floración y llenado de vainas.'],
    mancha_angular: ['Mancha angular (Pseudocercospora griseola)', 'Enfermedad', 'Semilla sana, rotación de 2 años y variedad tolerante; fungicida protector si aparece antes de la floración.'],
    roya: ['Roya (Uromyces appendiculatus)', 'Enfermedad', 'Variedad resistente, siembras no escalonadas junto a lotes enfermos y fungicida si avanza antes del llenado.'],
  },
  yuca: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Usa estacas sanas de plantas madre vigorosas.'],
    bacteriosis: ['Bacteriosis (Xanthomonas phaseoli pv. manihotis)', 'Enfermedad', 'Estacas sanas y certificadas, rotación, elimina plantas enfermas y desinfecta herramientas.'],
    mosaico: ['Mosaico (virus)', 'Enfermedad', 'Saca las plantas con mosaico y no uses sus estacas; controla mosca blanca. Confirma con el ICA: el mosaico africano no está reportado en Colombia.'],
    estria_marron: ['Estría marrón (virus)', 'Enfermedad', 'Síntoma compatible con un virus no reportado en Colombia: confirma con el ICA antes de actuar y no muevas estacas.'],
    acaro_verde: ['Ácaro verde (Mononychellus)', 'Plaga', 'Aumenta en verano; favorece enemigos naturales y usa acaricida solo en focos.'],
  },
  cana: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas.'],
    mosaico: ['Mosaico (virus SCMV)', 'Enfermedad', 'Variedades resistentes (Cenicaña) y semilla sana; elimina macollas enfermas en semilleros.'],
    pudricion_roja: ['Pudrición roja (Colletotrichum falcatum)', 'Enfermedad', 'Semilla sana con tratamiento térmico, variedad tolerante y evita daños de barrenador.'],
    roya: ['Roya (Puccinia melanocephala / P. kuehnii)', 'Enfermedad', 'Variedades resistentes recomendadas por Cenicaña y nutrición balanceada.'],
    hoja_amarilla: ['Hoja amarilla (virus SCYLV)', 'Enfermedad', 'Semilla sana de semilleros limpios y control del áfido vector.'],
    carbon: ['Carbón (Sporisorium scitamineum)', 'Enfermedad', 'Saca y destruye los látigos, usa variedad resistente y semilla sana.'],
    mancha_parda: ['Mancha parda', 'Enfermedad', 'Nutrición balanceada y variedad tolerante.'],
    pokkah_boeng: ['Pokkah boeng (Fusarium)', 'Enfermedad', 'Suele ser leve: variedad tolerante; fungicida solo en focos graves.'],
  },
  papaya: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Revisa el envés cada semana por ácaros y pulgones (vectores de virus).'],
    anthracnose: ['Antracnosis (Colletotrichum)', 'Enfermedad', 'Cosecha a tiempo, retira frutos y hojas afectadas y mejora la aireación; confirma con un agrónomo antes de aplicar fungicida.'],
    ringspot: ['Mancha anillada (virus PRSV)', 'Enfermedad', 'Sin cura: elimina plantas con síntomas, controla pulgones vectores y usa semilla o plántulas sanas. Repórtalo al ICA.'],
    ring_spot: ['Mancha anillada (virus PRSV)', 'Enfermedad', 'Sin cura: elimina plantas con síntomas, controla pulgones vectores y usa semilla o plántulas sanas. Repórtalo al ICA.'],
    curl: ['Enrollamiento de hoja (virus)', 'Enfermedad', 'Elimina plantas afectadas y controla mosca blanca; usa plántulas de vivero certificado.'],
    mosaic: ['Mosaico (virus)', 'Enfermedad', 'Elimina plantas afectadas y controla pulgones; desinfecta herramientas.'],
    mite_disease: ['Ácaros', 'Plaga', 'Revisa el envés; favorece enemigos naturales y usa acaricida solo en focos.'],
    mealybug: ['Cochinilla harinosa', 'Plaga', 'Retira partes muy infestadas y favorece enemigos naturales; controla hormigas que la protegen.'],
  },
  guayaba: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Monitorea mosca de la fruta con trampas.'],
    anthracnose: ['Antracnosis (Colletotrichum)', 'Enfermedad', 'Poda de aireación, recoge frutos caídos y cosecha a tiempo; confirma con un agrónomo antes de aplicar fungicida.'],
    canker: ['Cancro (Pestalotiopsis)', 'Enfermedad', 'Poda y destruye ramas y frutos con lesiones; evita heridas.'],
    rust: ['Roya (Austropuccinia psidii)', 'Enfermedad', 'Retira brotes afectados y mejora aireación; confirma con el ICA.'],
    scab: ['Sarna', 'Enfermedad', 'Recoge frutos afectados y mejora la aireación del árbol.'],
    fruit_fly: ['Mosca de la fruta (Anastrepha)', 'Plaga', 'Trampas McPhail, recolección y entierro de frutos caídos y embolsado de frutos.'],
  },
  citricos: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Monitorea Diaphorina citri en brotes nuevos.'],
    hlb: ['HLB / Huanglongbing (sospecha)', 'Enfermedad', 'Plaga de control oficial: reporta la sospecha al ICA para confirmación de laboratorio, controla Diaphorina citri y no muevas material vegetal. Los árboles positivos se erradican según protocolo.'],
    cancro: ['Cancro (Xanthomonas citri)', 'Enfermedad', 'Reporta al ICA; poda de órganos afectados, cortavientos y cúpricos preventivos.'],
    melanosis: ['Melanosis (Diaporthe citri)', 'Enfermedad', 'Retira ramas secas (fuente del hongo) y cúpricos en brotación con lluvia.'],
    mancha_negra: ['Mancha negra (Phyllosticta citricarpa)', 'Enfermedad', 'Recoge hojarasca, fungicida protector en fruto pequeño; reporta si es zona libre.'],
    sarna: ['Sarna (Elsinoë fawcettii)', 'Enfermedad', 'Cúpricos en brotación y caída de pétalos.'],
    antracnosis: ['Antracnosis (Colletotrichum)', 'Enfermedad', 'Poda de aireación y fungicida protector en floración con lluvias.'],
    minador: ['Minador (Phyllocnistis citrella)', 'Plaga', 'Afecta brotes nuevos: favorece enemigos naturales y protege solo brotaciones de plantas jóvenes.'],
  },
  palma: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas. Censos fitosanitarios periódicos (Cenipalma).'],
    deficiencia_nutricional: ['Deficiencia nutricional', 'Deficiencia nutricional', 'Confírmala con análisis foliar de la hoja 17 y ajusta la fertilización (K, Mg, B).'],
    mancha_foliar: ['Mancha foliar', 'Enfermedad', 'Mejora drenaje y nutrición, poda de hojas afectadas; confirma el agente con Cenipalma.'],
    pudricion_cogollo: ['Pudrición del cogollo (Phytophthora palmivora)', 'Enfermedad', 'Detección temprana en censos, cirugía de tejido afectado y protección según protocolo Cenipalma; drenaje.'],
  },
  fresa: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas.'],
    quemadura_foliar: ['Quemadura de la hoja (Diplocarpon earlianum)', 'Enfermedad', 'Retira hojas viejas, evita el riego por aspersión y aplica fungicida protector.'],
  },
  flores: {
    sana: ['Sana', 'Ninguno', 'Sin síntomas.'],
    botrytis: ['Botrytis (moho gris)', 'Enfermedad', 'Baja la humedad del invernadero, ventila, retira material enfermo y rota fungicidas.'],
    mildeo: ['Mildeo / oídio', 'Enfermedad', 'Controla humedad y temperatura nocturna; azufre o fungicida específico rotando grupos.'],
    roya: ['Roya', 'Enfermedad', 'Retira hojas afectadas y aplica fungicida específico; en clavel y crisantemo es de vigilancia ICA.'],
    acaros: ['Ácaros', 'Plaga', 'Monitorea el envés; acaricidas rotando modos de acción.'],
    trips: ['Trips', 'Plaga', 'Trampas azules y control rotando modos de acción.'],
  },
};
/** Fuentes técnicas de las fichas de manejo, por cultivo. */
export const DIAG_SRC = {
  cafe: 'Cenicafé (Federación Nacional de Cafeteros) e ICA',
  maiz: 'ICA, Agrosavia y Fenalce', tomate: 'ICA y Agrosavia', papa: 'ICA, Agrosavia y Fedepapa', pimenton: 'ICA y Agrosavia',
  cacao: 'Agrosavia y Fedecacao', platano: 'ICA (Moko y Foc R4T son de control oficial) y Agrosavia',
  arroz: 'Fedearroz e ICA', mango: 'Agrosavia e ICA', aguacate: 'ICA y Agrosavia',
  frijol: 'Agrosavia, ICA y CIAT (Alianza Bioversity-CIAT)', yuca: 'Agrosavia, ICA y CIAT', cana: 'Cenicaña e ICA', citricos: 'ICA (HLB y cancro son de control oficial) y Agrosavia',
  palma: 'Cenipalma (Fedepalma) e ICA', fresa: 'ICA y Agrosavia', flores: 'Asocolflores (Ceniflores) e ICA',
};
const CROP_NAME = { cafe: 'Café', maiz: 'Maíz', tomate: 'Tomate', papa: 'Papa', pimenton: 'Pimentón', cacao: 'Cacao', platano: 'Plátano', arroz: 'Arroz', mango: 'Mango', aguacate: 'Aguacate', frijol: 'Fríjol', yuca: 'Yuca', cana: 'Caña', citricos: 'Cítricos', palma: 'Palma de aceite', fresa: 'Fresa', flores: 'Flores', papaya: 'Papaya', guayaba: 'Guayaba' };
// Clases que vienen con el nombre original del dataset (cultivos con reglas «auto»): se traducen palabra por palabra
const EN_ES = { anthracnose: 'antracnosis', bacterial: 'bacteriana', spot: 'mancha', blight: 'tizón', leaf: 'hoja', curl: 'enrollamiento', mosaic: 'mosaico', ring: 'anillada', ringspot: 'mancha anillada', mite: 'ácaro', mites: 'ácaros', mealybug: 'cochinilla harinosa', canker: 'cancro', dot: 'punteado', rust: 'roya', scab: 'sarna', rot: 'pudrición', fruit: 'fruto', fly: 'mosca', powdery: 'polvosa', mildew: 'mildiú', downy: 'velloso', disease: '', virus: 'virus', wilt: 'marchitez', black: 'negra', brown: 'marrón', yellow: 'amarilla', red: 'roja', algal: 'algas', styler: 'estilar', end: 'apical', insect: 'insecto', pest: 'plaga', damage: 'daño', nutrient: 'nutricional', deficiency: 'deficiencia', healthy: 'sana', die: 'muerte', back: 'descendente', dieback: 'muerte descendente', sooty: 'fumagina', mould: '', mold: 'moho', phytophthora: 'Phytophthora', fungal: 'hongo', whitefly: 'mosca blanca', aphids: 'áfidos', thrips: 'trips' };
const traducir = (clase) => clase.split('_').map((w) => EN_ES[w] ?? w).filter(Boolean).join(' ').replace(/^./, (c) => c.toUpperCase());
// Decisión única (la usa la pantalla y la prueba pruebas/ia/navegador.mjs): no_planta, no_seguro o diagnóstico
export function decidir(m, res) {
  const top = res[0], pNo = res.find((r) => r.clase === 'no_planta')?.p || 0;
  if (top.clase === 'no_planta' || pNo >= 0.2) return { estado: 'no_planta', top };
  const hojas = res.filter((r) => r.clase !== 'no_planta'), t = hojas[0];
  // plagas de control oficial (ICA): un falso positivo asusta y moviliza al ICA → exigen 97 % de certeza
  const oficial = /fusarium|moko|hlb|cancro|estria_marron|mosaico_africano/.test(t.clase);
  const umbral = Math.max(oficial ? 0.97 : 0.9, m.prueba?.umbral ?? 0.9), margen = t.p - (hojas[1]?.p || 0);
  return { estado: t.p < umbral || margen < 0.25 ? 'no_seguro' : 'diagnostico', top: t, umbral, margen };
}
export const diagInfo = (clave, clase) => DIAG[clave]?.[clase] || [traducir(clase), /mite|mealybug|fly|insect|pest|aphid|thrips|weevil|borer/.test(clase) ? 'Plaga' : /deficien|nutrient/.test(clase) ? 'Deficiencia nutricional' : 'Enfermedad', 'Diagnóstico orientativo: confirma con un agrónomo o el ICA antes de aplicar cualquier producto.'];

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

/** ¿La foto sirve para diagnosticar? Luz media y fracción de píxeles con color de planta (verde a amarillo-café,
 *  con saturación), sobre el mismo recorte central que ve el modelo. Una foto de noche, de un camino o de una
 *  pared no se diagnostica: el modelo solo conoce hojas y siempre elegiría alguna enfermedad. */
export function fotoApta(bmp) {
  const N = 64, s = Math.min(bmp.width, bmp.height), cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data; let luz = 0, veg = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), c = mx - mn;
    luz += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (c < 0.06 || mx < 0.12 || c / mx < 0.18) continue;
    let h = mx === r ? ((gg - b) / c) % 6 : mx === gg ? (b - r) / c + 2 : (r - gg) / c + 4; h *= 60; if (h < 0) h += 360;
    if (h >= 20 && h <= 170) veg++;
  }
  const n = d.length / 4; luz /= n; veg /= n;
  const motivo = luz < 40 ? 'La foto está muy oscura (de noche o con poca luz). Tómala de día, sin flash ni contraluz.'
    : veg < 0.12 ? 'No parece una hoja ni una planta: casi no hay color de follaje en el centro de la foto. Acerca la cámara a una sola hoja (o fruto) que llene el cuadro.' : '';
  return { luz, veg, ok: !motivo, motivo };
}

const pct = (v) => (v == null ? '—' : fmt(v * 100, 1) + ' %');

export async function iaView({ pid } = {}) {
  const cat = await models();
  const lastCrop = kv.get('iaCrop', cat[0]?.clave || 'cafe');
  const pend = Object.keys(CROP_NAME).filter((k) => !cat.some((c) => c.clave === k));
  return {
    title: '🤖 Diagnóstico con IA', back: pid ? `#/p/${pid}` : '#/t',
    html: cat.length ? `<p class="muted">Toma la foto de <b>una hoja</b> (o fruto) llenando el cuadro, de día y sin sombra fuerte. La app funciona sin señal una vez descargado el modelo.</p>
<h3 class="sec">1. Elige el cultivo (${cat.length} disponibles)</h3>
<div class="chips" data-chips>${cat.map((c) => `<button class="chip ${c.clave === lastCrop ? 'on' : ''}" data-cc="${c.clave}">${esc(c.cultivo)}</button>`).join('')}${pend.map((k) => `<button class="chip" disabled title="Aún no llega al 90 % de acierto: sin diagnóstico" style="opacity:.45">${esc(CROP_NAME[k])} · en entrenamiento</button>`).join('')}</div>
<div class="frm" hidden><label class="fld"><span>Cultivo</span><select data-crop>${cat.map((c) => `<option value="${c.clave}" ${c.clave === lastCrop ? 'selected' : ''}>${esc(c.cultivo)}</option>`).join('')}</select></label></div>
<div data-meta></div>
<h3 class="sec">2. Toma o sube la foto de una hoja o fruto</h3>
${cameraButtons()}
<div data-out></div>
<details class="panel"><summary>¿Qué tan confiable es?</summary><p class="muted">Cada modelo es una red MobileNetV2 entrenada con fotos públicas (BRACOL, RoCoLe, PlantVillage, PlantDoc, MangoLeafBD, bancos de cacao, banano, arroz, yuca, cítricos, papaya y guayaba de Mendeley Data y Hugging Face) y con tus fotos confirmadas en campo. La <b>exactitud en prueba</b> se mide con fotos que el modelo no vio; la <b>exactitud en campo</b>, con fotos tomadas en finca, que es la cifra realista. Es una ayuda para priorizar, no reemplaza la confirmación de un agrónomo ni el análisis de laboratorio. Marca «Confirmado en campo» y tus fotos entran al reentrenamiento mensual.</p>${pend.length ? `<p class="muted">Sin modelo todavía (no hay fotos públicas accesibles; se entrena con tus fotos confirmadas): ${pend.map((k) => CROP_NAME[k]).join(', ')}.</p>` : ''}</details>`
      : `<div class="panel"><p class="orange">Los modelos de IA se están entrenando en GitHub con fotos públicas (café primero). Cuando terminen aparecen aquí solos; no hay que reinstalar nada.</p><p class="muted">Mientras tanto registra la sanidad a mano en Proyecto → Cultivo y sanidad.</p></div>`,
    mount(root) {
      if (!cat.length) return;
      const sel = root.querySelector('[data-crop]'), out = root.querySelector('[data-out]');
      const meta = () => cat.find((c) => c.clave === sel.value);
      const showMeta = () => {
        const m = meta(); kv.set('iaCrop', m.clave);
        root.querySelector('[data-meta]').innerHTML = `<div class="kpis">${kpi('Exactitud en prueba', pct(m.prueba?.exactitud), `${fmt0(m.prueba?.n || 0)} fotos no vistas`)}${kpi('Exactitud en campo', pct(m.prueba_campo?.exactitud), m.prueba_campo ? `${fmt0(m.prueba_campo.n)} fotos de finca` : 'sin fotos de campo aún')}${kpi('Clases', fmt0(m.clases.length), m.clases.map((c) => diagInfo(m.clave, c)[0].split(' (')[0]).join(', '))}</div>`;
        const cf = m.prueba?.confusion, nm = (c) => diagInfo(m.clave, c)[0].split(' (')[0];
        if (cf) root.querySelector('[data-meta]').innerHTML += `<details class="panel"><summary>Matriz de confusión y exactitud por clase</summary>
<p class="muted">Filas: enfermedad real · columnas: lo que dijo el modelo, en ${fmt0(m.prueba.n)} fotos que no vio. Umbral «no seguro»: ${pct(m.prueba.umbral)} (por encima acierta ≥ 90 %, cubre ${pct(m.prueba.cobertura)} de las fotos). Calibración (ECE): ${pct(m.prueba.ece)}.</p>
<div class="tablewrap"><table class="tbl"><tr><th></th>${m.clases.map((c) => `<th>${esc(nm(c))}</th>`).join('')}<th>Sensib.</th><th>Precisión</th></tr>
${cf.map((row, i) => `<tr><th>${esc(nm(m.clases[i]))}</th>${row.map((v, j) => `<td style="${i === j ? 'font-weight:700;color:var(--acc)' : v ? 'color:#ff9f0a' : 'opacity:.4'}">${v}</td>`).join('')}<td>${pct(m.prueba.por_clase?.[m.clases[i]]?.sensibilidad)}</td><td>${pct(m.prueba.por_clase?.[m.clases[i]]?.precision)}</td></tr>`).join('')}</table></div></details>`;
        getModel(m.clave).catch(() => {}); // se descarga de una vez para usarlo sin señal
      };
      sel.addEventListener('change', showMeta); showMeta();
      on(root, '[data-cc]', 'click', (e, b) => { sel.value = b.dataset.cc; root.querySelectorAll('[data-cc]').forEach((x) => x.classList.toggle('on', x === b)); showMeta(); out.innerHTML = ''; });
      let gps = null; getGPS(20000).then((g) => (gps = g)).catch(() => {});
      root.addEventListener('lumetra-photo', async (ev) => {
        const file = ev.detail; const m = meta(); out.innerHTML = '<div class="panel"><p><span class="spin"></span> Analizando la foto…</p></div>'; out.scrollIntoView({ block: 'start', behavior: 'smooth' });
        try {
          const bmp = await createImageBitmap(file);
          const prev = URL.createObjectURL(file);
          const filtro = evaluar(medir(bmp), m.clave);
          if (!filtro.ok) {
            out.innerHTML = `<div class="panel diag"><h3>🚫 Foto no apta para diagnóstico</h3><p class="orange">${esc(filtro.motivo)}</p><p class="muted">No se muestra ningún diagnóstico ni recomendación. La IA solo sirve con fotos de ${esc(CROP_NAME[m.clave] || m.cultivo)}: una hoja o fruto, de cerca, de día. (Brillo ${fmt0(filtro.m.brillo * 100)} %, vegetación ${fmt0(filtro.m.verde * 100)} %, nitidez ${fmt0(filtro.m.nitidez)}.)</p><img src="${prev}" alt="foto" class="thumb"></div>`;
            out.scrollIntoView({ block: 'start', behavior: 'smooth' }); return;
          }
          const res = await classify(m.clave, bmp, m), dec = decidir(m, res), top = dec.top, [name, type, advice] = diagInfo(m.clave, top.clase);
          // el modelo tiene una clase «no_planta» (texturas, suelo, grava…): si gana, o pesa ≥ 20 %, no se diagnostica
          if (dec.estado === 'no_planta') {
            out.innerHTML = `<div class="panel diag"><h3>🚫 Foto no apta para diagnóstico</h3><p class="orange">La IA no reconoce una hoja ni un fruto de ${esc(CROP_NAME[m.clave] || m.cultivo)} en la foto.</p><p class="muted">No se muestra ningún diagnóstico ni recomendación. Toma la foto de cerca, de una sola hoja o fruto, de día.</p><img src="${prev}" alt="foto" class="thumb"></div>`;
            out.scrollIntoView({ block: 'start', behavior: 'smooth' }); return;
          }
          const umbral = dec.umbral, low = dec.estado === 'no_seguro';
          out.innerHTML = `<div class="panel diag"><h3>${low ? '⚠️ No seguro' : `${esc(name)} <small>${pct(top.p)}</small>`}</h3>
${low ? `<p class="orange">${top.p < umbral ? `La confianza (${pct(top.p)}) está por debajo del umbral validado de este modelo (${pct(umbral)})` : 'Las dos primeras opciones están muy cerca'}. No se da recomendación de manejo: toma otra foto más cerca, con buena luz, de una sola hoja, o confirma con un agrónomo.</p>` : `<p>${esc(advice)}</p>`}
<img src="${prev}" alt="foto" class="thumb">
<div class="tablewrap"><table class="tbl"><tr><th>Diagnóstico</th><th>Probabilidad</th><th>Sensibilidad del modelo</th></tr>${res.filter((r) => r.clase !== 'no_planta').slice(0, 3).map((r) => `<tr><td>${esc(diagInfo(m.clave, r.clase)[0])}</td><td>${pct(r.p)}</td><td>${pct(m.prueba?.por_clase?.[r.clase]?.sensibilidad)}</td></tr>`).join('')}</table></div>
${low ? '' : pid ? `<label class="row check"><input type="checkbox" data-conf> <span>Confirmado en campo (entra al reentrenamiento)</span></label><div class="btns"><button class="btn primary" data-save>Guardar en «Cultivo y sanidad»</button></div>` : '<p class="muted">Abre esta herramienta desde un proyecto para guardar el diagnóstico con GPS y lote.</p>'}
<p class="muted">Ficha de manejo basada en ${esc(DIAG_SRC[m.clave] || 'ICA y Agrosavia')}. Orientativo: usa productos con registro ICA y la dosis de la etiqueta.</p></div>`;
          out.scrollIntoView({ block: 'start', behavior: 'smooth' });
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
