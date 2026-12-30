#!/usr/bin/env bash
# Respaldo cifrado de PostgreSQL y MinIO hacia S3 privado (OH-44).
# - Dump PostgreSQL usando el rol de solo lectura OHANA_BACKUP_USER (sin SUPERUSER).
# - Mirror de MinIO dentro de la red interna ohana_private (sin exponer puertos).
# - Cifrado en cliente con OpenSSL AES-256-CBC + PBKDF2 (600000 iteraciones).
# - La clave de cifrado (BACKUP_KEY_FILE) vive FUERA del repo, del respaldo y de S3.
# - Checksum SHA-256 + subida a S3 con SSE-S3 AES256.
# - Log estructurado en JSON sin contraseñas, claves ni datos personales.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"
MC_IMAGE="${MC_IMAGE:-pgsty/mc:RELEASE.2026-12-16T00-00-00Z}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

: "${POSTGRES_DB:?Falta POSTGRES_DB}"
: "${OHANA_BACKUP_USER:=ohana_backup}"
: "${OHANA_BACKUP_PASSWORD:?Falta OHANA_BACKUP_PASSWORD}"
: "${MINIO_ROOT_USER:?Falta MINIO_ROOT_USER}"
: "${MINIO_ROOT_PASSWORD:?Falta MINIO_ROOT_PASSWORD}"
: "${BACKUP_S3_BUCKET:?Falta BACKUP_S3_BUCKET}"
: "${BACKUP_KEY_FILE:?Falta BACKUP_KEY_FILE}"
: "${BACKUP_AWS_REGION:=us-east-2}"
: "${BACKUP_DRY_RUN:=false}"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORKDIR="$(mktemp -d)"
ARCHIVE_NAME="ohana-backup-${TIMESTAMP}.tar.gz.enc"
ARCHIVE_PATH="${WORKDIR}/${ARCHIVE_NAME}"
SHA_PATH="${ARCHIVE_PATH}.sha256"
S3_PREFIX="s3://${BACKUP_S3_BUCKET}/backups/${TIMESTAMP}"

cleanup() {
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

log_json() {
  local level="$1"
  local status="$2"
  local message="$3"
  local extra="${4-}"
  if [[ -z "$extra" ]]; then extra='{}'; fi
  printf '%s' "$extra" | jq -c \
    --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg level "$level" \
    --arg status "$status" \
    --arg msg "$message" \
    --arg archive "$ARCHIVE_NAME" \
    '{timestamp:$ts, level:$level, status:$status, message:$msg, archive:$archive} + .'
}

# Verificar que la clave de cifrado exista fuera del repo y tenga permisos restrictivos
if [[ ! -s "$BACKUP_KEY_FILE" ]]; then
  log_json "error" "failed" "BACKUP_KEY_FILE no existe o está vacío"
  exit 1
fi

KEY_REAL="$(readlink -f "$BACKUP_KEY_FILE")"
REPO_REAL="$(readlink -f "$REPO_ROOT")"
if [[ "$KEY_REAL" == "${REPO_REAL}/"* || "$KEY_REAL" == "$REPO_REAL" ]]; then
  log_json "error" "failed" "BACKUP_KEY_FILE no debe estar dentro del repositorio"
  exit 1
fi

KEY_PERMS="$(stat -c '%a' "$KEY_REAL")"
if [[ "$KEY_PERMS" != "600" && "$KEY_PERMS" != "400" ]]; then
  log_json "error" "failed" "BACKUP_KEY_FILE debe tener permisos 600 o 400" "{\"perms\":\"${KEY_PERMS}\"}"
  exit 1
fi

cd "$REPO_ROOT"

# 1. Dump lógico de PostgreSQL con usuario de solo lectura (sin exponer clave en argv)
PG_DUMP_FILE="${WORKDIR}/postgres.dump"
docker compose exec -T \
  -e PGPASSWORD="$OHANA_BACKUP_PASSWORD" \
  postgresql \
  pg_dump \
    --username="$OHANA_BACKUP_USER" \
    --dbname="$POSTGRES_DB" \
    --format=custom \
    --no-owner \
    --no-privileges \
  > "$PG_DUMP_FILE"

if [[ ! -s "$PG_DUMP_FILE" ]]; then
  log_json "error" "failed" "El dump de PostgreSQL está vacío"
  exit 1
fi

# Conteo agregado de filas por tabla en public (sin valores ni PII)
PG_COUNTS_JSON="$(
  docker compose exec -T \
    -e PGPASSWORD="$OHANA_BACKUP_PASSWORD" \
    postgresql \
    psql -v ON_ERROR_STOP=1 -At \
      --username="$OHANA_BACKUP_USER" \
      --dbname="$POSTGRES_DB" \
      -c "SELECT COALESCE(json_object_agg(tbl, cnt), '{}'::json)
          FROM (
            SELECT c.relname AS tbl,
                   (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int AS cnt
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
            ORDER BY c.relname
          ) t;" | tr -d '\r' | tail -n 1
)"

if [[ -z "$PG_COUNTS_JSON" ]] || ! jq -e 'type == "object"' >/dev/null 2>&1 <<<"$PG_COUNTS_JSON"; then
  log_json "error" "failed" "No se pudo obtener JSON válido de conteos de PostgreSQL"
  exit 1
fi
PG_TABLE_COUNT="$(jq -r 'length' <<<"$PG_COUNTS_JSON")"

# 2. Mirror de MinIO dentro de la red interna ohana_private
MINIO_DIR="${WORKDIR}/minio-data"
mkdir -p "$MINIO_DIR"
PROJECT_NAME="$(docker compose config --format json | jq -r '.name')"
PRIVATE_NETWORK="${PROJECT_NAME}_ohana_private"

MINIO_USER_ENC="$(jq -rn --arg v "$MINIO_ROOT_USER" '$v|@uri')"
MINIO_PASS_ENC="$(jq -rn --arg v "$MINIO_ROOT_PASSWORD" '$v|@uri')"
MC_HOST_URL="http://${MINIO_USER_ENC}:${MINIO_PASS_ENC}@minio:9000"
docker run --rm \
  --network "$PRIVATE_NETWORK" \
  -e "MC_HOST_ohana=${MC_HOST_URL}" \
  -v "${MINIO_DIR}:/backup" \
  "$MC_IMAGE" \
  mirror --quiet --overwrite ohana /backup

MINIO_OBJECT_COUNT="$(find "$MINIO_DIR" -type f | wc -l | tr -dc '0-9')"
MINIO_OBJECT_COUNT="${MINIO_OBJECT_COUNT:-0}"
MINIO_TOTAL_BYTES="$(find "$MINIO_DIR" -type f -printf '%s\n' | awk '{s+=$1} END {print s+0}' | tr -dc '0-9')"
MINIO_TOTAL_BYTES="${MINIO_TOTAL_BYTES:-0}"

# 3. Manifiesto de verificación (solo conteos, sin PII ni secretos)
jq -n \
  --arg ts "$TIMESTAMP" \
  --arg db "$POSTGRES_DB" \
  --argjson pg_tables "$PG_COUNTS_JSON" \
  --argjson minio_objects "$MINIO_OBJECT_COUNT" \
  --argjson minio_bytes "$MINIO_TOTAL_BYTES" \
  '{timestamp:$ts, database:$db, postgres_table_counts:$pg_tables, minio_objects:$minio_objects, minio_bytes:$minio_bytes}' \
  > "${WORKDIR}/manifest.json"

# 4. Empaquetado y cifrado en cliente (AES-256-CBC + PBKDF2)
tar -czf - -C "$WORKDIR" postgres.dump minio-data manifest.json \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt \
    -pass "file:${KEY_REAL}" \
    -out "$ARCHIVE_PATH"

# 5. Checksum SHA-256 del artefacto cifrado
(cd "$WORKDIR" && sha256sum "$ARCHIVE_NAME" > "${ARCHIVE_NAME}.sha256")
SHA256_VALUE="$(awk '{print $1}' "$SHA_PATH")"
ARCHIVE_BYTES="$(stat -c '%s' "$ARCHIVE_PATH" | tr -dc '0-9')"
ARCHIVE_BYTES="${ARCHIVE_BYTES:-0}"

# 6. Subida a S3 privado (doble cifrado: cliente + SSE-S3 AES256)
if [[ "$BACKUP_DRY_RUN" == "true" ]]; then
  EXTRA_JSON="$(jq -cn \
    --arg sha "$SHA256_VALUE" \
    --argjson bytes "$ARCHIVE_BYTES" \
    --argjson pg_tables "$PG_TABLE_COUNT" \
    --argjson minio_objects "$MINIO_OBJECT_COUNT" \
    --argjson minio_bytes "$MINIO_TOTAL_BYTES" \
    '{dry_run:true, sha256:$sha, size_bytes:$bytes, postgres_tables:$pg_tables, minio_objects:$minio_objects, minio_bytes:$minio_bytes}')"
  log_json "info" "ok" "Respaldo cifrado generado en modo dry-run (sin subir a S3)" "$EXTRA_JSON"
  exit 0
fi

aws s3 cp "$ARCHIVE_PATH" "${S3_PREFIX}/${ARCHIVE_NAME}" \
  --region "$BACKUP_AWS_REGION" \
  --sse AES256 \
  --only-show-errors

aws s3 cp "$SHA_PATH" "${S3_PREFIX}/${ARCHIVE_NAME}.sha256" \
  --region "$BACKUP_AWS_REGION" \
  --sse AES256 \
  --only-show-errors

EXTRA_JSON="$(jq -cn \
  --arg s3 "$S3_PREFIX" \
  --arg sha "$SHA256_VALUE" \
  --argjson bytes "$ARCHIVE_BYTES" \
  --argjson pg_tables "$PG_TABLE_COUNT" \
  --argjson minio_objects "$MINIO_OBJECT_COUNT" \
  --argjson minio_bytes "$MINIO_TOTAL_BYTES" \
  '{s3_prefix:$s3, sha256:$sha, size_bytes:$bytes, postgres_tables:$pg_tables, minio_objects:$minio_objects, minio_bytes:$minio_bytes}')"
log_json "info" "ok" "Respaldo cifrado completado y subido a S3" "$EXTRA_JSON"
