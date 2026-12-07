#!/usr/bin/env bash
# Corre la batería web (recorrido web y app + fotos) sobre la carpeta web/ de una rama.
# Uso: pruebas/web/validar-rama.sh <carpeta-del-repo> <puerto> <salida> [carpeta-fotos]
set -u
REPO="$1"; PORT="$2"; OUT="$3"; FOTOS="${4:-}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
( cd "$REPO/web" && exec python3 -m http.server "$PORT" >/dev/null 2>&1 ) &
SRV=$!
sleep 1
URL="http://127.0.0.1:$PORT/"
node "$AQUI/recorrido.mjs" "$URL" "$OUT/web" web > "$OUT/web.txt" 2>&1; a=$?
node "$AQUI/recorrido.mjs" "$URL" "$OUT/app" app > "$OUT/app.txt" 2>&1; b=$?
c=0
if [ -n "$FOTOS" ]; then node "$AQUI/fotos.mjs" "$URL" "$FOTOS" "$OUT/fotos" app > "$OUT/fotos.txt" 2>&1; c=$?; fi
kill "$SRV" 2>/dev/null
echo "== $REPO (web=$a app=$b fotos=$c)"
grep -hE "^(Modo|FALLO|FOTOS|FALLA)" "$OUT"/*.txt | head -40
exit $((a + b + c))
