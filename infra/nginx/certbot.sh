#!/usr/bin/env bash
# Emisión y renovación de certificados Let's Encrypt con Certbot para Ohana (OH-44).
# Uso:
#   ./infra/nginx/certbot.sh issue   # Emisión inicial (modo standalone, sin Nginx en :80)
#   ./infra/nginx/certbot.sh renew   # Renovación webroot y recarga de Nginx sin downtime
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

DOMAIN_NAME="${DOMAIN_NAME:-ohana.engineer}"
INCLUDE_WWW="${INCLUDE_WWW:-true}"
LETSENCRYPT_EMAIL="${LETSENCRYPT_EMAIL:-}"
CERTBOT_IMAGE="${CERTBOT_IMAGE:-certbot/certbot:v5.12.1}"

cd "$REPO_ROOT"

# Detectar los nombres reales de los volúmenes creados por Docker Compose
resolve_volume() {
  local key="$1"
  local project
  project="$(docker compose config --format json | jq -r '.name')"
  echo "${project}_${key}"
}

CERTBOT_CONF_VOL="$(resolve_volume certbot_conf)"
CERTBOT_WWW_VOL="$(resolve_volume certbot_www)"

ACTION="${1:-}"

case "$ACTION" in
  issue)
    if [[ -z "$LETSENCRYPT_EMAIL" ]]; then
      echo "ERROR: Define LETSENCRYPT_EMAIL en .env o en el entorno." >&2
      exit 1
    fi

    DOMAIN_ARGS=(-d "$DOMAIN_NAME")
    if [[ "$INCLUDE_WWW" == "true" ]]; then
      DOMAIN_ARGS+=(-d "www.${DOMAIN_NAME}")
    fi

    # En la emisión inicial, :80 debe estar libre para el reto HTTP-01 standalone
    if docker compose ps --status running --services 2>/dev/null | grep -qx "web"; then
      echo "Deteniendo temporalmente el servicio web para liberar el puerto 80..."
      docker compose stop web
    fi

    docker run --rm \
      -p 80:80 \
      -v "${CERTBOT_CONF_VOL}:/etc/letsencrypt" \
      -v "${CERTBOT_WWW_VOL}:/var/www/certbot" \
      "$CERTBOT_IMAGE" certonly \
      --standalone \
      --non-interactive \
      --agree-tos \
      --email "$LETSENCRYPT_EMAIL" \
      --keep-until-expiring \
      "${DOMAIN_ARGS[@]}"

    echo "Certificado emitido correctamente para: ${DOMAIN_NAME}"
    echo "Ahora puedes levantar la pila con: docker compose up -d"
    ;;

  renew)
    docker run --rm \
      -v "${CERTBOT_CONF_VOL}:/etc/letsencrypt" \
      -v "${CERTBOT_WWW_VOL}:/var/www/certbot" \
      "$CERTBOT_IMAGE" renew \
      --webroot -w /var/www/certbot \
      --quiet

    if docker compose ps --status running --services 2>/dev/null | grep -qx "web"; then
      docker compose exec -T web nginx -t
      docker compose exec -T web nginx -s reload
      echo "Renovación completada y Nginx recargado."
    else
      echo "Renovación completada (el servicio web no está en ejecución)."
    fi
    ;;

  *)
    echo "Uso: $0 {issue|renew}" >&2
    exit 1
    ;;
esac
