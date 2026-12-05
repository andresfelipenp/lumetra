@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Lumetra - Analisis LiDAR
where Rscript >nul 2>nul
if not errorlevel 1 goto correr
for /d %%d in ("C:\Program Files\R\R-*") do set "RBIN=%%~d\bin"
if not defined RBIN goto sinr
set "PATH=%RBIN%;%PATH%"
goto correr

:sinr
echo No se encontro R. Instalalo desde https://cran.r-project.org/bin/windows/base/
pause
exit /b

:correr
Rscript instalar_paquetes.R
Rscript lumetra_lidar.R config.json
if exist "resultados\informe.html" start "" "resultados\informe.html"
pause
