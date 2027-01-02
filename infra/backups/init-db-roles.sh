#!/usr/bin/env bash
# Inicializa roles de mínimos privilegios en PostgreSQL 16 al crear el volumen por primera vez (OH-44).
# - OHANA_APP_USER    (default: ohana_app):    rol de la API, SIN superuser, SIN BYPASSRLS, SIN owner.
# - OHANA_BACKUP_USER (default: ohana_backup): rol de solo lectura para pg_dump (SELECT + BYPASSRLS).
#   BYPASSRLS es necesario solo para que pg_dump vuelque todas las filas protegidas por RLS.
# Las contraseñas se leen por entorno dentro de psql (\getenv), nunca en argumentos de proceso (argv).
set -euo pipefail

: "${OHANA_APP_USER:=ohana_app}"
: "${OHANA_APP_PASSWORD:?Falta OHANA_APP_PASSWORD}"
: "${OHANA_BACKUP_USER:=ohana_backup}"
: "${OHANA_BACKUP_PASSWORD:?Falta OHANA_BACKUP_PASSWORD}"

export OHANA_APP_USER OHANA_APP_PASSWORD OHANA_BACKUP_USER OHANA_BACKUP_PASSWORD

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_user OHANA_APP_USER
\getenv app_password OHANA_APP_PASSWORD
\getenv backup_user OHANA_BACKUP_USER
\getenv backup_password OHANA_BACKUP_PASSWORD
\getenv db_owner POSTGRES_USER
\getenv target_db POSTGRES_DB

-- Rol de aplicación: sin privilegios administrativos ni BYPASSRLS.
-- Los GRANT específicos sobre tablas/columnas los aplica backend/src/migrate.ts.
SELECT format(
  'CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L',
  :'app_user', :'app_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec

-- Rol de respaldo: solo lectura (SELECT) + BYPASSRLS para dumps completos con RLS.
SELECT format(
  'CREATE ROLE %I LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L',
  :'backup_user', :'backup_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'backup_user')
\gexec

SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'target_db', :'app_user') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'target_db', :'backup_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'backup_user') \gexec
SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA public TO %I', :'backup_user') \gexec
SELECT format('GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', :'backup_user') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT ON TABLES TO %I', :'db_owner', :'backup_user') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT ON SEQUENCES TO %I', :'db_owner', :'backup_user') \gexec
SQL

echo "Roles de mínimos privilegios verificados: ${OHANA_APP_USER}, ${OHANA_BACKUP_USER}"
