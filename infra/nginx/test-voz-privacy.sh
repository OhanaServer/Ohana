#!/usr/bin/env bash
# Prueba de regresión para infra/nginx/nginx.conf (OH-44):
# Verifica que POST /api/v1/ninos/{id}/voz con 256.000 bytes sintéticos de audio/pcm:
# 1. Devuelve HTTP 200 sin escribir cuerpos temporales en disco (client_temp vacío).
# 2. Rechaza 256.001 bytes con HTTP 413.
# 3. No registra el UUID del estudiante en access.log ni en error.log de /voz.
# 4. Redacta {id} como :id en access.log para otras rutas /api/v1/ninos/{id}/...
# 5. Negocia TLS 1.3 y rechaza TLS 1.2.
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

# Validar sintaxis de Nginx
docker exec "$WEB_NAME" nginx -t

# Generar PCM sintético exacto (256.000 bytes) y exceso (256.001 bytes)
dd if=/dev/zero of="$TMPDIR/pcm_256000.bin" bs=256000 count=1 status=none
dd if=/dev/zero of="$TMPDIR/pcm_256001.bin" bs=256001 count=1 status=none

# 1. Verificar TLS 1.3 aceptado y TLS 1.2 rechazado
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

if [[ "$STATUS_OK" != "200" ]]; then
  echo "FALLO: esperado HTTP 200 para 256000 bytes, recibido ${STATUS_OK}" >&2
  exit 1
fi
RECV_BYTES="$(jq -r '.bytes' "$BODY_OK")"
if [[ "$RECV_BYTES" != "256000" ]]; then
  echo "FALLO: upstream recibió ${RECV_BYTES} bytes en lugar de 256000" >&2
  exit 1
fi
echo "OK: 256000 bytes audio/pcm -> HTTP 200"

# 3. POST 256.001 bytes -> HTTP 413
STATUS_TOO_BIG="$(curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o /dev/null -w "%{http_code}" \
  -X POST -H "Content-Type: audio/pcm" \
  --data-binary "@${TMPDIR}/pcm_256001.bin" \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/voz")"

if [[ "$STATUS_TOO_BIG" != "413" ]]; then
  echo "FALLO: esperado HTTP 413 para 256001 bytes, recibido ${STATUS_TOO_BIG}" >&2
  exit 1
fi
echo "OK: 256001 bytes audio/pcm -> HTTP 413"

# 4. Verificar que no haya archivos temporales en client_temp
TEMP_COUNT="$(docker exec "$WEB_NAME" sh -c 'find /var/cache/nginx/client_temp -type f 2>/dev/null | wc -l')"
if [[ "$TEMP_COUNT" != "0" ]]; then
  echo "FALLO: client_temp contiene ${TEMP_COUNT} archivo(s)" >&2
  exit 1
fi
echo "OK: client_temp vacío (0 archivos)"

# 5. GET a otra ruta /api/v1/ninos/{id}/crisis para verificar redacción en access.log
curl -sk --tlsv1.3 --resolve "ohana.engineer:${PORT}:127.0.0.1" \
  -o /dev/null \
  "https://ohana.engineer:${PORT}/api/v1/ninos/${SYNTH_UUID}/crisis"

sleep 1

# 6. Comprobar cero buffering a disco y cero UUID en access.log y error.log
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
if ! grep -q "/api/v1/ninos/:id/crisis" "$TMPDIR/logs/access.log"; then
  echo "FALLO: access.log no redactó el identificador en /api/v1/ninos/:id/crisis" >&2
  cat "$TMPDIR/logs/access.log" >&2
  exit 1
fi

echo "OK: cero buffering a disco, cero UUID en access.log/error.log y redacción :id verificada"
