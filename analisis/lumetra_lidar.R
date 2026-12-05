#!/usr/bin/env Rscript
# =============================================================================
# Lumetra · Motor de análisis UAV-LiDAR para frutales (mango)
# Autor: Andrés Felipe Narváez Perdomo · MANDingeniería
#
# Implementa la metodología de la propuesta de grado «Estimación de biomasa aérea
# y carbono almacenado en árboles de mango mediante LiDAR aerotransportado»:
#  (1) lectura de la nube de DJI Terra  (2) ruido SOR  (3) suelo CSF (y PMF para comparar)
#  (4) MDT TIN  (5) normalización  (6) MDS  (7) CHM  (8) segmentación con marcadores del
#  inventario  (9) altura y diámetro de copa  (10) exactitud de detección
#  (11) modelos DAP–copa con LOOCV  (12-13) Chave 2014 + carbono + CO2
#  (14) validación MAE/RMSE/rRMSE/R²  (15) Monte Carlo IC95 %  (16) RMSE Z
#  y genera consejos automáticos.
#
# Uso:  Rscript lumetra_lidar.R config.json
# =============================================================================

suppressPackageStartupMessages({
  library(lidR); library(terra); library(sf); library(jsonlite)
})
options(lidR.progress = FALSE)
set_lidr_threads(max(1L, parallel::detectCores() - 0L))

args <- commandArgs(trailingOnly = TRUE)
cfg_path <- if (length(args)) args[1] else "config.json"
cfg <- fromJSON(cfg_path)
base_dir <- dirname(normalizePath(cfg_path))
ruta <- function(x) if (is.null(x) || !nzchar(x)) NULL else if (file.exists(x)) x else file.path(base_dir, x)
p <- function(name, default) if (is.null(cfg[[name]])) default else cfg[[name]]

OUT <- ruta(p("salida", "resultados")); if (is.null(OUT)) OUT <- file.path(base_dir, "resultados")
dir.create(OUT, recursive = TRUE, showWarnings = FALSE)
set.seed(p("semilla", 2026))

t0 <- Sys.time()
msg <- function(...) cat(format(Sys.time(), "%H:%M:%S"), "·", ..., "\n")

# ---------------------------------------------------------------- consejos
consejos <- data.frame(prioridad = character(), tema = character(), mensaje = character(), stringsAsFactors = FALSE)
consejo <- function(prioridad, tema, mensaje) {
  consejos[nrow(consejos) + 1, ] <<- list(prioridad, tema, mensaje)
  msg(sprintf("[%s] %s: %s", toupper(prioridad), tema, mensaje))
}

# ---------------------------------------------------------------- métricas de validación
valida <- function(obs, est) {
  ok <- is.finite(obs) & is.finite(est); o <- obs[ok]; e <- est[ok]; n <- length(o)
  if (n < 3) return(c(n = n, MAE = NA, RMSE = NA, rRMSE = NA, sesgo = NA, R2 = NA))
  rmse <- sqrt(mean((e - o)^2))
  c(n = n, MAE = mean(abs(e - o)), RMSE = rmse, rRMSE = 100 * rmse / mean(o),
    sesgo = mean(e - o), R2 = 1 - sum((o - e)^2) / sum((o - mean(o))^2))
}

leer_puntos <- function(path, crs_destino) {
  if (is.null(path)) return(NULL)
  d <- read.csv(path, stringsAsFactors = FALSE, check.names = FALSE)
  names(d) <- tolower(trimws(names(d)))
  num <- function(v) suppressWarnings(as.numeric(v))
  usar_xy <- all(c("x", "y") %in% names(d)) && all(is.finite(num(d$x))) && all(is.finite(num(d$y)))
  if (usar_xy) {
    crs_csv <- if (!is.null(cfg$epsg_csv)) cfg$epsg_csv else if (!is.null(d$epsg) && is.finite(num(d$epsg[1]))) num(d$epsg[1]) else crs_destino
    d$x <- num(d$x); d$y <- num(d$y)
    s <- st_as_sf(d, coords = c("x", "y"), crs = crs_csv, remove = FALSE)
  } else if (all(c("lat", "lon") %in% names(d))) {
    d <- d[is.finite(num(d$lat)) & num(d$lat) != 0, ]
    s <- st_as_sf(d, coords = c("lon", "lat"), crs = 4326, remove = FALSE)
  } else if (all(c("latitude", "longitude") %in% names(d))) {
    s <- st_as_sf(d, coords = c("longitude", "latitude"), crs = 4326, remove = FALSE)
  } else stop("El CSV ", basename(path), " necesita columnas x,y o lat,lon")
  if ("z" %in% names(s)) s$z <- num(s$z)
  st_transform(s, crs_destino)
}

# =============================================================================
# 1. Lectura
# =============================================================================
nube <- ruta(cfg$nube)
if (is.null(nube) || !file.exists(nube)) stop("No se encontró la nube de puntos: ", cfg$nube)
msg("Leyendo", basename(nube))
las <- readLAS(nube, select = "xyzicrnRGB")
if (is.empty(las)) stop("La nube está vacía")
if (is.na(st_crs(las)) || is.null(st_crs(las)$epsg) || is.na(st_crs(las)$epsg)) {
  if (!is.null(cfg$epsg)) { st_crs(las) <- cfg$epsg } else
    consejo("crítico", "Georreferencia", "La nube no trae sistema de referencia. Defina 'epsg' en config.json (p. ej. 9377 MAGNA-SIRGAS Origen-Nacional).")
}
CRS <- st_crs(las)
area_ha <- as.numeric(st_area(st_as_sfc(st_bbox(las)))) / 1e4
dens0 <- npoints(las) / (area_ha * 1e4)
msg(sprintf("%s puntos · %.2f ha (envolvente) · %.0f pts/m²", format(npoints(las), big.mark = ".", decimal.mark = ","), area_ha, dens0))
if (dens0 < p("densidad_min", 50))
  consejo("importante", "Densidad de puntos",
          sprintf("Densidad media de %.0f pts/m². Para segmentar copas de frutales conviene > %d pts/m²: vuele más bajo o más lento, o aumente el traslape.", dens0, p("densidad_min", 50)))

if (!is.null(cfg$recorte) && file.exists(ruta(cfg$recorte))) {
  pol <- st_transform(st_read(ruta(cfg$recorte), quiet = TRUE), CRS)
  las <- clip_roi(las, st_union(pol))
  msg("Recortada al polígono del lote:", npoints(las), "puntos")
}
if (!is.null(cfg$decimar_pts_m2)) las <- decimate_points(las, homogenize(cfg$decimar_pts_m2, 1))

# =============================================================================
# 2. Ruido (SOR)
# =============================================================================
metodo_ruido <- p("ruido", "sor")
if (metodo_ruido == "sor" && npoints(las) > p("sor_max_puntos", 3e6)) {
  metodo_ruido <- "ivf"
  consejo("sugerencia", "Filtro de ruido",
          "La nube es muy grande para SOR en un tiempo razonable; se usó el filtro de vóxeles aislados (IVF). Para replicar exactamente la metodología, aplique SOR en CloudCompare antes del análisis.")
}
las <- if (metodo_ruido == "sor") classify_noise(las, sor(k = p("sor_k", 10), m = p("sor_m", 3))) else
  classify_noise(las, ivf(res = p("ivf_res", 2), n = p("ivf_n", 6)))
n_ruido <- sum(las$Classification == LASNOISE)
las <- filter_poi(las, Classification != LASNOISE)
msg("Ruido eliminado (", toupper(metodo_ruido), "):", n_ruido, "puntos")

# =============================================================================
# 3-4. Suelo (CSF y PMF) y MDT por TIN
# =============================================================================
control <- leer_puntos(ruta(cfg$puntos_control), CRS)
validacion_pts <- NULL
if (!is.null(control)) {
  control$tipo <- tolower(if (!is.null(control$tipo)) control$tipo else "validacion")
  validacion_pts <- control[grepl("valid", control$tipo) & is.finite(control$z), ]
}
res_dtm <- p("res_mdt", 0.5)
clasificar <- function(algo) {
  l <- las; l$Classification <- 1L
  classify_ground(l, algo, last_returns = TRUE)
}
error_z <- function(dtm) {
  if (is.null(validacion_pts) || nrow(validacion_pts) == 0) return(NA)
  dz <- terra::extract(dtm, vect(validacion_pts))[, 2] - validacion_pts$z
  sqrt(mean(dz^2, na.rm = TRUE))
}
msg("Clasificando suelo con CSF (Zhang et al., 2016)")
las_csf <- clasificar(csf(sloop_smooth = p("csf_pendiente", FALSE), class_threshold = p("csf_umbral", 0.5),
                          cloth_resolution = p("csf_resolucion", 0.5), rigidness = p("csf_rigidez", 2L)))
dtm_csf <- rasterize_terrain(las_csf, res = res_dtm, algorithm = tin())
cand <- list(CSF = list(las = las_csf, dtm = dtm_csf, rmse = error_z(dtm_csf)))
if (isTRUE(p("comparar_pmf", TRUE))) {
  msg("Clasificando suelo con PMF para comparar")
  las_pmf <- clasificar(pmf(ws = seq(0.75, 4, length.out = 4), th = seq(0.1, 1.5, length.out = 4)))
  dtm_pmf <- rasterize_terrain(las_pmf, res = res_dtm, algorithm = tin())
  cand$PMF <- list(las = las_pmf, dtm = dtm_pmf, rmse = error_z(dtm_pmf))
}
rmses <- sapply(cand, `[[`, "rmse")
elegido <- if (all(is.na(rmses))) "CSF" else names(which.min(rmses))
las <- cand[[elegido]]$las; dtm <- cand[[elegido]]$dtm
frac_suelo <- mean(las$Classification == LASGROUND)
msg(sprintf("Suelo elegido: %s · %.1f %% de puntos de suelo · RMSE Z: %s", elegido, 100 * frac_suelo,
            paste(sprintf("%s=%.3f m", names(rmses), rmses), collapse = ", ")))
if (all(is.na(rmses))) consejo("importante", "Modelo del terreno",
  "No hay puntos de validación con cota (z): se usó CSF sin comparar. Registre los 5 puntos de validación GNSS para elegir el MDT con menor error.")
if (frac_suelo < 0.05) consejo("importante", "Puntos de suelo",
  sprintf("Solo %.1f %% de los puntos son suelo. Bajo copas densas el MDT se interpola: haga el control de malezas antes del vuelo y use pasadas oblicuas.", 100 * frac_suelo))
rmse_z_tol <- p("tolerancia_z", 0.10)
if (!is.na(cand[[elegido]]$rmse) && cand[[elegido]]$rmse > rmse_z_tol)
  consejo("crítico", "Exactitud vertical",
          sprintf("RMSE Z del MDT = %.2f m frente a los puntos de validación (tolerancia %.2f m). Revise la corrección PPK, la altura de antena del punto base y los GCP.", cand[[elegido]]$rmse, rmse_z_tol))

# =============================================================================
# 5-7. Normalización, MDS y CHM
# =============================================================================
res_chm <- p("res_chm", 0.25)
nlas <- normalize_height(las, dtm)
nlas <- filter_poi(nlas, Z > -0.5, Z < p("altura_max", 40))
dsm <- rasterize_canopy(las, res = res_chm, algorithm = p2r(0.2, na.fill = tin()))
chm <- rasterize_canopy(nlas, res = res_chm, algorithm = p2r(0.2, na.fill = tin()))
chm[chm < 0] <- 0
if (isTRUE(p("suavizar_chm", TRUE))) chm <- terra::focal(chm, w = matrix(1, 3, 3), fun = median, na.rm = TRUE)
names(chm) <- "CHM"

# =============================================================================
# 8. Árboles: detección automática, marcadores del inventario y segmentación
# =============================================================================
hmin <- p("altura_min_arbol", 2)
ws_a <- p("lmf_a", 0.6); ws_b <- p("lmf_b", 2)
ttops_auto <- locate_trees(chm, lmf(ws = function(x) pmax(3, ws_a * x + ws_b), hmin = hmin))
msg("Ápices detectados automáticamente (lmf):", nrow(ttops_auto))

inventario <- leer_puntos(ruta(cfg$inventario), CRS)
marco <- p("marco_plantacion", 9)
dmax <- p("distancia_emparejamiento", 0.5 * marco)
deteccion <- NULL
if (!is.null(inventario)) {
  if (is.null(inventario$id)) inventario$id <- seq_len(nrow(inventario))
  inventario$id <- as.character(inventario$id)
  # Emparejamiento 1:1 inventario ↔ ápices: asignación óptima (húngaro, paquete clue) o voraz
  D <- st_distance(inventario, ttops_auto); D <- matrix(as.numeric(D), nrow(inventario))
  par <- matrix(integer(0), ncol = 2); usados_i <- logical(nrow(inventario))
  if (ncol(D) > 0 && requireNamespace("clue", quietly = TRUE)) {
    big <- max(D) * 10 + 1e6; Dc <- D; Dc[Dc > dmax] <- big
    tr <- nrow(Dc) > ncol(Dc); M <- if (tr) t(Dc) else Dc
    a <- as.integer(clue::solve_LSAP(M))
    pares <- if (tr) cbind(a, seq_along(a)) else cbind(seq_along(a), a)
    pares <- pares[Dc[pares] < big, , drop = FALSE]
    par <- pares; usados_i[par[, 1]] <- TRUE
  } else if (ncol(D) > 0) {
    usados_t <- logical(ncol(D))
    for (k in order(D)) {
      i <- (k - 1) %% nrow(D) + 1; j <- (k - 1) %/% nrow(D) + 1
      if (D[k] > dmax) break
      if (!usados_i[i] && !usados_t[j]) { usados_i[i] <- TRUE; usados_t[j] <- TRUE; par <- rbind(par, c(i, j)) }
    }
  }
  VP <- sum(usados_i)
  if (nrow(par)) {
    dpar <- D[par]
    if (median(dpar) > 1.5) consejo("importante", "Coordenadas del inventario",
      sprintf("Las posiciones del inventario están en promedio a %.1f m de los ápices LiDAR (GPS de teléfono ±3–5 m). Para la tesis, use como coordenadas finales las de los ápices (arboles.csv) o georreferencie con el GNSS Foif A90 / ortomosaico.", median(dpar)))
  }; FN <- nrow(inventario) - VP; FP <- ncol(D) - VP
  deteccion <- data.frame(inventario = nrow(inventario), detectados = ncol(D), aciertos = VP,
                          omisiones = FN, comisiones = FP, sensibilidad = VP / nrow(inventario),
                          precision = if (ncol(D)) VP / ncol(D) else NA,
                          F1 = if (VP) 2 * VP / (2 * VP + FN + FP) else 0)
  msg(sprintf("Detección automática: %d/%d aciertos · %d omisiones · %d comisiones · F1 = %.2f",
              VP, nrow(inventario), FN, FP, deteccion$F1))
  if (deteccion$sensibilidad < 0.9) consejo("importante", "Detección de árboles",
    sprintf("La detección automática encontró %.0f %% de los árboles del inventario. Ajuste lmf_a/lmf_b (ventana) o res_chm; las copas traslapadas se separan mejor con las posiciones del inventario como marcadores (ya se usan para la segmentación).", 100 * deteccion$sensibilidad))
  if (deteccion$precision < 0.9) consejo("sugerencia", "Comisiones",
    sprintf("%d ápices automáticos no corresponden a árboles del inventario (ramas altas, arvenses o árboles fuera del inventario). Revise altura_min_arbol.", FP))

  # Ajuste de marcadores: el GPS del teléfono tiene ±3–5 m; se desplaza cada marcador al ápice detectado más cercano
  semillas <- inventario
  if (nrow(par)) {
    coords <- st_coordinates(inventario)
    coords[par[, 1], ] <- st_coordinates(ttops_auto)[par[, 2], 1:2]
    semillas <- st_as_sf(cbind(st_drop_geometry(inventario), X = coords[, 1], Y = coords[, 2]), coords = c("X", "Y"), crs = CRS)
  }
  semillas$Z <- terra::extract(chm, vect(semillas))[, 2]
  sin_copa <- semillas$id[is.na(semillas$Z) | semillas$Z < hmin]
  if (length(sin_copa)) consejo("importante", "Inventario",
    sprintf("%d árboles del inventario no tienen copa > %.1f m en su posición (posible error de GPS, árbol muerto o talado): %s.",
            length(sin_copa), hmin, paste(head(sin_copa, 15), collapse = ", ")))
  semillas <- semillas[!(semillas$id %in% sin_copa), ]
} else {
  consejo("importante", "Inventario",
          "No se entregó inventario: la segmentación usa solo ápices automáticos y no se puede calcular la exactitud de detección.")
  semillas <- ttops_auto; semillas$id <- as.character(semillas$treeID); semillas$Z <- semillas$Z
}
semillas$treeID <- seq_len(nrow(semillas))
st_geometry(semillas) <- st_zm(st_geometry(semillas))

copa_max <- p("diametro_copa_max", 14)
metodo_seg <- "dalponte2016 (crecimiento de regiones con marcadores)"
if (requireNamespace("ForestTools", quietly = TRUE)) {
  msg("Segmentación watershed controlada por marcadores (ForestTools::mcws)")
  copas <- ForestTools::mcws(treetops = semillas[, c("treeID")], CHM = chm, minHeight = hmin, format = "polygons", IDfield = "treeID")
  metodo_seg <- "watershed controlado por marcadores (ForestTools::mcws)"
} else {
  msg("Segmentación por crecimiento de regiones con marcadores (lidR::dalponte2016)")
  seeds3d <- semillas[, c("treeID", "Z")]
  algo <- dalponte2016(chm, seeds3d, th_tree = hmin, th_seed = p("dalponte_th_seed", 0.45),
                       th_cr = p("dalponte_th_cr", 0.55), max_cr = round(copa_max / res_chm))
  copas_r <- algo()
  copas <- st_as_sf(terra::as.polygons(copas_r)); names(copas)[1] <- "treeID"
}
copas <- st_make_valid(copas)
copas <- aggregate(copas, by = list(treeID = copas$treeID), FUN = function(x) x[1])[, "treeID"]
copas <- merge(copas, st_drop_geometry(semillas)[, setdiff(names(st_drop_geometry(semillas)), c("Z"))], by = "treeID")

# =============================================================================
# 9. Métricas por árbol
# =============================================================================
ejes <- t(sapply(st_geometry(copas), function(g) {
  r <- st_minimum_rotated_rectangle(g); xy <- st_coordinates(r)[1:4, 1:2]
  l <- sqrt(rowSums((xy[c(2, 3), ] - xy[c(1, 2), ])^2)); sort(l, decreasing = TRUE)
}))
copas$eje_mayor_m <- ejes[, 1]; copas$eje_menor_m <- ejes[, 2]
copas$copa_lidar_m <- sqrt(copas$eje_mayor_m * copas$eje_menor_m)           # media geométrica (igual que en campo)
copas$area_copa_m2 <- as.numeric(st_area(copas))
copas$copa_equiv_m <- 2 * sqrt(copas$area_copa_m2 / pi)
v <- vect(copas)
copas$h_lidar_m <- terra::extract(chm, v, fun = max, na.rm = TRUE)[, 2]
copas$vol_copa_m3 <- terra::extract(chm, v, fun = sum, na.rm = TRUE)[, 2] * res_chm^2
cen <- suppressWarnings(st_point_on_surface(copas))
ll <- st_coordinates(st_transform(cen, 4326))
copas$lon <- ll[, 1]; copas$lat <- ll[, 2]
msg("Copas segmentadas:", nrow(copas))

# =============================================================================
# 11. Modelo DAP–diámetro de copa (LOOCV)
# =============================================================================
campo <- if (!is.null(ruta(cfg$campo))) read.csv(ruta(cfg$campo), stringsAsFactors = FALSE) else NULL
if (!is.null(campo)) { names(campo) <- tolower(names(campo)); campo$id <- as.character(campo$id) }
modelos_tab <- NULL; mejor <- NULL; sigma_dap <- NA; rango_cd <- c(NA, NA)
ajustar <- function(tipo, d) {
  switch(tipo,
    lineal      = lm(dap ~ cd, data = d),
    cuadratico  = lm(dap ~ cd + I(cd^2), data = d),
    potencial   = { s <- coef(lm(log(dap) ~ log(cd), data = d)); nls(dap ~ a * cd^b, data = d, start = list(a = exp(s[1]), b = s[2])) },
    exponencial = { s <- coef(lm(log(dap) ~ cd, data = d)); nls(dap ~ a * exp(b * cd), data = d, start = list(a = exp(s[1]), b = s[2])) })
}
formula_txt <- function(tipo, m) {
  b <- signif(coef(m), 4)
  switch(tipo, lineal = sprintf("DAP = %s + %s·Dc", b[1], b[2]),
         cuadratico = sprintf("DAP = %s + %s·Dc + %s·Dc²", b[1], b[2], b[3]),
         potencial = sprintf("DAP = %s·Dc^%s", b[1], b[2]),
         exponencial = sprintf("DAP = %s·e^(%s·Dc)", b[1], b[2]))
}
if (!is.null(campo) && "dap_cm" %in% names(campo)) {
  cal <- merge(st_drop_geometry(copas)[, c("id", "copa_lidar_m", "h_lidar_m")], campo, by = "id")
  cal <- cal[is.finite(cal$dap_cm) & cal$dap_cm > 0 & is.finite(cal$copa_lidar_m), ]
  d <- data.frame(dap = cal$dap_cm, cd = cal$copa_lidar_m)
  msg("Pares DAP–copa para calibrar:", nrow(d))
  if (nrow(d) >= 10) {
    rango_cd <- range(d$cd)
    tipos <- c("lineal", "potencial", "exponencial", "cuadratico")
    filas <- list(); preds_cv <- list()
    for (tp in tipos) {
      cv <- sapply(seq_len(nrow(d)), function(i) {
        m <- tryCatch(ajustar(tp, d[-i, ]), error = function(e) NULL)
        if (is.null(m)) NA else as.numeric(predict(m, newdata = d[i, , drop = FALSE]))
      })
      full <- tryCatch(ajustar(tp, d), error = function(e) NULL)
      vv <- valida(d$dap, cv)
      filas[[tp]] <- data.frame(modelo = tp, ecuacion = if (is.null(full)) NA else formula_txt(tp, full),
                                RMSE_LOOCV = vv["RMSE"], MAE_LOOCV = vv["MAE"], rRMSE_LOOCV = vv["rRMSE"], R2_LOOCV = vv["R2"],
                                AIC = if (is.null(full)) NA else AIC(full))
      preds_cv[[tp]] <- cv
    }
    modelos_tab <- do.call(rbind, filas); rownames(modelos_tab) <- NULL
    best <- modelos_tab$modelo[which.min(modelos_tab$RMSE_LOOCV)]
    mejor <- list(tipo = best, modelo = ajustar(best, d), cv = preds_cv[[best]], datos = d)
    sigma_dap <- sqrt(mean((d$dap - preds_cv[[best]])^2, na.rm = TRUE))
    msg(sprintf("Mejor modelo DAP–copa: %s (RMSE LOOCV = %.2f cm, R² = %.2f)", best,
                modelos_tab$RMSE_LOOCV[modelos_tab$modelo == best], modelos_tab$R2_LOOCV[modelos_tab$modelo == best]))
    r2b <- modelos_tab$R2_LOOCV[modelos_tab$modelo == best]
    if (is.finite(r2b) && r2b < 0.5) consejo("importante", "Modelo DAP–copa",
      if (r2b <= 0) "El diámetro de copa no predice el DAP mejor que el promedio (R² LOOCV ≤ 0). Revise que las copas estén bien segmentadas y emparejadas con los árboles de campo antes de estimar biomasa." else
      sprintf("El mejor modelo explica solo %.0f %% de la variación del DAP (LOOCV). El error se propagará a la biomasa: considere agregar la altura como segunda variable o medir más árboles en los extremos de tamaño.", 100 * r2b))
    res <- d$dap - preds_cv[[best]]; z <- res / sd(res, na.rm = TRUE)
    atip <- cal$id[which(abs(z) > 2.5)]
    if (length(atip)) consejo("sugerencia", "Árboles atípicos",
      sprintf("Revise en campo los árboles %s: su DAP se aparta mucho del predicho por la copa (posible error de medición, bifurcación o copa mal segmentada).", paste(atip, collapse = ", ")))
  } else consejo("crítico", "Modelo DAP–copa",
                 sprintf("Solo hay %d árboles con DAP de campo emparejados con una copa LiDAR (se necesitan ≥ 10; la propuesta plantea 60). Revise que los 'id' del inventario y de campo coincidan.", nrow(d)))
} else consejo("crítico", "Datos de campo", "No se entregó campo.csv con dap_cm: no se puede estimar el DAP ni la biomasa.")

# =============================================================================
# 12-13. DAP estimado, biomasa (Chave 2014, modelo 4), carbono y CO2
# =============================================================================
rho <- p("densidad_madera", 0.55); rho_sd <- p("densidad_madera_sd", 0.05)
FC <- p("fraccion_carbono", 0.47); FC2 <- p("fraccion_carbono_sensibilidad", 0.50)
chave <- function(D, H, rho) 0.0673 * (rho * D^2 * H)^0.976
if (is.null(cfg$densidad_madera)) consejo("importante", "Densidad de la madera",
  "Se usó ρ = 0,55 g/cm³ por defecto. Reemplácela por el valor de Mangifera indica en la Global Wood Density Database (Zanne et al., 2009) y su desviación estándar en config.json.")
if (!is.null(mejor)) {
  copas$dap_est_cm <- pmax(0, as.numeric(predict(mejor$modelo, newdata = data.frame(cd = copas$copa_lidar_m))))
  copas$extrapolado <- copas$copa_lidar_m < rango_cd[1] | copas$copa_lidar_m > rango_cd[2]
  n_ext <- sum(copas$extrapolado, na.rm = TRUE)
  if (n_ext > 0) consejo(if (n_ext / nrow(copas) > 0.1) "importante" else "sugerencia", "Extrapolación",
    sprintf("%d copas (%.0f %%) están fuera del rango calibrado (%.1f–%.1f m); su DAP se extrapola. Mida en campo algunos árboles de esos tamaños.",
            n_ext, 100 * n_ext / nrow(copas), rango_cd[1], rango_cd[2]))
  copas$agb_kg <- chave(copas$dap_est_cm, copas$h_lidar_m, rho)
  copas$c_kg <- copas$agb_kg * FC
  copas$co2_kg <- copas$c_kg * 44 / 12
  copas$co2_kg_fc050 <- copas$agb_kg * FC2 * 44 / 12
}

# =============================================================================
# 14. Validación frente a campo
# =============================================================================
validacion <- NULL
if (!is.null(campo)) {
  vj <- merge(st_drop_geometry(copas), campo, by = "id")
  filas <- list()
  if ("altura_m" %in% names(vj)) filas$altura_m <- valida(vj$altura_m, vj$h_lidar_m)
  if ("copa_m" %in% names(vj)) filas$diametro_copa_m <- valida(vj$copa_m, vj$copa_lidar_m)
  if (!is.null(mejor)) filas$dap_cm_LOOCV <- valida(mejor$datos$dap, mejor$cv)
  if (length(filas)) {
    validacion <- data.frame(variable = names(filas), do.call(rbind, filas), row.names = NULL)
    print(validacion)
    if ("altura_m" %in% names(filas) && is.finite(filas$altura_m["sesgo"]) && abs(filas$altura_m["sesgo"]) > 0.5)
      consejo("sugerencia", "Altura",
        sprintf("La altura LiDAR tiene un sesgo de %+.2f m frente al clinómetro. Es común que el clinómetro sobrestime en copas anchas; revise la distancia horizontal usada en campo.", filas$altura_m["sesgo"]))
    if ("diametro_copa_m" %in% names(filas) && is.finite(filas$diametro_copa_m["rRMSE"]) && filas$diametro_copa_m["rRMSE"] > 15)
      consejo("importante", "Diámetro de copa",
        sprintf("rRMSE del diámetro de copa = %.0f %%. Revise copas fusionadas o cortadas en el mapa (copas.gpkg) y ajuste res_chm o los parámetros de segmentación.", filas$diametro_copa_m["rRMSE"]))
  }
}

# =============================================================================
# 15. Monte Carlo (IC 95 % del stock de CO2)
# =============================================================================
mc <- NULL
if (!is.null(mejor) && nrow(copas)) {
  N <- p("iteraciones_monte_carlo", 5000)
  rmse_h <- if (!is.null(validacion) && "altura_m" %in% validacion$variable) validacion$RMSE[validacion$variable == "altura_m"] else p("rmse_altura_defecto", 0.3)
  rse_chave <- 0.357   # error estándar residual del modelo 4 de Chave et al. (2014), escala logarítmica
  D0 <- copas$dap_est_cm; H0 <- copas$h_lidar_m; n <- length(D0)
  simular <- function(dap = TRUE, alt = TRUE, dens = TRUE, alo = TRUE) {
    vapply(seq_len(N), function(k) {
      D <- if (dap) pmax(1, D0 + rnorm(n, 0, sigma_dap)) else D0
      H <- if (alt) pmax(0.5, H0 + rnorm(n, 0, rmse_h)) else H0
      r <- if (dens) max(0.2, rnorm(1, rho, rho_sd)) else rho
      e <- if (alo) exp(rnorm(n, 0, rse_chave) - rse_chave^2 / 2) else 1
      sum(chave(D, H, r) * e, na.rm = TRUE) * FC * 44 / 12 / 1000
    }, numeric(1))
  }
  total <- simular()
  fuentes <- c(DAP_copa = var(simular(TRUE, FALSE, FALSE, FALSE)), Altura = var(simular(FALSE, TRUE, FALSE, FALSE)),
               Densidad = var(simular(FALSE, FALSE, TRUE, FALSE)), Alometria = var(simular(FALSE, FALSE, FALSE, TRUE)))
  aporte <- 100 * fuentes / sum(fuentes)
  co2_t <- sum(copas$co2_kg, na.rm = TRUE) / 1000
  mc <- list(co2_t = co2_t, media = mean(total), ic_inf = unname(quantile(total, 0.025)), ic_sup = unname(quantile(total, 0.975)),
             aporte_pct = round(aporte, 1), iteraciones = N, rmse_altura = rmse_h, sigma_dap = sigma_dap)
  msg(sprintf("CO2eq = %.2f t (IC95 %%: %.2f – %.2f t)", co2_t, mc$ic_inf, mc$ic_sup))
  dom <- names(which.max(aporte))
  consejo("sugerencia", "Incertidumbre",
          sprintf("La mayor fuente de incertidumbre es «%s» (%.0f %% de la varianza). %s", dom, max(aporte),
                  switch(dom, DAP_copa = "Mejore el modelo DAP–copa: más árboles calibrados y en todo el rango de tamaños.",
                         Altura = "Mejore la altura: densidad de puntos y MDT bajo copa.",
                         Densidad = "Use una densidad de madera específica (núcleos de madera del huerto).",
                         Alometria = "Solo un muestreo destructivo local reduce el error de la ecuación de Chave (2014).")))
  consejo("sugerencia", "Sensibilidad FC",
          sprintf("Con fracción de carbono 0,50 (Atalaya-Marin et al., 2025) el stock sería %.2f t CO2eq (%+.1f %%).",
                  sum(copas$co2_kg_fc050, na.rm = TRUE) / 1000, 100 * (FC2 / FC - 1)))
}

# =============================================================================
# Salidas
# =============================================================================
msg("Guardando resultados en", OUT)
if (isTRUE(p("guardar_las", TRUE))) writeLAS(las, file.path(OUT, "nube_clasificada.laz"))
writeRaster(dtm, file.path(OUT, "MDT.tif"), overwrite = TRUE)
writeRaster(dsm, file.path(OUT, "MDS.tif"), overwrite = TRUE)
writeRaster(chm, file.path(OUT, "CHM.tif"), overwrite = TRUE)
st_write(copas, file.path(OUT, "copas.gpkg"), delete_dsn = TRUE, quiet = TRUE)
suppressWarnings(st_write(copas, file.path(OUT, "copas.shp"), delete_dsn = TRUE, quiet = TRUE))
arboles <- st_drop_geometry(copas)
write.csv(arboles, file.path(OUT, "arboles.csv"), row.names = FALSE)
# Formato para importar en la app Lumetra
if (!is.null(arboles$co2_kg)) {
  app <- data.frame(codigo = arboles$id, especie = "Mangifera indica", lat = arboles$lat, lon = arboles$lon,
                    dap_cm = round(arboles$dap_est_cm, 1), altura_m = round(arboles$h_lidar_m, 2),
                    copa_m = round(arboles$copa_lidar_m, 2), agb_kg = round(arboles$agb_kg, 1),
                    co2_kg = round(arboles$co2_kg, 1), fuente = "UAV-LiDAR")
  write.csv(app, file.path(OUT, "arboles_app.csv"), row.names = FALSE)
}
if (!is.null(modelos_tab)) write.csv(modelos_tab, file.path(OUT, "modelos_dap_copa.csv"), row.names = FALSE)
if (!is.null(validacion)) write.csv(validacion, file.path(OUT, "validacion.csv"), row.names = FALSE)
if (!is.null(deteccion)) write.csv(deteccion, file.path(OUT, "deteccion.csv"), row.names = FALSE)
orden_p <- c("crítico" = 1, "importante" = 2, "sugerencia" = 3)
consejos <- consejos[order(orden_p[consejos$prioridad]), ]
write.csv(consejos, file.path(OUT, "consejos.csv"), row.names = FALSE)

resumen <- list(
  fecha = format(Sys.time(), "%Y-%m-%d %H:%M"), nube = basename(nube), puntos = npoints(las),
  densidad_pts_m2 = round(dens0), ruido_eliminado = n_ruido, suelo_metodo = elegido,
  rmse_z_mdt = unname(as.list(round(rmses, 3))), arboles_segmentados = nrow(copas), metodo_segmentacion = metodo_seg,
  deteccion = deteccion, modelo_dap = if (!is.null(mejor)) formula_txt(mejor$tipo, mejor$modelo) else NULL,
  densidad_madera = rho, fraccion_carbono = FC,
  agb_total_t = if (!is.null(copas$agb_kg)) round(sum(copas$agb_kg, na.rm = TRUE) / 1000, 3) else NULL,
  co2_total_t = if (!is.null(mc)) round(mc$co2_t, 3) else NULL,
  co2_ic95_t = if (!is.null(mc)) round(c(mc$ic_inf, mc$ic_sup), 3) else NULL,
  incertidumbre_aporte_pct = if (!is.null(mc)) as.list(mc$aporte_pct) else NULL,
  consejos = consejos, minutos = round(as.numeric(difftime(Sys.time(), t0, units = "mins")), 1))
write(toJSON(resumen, auto_unbox = TRUE, pretty = TRUE, na = "null", digits = NA), file.path(OUT, "resumen.json"))

# ---------------------------------------------------------------- figuras e informe
fig <- function(nombre, expr, w = 1600, h = 1200) {
  f <- file.path(OUT, nombre); png(f, width = w, height = h, res = 150); on.exit(dev.off())
  ok <- tryCatch({ expr; TRUE }, error = function(e) { msg("figura", nombre, "omitida:", conditionMessage(e)); FALSE })
  if (ok) f else NULL
}
f1 <- fig("fig_chm_copas.png", {
  plot(chm, col = hcl.colors(50, "YlGn", rev = TRUE), main = "CHM (m) y copas segmentadas")
  plot(st_geometry(copas), add = TRUE, border = "red", lwd = 0.8)
  if (!is.null(inventario)) plot(st_geometry(inventario), add = TRUE, pch = 3, cex = 0.5, col = "blue")
})
f2 <- if (!is.null(copas$co2_kg)) fig("fig_mapa_co2.png", plot(copas["co2_kg"], main = "CO2eq por árbol (kg)", pal = function(n) hcl.colors(n, "Greens", rev = TRUE), key.pos = 4)) else NULL
f3 <- if (!is.null(mejor)) fig("fig_modelo_dap.png", {
  d <- mejor$datos; plot(d$cd, d$dap, pch = 19, col = "#2E7D32", xlab = "Diámetro de copa LiDAR (m)", ylab = "DAP de campo (cm)",
                        main = paste("Modelo", mejor$tipo, "·", formula_txt(mejor$tipo, mejor$modelo)))
  xs <- seq(min(d$cd), max(d$cd), length.out = 100); lines(xs, predict(mejor$modelo, newdata = data.frame(cd = xs)), lwd = 2)
}) else NULL
f4 <- if (!is.null(mc)) fig("fig_montecarlo.png", {
  hist(total, breaks = 50, col = "#A5D6A7", border = "white", main = "Monte Carlo · stock de CO2eq", xlab = "t CO2eq")
  abline(v = c(mc$ic_inf, mc$ic_sup), lty = 2, col = "red"); abline(v = mc$co2_t, lwd = 2)
}) else NULL
f5 <- if (!is.null(campo) && "altura_m" %in% names(campo)) fig("fig_validacion_altura.png", {
  vj <- merge(st_drop_geometry(copas), campo, by = "id")
  plot(vj$altura_m, vj$h_lidar_m, pch = 19, col = "#1565C0", xlab = "Altura de campo (m)", ylab = "Altura LiDAR (m)", main = "Validación de altura")
  abline(0, 1, lty = 2)
}) else NULL

img <- function(f) if (is.null(f) || !file.exists(f) || file.info(f)$size == 0) "" else
  sprintf('<img src="data:image/png;base64,%s" style="max-width:100%%">', base64_enc(readBin(f, "raw", file.info(f)$size)))
tabla <- function(df) if (is.null(df)) "" else {
  df[] <- lapply(df, function(x) if (is.numeric(x)) format(round(x, 3), big.mark = ".", decimal.mark = ",") else x)
  paste0("<table><tr>", paste0("<th>", names(df), "</th>", collapse = ""), "</tr>",
         paste0("<tr>", apply(df, 1, function(r) paste0("<td>", r, "</td>", collapse = "")), "</tr>", collapse = ""), "</table>")
}
color <- c("crítico" = "#C62828", "importante" = "#EF6C00", "sugerencia" = "#2E7D32")
html_consejos <- if (nrow(consejos)) paste0(sprintf('<div class="c" style="border-left:5px solid %s"><b>%s · %s</b><br>%s</div>',
  color[consejos$prioridad], toupper(consejos$prioridad), consejos$tema, consejos$mensaje), collapse = "") else "<p>Sin observaciones.</p>"
html <- paste0('<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Informe Lumetra LiDAR</title><style>
body{font-family:system-ui,Segoe UI,sans-serif;max-width:1000px;margin:auto;padding:20px;color:#1b2a1f}
h1{color:#1E7542}table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #ccc;padding:4px 8px;font-size:13px}
th{background:#EEF5EE}.k{display:inline-block;background:#EEF5EE;border-radius:8px;padding:10px 14px;margin:4px}
.k b{display:block;font-size:22px}.c{background:#fafafa;padding:8px 12px;margin:6px 0}</style></head><body>
<h1>Informe de análisis UAV-LiDAR</h1><p>Lumetra · ', resumen$fecha, ' · nube: ', resumen$nube, '</p>',
'<div class="k"><b>', format(nrow(copas)), '</b>árboles</div>',
if (!is.null(resumen$co2_total_t)) sprintf('<div class="k"><b>%.2f t</b>CO2eq (IC95 %%: %.2f–%.2f)</div>', mc$co2_t, mc$ic_inf, mc$ic_sup) else "",
if (!is.null(resumen$agb_total_t)) sprintf('<div class="k"><b>%.2f t</b>biomasa aérea</div>', resumen$agb_total_t) else "",
sprintf('<div class="k"><b>%.0f</b>pts/m²</div>', dens0),
'<h2>Consejos y observaciones</h2>', html_consejos,
'<h2>Terreno</h2><p>Método de suelo elegido: <b>', elegido, '</b>. ', paste(sprintf("RMSE Z %s = %s m", names(rmses), ifelse(is.na(rmses), "sin puntos de validación", sprintf("%.3f", rmses))), collapse = " · "), '</p>',
'<h2>Detección y segmentación</h2><p>Segmentación: ', metodo_seg, '.</p>', tabla(deteccion), img(f1),
'<h2>Modelo DAP–diámetro de copa</h2>', tabla(modelos_tab), img(f3),
'<h2>Validación frente a campo</h2>', tabla(validacion), img(f5),
'<h2>Carbono</h2><p>AGB = 0,0673·(ρ·D²·H)^0,976 (Chave et al., 2014, modelo 4); ρ = ', rho, ' g/cm³; C = AGB × ', FC, '; CO2eq = C × 44/12.</p>',
img(f2), if (!is.null(mc)) paste0('<p>Monte Carlo (', mc$iteraciones, ' iteraciones). Aporte a la varianza: ',
  paste(sprintf("%s %.0f %%", names(mc$aporte_pct), mc$aporte_pct), collapse = " · "), '.</p>', img(f4)) else "",
'<p style="color:#666;font-size:12px">La biomasa de campo también proviene de alometría; su comparación con la biomasa LiDAR no valida la biomasa real. Chave et al. (2014) excluye plantaciones de su base de datos.</p>',
'</body></html>')
writeLines(html, file.path(OUT, "informe.html"), useBytes = TRUE)
msg(sprintf("Listo en %.1f min. Abra %s", as.numeric(difftime(Sys.time(), t0, units = "mins")), file.path(OUT, "informe.html")))
