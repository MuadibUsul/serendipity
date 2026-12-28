#!/usr/bin/env bash
# First-boot initializer for PostgreSQL 17 container:
# 1. Generates a self-signed TLS certificate in $PGDATA and enables `ssl = on` so
#    production containers satisfy @serendipity/config's mandatory TLS check (`sslmode=require`)
#    over the isolated internal Docker network (`db.serendipity.internal`), while still
#    allowing plaintext local dev connections in `compose.dev.yml`.
# 2. Optionally creates a least-privilege application login role (`APP_DB_USER` / `APP_DB_PASSWORD`)
#    pre-granted the `serendipity_app` group role when configured.
set -euo pipefail

if [ -n "${PGDATA:-}" ] && [ ! -f "${PGDATA}/server.crt" ]; then
  openssl req -new -x509 -days 3650 -nodes \
    -subj "/CN=db.serendipity.internal" \
    -keyout "${PGDATA}/server.key" \
    -out "${PGDATA}/server.crt" >/dev/null 2>&1
  chmod 0600 "${PGDATA}/server.key"
  chmod 0644 "${PGDATA}/server.crt"

  cat >> "${PGDATA}/postgresql.conf" <<'EOF'

# --- Serendipity TLS ---
ssl = on
ssl_cert_file = 'server.crt'
ssl_key_file = 'server.key'
EOF
fi

if [ -n "${APP_DB_USER:-}" ] && [ -n "${APP_DB_PASSWORD:-}" ]; then
  psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER}" --dbname "${POSTGRES_DB}" \
    --set=app_user="${APP_DB_USER}" --set=app_password="${APP_DB_PASSWORD}" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'serendipity_app') THEN
    CREATE ROLE serendipity_app NOLOGIN;
  END IF;
END
$$;

SELECT format('CREATE ROLE %I LOGIN PASSWORD %L IN ROLE serendipity_app', :'app_user', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec
SQL
fi
