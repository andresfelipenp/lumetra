#!/usr/bin/env Rscript
# Genera un huerto de mango sintético (nube LAS + inventario + campo + puntos de control)
# para probar lumetra_lidar.R sin datos reales. Uso: Rscript simular_huerto.R carpeta_salida
suppressPackageStartupMessages({ library(lidR); library(sf) })
args <- commandArgs(TRUE); OUT <- if (length(args)) args[1] else "prueba"
dir.create(OUT, showWarnings = FALSE, recursive = TRUE)
set.seed(7)
x0 <- 840000; y0 <- 760000          # coordenadas MAGNA-SIRGAS Origen-Nacional (EPSG:9377) aproximadas
filas <- 8; cols <- 8; marco <- 9
arboles <- expand.grid(i = 1:filas, j = 1:cols)
arboles$id <- sprintf("M%03d", seq_len(nrow(arboles)))
arboles$x <- x0 + arboles$j * marco + rnorm(nrow(arboles), 0, 0.4)
arboles$y <- y0 + arboles$i * marco + rnorm(nrow(arboles), 0, 0.4)
arboles$copa <- runif(nrow(arboles), 5.5, 9.5)                  # diámetro de copa real (m)
arboles$h <- 3 + 0.65 * arboles$copa + rnorm(nrow(arboles), 0, 0.4)
arboles$dap <- 3.2 * arboles$copa + 4 + rnorm(nrow(arboles), 0, 2.5)  # relación DAP–copa "verdadera"
suelo_z <- function(x, y) 450 + 0.02 * (x - x0) + 0.01 * (y - y0)

pts <- list()
xmin <- x0; xmax <- x0 + (cols + 1) * marco; ymin <- y0; ymax <- y0 + (filas + 1) * marco
ng <- 60000                                                       # suelo
gx <- runif(ng, xmin, xmax); gy <- runif(ng, ymin, ymax)
pts[[1]] <- data.frame(X = gx, Y = gy, Z = suelo_z(gx, gy) + rnorm(ng, 0, 0.03), c = 2L)
for (k in seq_len(nrow(arboles))) {                               # copas elipsoidales
  a <- arboles[k, ]; r <- a$copa / 2; hb <- 1.2; n <- round(220 * a$copa^2)
  th <- runif(n, 0, 2 * pi); u <- sqrt(runif(n)); rr <- r * u
  px <- a$x + rr * cos(th); py <- a$y + rr * sin(th)
  topz <- hb + (a$h - hb) * sqrt(pmax(0, 1 - (rr / r)^2))
  pz <- suelo_z(px, py) + topz - abs(rnorm(n, 0, 0.15))
  pts[[length(pts) + 1]] <- data.frame(X = px, Y = py, Z = pz, c = 1L)
}
nr <- 300                                                         # ruido aislado
pts[[length(pts) + 1]] <- data.frame(X = runif(nr, xmin, xmax), Y = runif(nr, ymin, ymax),
                                     Z = suelo_z(xmin, ymin) + runif(nr, 20, 40), c = 1L)
d <- do.call(rbind, pts)
df <- data.frame(X = round(d$X, 3), Y = round(d$Y, 3), Z = round(d$Z, 3), Intensity = 100L,
                 ReturnNumber = 1L, NumberOfReturns = 1L, Classification = 0L)
hdr <- LASheader(df)
hdr@PHB[["X scale factor"]] <- 0.001; hdr@PHB[["Y scale factor"]] <- 0.001; hdr@PHB[["Z scale factor"]] <- 0.001
hdr@PHB[["X offset"]] <- floor(min(df$X)); hdr@PHB[["Y offset"]] <- floor(min(df$Y)); hdr@PHB[["Z offset"]] <- 0
las <- LAS(df, hdr, check = FALSE)
st_crs(las) <- 9377
writeLAS(las, file.path(OUT, "nube.las"))

# Inventario con error de GPS de teléfono (~2 m), en lat/lon como lo exporta la app
inv <- st_as_sf(data.frame(id = arboles$id, x = arboles$x + rnorm(nrow(arboles), 0, 2),
                           y = arboles$y + rnorm(nrow(arboles), 0, 2), variedad = "Tommy Atkins"),
                coords = c("x", "y"), crs = 9377)
ll <- st_coordinates(st_transform(inv, 4326))
write.csv(data.frame(id = inv$id, lat = ll[, 2], lon = ll[, 1], variedad = inv$variedad),
          file.path(OUT, "inventario.csv"), row.names = FALSE)

# 30 árboles medidos en campo (error de medición realista)
m <- sample(nrow(arboles), 30)
write.csv(data.frame(id = arboles$id[m], dap_cm = round(arboles$dap[m] + rnorm(30, 0, 0.5), 1),
                     altura_m = round(arboles$h[m] + rnorm(30, 0, 0.3), 1),
                     copa_m = round(arboles$copa[m] + rnorm(30, 0, 0.25), 2)),
          file.path(OUT, "campo.csv"), row.names = FALSE)

# 5 puntos de validación en suelo descubierto (bordes del huerto)
vx <- c(xmin + 2, xmax - 2, xmin + 2, xmax - 2, (xmin + xmax) / 2)
vy <- c(ymin + 2, ymin + 2, ymax - 2, ymax - 2, ymin + 1.5)
write.csv(data.frame(id = paste0("V", 1:5), tipo = "validacion", x = vx, y = vy, z = round(suelo_z(vx, vy), 3)),
          file.path(OUT, "puntos_control.csv"), row.names = FALSE)

write.csv(arboles, file.path(OUT, "verdad.csv"), row.names = FALSE)
cat("Huerto simulado:", nrow(arboles), "árboles,", nrow(d), "puntos →", OUT, "\n")
