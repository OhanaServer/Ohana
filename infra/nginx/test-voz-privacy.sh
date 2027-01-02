#!/usr/bin/env bash
# Prueba de regresión para infra/nginx/nginx.conf (OH-44):
# Verifica que Nginx:
# 1. Negocia TLS 1.3 y rechaza TLS 1.2.
# 2. Acepta 256.000 bytes sintéticos de audio/pcm en POST /api/v1/ninos/{id}/voz sin archivo temporal.
# 3. Rechaza 256.001 bytes en /voz con HTTP 413.
# 4. No escribe archivos temporales en client_temp ni en /api/v1/documentos.
# 5. No registra el UUID del estudiante en access.log ni error.log (incluido ?studentId=<uuid>,
#    /api/v1/ninos/{id}/analisis con cuerpo grande y 502 cuando el backend no responde).
# 6. Redacta {id} como :id en access.log para /api/v1/ninos/{id}/... y omite query strings.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NGINX_CONF="${SCRIPT_DIR}/nginx.conf"
NGINX_IMAGE="${NGINX_IMAGE:-nginx:1.27-alpine}"
TMPDIR="$(mktemp -d)"
NET_NAME="ohana-nginx-test-$$"
API_NAME="ohana-mock-api-$$"
WEB_NAME="ohana-nginx-test-$$"
SYNTH_UUID="11111111-2222-4333-8444-555555555555"

cleanup() {
  docker rm -f -v "$WEB_NAME" "$API_NAME" >/dev/null 2>&1 || true
  docker network rm "$NET_NAME" >/dev/null 2>&1 || true
  rm -rf "$TMPDIR"
}
trap cleanup EXIT

# Certificado autofirmado efímero solo para la prueba local
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$TMPDIR/privkey.pem" \
  -out "$TMPDIR/fullchain.pem" \
  -days 1 \
  -subj "/CN=ohana.engineer" >/dev/null 2>&1

# Logs en archivos reales dentro de un directorio montado sobre /var/log/nginx
mkdir -p "$TMPDIR/logs"
chmod 777 "$TMPDIR/logs"
touch "$TMPDIR/logs/access.log" "$TMPDIR/logs/error.log"
chmod 666 "$TMPDIR/logs/access.log" "$TMPDIR/logs/error.log"

docker network create "$NET_NAME" >/dev/null

# Upstream mínimo en Node.js que lee el cuerpo recibido y responde su longitud
docker run -d --name "$API_NAME" --network "$NET_NAME" --network-alias api node:22-alpine \
  node -e "
    const http = require('http');
    http.createServer((req, res) => {
      let bytes = 0;
      req.on('data', c => { bytes += c.length; });
      req.on('end', () => {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({ok: true, path: req.url, bytes}));
      });
    }).listen(3000, '0.0.0.0');
  " >/dev/null

# Nginx real con la configuración del repositorio
docker run -d --name "$WEB_NAME" --network "$NET_NAME" \
  -v "${NGINX_CONF}:/etc/nginx/conf.d/default.conf:ro" \
  -v "${TMPDIR}/fullchain.pem:/etc/letsencrypt/live/ohana.engineer/fullchain.pem:ro" \
  -v "${TMPDIR}/privkey.pem:/etc/letsencrypt/live/ohana.engineer/privkey.pem:ro" \
  -v "${TMPDIR}/logs:/var/log/nginx" \
  -p "127.0.0.1::443" \
  "$NGINX_IMAGE" >/dev/null

sleep 2
if ! PORT="$(docker port "$WEB_NAME" 443/tcp 2>/dev/null | head -n 1 | awk -F: '{print $NF}')" || [[ -z "$PORT" ]]; then
  echo "FALLO: nginx no arrancó. Logs:" >&2
  docker logs "$WEB_NAME" >&2 || true
  exit 1
fi

docker exec "$WEB_NAME" nginx -t

dd if=/dev/zero of="$TMPDIR/pcm_256000.bin" bs=256000 count=1 status=none
dd if=/dev/zero of="$TMPDIR/pcm_256001.bin" bs=256001 count=1 status=none
dd if=/dev/zero of="$TMPDIR/body_64k.bin" bs=65536 count=1 status=none
dd if=/dev/zero of="$TMPDIR/body_1m.bin" bs=1048576 count=1 status=none

# 1. TLS 1.3 aceptado y TLS 1.2 rechazado
echo | openssl s_client -connect "127.0.0.1:${PORT}" -servername ohana.engineer -tls1_3 >/dev/null 2>&1
if echo | openssl s_client -connect "127.0.0.1:${PORT}" -servername ohana.engineer -tls1_2 >/dev/null 2>&1; then
  echo "FALLO: TLS 1.2 debería ser rechazado" >&2
  exit 1
fi
echo "OK: TLS 1.3 aceptado y TLS 1.2 rechazado"

# 2. POST 256.000 bytes sintéticos a /api/v1/ninos/{id}/voz -> 200 sin temp file
BODY_OK="$TMPDIR/resp_ok.json"
STATUS_OK="$(curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o "$BODY_OK" -w "%{http_code}" \
  -X POST -H "Content-Type: audio/pcm" \
  --data-binary "@${TMPDIR}/pcm_256000.bin" \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/voz")"
if [[ "$STATUS_OK" != "200" || "$(jq -r '.bytes' "$BODY_OK")" != "256000" ]]; then
  echo "FALLO: esperado HTTP 200 con 256000 bytes, recibido HTTP ${STATUS_OK}" >&2
  exit 1
fi
echo "OK: 256000 bytes audio/pcm -> HTTP 200"

# 3. POST 256.001 bytes -> HTTP 413 en JSON acorde a openapi.v1.json
BODY_413="$TMPDIR/resp_413.json"
CT_413="$(curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o "$BODY_413" -w "%{http_code}|%{content_type}" \
  -X POST -H "Content-Type: audio/pcm" \
  --data-binary "@${TMPDIR}/pcm_256001.bin" \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/voz")"
STATUS_TOO_BIG="${CT_413%%|*}"
CONTENT_TYPE_413="${CT_413#*|}"
if [[ "$STATUS_TOO_BIG" != "413" ]]; then
  echo "FALLO: esperado HTTP 413 para 256001 bytes, recibido ${STATUS_TOO_BIG}" >&2
  exit 1
fi
if [[ "$CONTENT_TYPE_413" != application/json* ]]; then
  echo "FALLO: Content-Type 413 esperado application/json, recibido ${CONTENT_TYPE_413}" >&2
  exit 1
fi
if ! jq -e '
  .code == "CUERPO_EXCESIVO" and
  .message == "La solicitud supera el tamaño permitido." and
  (.traceId | test("^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$")) and
  (keys | sort == ["code", "message", "traceId"])
' "$BODY_413" >/dev/null; then
  echo "FALLO: cuerpo JSON 413 inválido:" >&2
  cat "$BODY_413" >&2
  exit 1
fi
echo "OK: 256001 bytes audio/pcm -> HTTP 413 application/json CUERPO_EXCESIVO con traceId UUIDv4"

# 4. POST /api/v1/documentos (64 KB) e importaciones escolares (1 MB) sin archivo temporal en disco
for route_spec in \
  "/api/v1/documentos|${TMPDIR}/body_64k.bin" \
  "/api/v1/importaciones/estudiantes/vista-previa|${TMPDIR}/body_1m.bin" \
  "/api/v1/importaciones/estudiantes/confirmar|${TMPDIR}/body_1m.bin"; do
  route="${route_spec%%|*}"
  payload="${route_spec#*|}"
  st="$(curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
    -o /dev/null -w "%{http_code}" \
    -X POST -H "Content-Type: application/json" \
    --data-binary "@${payload}" \
    "https://ohana.engineer:${PORT}${route}")"
  if [[ "$st" != "200" ]]; then
    echo "FALLO: esperado HTTP 200 en POST ${route}, recibido ${st}" >&2
    exit 1
  fi
done
TEMP_COUNT="$(docker exec "$WEB_NAME" sh -c 'find /var/cache/nginx/client_temp -type f 2>/dev/null | wc -l')"
if [[ "$TEMP_COUNT" != "0" ]]; then
  echo "FALLO: client_temp contiene ${TEMP_COUNT} archivo(s)" >&2
  exit 1
fi
echo "OK: POST /documentos, /importaciones/estudiantes/* (1 MB) y /voz sin archivos en client_temp"

# 5. GET /api/v1/documentos?studentId=<uuid> -> access.log sin query string ni UUID
curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o /dev/null \
  "https://ohana.engineer:${PORT}/api/v1/documentos?studentId=${SYNTH_UUID}"

# 6. GET /api/v1/ninos/{id}/crisis -> access.log redactado como :id
curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o /dev/null \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/crisis"

# 7. POST /api/v1/ninos/{id}/analisis con cuerpo > 16 KB (buffering) -> sin UUID en error.log
curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o /dev/null \
  -X POST -H "Content-Type: application/json" \
  --data-binary "@${TMPDIR}/body_64k.bin" \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/analisis"

# 8. Detener backend para provocar 502/504 en /api/v1/ninos/{id}/crisis -> sin UUID en error.log
docker stop "$API_NAME" >/dev/null
STATUS_UPSTREAM_FAIL="$(curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o /dev/null -w "%{http_code}" \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/crisis")"
if [[ "$STATUS_UPSTREAM_FAIL" != "502" && "$STATUS_UPSTREAM_FAIL" != "504" ]]; then
  echo "FALLO: esperado HTTP 502/504 con backend detenido, recibido ${STATUS_UPSTREAM_FAIL}" >&2
  exit 1
fi
echo "OK: fallo upstream (${STATUS_UPSTREAM_FAIL}) reproducido con backend detenido"

sleep 1

# Verificaciones globales de privacidad en logs
if grep -qi "buffered to a temporary file" "$TMPDIR/logs/error.log"; then
  echo "FALLO: Nginx registró 'buffered to a temporary file' en error.log" >&2
  cat "$TMPDIR/logs/error.log" >&2
  exit 1
fi
if grep -q "$SYNTH_UUID" "$TMPDIR/logs/access.log" "$TMPDIR/logs/error.log"; then
  echo "FALLO: el UUID sintético apareció en access.log o error.log" >&2
  cat "$TMPDIR/logs/access.log" "$TMPDIR/logs/error.log" >&2
  exit 1
fi
if grep -q "studentId=" "$TMPDIR/logs/access.log"; then
  echo "FALLO: access.log registró parámetros de consulta (studentId=)" >&2
  cat "$TMPDIR/logs/access.log" >&2
  exit 1
fi
if ! grep -q "/api/v1/ninos/:id/crisis" "$TMPDIR/logs/access.log"; then
  echo "FALLO: access.log no redactó el identificador en /api/v1/ninos/:id/crisis" >&2
  cat "$TMPDIR/logs/access.log" >&2
  exit 1
fi
if ! grep -q 'GET /api/v1/documentos HTTP/' "$TMPDIR/logs/access.log"; then
  echo "FALLO: access.log no registró GET /api/v1/documentos sin query string" >&2
  cat "$TMPDIR/logs/access.log" >&2
  exit 1
fi

echo "OK: cero UUID en access.log/error.log (?studentId, /analisis, 502 y /voz) y redacción verificada"
