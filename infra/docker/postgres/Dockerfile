# PostgreSQL 17 + pgvector 0.8 + PostGIS 3 (ADR-0003), compatible with linux/amd64.
# Built locally for both dev (`compose.dev.yml`) and isolated single-VPS prod (`compose.prod.yml`).
#
# The pgvector image is the official postgres:17 image on Debian bookworm,
# whose apt.postgresql.org repository also ships PostGIS.
FROM pgvector/pgvector:0.8.1-pg17-bookworm

LABEL org.opencontainers.image.title="serendipity-postgres" \
      org.opencontainers.image.description="PostgreSQL 17 + PostGIS 3 + pgvector 0.8 with TLS init"

# Upgrade postgresql-17 alongside postgresql-17-postgis-3 so postgis-3.so symbols
# match the server minor release, and ensure openssl is present for TLS cert init.
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-17 postgresql-17-postgis-3 openssl \
  && rm -rf /var/lib/apt/lists/*

COPY init-tls-and-roles.sh /docker-entrypoint-initdb.d/00-init-tls-and-roles.sh
RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/00-init-tls-and-roles.sh \
  && chmod 0755 /docker-entrypoint-initdb.d/00-init-tls-and-roles.sh

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD ["sh", "-c", "pg_isready -U \"${POSTGRES_USER:-postgres}\" -d \"${POSTGRES_DB:-postgres}\""]
