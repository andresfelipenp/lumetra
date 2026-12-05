# Instala (una sola vez) los paquetes que usa lumetra_lidar.R
pk <- c("lidR", "RCSF", "terra", "sf", "jsonlite", "clue", "ForestTools")
faltan <- pk[!vapply(pk, requireNamespace, logical(1), quietly = TRUE)]
if (length(faltan)) install.packages(faltan, repos = "https://cloud.r-project.org")
cat("Paquetes listos:", paste(pk, collapse = ", "), "\n")
