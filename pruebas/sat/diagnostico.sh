#!/bin/bash
# Prueba cada fuente gratuita de Sentinel-2 y muestra código HTTP y cabecera CORS (Origin = Pages).
O="https://andresfelipenp.github.io"
BB="-75.304,2.9885,-75.302,2.9905"
h() { echo "--- $1"; curl -s -o /tmp/r -w "HTTP %{http_code} %{content_type} %{size_download} B\n" -H "Origin: $O" -D /tmp/h "${@:2}"; grep -i "access-control-allow-origin" /tmp/h || echo "(sin CORS)"; head -c 300 /tmp/r | tr -d '\0' | strings | head -3; }
ID=$(curl -s -X POST https://planetarycomputer.microsoft.com/api/stac/v1/search -H 'Content-Type: application/json' -d "{\"collections\":[\"sentinel-2-l2a\"],\"bbox\":[${BB}],\"limit\":1,\"query\":{\"eo:cloud_cover\":{\"lt\":40}}}" | python3 -c "import json,sys;print(json.load(sys.stdin)['features'][0]['id'])")
echo "PC item: $ID"
Q="collection=sentinel-2-l2a&item=$ID&assets=B04&assets=B08&assets=SCL"
h "PC stac" -X POST https://planetarycomputer.microsoft.com/api/stac/v1/search -H 'Content-Type: application/json' -d '{"collections":["sentinel-2-l2a"],"limit":1}'
h "PC bbox npy" "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/$BB/22x22.npy?$Q"
h "PC crop npy" "https://planetarycomputer.microsoft.com/api/data/v1/item/crop/$BB/22x22.npy?$Q"
h "PC bbox png" "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/$BB/22x22.png?collection=sentinel-2-l2a&item=$ID&assets=B04&rescale=1000,7000"
h "PC bbox tif" "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/$BB/22x22.tif?$Q"
h "PC bbox sin tamaño" "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/$BB.npy?$Q"
h "PC info" "https://planetarycomputer.microsoft.com/api/data/v1/item/info?collection=sentinel-2-l2a&item=$ID&assets=B04"
h "PC statistics" "https://planetarycomputer.microsoft.com/api/data/v1/item/statistics?collection=sentinel-2-l2a&item=$ID&assets=B04"
h "PC openapi" "https://planetarycomputer.microsoft.com/api/data/v1/openapi.json"
curl -s https://planetarycomputer.microsoft.com/api/data/v1/openapi.json | python3 -c "import json,sys;d=json.load(sys.stdin);[print(p) for p in d['paths'] if p.startswith('/item')]" 2>&1 | head -30
h "PC SAS token" "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-2-l2a"
E=$(curl -s -X POST https://earth-search.aws.element84.com/v1/search -H 'Content-Type: application/json' -d "{\"collections\":[\"sentinel-2-l2a\"],\"bbox\":[${BB}],\"limit\":1}")
echo "$E" | python3 -c "import json,sys;f=json.load(sys.stdin)['features'][0];print('ES item',f['id']);print('ES red',f['assets']['red']['href'])"
RED=$(echo "$E" | python3 -c "import json,sys;print(json.load(sys.stdin)['features'][0]['assets']['red']['href'])")
h "Earth Search stac" -X POST https://earth-search.aws.element84.com/v1/search -H 'Content-Type: application/json' -d '{"collections":["sentinel-2-l2a"],"limit":1}'
h "Earth Search COG rango" -r 0-1023 "$RED"
