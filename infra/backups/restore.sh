#!/usr/bin/env bash
# Verificación y restauración en entorno aislado de respaldos cifrados de Ohana (OH-44).
# Nunca sobrescribe la base de datos ni MinIO activos.
# Uso:
#   ./infra/backups/restore.sh s3://<bucket>/backups/<timestamp>
#   ./infra/backups/restore.sh /ruta/local/ohana-backup-<timestamp>.tar.gz.enc
set -euo pipefail
umask 077

TARGET="${1:-}"
if [[ -z "$TARGET" ]]; then
  echo "Uso: $0 {s3://<bucket>/backups/<timestamp> | /ruta/al/archivo.tar.gz.enc}" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"
PG_IMAGE="${PG_IMAGE:-postgres:16-alpine}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

: "${BACKUP_KEY_FILE:?Falta BACKUP_KEY_FILE}"
: "${BACKUP_AWS_REGION:=us-east-2}"

WORKDIR="$(mktemp -d)"
RESTORE_CONTAINER="ohana-restore-check-$$"
CLEANUP_CONTAINER="false"

cleanup() {
  if [[ "$CLEANUP_CONTAINER" == "true" ]]; then
    docker rm -f -v "$RESTORE_CONTAINER" >/dev/null 2>&1 || true
  fi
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
    '{timestamp:$ts, level:$level, status:$status, message:$msg} + .'
}

if [[ ! -s "$BACKUP_KEY_FILE" ]]; then
  log_json "error" "failed" "BACKUP_KEY_FILE no existe o está vacío"
  exit 1
fi
KEY_REAL="$(readlink -f "$BACKUP_KEY_FILE")"

# 1. Obtener archivo cifrado y checksum
if [[ "$TARGET" == s3://* ]]; then
  aws s3 cp "${TARGET%/}/" "$WORKDIR/" --recursive --region "$BACKUP_AWS_REGION" --only-show-errors
  ARCHIVE_PATH="$(find "$WORKDIR" -maxdepth 1 -name '*.tar.gz.enc' | head -n 1)"
  if [[ -z "$ARCHIVE_PATH" ]]; then
    log_json "error" "failed" "No se encontró archivo .tar.gz.enc en S3"
    exit 1
  fi
  SHA_PATH="${ARCHIVE_PATH}.sha256"
else
  ARCHIVE_PATH="$(readlink -f "$TARGET")"
  SHA_PATH="${ARCHIVE_PATH}.sha256"
  cp "$ARCHIVE_PATH" "$WORKDIR/"
  ARCHIVE_PATH="${WORKDIR}/$(basename "$ARCHIVE_PATH")"
  if [[ -f "$SHA_PATH" ]]; then
    cp "$SHA_PATH" "$WORKDIR/"
    SHA_PATH="${WORKDIR}/$(basename "$SHA_PATH")"
  fi
fi

# 2. Verificar integridad SHA-256
if [[ ! -f "$SHA_PATH" ]]; then
  log_json "error" "failed" "Falta el archivo .sha256 para verificar integridad"
  exit 1
fi

(cd "$WORKDIR" && sha256sum -c "$(basename "$SHA_PATH")" >/dev/null)

# 3. Descifrar y extraer en directorio temporal aislado
EXTRACT_DIR="${WORKDIR}/extracted"
mkdir -p "$EXTRACT_DIR"

openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
  -pass "file:${KEY_REAL}" \
  -in "$ARCHIVE_PATH" \
  | tar -xzf - -C "$EXTRACT_DIR"

for required in postgres.dump minio-data manifest.json; do
  if [[ ! -e "${EXTRACT_DIR}/${required}" ]]; then
    log_json "error" "failed" "Contenido incompleto en el respaldo" "{\"missing\":\"${required}\"}"
    exit 1
  fi
done

# 4. Restaurar PostgreSQL en un contenedor EFÍMERO aislado (sin red pública ni tocar prod)
RESTORE_DB="ohana_restore_verify"
RESTORE_USER="restore_check"
RESTORE_PW="$(openssl rand -hex 24)"

export POSTGRES_PASSWORD="$RESTORE_PW"
unset RESTORE_PW

CLEANUP_CONTAINER="true"
docker run -d \
  --name "$RESTORE_CONTAINER" \
  --network none \
  -e "POSTGRES_USER=${RESTORE_USER}" \
  -e POSTGRES_PASSWORD \
  -e "POSTGRES_DB=${RESTORE_DB}" \
  "$PG_IMAGE" >/dev/null

unset POSTGRES_PASSWORD

for _ in $(seq 1 30); do
  if docker exec "$RESTORE_CONTAINER" pg_isready -U "$RESTORE_USER" -d "$RESTORE_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

# Crear roles NOLOGIN referenciados por políticas RLS en el contenedor efímero (sin privilegios ni login)
for r in "${POSTGRES_USER:-ohana_user}" "${OHANA_APP_USER:-ohana_app}" "${OHANA_BACKUP_USER:-ohana_backup}"; do
  docker exec -i "$RESTORE_CONTAINER" \
    psql -v ON_ERROR_STOP=1 --username="$RESTORE_USER" --dbname="$RESTORE_DB" \
      --set=r="$r" >/dev/null <<'SQL'
SELECT format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', :'r')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'r')
\gexec
SQL
done

docker exec -i "$RESTORE_CONTAINER" \
  pg_restore \
    --username="$RESTORE_USER" \
    --dbname="$RESTORE_DB" \
    --no-owner \
    --no-privileges \
    --exit-on-error \
  < "${EXTRACT_DIR}/postgres.dump"

RESTORED_COUNTS_JSON="$(
  docker exec -i "$RESTORE_CONTAINER" \
    psql -v ON_ERROR_STOP=1 -At \
      --username="$RESTORE_USER" \
      --dbname="$RESTORE_DB" \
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

EXPECTED_PG_JSON="$(jq -c '.postgres_table_counts' "${EXTRACT_DIR}/manifest.json")"
PG_MATCH="$(jq -n --argjson a "$EXPECTED_PG_JSON" --argjson b "$RESTORED_COUNTS_JSON" '$a == $b')"

# 5. Verificar objetos, bytes y SHA-256 por archivo de MinIO restaurados
RESTORED_MINIO_OBJECTS="$(find "${EXTRACT_DIR}/minio-data" -type f | wc -l | tr -dc '0-9')"
RESTORED_MINIO_OBJECTS="${RESTORED_MINIO_OBJECTS:-0}"
RESTORED_MINIO_BYTES="$(find "${EXTRACT_DIR}/minio-data" -type f -printf '%s\n' | awk '{s+=$1} END {print s+0}' | tr -dc '0-9')"
RESTORED_MINIO_BYTES="${RESTORED_MINIO_BYTES:-0}"
EXPECTED_MINIO_OBJECTS="$(jq -r '.minio_objects' "${EXTRACT_DIR}/manifest.json")"
EXPECTED_MINIO_BYTES="$(jq -r '.minio_bytes' "${EXTRACT_DIR}/manifest.json")"

HAS_HASH_MANIFEST="$(jq -r 'has("minio_file_hashes")' "${EXTRACT_DIR}/manifest.json")"
MINIO_HASHES_MATCH="true"
if [[ "$HAS_HASH_MANIFEST" == "true" ]]; then
  EXPECTED_MINIO_HASHES="$(jq -c '.minio_file_hashes' "${EXTRACT_DIR}/manifest.json")"
  RESTORED_MINIO_HASHES="$(
    (cd "${EXTRACT_DIR}/minio-data" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum) \
      | jq -Rsc 'split("\n") | map(select(length > 0)) | map(capture("^(?<hash>[0-9a-f]{64})\\s+\\./(?<path>.+)$") | {(.path): .hash}) | add // {}'
  )"
  MINIO_HASHES_MATCH="$(jq -n --argjson a "$EXPECTED_MINIO_HASHES" --argjson b "$RESTORED_MINIO_HASHES" '$a == $b')"
fi

MINIO_MATCH="false"
if [[ "$RESTORED_MINIO_OBJECTS" == "$EXPECTED_MINIO_OBJECTS" && "$RESTORED_MINIO_BYTES" == "$EXPECTED_MINIO_BYTES" && "$MINIO_HASHES_MATCH" == "true" ]]; then
  MINIO_MATCH="true"
fi

if [[ "$PG_MATCH" == "true" && "$MINIO_MATCH" == "true" ]]; then
  EXTRA_JSON="$(jq -cn \
    --argjson pg_match true \
    --argjson minio_match true \
    --argjson minio_hashes_verified "$HAS_HASH_MANIFEST" \
    --argjson pg_tables "$RESTORED_COUNTS_JSON" \
    --argjson minio_objects "$RESTORED_MINIO_OBJECTS" \
    --argjson minio_bytes "$RESTORED_MINIO_BYTES" \
    '{postgres_match:$pg_match, minio_match:$minio_match, minio_hashes_verified:$minio_hashes_verified, postgres_table_counts:$pg_tables, minio_objects:$minio_objects, minio_bytes:$minio_bytes}')"
  log_json "info" "ok" "Restauración aislada verificada con coincidencia exacta" "$EXTRA_JSON"
  exit 0
fi

EXTRA_JSON="$(jq -cn \
  --argjson pg_match "$PG_MATCH" \
  --argjson minio_match "$MINIO_MATCH" \
  --argjson minio_hashes_match "$MINIO_HASHES_MATCH" \
  --argjson expected_pg "$EXPECTED_PG_JSON" \
  --argjson actual_pg "$RESTORED_COUNTS_JSON" \
  --argjson expected_minio_obj "$EXPECTED_MINIO_OBJECTS" \
  --argjson actual_minio_obj "$RESTORED_MINIO_OBJECTS" \
  --argjson expected_minio_bytes "$EXPECTED_MINIO_BYTES" \
  --argjson actual_minio_bytes "$RESTORED_MINIO_BYTES" \
  '{postgres_match:$pg_match, minio_match:$minio_match, minio_hashes_match:$minio_hashes_match, expected_pg:$expected_pg, actual_pg:$actual_pg, expected_minio_objects:$expected_minio_obj, actual_minio_objects:$actual_minio_obj, expected_minio_bytes:$expected_minio_bytes, actual_minio_bytes:$actual_minio_bytes}')"
log_json "error" "failed" "Discrepancia detectada en la verificación de restauración" "$EXTRA_JSON"
exit 1
