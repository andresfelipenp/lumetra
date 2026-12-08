// Guion del video: cada escena es una herramienta (o un grupo pequeño) mostrada paso a paso con un ejemplo real.
// parte: 0 Introducción · 1 Lotes y mapa · 2 Medir en campo · 3 Maquinaria y cosecha · 4 Satélite y drones ·
//        5 Análisis y entrega · 6 Obra civil · 7 Herramientas, perfil y trabajo sin señal
import fs from 'node:fs';
import path from 'node:path';
export const PARTES = ['Introducción', 'Lotes y mapa', 'Medir en campo', 'Maquinaria y cosecha', 'Satélite y drones', 'Análisis y entrega', 'Obra civil', 'Herramientas, perfil y sin señal'];
export const ESCENAS = [];
const E = (parte, id, titulo, fn, o = {}) => ESCENAS.push({ parte, id, titulo, bloque: PARTES[parte], fn, ...o });
const mla = (m) => m / 110574, mlo = (m) => m / (111320 * Math.cos(2.99 * Math.PI / 180));

// ============================== 0. INTRODUCCIÓN ==============================
E(0, 'p0_bienvenida', '¿Qué es Lumetra?', async (h) => {
  await h.say('Bienvenido a Lumetra, la app de agricultura de precisión de MANDingeniería. En este video vas a ver qué hace y cómo se usa cada herramienta, con un ejemplo real de principio a fin.', () => h.sleep(400));
  await h.say('Lumetra reúne en una sola app lo que normalmente está repartido en varias: mapas y lotes, mediciones de campo, maquinaria, satélite, drones, SIG, informes y obra civil.');
  await h.say('Funciona igual en tres lugares: en el iPhone como app nativa, que además usa el sensor LiDAR; en cualquier celular desde el navegador; y en el PC. Las funciones y la interfaz son las mismas.');
  await h.say('Está pensada para el campo, donde casi no hay señal: todo se guarda primero en el teléfono y se sube solo a la nube cuando vuelve la red.');
  await h.say('Para empezar puedes crear una cuenta con tu correo, y así tus datos quedan respaldados y los puedes ver en el celular y en el PC. Cada cliente tiene su cuenta y sus datos aparte.', async () => { await h.ver('[data-local]'); });
  await h.say('También puedes usarla sin cuenta: los datos quedan solo en ese dispositivo. En este video usamos ese modo con una finca de ejemplo en Neiva, Huila.');
}, { limpio: true });

E(0, 'p0_inicio', 'La pantalla de inicio y cómo moverse', async (h) => {
  const p = h.ID.pid;
  await h.say('Esta es la pantalla de Inicio. Arriba está el proyecto activo: aquí, la Finca La Esperanza. Un proyecto puede ser una finca, un cliente o una tesis.', () => h.sleep(300));
  await h.say('Las tarjetas resumen el proyecto: área de los lotes, árboles medidos, CO₂ almacenado, alertas pendientes y el estado de la nube.');
  await h.say('Debajo están las acciones rápidas que más se usan en campo: tomar una foto, medir un árbol, registrar un pesaje o arrancar el recorrido del tractor.', () => h.ver('.quick, .qa, #main a[href*="/e/crop/nuevo"]'));
  await h.say('Y luego todas las herramientas, agrupadas en seis bloques numerados: lotes y mapa, medir en campo, maquinaria y cosecha, satélite y drones, análisis y entrega, y obra civil.', () => h.bajar(900, 30));
  await h.bajar(1200, 30);
  await h.say('La barra de abajo lleva a cada bloque. Por ejemplo, el bloque Lotes tiene sus herramientas, el historial de registros, un resumen y la opción Más para exportar y ajustar.', async () => { await h.go('#/b/1', 1200); });
  await h.say('El historial muestra lo último registrado en ese bloque, y el resumen sus cifras principales.', async () => { await h.bajar(700, 20); });
  await h.say('Arriba siempre tienes tres botones: la casa para volver al inicio, la caja de herramientas con las calculadoras rápidas y tu perfil. Y en cada pantalla, el botón Atrás.', async () => { await h.arriba(); await h.go('#/t', 1300); await h.bajar(500, 15); });
  await h.say('Con Proyectos cambias de finca o creas una nueva: solo le pones nombre.', async () => { await h.go('#/proyectos', 1000); await h.tap('[data-new]', 900); await h.texto('.modal input[name="name"]', 'Finca El Porvenir'); await h.sleep(700); await h.pg.evaluate(() => document.querySelectorAll('.modal').forEach((m) => m.remove())); });
  await h.go('#/', 900);
}, { antes: async (h) => { await h.go('#/', 1200); } });

// ============================== 1. LOTES Y MAPA ==============================
E(1, 'p1_lotes', 'Lotes: dibujar, importar y agrupar', async (h) => {
  const p = h.ID.pid;
  await h.say('Bloque 1, Lotes y mapa. Todo en Lumetra gira alrededor del lote: cada registro queda amarrado a uno, con su borde en el mapa satelital.', () => h.sleep(1500));
  await h.say('Aquí están los tres lotes de la finca, agrupados: El Llano, con café y maíz, y La Loma, con cacao. Los grupos suman área y filtran la lista y el mapa.', () => h.bajar(500, 20));
  await h.say('Para crear un lote toca Dibujar lote. Toca el mapa en cada esquina; el área y el perímetro se calculan al instante.', async () => {
    await h.arriba(); await h.go(`#/p/${p}/lote/nuevo`, 1800);
    await h.pg.evaluate(() => { const m = document.querySelector('.leaflet-container')?._leaflet_map; m?.setView([2.9893, -75.3062], 17); });
    await h.sleep(900);
    if (!(await h.pg.locator('[data-draw].on').count())) await h.tap('[data-draw]', 500);
    await h.tocarMapa('#main .leaflet-container', [[0.28, 0.3], [0.7, 0.26], [0.76, 0.68], [0.3, 0.72]], 750);
  });
  await h.say('También puedes caminar el borde con Agregar mi posición, o dejar que la app lo detecte sola con la imagen de satélite, con la varita mágica.', () => h.ver('[data-auto]'));
  await h.say('Debajo escribes nombre, grupo, cultivo, variedad, fecha de siembra y distancia de siembra. Guardas y listo.', async () => {
    await h.bajar(380, 14); await h.texto('#main [name="name"]', 'Lote 4 · Plátano'); await h.poner({ group: 'El Llano', crop: 'Plátano' }); await h.sleep(400); await h.tap('[data-save]', 1500);
  });
  await h.say('Si ya tienes los bordes en Google Earth, QGIS o del dron, impórtalos en KML o GeoJSON y la app crea los lotes.', async () => { await h.go(`#/p/${p}/lotes`, 1600); await h.ver('[data-imp]'); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/lotes`, 2200); } });

E(1, 'p1_ficha', 'La ficha del lote: clima, NDVI y economía', async (h) => {
  const p = h.ID.pid, L = h.ID.L1;
  await h.say('Al tocar un lote se abre su ficha: el mapa con el borde y, debajo, todas las herramientas que se pueden usar en ese lote.', () => h.bajar(420, 16));
  await h.say('Desde aquí cada registro, foto, muestra o labor queda con el lote ya puesto.', () => h.bajar(500, 18));
  await h.say('La pestaña Clima y riego trae el pronóstico del lote: temperatura, lluvia, viento y cuánto regar.', async () => {
    await h.tap('[data-t="clima"]', 300);
    await h.espera(() => /\d+(,\d+)?\s*°/.test(document.querySelector('[data-w]')?.innerText || ''), 60000);
    await h.ver('[data-w]', 'start');
  });
  await h.say('En NDVI satelital pides la serie de los últimos doce meses del satélite Sentinel 2: la curva muestra el vigor del cultivo en el tiempo.', async () => {
    await h.tap('[data-t="ndvi"]', 300); await h.tap('[data-ndvi]', 300);
    await h.espera(() => /NDVI más reciente[\s\S]*\d,\d/.test(document.querySelector('[data-nd]')?.innerText || ''), 150000);
    await h.ver('[data-nd]', 'start');
  });
  await h.say('Y con Mapa NDVI reciente ves cómo está cada parte del lote: verde intenso es buen vigor; amarillo y rojo, zonas a revisar.', async () => {
    await h.tap('[data-ndvimg]', 300);
    await h.espera(() => /NDVI medio[\s\S]*\d,\d/.test(document.querySelector('[data-ndm]')?.innerText || ''), 150000);
    await h.ver('[data-ndm]', 'center');
  });
  await h.say('La pestaña Economía junta costos, ingresos y margen del lote, y con Compartir lote mandas un enlace para que otra persona lo vea.', async () => { await h.tap('[data-t="eco"]', 900); await h.bajar(300, 10); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/lote/${h.ID.L1}`, 2200); } });

E(1, 'p1_mapa', 'Mapa del proyecto', async (h) => {
  await h.say('El Mapa del proyecto pone todo junto sobre la imagen satelital: lotes, árboles coloreados por CO₂, puntos de control, muestras de suelo y monitoreos.', () => h.sleep(1500));
  await h.say('Con las casillas prendes o apagas cada capa, y tocando cualquier elemento abres su registro.', async () => { await h.pg.evaluate(() => { const m = document.querySelector('.leaflet-container')?._leaflet_map; m?.setView([2.9895, -75.303], 17); }); await h.sleep(1500); });
  await h.say('La regla mide distancias y áreas: toca los puntos sobre el mapa.', async () => {
    await h.tap('#main .leaflet-control button:has-text("📏"), #main a:has-text("📏"), #main [title*="Medir"]', 500).catch(() => {});
    await h.tocarMapa('#main .leaflet-container', [[0.3, 0.35], [0.7, 0.4], [0.62, 0.7]], 700);
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/mapa`, 2500); } });

E(1, 'p1_clima', 'Lluvia de las próximas horas y grados-día', async (h) => {
  await h.say('Lluvia y grados-día. Arriba, la lluvia de las próximas cuatro horas en intervalos de 15 minutos: sirve para decidir si fumigar o cosechar hoy.', async () => {
    await h.espera(() => /\d+(,\d+)?\s*mm/.test(document.querySelector('#main')?.innerText || '') && !/Cargando|Consultando/.test(document.querySelector('#main')?.innerText || ''), 60000);
  });
  await h.say('Abajo, el calor acumulado desde la siembra en grados-día. Con el ciclo del cultivo estima en qué etapa va el maíz y cuándo se cosecha.', () => h.bajar(600, 20));
  await h.bajar(400, 14);
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/clima/${h.ID.L2}`, 2500); } });

E(1, 'p1_suelo', 'Suelo del lote con SoilGrids', async (h) => {
  await h.say('Suelo SoilGrids: antes de muestrear, conoce el suelo del lote con el modelo mundial de ISRIC a 250 metros, de 0 a 100 centímetros.', () => h.sleep(800));
  await h.say('Toca Consultar. La app trae pH, textura, carbono orgánico, densidad aparente y nitrógeno por profundidad.', async () => {
    await h.tap('[data-q]', 300);
    await h.espera(() => /\d+,\d/.test(document.querySelector('[data-out]')?.innerText || '') && !/Consultando|Cargando/.test(document.querySelector('[data-out]')?.innerText || ''), 240000);
    await h.ver('[data-out]', 'start');
  });
  await h.say('Con la profundidad de raíces calcula el agua disponible para el cultivo. Es una estimación para planificar: no reemplaza el análisis de laboratorio.', () => h.bajar(600, 20));
  await h.bajar(500, 16);
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/suelo/${h.ID.L1}`, 1800); } });

E(1, 'p1_rotacion', 'Rotación de cultivos', async (h) => {
  await h.say('Rotación de cultivos: una tabla por lote y por temporada, A para el primer semestre y B para el segundo.', () => h.sleep(800));
  await h.say('Toca una casilla, elige el cultivo, las fechas y el rendimiento. Aquí registramos fríjol en el lote 2 en 2026 A.', async () => {
    const ok = await h.pg.evaluate(() => { const rows = [...document.querySelectorAll('#main tr')]; const r = rows.find((x) => /Maíz/.test(x.innerText)); const cells = r ? [...r.querySelectorAll('td button, td')].filter((x) => /＋/.test(x.innerText)) : []; const c = cells[6]; if (c) { c.scrollIntoView({ block: 'center' }); c.setAttribute('data-vid', '1'); } return !!c; });
    if (ok) await h.tap('[data-vid="1"]', 800);
    await h.elegir('.modal [data-c]', 'Frijol'); await h.poner({}); await h.pg.fill('.modal [data-y]', '1.6'); await h.sleep(500); await h.tap('.modal [data-ok]', 1200);
  });
  await h.say('La app avisa cuando se repite el mismo cultivo y sugiere qué sembrar después. Todo se exporta en CSV.', () => h.bajar(500, 18));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/rotacion`, 1500); } });

E(1, 'p1_balance', 'Balance hídrico: cuándo y cuánto regar', async (h) => {
  await h.say('Balance hídrico y riego, con el método FAO 56. Eliges el lote, la textura del suelo y la profundidad de raíces; la app propone la humedad a capacidad de campo y en punto de marchitez.', async () => { await h.elegir('[data-k=tex]', 'Franco arcilloso'); });
  await h.say('Toca Calcular con el clima del lote: trae la lluvia y la evapotranspiración de los últimos días y del pronóstico.', async () => {
    await h.tap('[data-load]', 300);
    await h.espera(() => /mm/.test(document.querySelector('#main')?.innerText || '') && /(Regar|regar|riego|Agotamiento|agotamiento)/.test(document.querySelector('#main')?.innerText || '') && !/Cargando|Consultando/.test(document.querySelector('#main')?.innerText || ''), 90000);
    await h.bajar(700, 22);
  });
  await h.say('El resultado dice cuánta agua queda en la zona de raíces, qué día se llega al límite sin estrés y cuántos milímetros y horas de riego aplicar.', () => h.bajar(500, 18));
  await h.bajar(400, 14);
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/balance/${h.ID.L2}`, 1600); } });

E(1, 'p1_erosion', 'Erosión (USLE) y curvas de nivel', async (h) => {
  await h.say('Erosión y curvas de nivel, en el lote de cacao en ladera. La app calcula la pérdida de suelo con la ecuación universal USLE: A igual a R por K por LS por C por P.', () => h.sleep(500));
  await h.say('Escribes la lluvia anual, la textura y la materia orgánica para el factor K, la pendiente y la longitud para LS, la cobertura y la práctica de conservación.', async () => { await h.poner({ Pa: 1350, silt: 38, clay: 32, om: 3.1, s: 18, lam: 60 }); await h.elegir('[data-k=C]', { index: 4 }).catch(() => {}); await h.bajar(500, 18); });
  await h.say('Con Bajar elevación y trazar, la app descarga el modelo de elevación Copernicus de 30 metros y dibuja las curvas de nivel sobre el lote.', async () => {
    await h.tap('[data-dem]', 300);
    await h.espera(() => /Elevación \d/.test(document.querySelector('[data-demi]')?.textContent || '') || /rror|falló|No se/.test(document.querySelector('[data-demi]')?.textContent || ''), 180000);
    await h.ver('[data-demi]', 'center');
  });
  await h.say('El resultado se compara con la pérdida tolerable: si la supera, la app sugiere barreras vivas, siembra en contorno o terrazas, y las curvas sirven para trazarlas en campo.', () => h.bajar(600, 22));
  await h.bajar(400, 14);
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/erosion/${h.ID.L3}`, 2000); } });

E(1, 'p1_gemelo', 'Gemelo 3D: reservorio y quebradas', async (h) => {
  await h.say('El gemelo 3D arma el terreno del lote y sus alrededores en tres dimensiones, con el modelo de elevación Copernicus y la imagen Sentinel 2 encima.', async () => { await h.elegir('[data-k=rad]', '1.5'); });
  await h.say('Toca Cargar terreno 3D. Se descarga una vez y queda guardado para usarlo sin señal.', async () => {
    await h.tap('[data-load]', 300);
    await h.espera(() => /Listo:|Sin imagen satelital/.test(document.querySelector('[data-info]')?.innerText || ''), 150000);
    await h.ver('.g3d', 'start');
  });
  await h.say('Puedes ver el relieve o la pendiente, exagerar la altura para notar mejor las formas, y girar el modelo con el dedo.', async () => {
    await h.tap('[data-base] [data-b=relieve]', 900); await h.tap('[data-base] [data-b=pendiente]', 900); await h.tap('[data-base] [data-b=sat]', 500);
    await h.pg.locator('[data-ex]').fill('2.5'); await h.sleep(600);
    const b = await h.pg.locator('.g3d canvas').boundingBox(); await h.pg.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5); await h.pg.mouse.down(); for (let i = 0; i < 20; i++) { await h.pg.mouse.move(b.x + b.width * (0.5 + i * 0.012), b.y + b.height * 0.5); await h.sleep(30); } await h.pg.mouse.up();
  });
  await h.say('Reservorio: con la altura del muro, Buscar el mejor sitio prueba las cañadas cercanas y ordena las que guardan más agua por cada metro cúbico de tierra. Usar calcula el volumen, el área inundada y la curva cota volumen.', async () => {
    await h.tap('[data-t=res]', 300); await h.poner({ hdam: 6 }); await h.tap('[data-sites]', 300);
    await h.espera(() => document.querySelector('[data-use]') || /Ninguna/.test(document.querySelector('[data-sitesout]')?.innerText || ''), 90000); await h.ver('[data-sitesout]', 'center'); await h.sleep(900);
    if (await h.pg.locator('[data-use]').count()) await h.tap('[data-use] >> nth=0', 300); else { await h.tap('[data-low]', 600); await h.tap('[data-calc]', 300); }
    await h.espera(() => /m³/.test(document.querySelector('[data-resout]')?.innerText || ''), 60000); await h.ver('[data-resout]', 'center');
  });
  await h.say('Si el sitio no conviene, Buscar el mejor sitio cercano compara opciones por la relación entre agua guardada y tierra movida.', () => h.bajar(250, 10));
  await h.say('Quebradas y lluvia: traza los cauces con su orden de Strahler y calcula el caudal pico de cada quebrada para una lluvia, con el método del número de curva y el tiempo de Kirpich.', async () => {
    await h.tap('[data-t=queb]', 400); await h.tap('[data-net]', 300);
    await h.espera(() => /m³\/s|quebradas/i.test(document.querySelector('#main [data-netout], #main [data-qout], #main')?.innerText || ''), 90000);
    await h.bajar(400, 14);
  });
  await h.say('Todo se guarda como análisis del lote, y con Imagen del 3D sacas una captura para el informe.', () => h.bajar(300, 10));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/gemelo/${h.ID.L3}`, 1800); } });

E(1, 'p1_entorno', 'Sol, viento y entorno del lote', async (h) => {
  await h.say('Sol, viento y entorno del lote. En la pestaña Sol ves la trayectoria del sol para cualquier fecha: amanecer, atardecer, horas de luz y la altura del sol a cada hora.', async () => {
    const r = h.pg.locator('[data-hour]'); for (const v of [7, 9, 11, 13, 15]) { await r.evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, v); await h.sleep(450); }
  });
  await h.say('En Sombras, la app usa el relieve para calcular qué parte del lote queda en sombra a una hora, y cuántas horas de sol directo recibe en el día.', async () => {
    await h.tap('[data-tab="sombra"]', 300); await h.tap('[data-shd]', 300);
    await h.espera(() => /Sol directo/.test(document.querySelector('[data-out="sombra"]')?.innerText || ''), 200000); await h.ver('[data-out="sombra"]', 'center');
  });
  await h.say('En Viento, la rosa de vientos de los últimos 12 meses con datos ERA5: de dónde viene el viento, las calmas y las mejores horas para fumigar.', async () => {
    await h.tap('[data-tab="viento"]', 300); await h.tap('[data-wind]', 300);
    await h.espera(() => /Viento dominante/.test(document.querySelector('[data-out="viento"]')?.innerText || ''), 120000); await h.ver('[data-out="viento"]', 'center');
  });
  await h.say('En Entorno, OpenStreetMap: la vía, el agua y el poblado más cercanos, y la red eléctrica. Se pasa al SIG o se descarga en GeoJSON.', async () => {
    await h.tap('[data-tab="entorno"]', 300); await h.elegir('[data-rad]', '2'); await h.tap('[data-osm]', 300);
    await h.espera(() => /Vía más cercana/.test(document.querySelector('[data-out="entorno"]')?.innerText || ''), 160000); await h.ver('[data-out="entorno"]', 'center');
  });
  await h.say('Y Análisis junta todo en un informe del sitio con recomendaciones, que queda guardado en el lote.', async () => {
    await h.tap('[data-tab="informe"]', 300); await h.tap('[data-inf]', 300);
    await h.espera(() => /Recomendaciones/.test(document.querySelector('[data-out="informe"]')?.innerText || ''), 120000); await h.ver('[data-out="informe"]', 'start'); await h.bajar(400, 14);
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/entorno/${h.ID.L1}`, 2000); } });

E(1, 'p1_calendario', 'Calendario agrícola', async (h) => {
  await h.say('El calendario agrícola junta en un mes las tareas, las labores, las notas y las fechas de cosecha. Los íconos en cada día dicen qué hay.', () => h.sleep(800));
  await h.say('Toca un día para ver su detalle, o agrega una tarea para esa fecha. Las flechas cambian de mes.', async () => { const d = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10); await h.tap(`[data-day="${d}"]`, 900); await h.bajar(400, 14); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/calendario`, 1500); } });

// ============================== 2. MEDIR EN CAMPO ==============================
E(2, 'p2_arbol', 'Árboles y CO₂: medir un árbol', async (h) => {
  const p = h.ID.pid;
  await h.say('Bloque 2, Medir en campo. Empezamos con un árbol de sombrío del café. Abre Árbol: el código y el número se ponen solos.', async () => { await h.texto('#main [name="code"]', 'S019'); });
  await h.say('Escribe la especie, el lote y toma el GPS. Con la hilera y el número, la app también puede ubicar el árbol por el marco de plantación cuando el GPS falla bajo el dosel.', async () => {
    await h.texto('#main [name="species"]', 'Cordia alliodora'); await h.elegir('#main [name="lotID"]', h.ID.L1); await h.tap('[data-gps]', 1500);
  });
  await h.say('Mide el DAP con cinta diamétrica a 1,30 metros y escribe la altura y el diámetro de copa. La altura también se mide con el clinómetro del celular.', async () => {
    await h.texto('#main [name="dbhCm"]', '34.5'); await h.poner({ heightM: 15.2, crownDiameterM: 7.4 }); await h.ver('#main [name="heightM"]');
  });
  await h.say('Al guardar, la app calcula la biomasa aérea con la ecuación pantropical de Chave 2014, la convierte en carbono y en CO₂ equivalente, con su intervalo de confianza.', async () => { await h.tap('[data-save]', 1500); await h.bajar(300, 10); });
  await h.say('La lista de árboles muestra el resumen del inventario: número de árboles, DAP y altura medios y el CO₂ total. Se exporta en CSV.', async () => { await h.go(`#/p/${p}/l/tree`, 1400); await h.bajar(400, 16); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/e/tree/nuevo`, 1500); } });

E(2, 'p2_clino', 'Clinómetro: altura con el celular', async (h) => {
  const or = (b) => h.pg.evaluate((v) => window.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta: v, gamma: 0, alpha: 0 })), b);
  await h.say('El clinómetro mide la altura del árbol con el sensor de inclinación del celular. Escribe la distancia horizontal al tronco y activa los sensores.', async () => { await h.tap('[data-o]', 900); await h.texto('.modal [data-d]', '12'); await h.tap('.modal [data-start]', 600); });
  await h.say('Apunta la cruz a la base del árbol y toca Fijar base.', async () => { for (let b = 90; b >= 83; b -= 0.5) { await or(b); await h.sleep(60); } await h.tap('.modal [data-base]', 400); });
  await h.say('Luego apunta a la punta de la copa y toca Fijar copa. La altura sale de la distancia por la diferencia de tangentes de los dos ángulos.', async () => { for (let b = 83; b <= 132; b += 1) { await or(b); await h.sleep(45); } await h.tap('.modal [data-top]', 600); });
  await h.say('Con Usar esta altura queda guardada en el árbol.', () => h.ver('.modal [data-ok]'));
}, { antes: async (h) => { await h.go('#/t/clino', 1200); } });

E(2, 'p2_lidar', 'LiDAR del iPhone (app nativa)', async (h) => {
  const p = h.ID.pid;
  await h.say('En la app nativa del iPhone Pro, Lumetra usa el sensor LiDAR. Árbol con LiDAR mide el DAP ajustando un círculo a la nube de puntos del tronco, y la altura.', () => h.sleep(600));
  await h.say('Acopio con LiDAR escanea un montón de material y calcula su volumen; Canal con LiDAR levanta el perfil de una sección; y el Escáner 3D guarda la malla del entorno.', async () => { await h.go(`#/p/${p}/nativa/acopio`, 1300); });
  await h.say('En la versión web estas cuatro funciones aparecen con un celular y el aviso No disponible en la versión web, porque el navegador no da acceso al LiDAR. En la app se abren directo.', async () => { await h.go(`#/p/${p}/nativa/escaner`, 1300); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/nativa/arbol`, 1300); } });

E(2, 'p2_ia', 'IA de enfermedades', async (h) => {
  await h.say('La IA de enfermedades diagnostica con una foto de la hoja, sin señal, porque el modelo se guarda en el teléfono. Primero elige el cultivo; aquí, plátano.', async () => { await h.tap('[data-cc=platano]', 1200); await h.ver('[data-meta]'); });
  await h.say('Cada cultivo muestra su exactitud medida en fotos que el modelo nunca vio. Solo se publican los cultivos con 90 por ciento o más; los demás siguen en entrenamiento.', () => h.sleep(400));
  await h.say('Toma la foto de una sola hoja, de cerca y de día. La app revisa primero que la foto sirva y luego da el diagnóstico con su certeza.', async () => {
    const dir = h.fotos; const f = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^Banana.*\.jpe?g$/i.test(x)) : [];
    if (!f.length) throw new Error('sin foto de plátano');
    await h.pg.setInputFiles('input[data-cam] >> nth=1', path.join(dir, f[0]));
    await h.espera(() => !!document.querySelector('[data-out] .diag'), 60000); await h.ver('[data-out]', 'start');
  });
  await h.say('Si la certeza es menor al 90 por ciento, o la foto no es una hoja, la app lo dice y no recomienda nada. Así se evitan aplicaciones innecesarias.', () => h.bajar(400, 14));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/ia`, 2000); } });

E(2, 'p2_notas', 'Notas de campo y ruta para visitarlas', async (h) => {
  const p = h.ID.pid;
  await h.say('Notas de campo: lo que ves en el recorrido, con foto, GPS, lote y fecha, aunque no haya señal. En el mapa están las notas abiertas de la finca.', () => h.sleep(1200));
  await h.say('Toca Nueva nota. Elige la categoría, escribe un título, la severidad y qué hacer.', async () => {
    await h.tap('[data-new-nofoto]', 1200); await h.elegir('#main [data-k=category]', 'maleza'); await h.texto('#main [data-k=title]', 'Coquito en la entrada del lote'); await h.elegir('#main [data-k=lotID]', h.ID.L1); await h.elegir('#main [data-k=severity]', '1');
    await h.texto('#main [data-k=text]', 'Aplicar control antes de la floración.'); await h.tap('[data-save]', 1200);
  });
  await h.say('Ruta para visitarlas ordena las notas abiertas en el camino más corto, para recorrerlas en una sola salida. También se exportan en KML, CSV y SHP.', async () => { await h.go(`#/p/${p}/notas`, 1500); await h.tap('[data-route]', 1500); await h.bajar(300, 10); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/notas`, 2000); } });

E(2, 'p2_sanidad', 'Cultivo y sanidad (monitoreo)', async (h) => {
  await h.say('Cultivo y sanidad es el monitoreo del cultivo: etapa fenológica, altura y el problema encontrado, con su incidencia y severidad.', async () => { await h.elegir('#main [name="crop"]', 'Café'); await h.elegir('#main [name="lotID"]', h.ID.L1); await h.elegir('#main [name="stage"]', 'Fruto verde'); });
  await h.say('Por ejemplo, roya: tipo Enfermedad, incidencia del 12 por ciento y severidad 2. Con la foto, la app calcula además la cobertura verde y los índices de color.', async () => {
    await h.elegir('#main [name="problemType"]', 'Enfermedad'); await h.texto('#main [name="problemName"]', 'Roya'); await h.poner({ incidencePct: 12 }); await h.elegir('#main [name="severity"]', '2').catch(() => {});
    const dir = h.fotos; const f = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^Coffee.*\.jpe?g$/i.test(x)) : [];
    if (f.length) { const fc = h.pg.waitForEvent('filechooser', { timeout: 8000 }); await h.tap('[data-photo]', 200); await (await fc).setFiles(path.join(dir, f[0])); await h.sleep(2500); }
  });
  await h.say('Con estos monitoreos la app arma la curva de la plaga en el tiempo y genera los consejos del lote.', async () => { await h.tap('[data-save]', 1500); await h.bajar(300, 10); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/e/crop/nuevo`, 1500); } });

E(2, 'p2_suelo_fertil', 'Muestras de suelo, fertilización y cal', async (h) => {
  const p = h.ID.pid;
  await h.say('Muestras de suelo: cada muestra con su código, GPS, profundidad y los resultados del laboratorio. En la finca ya hay nueve muestras del lote de café.', async () => { await h.go(`#/p/${p}/l/soil`, 1300); await h.bajar(300, 12); });
  await h.say('Fertilización y cal usa esos resultados. Puedes tomarle foto al reporte del laboratorio, o escribir el pH, la materia orgánica, el fósforo, las bases y el aluminio.', async () => {
    await h.go(`#/p/${p}/fertil`, 1500); await h.poner({ ph: 4.8, om: 4.2, p: 9, k: 0.18, ca: 1.6, mg: 0.45, al: 1.3 }); await h.ver('[data-k=al]');
  });
  await h.say('Con el cultivo y el rendimiento esperado, la app calcula la cal para bajar la saturación de aluminio y las dosis de nitrógeno, fósforo y potasio, en kilos por hectárea y en bultos de fertilizante.', async () => { await h.elegir('[data-k=crop]', 'Café'); await h.poner({ y: 2.5 }); await h.bajar(700, 24); });
  await h.bajar(600, 20);
  await h.say('Guardar plan deja el plan en el lote, y sirve para las labores y los costos.', () => h.ver('[data-save]'));
});

E(2, 'p2_ubicacion', 'Ubicación precisa sin RTK', async (h) => {
  const p = h.ID.pid;
  await h.say('El GPS del celular tiene un error de 3 a 5 metros. Ubicación precisa sin RTK junta varios métodos para mejorarlo, probados por simulación.', () => h.bajar(500, 18));
  await h.say('El más usado es promediar: quédate quieto entre 30 segundos y 5 minutos, y la app filtra las lecturas malas y promedia. Al final da la coordenada y su error del 95 por ciento.', async () => {
    await h.go('#/t/gps', 1200); await h.elegir('[data-secs]', '30'); await h.tap('[data-go]', 300);
    await h.espera(() => !document.querySelector('[data-savebox]')?.hidden, 60000); await h.bajar(300, 10);
  });
  await h.say('Si tienes un receptor RTK por Bluetooth, en Perfil, Dispositivos, lo conectas y todas las herramientas usan su posición automáticamente.', () => h.sleep(300));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/ubicacion`, 1500); } });

E(2, 'p2_carbono', 'Carbono MRV y créditos', async (h) => {
  const p = h.ID.pid;
  await h.say('Carbono MRV convierte el inventario de árboles en un proyecto de carbono, con incertidumbre y créditos estimados.', () => h.sleep(500));
  await h.say('Crea el proyecto: nombre, estándar, por ejemplo Verra VM0047, el año de inicio, el porcentaje de reserva y los estratos con su área.', async () => {
    await h.tap('[data-new]', 1300); await h.texto('#main [data-k=name]', 'Sombrío café La Esperanza'); await h.elegir('#main [data-k=method]', 'VM0047');
    await h.poner({ creditYears: 30, bufferPct: 15, priceUSD: 18 }); await h.poner({ st_name: 'Café con sombrío' }).catch(() => {}); await h.poner({ st_area: 4.9 }).catch(() => {}); await h.bajar(500, 18);
  });
  await h.say('Al guardar, la app calcula el carbono por estrato con el árbol medido, el intervalo de confianza, el descuento por incertidumbre y la reserva, y estima los créditos y su valor.', async () => { await h.tap('[data-save]', 1800); await h.arriba(); await h.bajar(600, 20); });
  await h.say('Las parcelas permanentes se remiden cada año y el informe MRV sale en PDF, listo para el registro en RENARE.', () => h.bajar(500, 18));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/carbono`, 1500); } });

E(2, 'p2_tareas', 'Tareas, voz y formularios', async (h) => {
  const p = h.ID.pid;
  await h.say('Tareas de campo: asigna un trabajo a una persona del equipo, con lote, fecha límite y prioridad. Cuando la termina, el dueño la aprueba.', () => h.sleep(500));
  await h.say('Nueva tarea: escribe qué hacer, el tipo, el lote y quién la hace, y guarda.', async () => {
    await h.tap('[data-new]', 1300); await h.texto('#main [data-k=title]', 'Fertilizar el lote 2'); await h.elegir('#main [data-k=type]', 'Fertilización'); await h.elegir('#main [data-k=lotID]', h.ID.L2); await h.texto('#main [data-k=assignee]', 'Luis'); await h.tap('[data-save]', 1300);
  });
  await h.say('Las tareas aparecen en el calendario y se exportan al calendario del celular en formato ics.', async () => { await h.go(`#/p/${p}/tareas`, 1200); await h.bajar(300, 10); });
  await h.say('Notas de voz: graba lo que ves con las manos ocupadas. Queda el audio, el GPS y el texto dictado, y con un toque se vuelve tarea o nota de campo.', async () => { await h.go(`#/p/${p}/voz`, 1100); await h.tap('[data-text]', 1200); await h.texto('#main [data-k=title]', 'Revisión de sombrío'); await h.texto('#main [data-k=transcript]', 'Hay que podar los guamos del lote uno antes de la cosecha.'); await h.tap('[data-save]', 1000); });
  await h.say('Y Formularios propios: arma tus formularios de campo o usa una plantilla, como el conteo de broca del café. Se llenan sin señal y salen en Excel.', async () => { await h.go(`#/p/${p}/formularios`, 1200); await h.tap('[data-tpl="Conteo de broca (café)"]', 1500); await h.bajar(500, 18); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/tareas`, 1300); } });

// ============================== 3. MAQUINARIA Y COSECHA ==============================
E(3, 'p3_recorrido', 'Recorrido del tractor', async (h) => {
  await h.say('Bloque 3, Maquinaria y cosecha. Para el recorrido del tractor pones un celular en un soporte de la cabina con esta pantalla abierta.', () => h.sleep(400));
  await h.say('Escribe el nombre, el lote, la labor y el ancho de trabajo del implemento; aquí una abonadora de 6 metros en el lote de maíz.', async () => { await h.texto('#main [name="name"]', 'Abonada maíz'); await h.elegir('#main [name="lotID"]', h.ID.L2); await h.elegir('#main [name="operation"]', 'Fertilización'); await h.poner({ implementWidthM: 6, live: '' }); });
  const la0 = 2.98635, la1 = 2.98765, lon0 = -75.30165, step = 6 / (111320 * Math.cos(2.987 * Math.PI / 180));
  let ts = Date.now(), k = 0;
  const pasar = async (n, puntos = 22) => { for (let q = 0; q < n; q++, k++) { const lon = lon0 + k * step * 0.96, sube = k % 2 === 0; for (let j = 0; j <= puntos; j++) { const f = j / puntos; ts += 2000; await h.emit(sube ? la0 + (la1 - la0) * f : la1 - (la1 - la0) * f, lon, 3, ts); await h.sleep(70); } } };
  await h.say('Toca Empezar a grabar. El trazo verde es el área trabajada; arriba ves la velocidad, el área neta, el traslape y el rendimiento en hectáreas por hora.', async () => { await h.emit(la0, lon0, 0, ts); await h.tap('[data-start]', 800); await h.arriba(); await pasar(2); });
  await h.say('Con el botón del implemento marcas cuándo vas en tránsito: ese tramo no suma área.', async () => { await h.tap('[data-w]', 600); await h.arriba(); await pasar(1); await h.tap('[data-w]', 300); await h.arriba(); });
  await h.say('Los botones de eventos marcan en el punto exacto la maleza, una plaga, una piedra o un encharcamiento.', async () => { await h.tap('[data-ev="maleza"]', 800); await h.arriba(); await pasar(1); await h.tap('[data-ev="piedra"]', 800); await h.arriba(); await pasar(1); });
  await h.say('Sin señal sigue grabando en el teléfono. Al terminar, guarda el recorrido con su cobertura del lote y sus traslapes, y se exporta en KML, SHP o CSV.', async () => { await h.tap('[data-end]', 900); await h.tap('.modal [data-a=ok]', 2000); await h.bajar(400, 14); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/recorrido/nuevo`, 1500); } });

E(3, 'p3_monitor', 'Monitor en vivo', async (h) => {
  await h.say('Monitor en vivo: en otro celular o en el PC escribes el código de seis letras que muestra el celular del tractor, y sigues su posición y su trazo en tiempo real.', async () => { await h.texto('[data-code]', 'KTRAMV'); });
  await h.say('Si no hay internet en el campo, conecta los dos equipos al punto de acceso del celular del tractor y lee su código QR: funciona sin nube.', () => h.ver('[data-local]'));
}, { antes: async (h) => { await h.go('#/monitor', 1500); } });

E(3, 'p3_rendimiento', 'Pesajes y mapa de rendimiento', async (h) => {
  const p = h.ID.pid;
  await h.say('Pesajes: cada pesaje se guarda donde se cosechó, con GPS, recolector y unidad: kilos, arrobas, bultos o cargas.', async () => { await h.poner({ amount: 96, areaM2: 100 }); await h.texto('#main [name="picker"]', 'Marta'); await h.elegir('#main [name="lotID"]', h.ID.L2); await h.ver('#main [name="amount"]'); });
  await h.say('Con tres o más pesajes con GPS, la app interpola el mapa de rendimiento del lote y da la media, el rango y el coeficiente de variación.', async () => { await h.tap('[data-save]', 1000); await h.go(`#/p/${p}/rendimiento`, 1500); await h.elegir('[data-lot]', h.ID.L2); await h.sleep(1500); await h.bajar(450, 18); });
  await h.say('Las zonas de rendimiento se guardan como mapa del lote para compararlas con el NDVI. También importa el CSV del monitor de una cosechadora.', () => h.bajar(400, 14));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/e/harvest/nuevo`, 1500); } });

E(3, 'p3_costos', 'Labores, costos y margen por lote', async (h) => {
  const p = h.ID.pid;
  await h.say('Labores y costos: cada labor con fecha, lote, producto, dosis, horas de trabajo y costo. Aquí registramos una aplicación de fungicida en el café.', async () => {
    await h.elegir('#main [name="type"]', 'Aplicación fitosanitaria'); await h.elegir('#main [name="lotID"]', h.ID.L1); await h.texto('#main [name="product"]', 'Fungicida cúprico'); await h.poner({ dose: 2, areaHa: 4.9, laborHours: 12, costCOP: 540000 }); await h.tap('[data-save]', 1100);
  });
  await h.say('En Costos por lote ves el costo por hectárea de cada lote. Agregas costos por categoría y escribes el precio de venta para calcular ingreso, margen y relación beneficio costo.', async () => {
    await h.go(`#/p/${p}/costos/${h.ID.L2}`, 1800); await h.poner({ cat: 'Insumos' }); await h.texto('[data-k=cname]', 'Semilla'); await h.poner({ cop: 380000 }); await h.tap('[data-add]', 1500); await h.texto('[data-k=price]', '1450'); await h.sleep(1500); await h.bajar(400, 14);
  });
  await h.say('En rojo quedan los lotes con margen negativo: así se ve rápido dónde se pierde plata.', () => h.bajar(400, 14));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/e/activity/nuevo`, 1500); } });

E(3, 'p3_calib', 'Calibrar la aspersora', async (h) => {
  await h.say('Calibrar la aspersora con el método del área conocida: aplica agua limpia en una franja medida, a tu paso normal, y mide cuánta agua gastaste.', () => h.sleep(400));
  await h.say('Aquí: 25 metros de largo por 1 metro de franja, y se gastaron 0,6 litros. Eso da 240 litros por hectárea de volumen de aplicación.', async () => { await h.texto('[data-k=largo]', '25'); await h.texto('[data-k=ancho]', '1'); await h.texto('[data-k=gasto]', '0.6'); });
  await h.say('Con la capacidad del tanque y la dosis del producto, la app dice cuánto producto echar por tanque y cuántos tanques necesitas para el área.', async () => { await h.texto('[data-k=dosis]', '1.5'); await h.texto('[data-k=area]', '4.9'); await h.bajar(300, 10); });
}, { antes: async (h) => { await h.go('#/t/calib', 1200); } });

E(3, 'p3_riego', 'Diseño de riego y ET₀', async (h) => {
  const p = h.ID.pid;
  await h.say('Diseño de riego por goteo: con la evapotranspiración, el coeficiente del cultivo y la cobertura, calcula la lámina, el agua por planta y el tiempo de riego.', async () => { await h.elegir('[data-k=lot]', h.ID.L1); await h.poner({ g_et0: 4.6, g_kc: 0.95, g_dp: 1.5, g_dh: 1.5, g_ng: 1, g_q: 2 }); await h.bajar(600, 20); });
  await h.bajar(500, 16);
  await h.say('Las otras pestañas diseñan aspersión, evalúan la uniformidad con una prueba de vasos en campo y dimensionan la tubería y la bomba con las pérdidas por fricción.', async () => { await h.arriba(); await h.tap('[data-tab=tubo]', 1000); await h.bajar(500, 16); });
  await h.say('La evapotranspiración de referencia se calcula con FAO 56 Penman Monteith a partir de los datos de una estación: temperaturas, humedad, viento y horas de sol.', async () => { await h.go(`#/p/${p}/eto`, 1300); await h.poner({ tmax: 33, tmin: 22, rhmax: 85, rhmin: 45, uz: 2, n: 7 }); await h.bajar(500, 18); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/riego`, 1500); } });

E(3, 'p3_cosecha_ensayos', 'Fecha de cosecha y ensayos en franjas', async (h) => {
  const p = h.ID.pid;
  await h.say('Fecha de cosecha ordena los lotes por fecha probable de cosecha: usa la curva NDVI del satélite cuando hay fechas guardadas, y si no, la siembra más el ciclo del cultivo.', () => h.bajar(300, 10));
  await h.say('Ensayos en franjas: compara dosis, variedades o productos en tu propio lote, con franjas en bloques al azar.', async () => { await h.go(`#/p/${p}/ensayos`, 1500); await h.texto('[data-name]', 'Dosis de N 2026B'); await h.elegir('[data-lot]', h.ID.L2); await h.texto('[data-prod]', 'Urea 46 %'); });
  await h.say('Diseñar franjas las dibuja sobre el lote; exportas el SHP con el campo RATE a la consola, cosechas cada franja y la app hace el ANOVA y dice cuál dosis deja más plata.', async () => { await h.tap('[data-design]', 1800); await h.bajar(400, 14); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/cosecha`, 1500); } });

E(3, 'p3_maquinaria', 'Maquinaria e inventario', async (h) => {
  const p = h.ID.pid;
  await h.say('Maquinaria y mantenimiento: registra cada equipo con su horómetro, combustible y cada cuántas horas lleva servicio.', async () => {
    await h.tap('[data-new]', 1300); h.maq = await h.hash(); await h.bajar(600, 18); await h.texto('#main [data-k=name]', 'Tractor John Deere 5075E'); await h.elegir('#main [data-k=type]', 'Tractor'); await h.poner({ serviceEveryH: 250, lastServiceH: 1200 }); await h.tap('[data-save]', 1200);
  });
  await h.say('En la bitácora del equipo anotas las jornadas, el combustible y las fallas. La app calcula el consumo, el costo por hora y avisa cuando se acerca el mantenimiento.', async () => { await h.go(h.maq, 1300); await h.ver('#main [data-k=lg_meter]'); await h.poner({ lg_meter: 1236, lg_hours: 8, lg_fuel: 28, lg_cost: 300000 }); await h.tap('[data-log]', 1300); await h.arriba(); });
  await h.say('Inventario de insumos: fertilizantes, agroquímicos y semillas, con existencias, costo promedio y vencimiento. Cada salida se carga al lote y a la labor.', async () => {
    await h.go(`#/p/${p}/inventario`, 1200); await h.tap('[data-new]', 1300); h.ins = await h.hash(); await h.bajar(500, 16); await h.texto('#main [data-k=name]', 'Urea 46 %'); await h.elegir('#main [data-k=category]', 'Fertilizante'); await h.poner({ unit: 'kg', minStock: 100, unitCostCOP: 3100 }); await h.tap('[data-save]', 1200);
    await h.go(h.ins, 1300); await h.ver('#main [data-k=mv_type]'); await h.poner({ mv_type: 'entrada', mv_qty: 500, mv_cost: 3100 }); await h.tap('[data-mv]', 1300); await h.arriba();
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/maquinaria`, 1300); } });

// ============================== 4. SATÉLITE Y DRONES ==============================
E(4, 'p4_satelite', 'Satélite: índices y fechas', async (h) => {
  await h.say('Bloque 4, Satélite y drones. Lumetra usa imágenes Sentinel 2, que pasan cada cinco días con píxeles de 10 metros. Son gratis y no necesitan cuenta.', () => h.sleep(600));
  await h.say('Elige el índice y el período, y toca Buscar fechas despejadas: la app descarta las fechas con nubes sobre el lote.', async () => {
    await h.tap('[data-t="img"]', 300); await h.tap('[data-dates]', 300);
    await h.espera(() => document.querySelectorAll('#main [data-d]').length > 0, 150000); await h.ver('#main [data-d]');
  });
  await h.say('Toca una fecha y aparece el mapa del índice sobre el lote, con su media y su rango. El NDVI mide el vigor; el NDRE, la clorofila; el NDMI, el agua en la hoja.', async () => {
    await h.tap('#main [data-d] >> nth=0', 300);
    await h.espera(() => { const t = document.querySelector('[data-info]')?.innerText || ''; return /media\s+\d/.test(t) && !/Descargando/.test(t); }, 120000); await h.arriba();
  });
  await h.say('Guardar esta fecha como mapa deja el mapa en el teléfono. Guardamos dos fechas para compararlas.', async () => {
    await h.tap('[data-savedate]', 2500); await h.tap('#main [data-d] >> nth=1', 300);
    await h.espera(() => { const t = document.querySelector('[data-info]')?.innerText || ''; return /media\s+\d/.test(t) && !/Descargando/.test(t); }, 120000); await h.tap('[data-savedate]', 2000);
  });
  await h.say('Color real muestra la foto del satélite tal cual, y Comparar resta dos fechas para ver qué zonas mejoraron o empeoraron.', async () => {
    await h.tap('[data-tc]', 300); await h.espera(() => /Color real/i.test(document.querySelector('[data-leg]')?.innerText || ''), 90000); await h.arriba();
    await h.tap('[data-cmp]', 300); await h.espera(() => /\d,\d/.test(document.querySelector('[data-cmpout]')?.innerText || ''), 150000); await h.ver('[data-cmpout]');
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/sat/${h.ID.L1}`, 2500); } });

E(4, 'p4_zonas', 'Zonas de manejo, dosis variable y muestreo', async (h) => {
  const p = h.ID.pid;
  await h.say('Zonas débiles marca las partes del lote que están por debajo de lo normal, para ir a revisarlas.', async () => {
    await h.tap('[data-t="deb"]', 300); await h.tap('[data-deb]', 300); await h.espera(() => /\d/.test(document.querySelector('[data-debout]')?.innerText || ''), 180000); await h.arriba();
  });
  await h.say('Zonas de productividad junta varias fechas y divide el lote en zonas alta, media y baja, que se mantienen en el tiempo.', async () => {
    await h.tap('[data-t="zon"]', 300); await h.tap('[data-zrun]', 300); await h.espera(() => /\d,\d|\d+\s*ha/.test(document.querySelector('[data-zout]')?.innerText || ''), 240000); await h.arriba(); await h.tap('[data-zsave]', 1500).catch(() => {});
  });
  await h.say('Dosis variable convierte las zonas en una prescripción: escribes la dosis de cada zona y descargas el SHP con el campo RATE para la consola del tractor o el dron.', async () => {
    await h.go(`#/p/${p}/sat/${h.ID.L1}`, 2200); await h.tap('[data-t="rx"]', 400); await h.tap('[data-rcalc]', 300); await h.espera(() => /\d+(,\d+)?\s*ha/.test(document.querySelector('[data-rout]')?.innerText || ''), 60000); await h.ver('[data-rout]');
  });
  await h.say('Y Muestreo de suelo pone puntos de muestreo dentro de cada zona, con su código, para ir con el GPS.', async () => {
    await h.arriba(); await h.tap('[data-t="mue"]', 300); await h.tap('[data-mrun]', 300); await h.espera(() => /Z\d-\d/.test(document.querySelector('[data-mout]')?.innerText || ''), 60000); await h.ver('[data-mout]');
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/sat/${h.ID.L1}`, 2500); } });

E(4, 'p4_historial', 'Comparar fechas e historial', async (h) => {
  const p = h.ID.pid;
  await h.say('Comparar fechas e historial: cualquier dato contra su historia. Eliges el índice o la variable y el lote, y ves la curva en el tiempo, este año contra los anteriores.', async () => { await h.elegir('[data-l]', h.ID.L1); await h.tap('[data-cmp]', 1500); await h.bajar(500, 18); });
  await h.say('También compara dos períodos lado a lado. Funciona con NDVI, rendimiento, árboles, suelo, sanidad, lluvia y costos.', () => h.bajar(500, 18));
  await h.say('Comparar mapas pone dos mapas del mismo lote con una cortina que se desliza, y el mapa de diferencias.', async () => { await h.go(`#/p/${p}/comparar/${h.ID.L1}`, 2500); await h.espera(() => /\d+,\d/.test(document.querySelector('#main')?.innerText || ''), 60000); await h.bajar(300, 10); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/historial`, 1500); } });

E(4, 'p4_capas', 'Capas de suelo → zonas', async (h) => {
  await h.say('Capas de suelo a zonas: convierte los análisis de suelo con GPS, o un archivo de conductividad eléctrica, en un mapa interpolado.', async () => { await h.elegir('[data-lot]', h.ID.L1); await h.elegir('[data-src]', 'soil'); await h.elegir('[data-prop]', 'pH'); });
  await h.say('Toca Interpolar. Con las nueve muestras de pH del lote, la app arma el mapa por distancia inversa y lo divide en zonas, que sirven para encalar con dosis variable.', async () => { await h.tap('[data-run]', 2500); await h.bajar(400, 14); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/capas`, 1500); } });

E(4, 'p4_indices3', 'NDVI, NDMI y NDRE con diagnóstico', async (h) => {
  await h.say('NDVI, NDMI y NDRE: los tres mapas del mismo lote y la misma fecha, uno al lado del otro, porque confundirlos cuesta cosecha.', async () => {
    await h.sleep(2500); const vacio = await h.pg.evaluate(() => !(document.querySelector('#main [data-out]')?.innerText || '').trim()); if (vacio) await h.tap('[data-go]', 300);
    await h.espera(() => /Diagnóstico combinado/i.test(document.querySelector('#main')?.innerText || '') || /Error/.test(document.querySelector('#main [data-out]')?.innerText || ''), 300000);
  });
  await h.say('El NDVI mide el vigor, el NDMI el agua dentro de la hoja y el NDRE la clorofila y el nitrógeno. El diagnóstico combinado explica qué significa cada zona.', () => h.bajar(700, 24));
  await h.bajar(700, 24);
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/indices3/${h.ID.L1}`, 1500); } });

E(4, 'p4_cambios', 'Cambios entre fechas y qué satélite sirve', async (h) => {
  const p = h.ID.pid;
  await h.say('Cambios entre fechas clasifica cada píxel en agua, vegetación densa, pasto, suelo o construido, en dos fechas, y cuenta cuántas hectáreas cambiaron.', async () => {
    await h.elegir('[data-buf]', '0.5'); await h.tap('[data-go]', 300);
    await h.espera(() => /Matriz de cambio/i.test(document.querySelector('#main')?.innerText || '') || /Error/.test(document.querySelector('#main [data-out]')?.innerText || ''), 300000); await h.bajar(500, 18);
  });
  await h.say('La matriz de cambio dice, por ejemplo, cuánto bosque pasó a pasto. Sirve para verificar deforestación cero.', () => h.bajar(500, 18));
  await h.say('Y Qué satélite sirve cuenta cuántos píxeles puros caen dentro del lote con cada sensor: Sentinel, Landsat o imágenes comerciales, y cada cuánto pasan.', async () => { await h.go(`#/p/${p}/resolucion/${h.ID.L2}`, 2000); await h.tap('[data-g="10"]', 1200); await h.bajar(500, 18); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/cambios/${h.ID.L1}`, 1500); } });

E(4, 'p4_dron', 'Fotos de dron, telemetría y mosaico', async (h) => {
  const p = h.ID.pid;
  await h.say('Fotos de dron y cámara: sube las fotos como vengan, desordenadas, de varios vuelos o del celular. La app las ordena por equipo, hora y GPS y lee todos sus metadatos.', () => h.sleep(500));
  await h.say('Aquí subimos 18 fotos reales de un dron DJI. La app arma el vuelo, la trayectoria y la telemetría: altura, velocidad y distancia, y lo pasa como recorrido.', async () => {
    const dir = process.env.FOTOS_DJI || ''; const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f)).sort().map((f) => path.join(dir, f)) : [];
    if (!files.length) throw new Error('sin fotos DJI');
    await h.pg.setInputFiles('input[data-in] >> nth=2', files);
    for (let i = 0; i < 90 && !(await h.core(`return c.list('flight', a).some((f) => f.telJSON);`, p)); i++) { await h.sleep(1000); if (i === 3) h.log('   (procesando fotos)'); }
    const fid = await h.core(`return c.list('flight', a).find((f) => f.telJSON)?.id;`, p); h.ID.fid = fid;
    await h.go(`#/p/${p}/dron/${fid}`, 2500);
  });
  await h.say('El mapa muestra cada foto en su sitio. Desde aquí se hace el mosaico rápido, los índices de color, la IA sobre las fotos y los puntos de control.', () => h.bajar(500, 18));
  await h.say('En Telemetría están las gráficas del vuelo, que se descargan en CSV y GPX. Para un ortomosaico profesional, la app lo procesa con OpenDroneMap en la nube.', async () => { await h.arriba(); await h.tap('[data-t="tel"]', 1500); await h.bajar(500, 18); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/dron`, 1500); } });

E(4, 'p4_termica_vuelo', 'Térmica con dron y plan de vuelo', async (h) => {
  const p = h.ID.pid;
  await h.say('Térmica con dron: busca piedras en el lote, paneles solares calientes, fugas de riego o animales en las fotos térmicas.', () => h.sleep(500));
  await h.say('Subes la foto térmica; la app detecta los puntos calientes y los ubica en el mapa. Luego la ruta te lleva a recogerlos.', async () => {
    const fc = h.pg.waitForEvent('filechooser', { timeout: 8000 }); await h.tap('[data-photos]', 200); await (await fc).setFiles(h.asset('termica_dron_DJI_0042.jpg')); await h.sleep(1500);
    await h.pg.fill('[data-lat]', '2.9895').catch(() => {}); await h.pg.fill('[data-lon]', '-75.3030').catch(() => {}); await h.tap('[data-run]', 1500).catch(() => {}); await h.bajar(300, 10);
  });
  await h.say('Plan de vuelo: para LiDAR o fotogrametría, calcula la franja, la separación entre líneas, la densidad de puntos o el tamaño de píxel, el tiempo y las baterías.', async () => { await h.go(`#/p/${p}/vuelo`, 1500); await h.elegir('[data-k=lot]', h.ID.L1); await h.poner({ altura: 60 }); await h.bajar(500, 18); });
  await h.say('Para un DJI Mini arma el plan 3D con cuadrícula y órbita, y descarga el KML del lote con las líneas de vuelo.', () => h.bajar(700, 24));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/piedras`, 1800); } });

E(4, 'p4_conteo', 'Conteo de plantas y censo con flecha', async (h) => {
  const p = h.ID.pid;
  await h.say('Conteo de plantas: sobre el mosaico del dron o la imagen satelital, la app encuentra el marco de siembra y marca cada sitio como planta, por confirmar o hueco.', async () => {
    await h.go(`#/p/${p}/conteo/nuevo?vuelo=${h.ID.palm.fid}`, 600);
    await h.espera(() => !!document.querySelector('[data-save]'), 60000); await h.bajar(300, 10);
  });
  await h.say('Aquí, un lote de palma en tresbolillo a 9 metros: cuenta las palmas, las que hay que confirmar y los huecos para resembrar.', () => h.bajar(400, 14));
  await h.say('Después, el censo palma a palma: escribes la línea y la palma, y una flecha con los metros te lleva hasta ella. Al llegar, el teléfono vibra.', async () => {
    await h.tap('[data-save]', 300); await h.espera(() => /\/conteo\/[^/n]/.test(location.hash) && !/nuevo/.test(location.hash), 15000);
    const rid = await h.pg.evaluate(() => location.hash.split('/').pop()); const rows = await h.core(`return JSON.parse(c.get(a).plantsJSON);`, rid);
    const p11 = rows.find((q) => q[0] === 1 && q[1] === 1), tgt = rows.find((q) => q[0] === 3 && q[1] === 2); h.ID.tgt = tgt;
    await h.emit(p11[2], p11[3], 0); await h.tap('[data-t="censo"]', 600); await h.tap('[data-start]', 1200);
    await h.pg.fill('[data-gl]', '3'); await h.pg.fill('[data-gp]', '2'); await h.tap('[data-goto]', 1200);
    for (let i = 1; i <= 8; i++) { await h.emit(p11[2] + (tgt[2] - p11[2]) * i / 8, p11[3] + (tgt[3] - p11[3]) * i / 8, 1); await h.sleep(500); }
  });
  await h.say('Marcas el estado de la palma, por ejemplo grado 3, y sigues con la siguiente. El censo se exporta en CSV, GeoJSON y KML.', async () => { await h.tap('[data-grade="3"]', 1000); await h.tap('[data-t="exp"]', 900); });
}, {
  antes: async (h) => {
    // mosaico sintético de palma en tresbolillo con huecos (el mismo de la prueba de los reels)
    h.ID.palm = await h.pg.evaluate(async ({ pid }) => {
      let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const SOIL = [150, 115, 80], LEAF = [55, 120, 40], YOUNG = [112, 118, 72], w = 600, hh = 500, ppm = 5, s = 9 * ppm, th = 17 * Math.PI / 180, data = new Uint8ClampedArray(w * hh * 4);
      for (let k = 0; k < w * hh; k++) { const n = (rnd() - 0.5) * 30; data[k * 4] = SOIL[0] + n; data[k * 4 + 1] = SOIL[1] + n; data[k * 4 + 2] = SOIL[2] + n; data[k * 4 + 3] = 255; }
      const a1 = [s * Math.cos(th), s * Math.sin(th)], a2 = [s * Math.cos(th + Math.PI / 3), s * Math.sin(th + Math.PI / 3)], o = [13, 21], margin = 60;
      for (let j = -20; j < 30; j++) for (let i = -20; i < 30; i++) {
        const x = o[0] + i * a1[0] + j * a2[0], y = o[1] + i * a1[1] + j * a2[1]; if (x < -40 || y < -40 || x > w + 40 || y > hh + 40) continue;
        const inner = x > margin && y > margin && x < w - margin && y < hh - margin, r = rnd(), st = !inner ? 'palma' : r < 0.07 ? 'hueco' : r < 0.14 ? 'confirmar' : 'palma'; if (st === 'hueco') continue;
        const R = st === 'palma' ? 3.6 * ppm : 1.1 * ppm, Cc = st === 'palma' ? LEAF : YOUNG;
        for (let yy = Math.floor(y - R); yy <= y + R; yy++) for (let xx = Math.floor(x - R); xx <= x + R; xx++) {
          if (xx < 0 || yy < 0 || xx >= w || yy >= hh) continue; const d = Math.hypot(xx - x, yy - y); if (d > R) continue;
          const k = yy * w + xx, sh = 1 - 0.35 * d / R; data[k * 4] = Cc[0] * sh + (rnd() - 0.5) * 16; data[k * 4 + 1] = Cc[1] * (0.8 + 0.2 * sh) + (rnd() - 0.5) * 16; data[k * 4 + 2] = Cc[2] * sh + (rnd() - 0.5) * 16;
        }
      }
      const cv = document.createElement('canvas'); cv.width = w; cv.height = hh; cv.getContext('2d').putImageData(new ImageData(data, w, hh), 0, 0);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png')), c = await import('./js/core.js'); await c.putFile('dron/palma/mosaic.png', blob);
      const lat0 = 2.9700, C = -75.2900, kx = 111320 * Math.cos(lat0 * Math.PI / 180), N = lat0 + 100 / 110574, W = C, Ee = C + 120 / kx, m = 62;
      const px = (X, Y) => [N - (Y / hh) * (N - lat0), W + (X / w) * (Ee - W)];
      const l = c.defaults('lot', pid); Object.assign(l, { name: 'Lote palma (ejemplo)', group: 'Ejemplos', crop: 'Palma', boundaryJSON: JSON.stringify([px(m, m), px(w - m, m), px(w - m, hh - m), px(m, hh - m)]) }); await c.save(l);
      const f = c.defaults('flight', pid); Object.assign(f, { name: 'Vuelo palma', lotID: l.id, mosaicFile: 'dron/palma/mosaic.png', mosaicBounds: JSON.stringify([[lat0, W], [N, Ee]]) }); await c.save(f);
      return { fid: f.id, lid: l.id };
    }, { pid: h.ID.pid });
  },
});

E(4, 'p4_imagen', 'Análisis de imagen y visor 3D', async (h) => {
  const p = h.ID.pid;
  await h.say('Análisis de imagen: sube una foto de dron, del celular o una captura satelital, escribe el tamaño del píxel y mide la cobertura de copa y el índice de verde visible.', async () => {
    await h.pg.fill('[data-gsd]', '10'); const fc = h.pg.waitForEvent('filechooser', { timeout: 8000 }); await h.tap('[data-pick]', 200); await (await fc).setFiles(h.dato('web/tests/datos/OSBS_029.png'));
    await h.espera(() => !!document.querySelector('[data-v="crowns"]'), 20000); await h.ver('[data-box]');
  });
  await h.say('Copas encuentra cada árbol por separado, y si tocas un objeto la app lo recorta y mide su área, como un segmentador.', async () => {
    await h.tap('[data-v="crowns"]', 1500); const cv = h.pg.locator('[data-box] canvas'); const b = await cv.boundingBox(); await cv.click({ position: { x: b.width * 215 / 400, y: b.height * 78.5 / 400 } }); await h.sleep(1200); await h.bajar(300, 10);
  });
  await h.say('El visor 3D abre nubes de puntos LAS o PLY, del dron LiDAR, del análisis en R o del escáner del iPhone, y las colorea por altura, clase o color real.', async () => {
    await h.go('#/visor', 1200); const fc = h.pg.waitForEvent('filechooser', { timeout: 8000 }); await h.tap('[data-open]', 200); await (await fc).setFiles(h.asset('parcela_agroforestal_ascii.ply')); await h.sleep(3000);
  });
  await h.say('Gira con un dedo, acerca con dos, y toca dos puntos para medir distancias y alturas dentro de la nube.', async () => {
    const c = h.pg.locator('#main canvas').first(); const b = await c.boundingBox(); await h.pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await h.pg.mouse.down(); for (let i = 0; i < 25; i++) { await h.pg.mouse.move(b.x + b.width / 2 + i * 6, b.y + b.height / 2 + i * 1.5); await h.sleep(35); } await h.pg.mouse.up();
    await h.elegir('[data-mode]', 'rgb'); await h.sleep(1000);
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/imagen`, 1200); } });

// ============================== 5. ANÁLISIS Y ENTREGA ==============================
E(5, 'p5_sig', 'SIG tipo ArcGIS (en el PC)', async (h) => {
  const p = h.ID.pid, pg = h.pg;
  const abrir = async (modo, espera) => { for (let i = 0; i < 3; i++) { if (await pg.$(espera)) return; await h.tap(`[data-mode="${modo}"]`, 600); } };
  const elegir = (sel, texto) => pg.evaluate(([s, t]) => { const el = document.querySelector(`.sg-form [data-${s}]`); const o = el && [...el.options].find((o) => o.textContent.includes(t)); if (o) { el.value = o.value; el.dispatchEvent(new Event('change', { bubbles: true })); } return !!o; }, [sel, texto]);
  const herr = async (k, sets, espera = 90000) => {
    if (!(await pg.$(`[data-t="${k}"]`))) { const back = await pg.$('.sg-form [data-back]'); if (back) { await back.click(); await h.sleep(400); } }
    await abrir('tools', `[data-t="${k}"]`); await h.tap(`[data-t="${k}"]`, 600);
    for (const [s, v] of Object.entries(sets)) { if (['a', 'b', 'g', 'x', 'm', 'f'].includes(s)) await elegir(s, v); else await pg.fill(`.sg-form [data-${s}]`, String(v)); await h.sleep(250); }
    await h.tap('.sg-form [data-run]', 300);
    await h.espera(() => document.querySelector('.sg-form [data-run]')?.textContent === 'Ejecutar', espera);
  };
  await h.say('Bloque 5, Análisis y entrega. En el PC la app es la misma, con más espacio. Este es el SIG: capas, geoprocesos e impresión de mapas, al estilo de ArcGIS o QGIS, en coordenadas MAGNA SIRGAS Origen Nacional.', () => h.sleep(800));
  await h.say('Con Añadir importas Shapefile, KML, GeoPackage, GeoJSON, CSV o GeoTIFF. Aquí, las muestras de suelo del lote en GeoJSON.', async () => {
    await abrir('add', '.sg-tools [data-a="file"]'); const fc = pg.waitForEvent('filechooser', { timeout: 8000 }); await h.tap('.sg-tools [data-a="file"]', 200); await (await fc).setFiles(h.ID.geojson); await h.sleep(2500);
    for (let i = 0; i < 3; i++) { const ok = await pg.$('.modal [data-ok]'); if (!ok) break; await ok.click(); await h.sleep(1000); }
  });
  await h.say('En Geoprocesos están el buffer, la intersección, el recorte, la unión, los centroides y más. Por ejemplo, interpolar el pH de las muestras con IDW dentro del lote.', async () => { await herr('idw', { a: 'muestras', f: 'ph', b: 'Lotes', d: 5 }); });
  await h.say('El modelo de elevación se descarga solo para los lotes, y con él salen la pendiente, la orientación, el sombreado, las curvas de nivel y las zonas donde se encharca el agua.', async () => {
    await herr('dem', { g: 'Lotes' }, 180000); await herr('slope', { a: 'DEM' });
    await pg.evaluate(() => document.querySelector('.leaflet-container')?._leaflet_map?.setView([2.9572, -75.2147], 15)); await h.sleep(1500);
  });
  await h.say('Las curvas de nivel cada 5 metros sobre el lote de La Loma.', async () => { await herr('contours', { a: 'DEM', d: 5 }); await h.sleep(1200); });
  await h.say('Con Imprimir armas el mapa con título, leyenda, escala, norte y grilla, y lo descargas en PDF listo para entregar.', async () => {
    const c = await pg.$('.sg-h [data-close]'); if (c) await c.click(); await abrir('print', '[data-go="pdf"]'); await h.tap('[data-go="prev"]', 300); await h.espera(() => !!document.querySelector('[data-pv] img'), 60000);
  });
}, {
  pc: true, antes: async (h) => {
    const rows = await h.core(`return c.list('soil', a).map((s) => ({ id: s.sampleCode, ph: s.pH, mo: s.organicMatterPct, lat: s.latitude, lon: s.longitude }));`, h.ID.pid);
    const fp = path.join(process.cwd(), 'muestras_suelo.geojson');
    fs.writeFileSync(fp, JSON.stringify({ type: 'FeatureCollection', features: rows.map((r) => ({ type: 'Feature', properties: { muestra: r.id, ph: r.ph, mo: r.mo }, geometry: { type: 'Point', coordinates: [r.lon, r.lat] } })) }));
    h.ID.geojson = fp; await h.go(`#/p/${h.ID.pid}/sig/mapa`, 2500);
    await h.pg.evaluate(() => document.querySelector('.leaflet-container')?._leaflet_map?.setView([2.9895, -75.303], 17)); await h.sleep(1200);
  },
});

E(5, 'p5_georef', 'Georreferenciar una foto o un plano', async (h) => {
  await h.say('Georreferenciar pone en el mapa una foto aérea vieja, un plano escaneado o una captura. Eliges la imagen y marcas el mismo punto en la imagen y en el mapa.', async () => {
    const fc = h.pg.waitForEvent('filechooser', { timeout: 8000 }); await h.tap('[data-pick]', 200); await (await fc).setFiles(h.dato('web/tests/datos/OSBS_029.png')); await h.sleep(1200);
  });
  await h.say('Con dos puntos se ajusta por similitud; con tres o más, una transformación afín con su error RMSE en metros. Al guardar queda como capa del SIG y se descarga en GeoTIFF.', async () => {
    const cv = h.pg.locator('[data-box] canvas'), mp = h.pg.locator('[data-map]');
    for (const [fx, fy] of [[0.15, 0.15], [0.85, 0.2], [0.8, 0.85], [0.2, 0.8]]) { const a = await cv.boundingBox(); await cv.click({ position: { x: a.width * fx, y: a.height * fy } }); await h.sleep(400); const b = await mp.boundingBox(); await mp.click({ position: { x: b.width * (0.2 + fx * 0.5), y: b.height * (0.2 + fy * 0.5) } }); await h.sleep(500); }
    await h.ver('[data-save]'); await h.tap('[data-save]', 1500);
  });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/sig/georef`, 1800); } });

E(5, 'p5_informe', 'Informe semanal, consejos y alertas', async (h) => {
  const p = h.ID.pid;
  await h.say('El informe semanal se arma solo con lo guardado en el teléfono: curvas NDVI, clima, notas, sanidad, labores y rotación, ordenado por prioridad.', () => h.bajar(500, 18));
  await h.say('Se comparte por WhatsApp o se imprime en PDF.', () => h.bajar(400, 14));
  await h.say('Consejos revisa los datos de cada lote y avisa lo crítico, lo importante y las sugerencias. Y Alertas notifica las tareas vencidas, las plagas, el clima, el inventario bajo y las imágenes satelitales nuevas.', async () => { await h.go(`#/p/${p}/consejos`, 1300); await h.bajar(300, 10); await h.go(`#/p/${p}/alertas`, 1300); await h.bajar(300, 10); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/informe`, 1800); } });

E(5, 'p5_tesis', 'Estadística, protocolo de tesis y GCP', async (h) => {
  const p = h.ID.pid;
  await h.say('Estadística: media, desviación, coeficiente de variación, mínimo y máximo de los árboles medidos, y los modelos entre DAP, copa y altura con su ajuste.', () => h.bajar(700, 24));
  await h.say('Protocolo de tesis guía un inventario científico: numera los árboles con GPS, calcula el tamaño de muestra, la selecciona al azar por cuadrantes y lleva las repeticiones.', async () => { await h.go(`#/p/${p}/protocolo`, 1300); await h.bajar(500, 18); });
  await h.say('El tamaño de muestra usa la fórmula para población finita: con 400 árboles, 90 por ciento de confianza y 10 por ciento de error, hay que medir 60.', async () => { await h.go('#/t/muestra', 1200); await h.texto('[data-k=N]', '400'); });
  await h.say('Y los puntos GCP guardan los puntos de control y validación del GNSS, en EPSG 9377, para el dron y para verificar el GPS.', async () => { await h.go(`#/p/${p}/l/gcp`, 1200); await h.bajar(200, 8); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/modelos`, 1500); } });

E(5, 'p5_exportar', 'Exportar: SIG, Excel e informe PDF con logo', async (h) => {
  const p = h.ID.pid;
  await h.say('Exportar a SIG descarga árboles, lotes, puntos de control, suelos y monitoreos en Shapefile, KML, GeoJSON o CSV en coordenadas 9377, para ArcGIS, QGIS o Google Earth.', () => h.bajar(400, 14));
  await h.say('Excel arma un archivo con una hoja por tipo de registro, en el teléfono y sin internet.', async () => { await h.go(`#/p/${p}/excel`, 1200); await h.tap('[data-all]', 800); });
  await h.say('El informe PDF lleva el logo y la firma de tu empresa: el del proyecto, el de carbono o el de un lote. En Logo y firma pones la empresa, el responsable y la matrícula.', async () => { await h.go(`#/p/${p}/reporte`, 2000); await h.bajar(800, 26); });
  await h.bajar(700, 24);
  await h.say('Importar resultados trae los árboles del análisis LiDAR del dron hecho en R, sin borrar las mediciones de campo.', async () => { await h.go(`#/p/${p}/importar`, 1200); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/sig`, 1300); } });

E(5, 'p5_equipo', 'Equipo y roles', async (h) => {
  await h.say('Equipo y roles: invitas a otras personas por correo y cada una ve el proyecto en su app, con su cuenta. Los roles son dueño, editor, campo y lector.', () => h.bajar(500, 18));
  await h.say('El de campo llena tareas y registros; el lector solo mira. Todo trabaja sin señal y se sincroniza solo. Para invitar se necesita haber iniciado sesión con una cuenta.', () => h.bajar(400, 14));
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/equipo`, 1300); } });

// ============================== 6. OBRA CIVIL ==============================
E(6, 'p6_topo', 'Topografía: modelo del terreno y curvas', async (h) => {
  await h.say('Bloque 6, Obra civil. Topografía: levanta puntos con el GPS promediado o importa el CSV de la estación total, del GNSS RTK o del dron.', async () => { await h.texto('#main [data-k=name]', 'Explanación bodega'); await h.elegir('#main [data-k=source]', 'rtk'); });
  await h.say('Importamos 36 puntos con coordenadas y cotas. La app arma el modelo de triángulos y traza las curvas de nivel.', async () => { await h.archivo('[data-imp]', h.ID.topo); await h.sleep(1800); await h.tap('[data-save]', 1500); await h.arriba(); });
  await h.say('El resumen da el número de puntos, el área y el desnivel. Con Trazar perfil sacas el perfil del terreno, y todo se exporta en DXF, CSV o KML.', () => h.bajar(600, 20));
}, {
  antes: async (h) => {
    const C = { lat: 2.9873, lon: -75.3025 }, L = []; for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) L.push(`${(C.lat + mla(i * 20)).toFixed(7)},${(C.lon + mlo(j * 20)).toFixed(7)},${(450 + i * 1 + j * 0.5 + Math.sin(i + j) * 0.3).toFixed(2)},P${i}${j}`);
    h.ID.topo = path.join(process.cwd(), 'topografia.csv'); fs.writeFileSync(h.ID.topo, L.join('\n'));
    await h.go(`#/p/${h.ID.pid}/civil/topo/nuevo`, 1500);
  },
});

E(6, 'p6_corte_via', 'Corte y relleno, y vías', async (h) => {
  const p = h.ID.pid;
  await h.say('Corte y relleno: compara el terreno con una plataforma a una cota, o dos levantamientos de antes y después, y da los volúmenes de corte y de relleno.', async () => {
    await h.texto('#main [data-k=name]', 'Plataforma bodega'); await h.pg.selectOption('[data-k=surveyID],[name=surveyID]', { index: 1 }); await h.poner({ z0: 453.5, cell: 2 }); await h.tap('[data-calc]', 2500); await h.bajar(400, 14);
  });
  await h.say('Vías: diseña la rasante con curvas verticales y revisa la longitud mínima según el manual del INVÍAS, con el corte y el relleno por abscisa y la capacidad de las cunetas.', async () => { await h.go(`#/p/${p}/civil/via/nuevo`, 1500); await h.texto('#main [data-k=name]', 'Vía interna'); await h.tap('[data-calc]', 1800); await h.bajar(600, 20); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/civil/corte/nuevo`, 1500); } });

E(6, 'p6_hidro_agregados', 'Hidrología y agregados', async (h) => {
  const p = h.ID.pid;
  await h.say('Hidrología y caudal: con el área, el perímetro, la longitud del cauce y las cotas, calcula la forma de la cuenca, el tiempo de concentración, la intensidad con las curvas IDF y el caudal por el método racional.', async () => {
    await h.texto('#main [data-k=name]', 'Quebrada La Toma'); await h.poner({ areaKm2: 2, perimKm: 6.5, lengthKm: 2.5, hMax: 1500, hMin: 1300, C: 0.4 }); await h.bajar(600, 20);
  });
  await h.bajar(500, 16);
  await h.say('Agregados y concreto: el volumen y la masa de una pila de arena o grava, cuántos viajes de volqueta son, y las cantidades de concreto por dosificación.', async () => { await h.go(`#/p/${p}/civil/agregado/nuevo`, 1300); await h.texto('#main [data-k=name]', 'Arena de río'); await h.poner({ shape: 'cono', r: 3, h: 2, bulk: 1.55, truckM3: 6 }); await h.bajar(400, 14); });
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/civil/hidro/nuevo`, 1500); } });

E(6, 'p6_bitacora_fisura', 'Bitácora de obra y fisuras con cámara', async (h) => {
  const p = h.ID.pid;
  await h.say('La bitácora de obra es el diario: frente, actividad, personal, equipo, avance, fotos y clima, con GPS y fecha.', async () => { await h.poner({ front: 'Vía interna', crew: 6, progressPct: 30 }); await h.texto('#main [data-k=activity]', 'Afirmado y compactación'); await h.tap('[data-save]', 1300); });
  await h.say('Fisuras con cámara: pones en la foto una referencia de largo conocido, como una tarjeta de 85,6 milímetros, marcas sus extremos y luego atraviesas la fisura.', async () => {
    await h.go(`#/p/${p}/civil/fisura/nuevo`, 1500); await h.pg.setInputFiles('input[data-cam] >> nth=1', h.ID.fisura); await h.sleep(2000);
    const cv = h.pg.locator('#main canvas').first(); await cv.evaluate((e) => e.scrollIntoView({ block: 'center' })); await h.sleep(500);
    await h.tap('[data-mode=ref]', 300); let b = await cv.boundingBox(); await cv.click({ position: { x: b.width * 0.18, y: b.height * 0.82 } }); await h.sleep(400); await cv.click({ position: { x: b.width * 0.48, y: b.height * 0.82 } }); await h.sleep(500);
    await h.tap('[data-mode=w]', 300); b = await cv.boundingBox(); await cv.click({ position: { x: b.width * 0.47, y: b.height * 0.38 } }); await h.sleep(400); await cv.click({ position: { x: b.width * 0.57, y: b.height * 0.38 } }); await h.sleep(900);
  });
  await h.say('La app lee el perfil de brillo y mide el ancho de la fisura en milímetros. Con el mismo código, la sigues en el tiempo para saber si está activa, según el ACI 224.', async () => { await h.texto('#main [data-k=code]', 'F-01'); await h.bajar(400, 14); });
}, {
  antes: async (h) => {
    // foto sintética de un muro con una fisura y una tarjeta de 85,6 mm como referencia
    const b64 = await h.pg.evaluate(() => { const w = 1200, hh = 900, cv = document.createElement('canvas'); cv.width = w; cv.height = hh; const g = cv.getContext('2d');
      g.fillStyle = '#b9b4aa'; g.fillRect(0, 0, w, hh); for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${90 + Math.random() * 80},${90 + Math.random() * 70},${80 + Math.random() * 60},.25)`; g.fillRect(Math.random() * w, Math.random() * hh, 2, 2); }
      g.strokeStyle = '#2a2622'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(610, 0); let x = 610; for (let y = 0; y <= hh; y += 30) { x += (Math.random() - 0.5) * 26; g.lineTo(x, y); } g.stroke();
      g.fillStyle = '#1d4e89'; g.fillRect(220, 690, 360, 227 * 0.6); g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; g.fillText('TARJETA 85,6 mm', 250, 760);
      return cv.toDataURL('image/jpeg', 0.9).split(',')[1]; });
    h.ID.fisura = path.join(process.cwd(), 'fisura_muro.jpg'); fs.writeFileSync(h.ID.fisura, Buffer.from(b64, 'base64'));
    await h.go(`#/p/${h.ID.pid}/civil/bitacora/nuevo`, 1500);
  },
});

E(6, 'p6_lab', 'Laboratorio de suelos', async (h) => {
  await h.say('Laboratorio de suelos: granulometría, límites de Atterberg y Proctor, con las normas INV E y gráficas automáticas. Aquí, límites de Atterberg de la muestra AP 1.', async () => { await h.texto('#main [data-k=sampleCode]', 'AP-1'); });
  await h.say('Escribes los golpes y las masas húmeda, seca y del recipiente de cada punto. La app traza la curva de fluidez y lee el límite líquido a 25 golpes.', async () => {
    await h.pg.evaluate(() => { const put = (tr, k, v) => { const i = tr.querySelector(`[data-c=${k}]`); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); };
      const ll = [...document.querySelectorAll('[data-ll] tbody tr')], pl = [...document.querySelectorAll('[data-pl] tbody tr')];
      [[15, 49], [25, 48.4], [35, 47.8]].forEach(([N, w], i) => { put(ll[i], 'N', N); put(ll[i], 'wet', w); put(ll[i], 'dry', 40); put(ll[i], 'tare', 20); });
      [32.2, 32.3].forEach((w, i) => { put(pl[i], 'wet', w); put(pl[i], 'dry', 30); put(pl[i], 'tare', 20); }); });
    await h.ver('[data-ll]'); await h.bajar(400, 14);
  });
  await h.say('Con el límite plástico calcula el índice de plasticidad y ubica el suelo en la carta de plasticidad: aquí, una arcilla de baja plasticidad, CL, en la clasificación USCS.', () => h.bajar(600, 20));
  await h.bajar(500, 16);
}, { antes: async (h) => { await h.go(`#/p/${h.ID.pid}/civil/lab/nuevo?t=atterberg`, 1500); } });

// ============================== 7. HERRAMIENTAS, PERFIL Y SIN SEÑAL ==============================
E(7, 'p7_herramientas', 'Calculadoras rápidas', async (h) => {
  await h.say('La caja de herramientas tiene las calculadoras rápidas, que no necesitan proyecto. Densidad de siembra: con 3 por 3 metros en tresbolillo salen las plantas por hectárea.', async () => { await h.go('#/t/densidad', 1200); await h.texto('[data-k=row]', '3'); await h.texto('[data-k=pl]', '3'); await h.elegir('[data-k=tri]', '1'); });
  await h.say('Canal con la ecuación de Manning: base, talud, tirante, pendiente y rugosidad dan el área, el radio hidráulico, el caudal, la velocidad y el número de Froude.', async () => { await h.go('#/t/canal', 1200); await h.texto('[data-k=y]', '0.45'); await h.bajar(300, 10); });
  await h.say('Coordenadas convierte latitud y longitud al sistema oficial MAGNA SIRGAS Origen Nacional, EPSG 9377, con tu GPS.', async () => { await h.go('#/t/coords', 1200); await h.tap('[data-g]', 1500); });
  await h.say('Y también están el riego rápido, la biomasa y el CO₂ de un árbol, el plan de vuelo, los índices de color de una foto y medir en el mapa.', async () => { await h.go('#/t', 1200); await h.bajar(600, 20); });
});

E(7, 'p7_perfil', 'Perfil, dispositivos, copia de seguridad e instalar', async (h) => {
  await h.say('En Perfil está tu cuenta y el estado de las conexiones: la nube y el satélite. En el iPhone, también el bloqueo con Face ID.', () => h.sleep(500));
  await h.say('Dispositivos conecta receptores RTK por Bluetooth, correcciones NTRIP, básculas, estaciones meteorológicas y sondas de suelo.', async () => { await h.go('#/dispositivos', 1200); await h.tap('[data-add]', 1200); await h.sleep(800); await h.pg.evaluate(() => document.querySelectorAll('.modal').forEach((m) => m.remove())); });
  await h.say('La copia de seguridad descarga todos tus datos en un archivo, para guardarlos o pasarlos a otro equipo.', async () => { await h.go('#/perfil', 1200); await h.ver('[data-backup]'); });
  await h.say('Para instalarla en el iPhone desde Safari: Compartir y Agregar a pantalla de inicio. En el PC, con Chrome o Edge, el botón Instalar. Queda con su ícono y funciona sin internet.', async () => { await h.go('#/instalar', 1200); await h.bajar(500, 18); });
}, { antes: async (h) => { await h.go('#/perfil', 1300); } });

E(7, 'p7_sin_senal', 'Trabajar sin señal y cierre', async (h) => {
  const p = h.ID.pid;
  await h.say('Por último, lo más importante en campo: sin señal todo sigue funcionando. Aquí apagamos la red y registramos una nota.', async () => { await h.ctx.setOffline(true); await h.go(`#/p/${p}/notas`, 1200); await h.tap('[data-new-nofoto]', 1200); await h.texto('#main [data-k=title]', 'Revisar riego del lote 1'); await h.tap('[data-save]', 1200); });
  await h.say('La nota queda guardada en el teléfono y marcada como pendiente de subir. Cuando vuelve la señal, la app la sube sola, sin que hagas nada.', async () => { await h.go('#/', 1500); await h.sleep(800); await h.ctx.setOffline(false); await h.sleep(1500); });
  await h.say('Eso es Lumetra: mide, analiza y entrega, en el campo y en la oficina. Gracias por ver el tutorial.', () => h.sleep(800));
});
