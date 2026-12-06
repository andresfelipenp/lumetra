# Lumetra – Guía de instalación y actualización

Creada por Andrés, estudiante de Ingeniería Agrícola de la Universidad Surcolombiana y cofundador de MANDingeniería.

La configuración se hace una sola vez y toma unos 30 minutos. Ninguna pieza necesita tu PC encendido: la app guarda todo en el iPhone y lo respalda en tu nube privada de Supabase cuando hay internet.

| Pieza | Qué hace | Costo |
|---|---|---|
| GitHub | Compila la app en un Mac en la nube, entrena la IA y publica cada versión | Gratis (repositorio público) |
| Supabase | Usuarios, base de datos y fotos | Gratis: 500 MB de datos y 1 GB de archivos |
| Copernicus | NDVI de Sentinel-2 | Gratis: 10 000 unidades de procesamiento al mes |
| SideStore (en el iPhone) | Instala, actualiza y renueva la app sin PC | Gratis |

---

## 1. Supabase (10 min)

1. Crea una cuenta en **supabase.com**, luego **New project**. Elige la región más cercana, por ejemplo São Paulo, y guarda la contraseña de la base de datos.
2. Ve a **SQL Editor → New query**, pega todo el contenido de `supabase/esquema.sql` y dale **Run**.
3. Ve a **Authentication → Sign In / Providers → Email** y desactiva **"Confirm email"**. Así puedes ingresar apenas creas la cuenta.
4. En **Project Settings → API** copia tres cosas:
   - **Project URL**
   - **anon public key**
   - **service_role key**. Esta es secreta: solo va en GitHub, nunca en la app.

## 2. Copernicus, para el NDVI (5 min)

1. Crea una cuenta en **dataspace.copernicus.eu**.
2. Entra a **Sentinel Hub (shapps.dataspace.copernicus.eu) → User settings → OAuth clients → Create**.
3. Copia el **Client ID** y el **Client secret**. El secret solo se muestra una vez.

## Ruta mínima para tener la app en el teléfono hoy

Supabase y Copernicus son opcionales para empezar: la app trae el botón **"Usar sin cuenta"** y la nube se activa después desde Perfil.

## 3. GitHub: compila la app (10 min, una sola vez)

1. Crea una cuenta en **github.com** y un repositorio **público** llamado `lumetra`.
2. Sube el contenido de esta carpeta con **Add file → Upload files**: `ios/`, `ia/`, `analisis/`, `supabase/`, `respaldo_pc/`, `.github/`, `GUIA.md` y `.gitignore`.
   - Si la web no sube la carpeta oculta `.github`, crea cada archivo a mano: **Create new file** con el nombre `.github/workflows/compilar-ios.yml` y pega su contenido. Repite para `entrenar-ia.yml`, `mantener-supabase.yml`, `analizar-lidar.yml` y `fotogrametria-odm.yml`.
3. Ve a **Settings → Actions → General → Workflow permissions** y marca **Read and write**.
4. (Cuando tengas Supabase y Copernicus) Ve a **Settings → Secrets and variables → Actions** y crea estos secretos:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_KEY`
   - `CDSE_CLIENT_ID`
   - `CDSE_CLIENT_SECRET`
5. Ve a **Actions → Compilar app iOS → Run workflow** (5 a 10 min). Para la IA, corre también **Entrenar IA** (1 a 3 h); al terminar recompila sola.
6. Cada compilación publica en **Releases** dos archivos: `Lumetra.ipa` y `fuente.json`.
7. Si sale en rojo, abre el paso **"Errores de compilación"** y pégame el texto.

## 4. Instalar con renovación automática: SideStore (una sola vez con el PC)

SideStore renueva la firma de 7 días **en el mismo iPhone**, sin PC, y además instala sola las nuevas versiones de Lumetra.

1. En el iPhone, instala **LocalDevVPN** desde la App Store.
2. En el PC con Windows instala **iTunes** (la versión de apple.com) e **iloader** (iloader.app).
3. Conecta el iPhone por cable, abre iloader, ingresa tu Apple ID y elige **Install SideStore**. iloader también copia el archivo de emparejamiento.
4. En el iPhone:
   - Activa **Ajustes → Privacidad y seguridad → Modo de desarrollador** y reinicia.
   - Abre **LocalDevVPN** y toca **Connect**.
   - Abre SideStore, ingresa el mismo Apple ID y ve a **My Apps → "7 DAYS"** para la primera renovación.
5. En SideStore ve a **Sources → +** y pega la dirección de la fuente:
   `https://github.com/andresfelipenp/lumetra/releases/latest/download/fuente.json`
6. Instala **Lumetra** desde esa fuente. Desde ahí:
   - Las actualizaciones aparecen solas en SideStore.
   - La renovación de 7 días se hace sola en segundo plano.
   - Con un Apple ID gratuito puedes tener hasta 3 apps instaladas por este medio.

**Alternativa con PC:** Sideloadly con su opción de renovación automática. Funciona mientras su servicio en segundo plano siga corriendo y el PC y el iPhone estén en la misma Wi-Fi.

## 5. Actualizar

- Cada cambio que se sube al repositorio genera una versión nueva.
- SideStore la muestra en **Updates** y la app avisa con un banner.
- Al actualizar se conservan tus datos, porque la app es la misma. Además, con cuenta, están en la nube.

## 6. Respaldo en el PC (opcional)

Doble clic en `respaldo_pc/respaldo.bat` (requiere Python). Descarga:
- CSV de todos los registros, listos para Excel.
- `campo.geojson` para QGIS.
- `mapa.html` para ver los lotes en el navegador.
- Las fotos y nubes de puntos.

## 7. Tú eres el administrador

- **La primera cuenta que se cree queda como administrador.** Apenas corras el SQL en Supabase, abre la app y crea **tu** cuenta antes que nadie. No hay correos escritos en el código.
- Con esa cuenta verás **Perfil → Administración de cuentas**. Para agregar otro administrador: en Supabase → SQL Editor, `insert into public.app_admins(email) values ('correo@ejemplo.com');`
- Desde ahí puedes:
  - abrir o cerrar el registro de cuentas nuevas,
  - publicar un mensaje para todos los usuarios,
  - **restringir** (bloquea el acceso y cierra sus sesiones) o **reactivar** una cuenta,
  - **eliminar** una cuenta con todos sus datos y archivos.
- Nadie más puede cambiar la configuración base: las claves de conexión solo las ve el administrador, la base de datos tiene RLS (cada usuario ve solo sus datos) y la app se compila desde tu GitHub.
- Seguridad de cada usuario: contraseña de 8+ caracteres con letras y números, recuperación por correo, cambio de contraseña y bloqueo con Face ID en **Perfil → Seguridad**.

## 8. Flujo de la tesis: del campo al informe

1. **Campo (app → Proyecto → Protocolo de campo)**
   - Inventario: junto a cada árbol toca «Agregar árbol aquí» (número, variedad, GPS).
   - Muestreo: calcula n (Z = 1,645, e = 10 %) y selecciona la muestra estratificada por cuadrantes; la app marca el 20 % para repetición.
   - Mediciones: altura con clinómetro, DAP (fustes → √Σd²), copa (ejes → media geométrica) y segundo operador con alerta de ±5 %.
   - Puntos de control y validación con las coordenadas del GNSS (EPSG 9377).
   - «Exportar paquete»: `inventario.csv`, `campo.csv` y `puntos_control.csv`.
2. **Vuelo (app → Planificación de vuelo)**: franja, separación, densidad y tiempo para la L2; GSD para fotos; KML del lote para DJI Pilot 2.
3. **Procesamiento DJI Terra** → nube `.las/.laz`.
4. **Análisis** (elige uno):
   - **PC:** copia la nube y los 3 CSV a `analisis/datos/`, revisa `analisis/config.json` (ρ de madera, marco 9 m) y doble clic en `analisis/analizar.bat`. La primera vez instala R y los paquetes.
   - **Nube (sin PC):** GitHub → Actions → **Analizar nube LiDAR** → pega los enlaces de descarga. El resultado queda en *Artifacts*.
5. **Resultados** (carpeta `resultados`): nube clasificada, MDT/MDS/CHM (GeoTIFF), copas (`.gpkg` y `.shp`), `arboles.csv`, modelos DAP–copa con LOOCV, validación (MAE, RMSE, rRMSE, R²), CO₂ con IC 95 % por Monte Carlo, `consejos.csv` e `informe.html`.
6. **De vuelta a la app**: Proyecto → **Importar resultados** (`arboles_app.csv` + `consejos.csv`) y revisa **Consejos**.
7. **SIG**: Proyecto → Exportar a SIG (Shapefile de árboles y lotes, KML) para ArcGIS o QGIS.

## 9. Fotogrametría sin Metashape (OpenDroneMap)

GitHub → Actions → **Fotogrametría (OpenDroneMap)** → enlace a un `.zip` con las fotos (y `gcp_list.txt` si tienes GCP). Entrega ortomosaico, MDS, MDT, nube `.laz` y reporte. Para muchas fotos (> 500) el límite de 6 h de GitHub puede no alcanzar: divide el vuelo o usa una resolución mayor.

## 10. Funciones de la app (resumen)

| Módulo | Qué hace |
|---|---|
| LiDAR del iPhone | DAP/altura/CO₂ del árbol, volumen de acopios, sección de surcos y canales, escáner 3D (PLY) |
| Visor de nubes | Abre LAS (sin comprimir) y PLY; color por altura, clase o RGB |
| Cultivos | Índices RGB, catálogo de cultivos, plagas, diagnóstico con IA (café y otros) |
| Lotes | Límites, área, NDVI Sentinel-2, clima, ventana de aspersión, GDD, ET₀, labores con costos, muestras de suelo |
| Tesis | Protocolo de campo, muestreo, GCP, exportación al análisis en R, importación de resultados, consejos |
| Vuelo | LiDAR L2, fotogrametría (GSD), aspersión tipo Agras, KML para DJI Pilot 2 |
| SIG | Shapefile, KML, GeoJSON, medición de distancia y área en el mapa |
| Cuentas | Registro, inicio de sesión, recuperación, Face ID, administración (solo tú) |

---

## Notas técnicas

- **Datos sin conexión:** todo funciona sin señal y se sincroniza solo al abrir la app con internet. Gana la versión más reciente de cada registro.
- **Nube activa:** el proyecto gratis de Supabase se pausa tras 7 días sin uso. La acción **Mantener nube activa** lo consulta cada 3 días. GitHub desactiva las acciones programadas de repositorios públicos sin actividad en 60 días; si pasa, reactívala en Actions.
- **NDVI:** Sentinel-2 L2A a 10 m, con nubes y sombras filtradas por la capa SCL. Solo se usan fechas con al menos 60 % de píxeles despejados.
- **IA:** transfer learning con Create ML (Vision Scene Print). Para cada modelo la app muestra la exactitud medida con imágenes que el modelo nunca vio y, cuando existen, con fotos de campo (PlantDoc o tus fotos). Los diagnósticos son orientativos.
- **Datos de entrenamiento:**
  - Café: BRACOL, RoCoLe y el dataset fitosanitario de café de Perú (2026).
  - Maíz, tomate, papa y pimentón: PlantVillage y PlantDoc.
  - Cacao, plátano, arroz y mango: por ahora solo con tus fotos marcadas como **"Diagnóstico confirmado en campo"**. El modelo se crea automáticamente cuando haya al menos 2 clases con 15 o más fotos cada una, y se reentrena el día 1 de cada mes.
- **Límites:**
  - LiDAR hasta unos 5 m.
  - GPS con error de ±3 a 5 m.
  - Archivos de hasta 48 MB en la nube; las mallas más grandes quedan en el teléfono y se comparten con Exportar.

## Novedades web (diciembre 2026)

- **Recorridos del tractor** (Proyecto → Maquinaria y cosecha): un celular en el tractor graba GPS, área neta, traslapes, velocidad, ha/h, eventos (maleza, plaga, piedra…) y fotos con índices RGB. Sigue grabando sin señal y guarda cada 10 s; si se cierra la app, «Continuar recorrido en curso».
- **Monitor en vivo** (Herramientas → Monitor en vivo): otro celular o el PC ve el tractor en el mapa con el código de 6 letras. Necesita la nube (Supabase) conectada y señal en ambos equipos.
- **Pesajes y mapa de rendimiento**: pesajes con GPS → IDW, zonas por terciles, validación cruzada. Importa CSV de cosechadora (lat, lon, t/ha o kg/ha).
- **Satélite y zonas** (por lote, requiere cuenta gratuita de Copernicus): NDVI, NDRE, NDMI, RECI, EVI por fecha, color real, comparación de fechas, zonas débiles recurrentes, zonas de productividad de varios años, prescripción de dosis variable (Shapefile con campo RATE) y muestreo de suelo por zonas.
- **Inspección térmica con dron**: piedras (al atardecer), fallas en paneles solares (ΔT y severidad), fugas de riego (puntos fríos) y conteo de animales, con GPS, altura y rumbo leídos de las fotos DJI; registro sin señal, «recogida» y ruta de recolección más corta.
- **Suelo del lote (SoilGrids)**: en el lote → NDVI satelital → «🌍 Suelo del lote», o desde Suelos. Consulta ISRIC SoilGrids 2.0 (250 m, 0–100 cm, gratis): textura USDA, pH, MO, CIC, densidad aparente, fragmentos; agua útil y fácilmente aprovechable (Saxton y Rawls 2006, FAO-56) para la profundidad de raíces; carbono 0–30 cm en t C/ha y t CO₂e/ha; comparación con tus muestras de laboratorio; CSV. Necesita internet una vez y queda guardado. No reemplaza el laboratorio.
- **Pendiente**: receptor GNSS RTK externo (requiere app nativa en iPhone).
