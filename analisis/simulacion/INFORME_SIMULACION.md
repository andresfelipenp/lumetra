# Validación por simulación: LiDAR del iPhone, carbono y ubicación (Lumetra)

Fecha: 2026-12-07. Scripts: `sim_modelo.mjs`, `sim_lidar.mjs`, `sim_gnss.mjs` (Node 22, semilla fija, N = 300 árboles por escenario). Usan **los mismos archivos de la app** (`web/js/lidar.js`, `web/js/alometria.js`, `web/js/gnss.js`). La app nativa ejecuta esos mismos archivos con JavaScriptCore (`ios/LidarAgro/Services/SharedJS.swift`). Las pruebas automáticas (`web/tests/lidar-gnss.test.mjs`) repiten una versión corta en cada publicación.

Para correrlas: `node analisis/simulacion/sim_lidar.mjs 300` y `node analisis/simulacion/sim_gnss.mjs`.

## 1. Modelo de árbol y de escaneo (mango, *Mangifera indica*)

- **DAP objetivo:** 10–60 cm. El 20 % de los árboles se bifurca por debajo de 1,3 m (2–3 fustes). El valor de referencia es el DAP con cinta (perímetro/π) y se compara con el DAP equivalente √Σd².
- **Forma del tronco:** sección elíptica (1,00–1,12), rugosidad de corteza de 1–2,5 mm, inclinación |N(0, 6°)| hasta 20° y ahusamiento.
- **Altura del árbol:** H = (2 + 0,12·D)·U(0,85; 1,15), entre 3 y 12 m. Copa ancha con rc = 0,08·D + U(0,6; 1,6) m y base de copa entre 0,8 y 1,6 m.
- **Ruido del LiDAR** (iPhone 12–18 Pro, dToF):
  - error de distancia σ = (s0 + s1·L)/cos i;
  - píxeles mezclados en los bordes;
  - deriva de ARKit como camino aleatorio proporcional al recorrido (1 % base, 2 % en el escenario de ruido alto);
  - error del suelo;
  - cobertura angular del 35 al 100 %;
  - maleza en el 30 % de los árboles.

## 2. Algoritmo nuevo de DAP (v2)

1. **Franjas:** cortes de 1 cm cada 5 cm entre 1,20 y 1,40 m para el DAP, y entre 1,00 y 1,60 m para estimar la inclinación.
2. **Separación de fustes:** agrupamiento por densidad (DBSCAN en rejilla). Los fustes que se tocan se separan con RANSAC, que solo acepta círculos que no se solapan.
3. **Control de tamaño:** el diámetro no puede pasar de 1,25 veces el ancho del grupo de puntos más 1 cm.
4. **Corrección de la deriva de ARKit:** el centro del círculo varía por tramos lineales (12 nudos) y se ajusta por Gauss-Newton. Cada tramo puede alejarse del anterior como un camino aleatorio (paso previo de 2 cm).
5. **Corrección por inclinación:** D·2/(1 + 1/cos α). Solo se aplica entre 3° y 35°, y solo con al menos 0,4 m de tronco y 5 franjas.
6. **Avisos de calidad:**
   - el árbol tiene 2 o más fustes;
   - la cobertura es menor al 40 %;
   - la dispersión entre franjas supera 0,08·d + 0,5 cm;
   - la deriva supera 15 cm.

## 3. Resultados de LiDAR

Escenario base. Entre paréntesis, el escenario de ruido alto.

| Variable | Método anterior | Método nuevo |
|---|---|---|
| DAP, un fuste: RMSE | 4,99 cm (14,1 %) | **1,07 cm (3,0 %)**, R² 0,994 (5,5 cm) |
| DAP, un fuste: sesgo | +2,1 cm | +0,67 cm |
| DAP, bifurcados: RMSE | 44,3 cm | **4,9 cm**; el 89 % recibe aviso |
| DAP, árboles sin aviso: RMSE | — | 1,42 cm, R² 0,990 (3,6 cm) |
| Altura | tangente cerca: RMSE 2,97 m, sesgo +1,35 m | **dos visuales lejos + corrección de copa: RMSE 0,35 m (5,7 %), sesgo +0,04 m, R² 0,96** |
| Volumen del fuste: RMSE | 248 % | **18 %**, R² 0,96 |
| CO₂ por medición: RMSE | 232 % | **17,4 %**, R² 0,96 |
| Cobertura del IC95 de CO₂ | — | 96,7 % (82,5 % con ruido alto) |

En altura, con dos visuales lejanas y sin corregir la copa, el RMSE es de 0,68 m y el sesgo de +0,54 m.

**Corrección de copa:** en copas anchas la visual tangente pasa por encima del ápice y sobreestima la altura. El exceso es e = √(c² + (rc·tanθ)²) − c, con c = H − h_base. La altura se corrige iterando H = H_tan − e.

**Protocolo de altura recomendado:**
1. Tomar dos visuales a una distancia de al menos 1,5·H, separadas 90°.
2. Medir la altura de la base de la copa.
3. Medir el diámetro de copa.

## 4. Biomasa y CO₂ (`web/js/alometria.js`)

**Ecuaciones disponibles** (cada resultado muestra su fórmula y su fuente):

| Ecuación | Forma | Error |
|---|---|---|
| Chave et al. 2014 (*Glob. Change Biol.* 20:3177) | AGB = 0,0673·(ρD²H)^0,976 | RSE 0,357 |
| Dao et al. 2021, mango | ln AGB = −2,6554 + 2,2630·ln D | ⚠️ coeficientes tomados de la revisión de Kwak et al. 2025; **verificar contra el artículo original** antes de la tesis |
| Kuyah et al. 2024, frutales | AGB = 0,083·μDPB^2,184 (diámetro medio de las ramas primarias) | MAPE 28,8 % |
| Ecuación propia | AGB = a·D^b | — |

**Raíz:tallo** (IPCC 2019 Refinement, Vol. 4, Cap. 4, Tabla 4.4, bosque natural de América ≤ 125 t/ha), según la zona elegida en el formulario:

| Zona | R:S | DE |
|---|---|---|
| Tropical seca | 0,334 | 0,040 |
| Húmeda caducifolia | 0,2845 | 0,061 |
| Lluviosa | 0,221 | 0,036 |
| Montaña | 0,348 | ±90 % |

**Otros factores:**
- Fracción de carbono 0,47 (IPCC 2006, Vol. 4, Tabla 4.3).
- CO₂ = C·44/12.
- Densidad de la madera de mango: 0,52–0,70 g/cm³ (base de datos de maderas de la Univ. Hamburg).

**Incertidumbre:** Monte Carlo según IPCC 2006, Vol. 1, Cap. 3 (método 2), con n = 600–800. Da el IC95 y el aporte de cada fuente a la varianza. El error de la ecuación alométrica aporta cerca del 85 % de la incertidumbre. Por eso calibrar una ecuación local (árboles volteados, o QSM con TLS) mejora más el CO₂ que mejorar el LiDAR.

**Verificación a mano:**
1. D = 30 cm, H = 7 m, ρ = 0,55 → ρD²H = 3465.
2. AGB = 0,0673·3465^0,976 = 191,76 kg.
3. CO₂ = 191,76·1,334·0,47·3,6667 = 440,85 kg (prueba automática).

## 5. Ubicación sin RTK (`web/js/gnss.js`)

El error del GPS del teléfono se modeló con Gauss-Markov (correlación de minutos), más ruido blanco, más multitrayectoria bajo la copa. Se hicieron 200 a 400 repeticiones por caso. Los valores son RMS horizontales.

| Método | Cielo abierto | Bajo la copa |
|---|---|---|
| Una lectura | 3,67 m | 5,79 m |
| Promedio de 30 s | 2,00 m | 4,30 m |
| Promedio de 2 min | 1,84 m | 3,73 m |
| Promedio de 5 min | 1,59 m | 3,11 m |
| Marco de plantación (hilera y número desde 2 puntos promediados) | — | **1,80 m** |
| Pasos + brújula con cierre Bowditch | — | **2,21 m** (sin cierre: 2,85 m) |
| Amarre a copas de un dron con RTK | 0,07 m | 0,07 m |

- **Promedio:** a los 2 min, el radio r95 que se informa contiene el punto verdadero el 95,5 % de las veces.
- **Amarre al dron:** el 100 % de los árboles se asocia bien si las posiciones de campo vienen del marco de plantación, pero solo el 60 % si vienen del GPS de 30 s. Con un dron sin RTK el resultado es 2,03 m y 92,5 % de asociación.
- **Receptor RTK externo (u-blox F9P) + NTRIP:** 1–3 cm. Se probó la lectura de NMEA GGA/GST con suma de verificación.

**Lo que no funcionó:**
- **Corregir con 1 punto de control:** el error pasa de 1,89 a 2,14 m, porque el error del GPS cambia en minutos. Con 3 puntos y Helmert se llega a 1,86 m. Los puntos de control (mojones del IGAC, placas medidas con RTK) sirven para validar el error del día y para georreferenciar el dron, no para corregir el celular.
- **Ajustar cada árbol a la cuadrícula más cercana:** 5,19 m. Empeora cuando el error es cercano a la mitad del marco de siembra.
- **Balizas BLE en las esquinas de un lote de 1 ha:** 11,9 m. Solo sirven en un vivero de 30 m (2,5 m).

## 6. Limitaciones

- El escaneo es sintético. La validación definitiva requiere al menos 30 árboles medidos con cinta y clinómetro o hipsómetro (NTC/ICONTEC no tiene norma específica; seguir el protocolo de inventario del IDEAM y del IPCC). Se deben reportar RMSE, sesgo y R² con estas mismas fórmulas.
- Los coeficientes de Dao et al. 2021 están pendientes de verificar en la fuente original.
- La simulación del GPS supone errores típicos de un iPhone con L1/L5. Los receptores y el dosel reales pueden diferir. Hay que medir el error real con puntos de control (pantalla «Puntos de control»).
