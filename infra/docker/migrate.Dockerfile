# Hardened self-contained database migration image (linux/amd64).
# Packages all SQL files in infra/migrations + @serendipity/config validation + node-pg-migrate,
# requiring ZERO source files or npm packages on the target production VPS.
#
#   docker build --platform linux/amd64 -f infra/docker/migrate.Dockerfile -t serendipity-migrate:latest .

FROM node:22.23.4-bookworm-slim AS build
WORKDIR /repo
COPY . .
RUN npm ci --no-audit --no-fund --ignore-scripts \
  && npx esbuild infra/scripts/migrate-prod.mjs \
       --bundle \
       --platform=node \
       --target=node22 \
       --format=esm \
       --sourcemap \
       --external:node-pg-migrate \
       --external:pg \
       --outfile=dist/migrate.js

FROM build AS runtime-deps
WORKDIR /deps
RUN printf '{"name":"serendipity-migrate","private":true,"type":"module","dependencies":{"node-pg-migrate":"9.0.0","pg":"8.23.1"}}\n' > package.json \
  && npm install --prefer-offline --omit=dev --no-audit --no-fund --ignore-scripts --no-package-lock

FROM node:22.23.4-bookworm-slim
LABEL org.opencontainers.image.title="serendipity-migrate" \
      org.opencontainers.image.description="Serendipity PostgreSQL schema migration runner"

ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/infra/migrations \
    NODE_OPTIONS="--enable-source-maps --max-old-space-size=192"

WORKDIR /app
COPY --from=runtime-deps --chown=node:node /deps/package.json ./package.json
COPY --from=runtime-deps --chown=node:node /deps/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/dist/migrate.js ./dist/migrate.js
COPY --from=build --chown=node:node /repo/dist/migrate.js.map ./dist/migrate.js.map
COPY --from=build --chown=node:node /repo/infra/migrations ./infra/migrations

USER node

HEALTHCHECK --interval=30s --timeout=3s --retries=1 \
  CMD ["test", "-f", "/app/dist/migrate.js"]

ENTRYPOINT ["node", "/app/dist/migrate.js"]
CMD ["up"]
