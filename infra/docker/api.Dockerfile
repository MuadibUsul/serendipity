# Hardened multi-stage production image for @serendipity/api (linux/amd64).
# Built locally from repository root (NEVER on the 4 GB production VPS):
#
#   docker build --platform linux/amd64 -f infra/docker/api.Dockerfile -t serendipity-api:latest .

FROM node:22.23.4-bookworm-slim AS build
WORKDIR /repo
COPY . .
RUN npm ci --no-audit --no-fund --ignore-scripts \
  && npm run build --workspace @serendipity/api \
  && node -e "import('./services/api/build-options.js').then(({ buildOptions }) => import('esbuild').then(({ build }) => build({ ...buildOptions, entryPoints: ['src/main.ts', 'src/media-cleanup.ts', 'src/privacy-cleanup.ts', 'src/invite-expiry.ts'], outfile: undefined, outdir: 'dist' })))"

# Install strictly runtime npm dependencies for @serendipity/api; workspace TS packages are bundled.
FROM build AS runtime-deps
RUN rm -rf node_modules services/api/node_modules \
  && npm ci --no-audit --no-fund --ignore-scripts --omit=dev --workspace @serendipity/api \
  && rm -rf node_modules/@serendipity \
  && mkdir -p services/api/node_modules

FROM node:22.23.4-bookworm-slim
LABEL org.opencontainers.image.title="serendipity-api" \
      org.opencontainers.image.description="Serendipity modular Fastify/NestJS business API"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    NODE_OPTIONS="--enable-source-maps --max-old-space-size=384"

WORKDIR /app
COPY --from=runtime-deps --chown=node:node /repo/node_modules ./node_modules
COPY --from=runtime-deps --chown=node:node /repo/services/api/node_modules ./services/api/node_modules
COPY --from=build --chown=node:node /repo/services/api/package.json ./services/api/package.json
COPY --from=build --chown=node:node /repo/services/api/dist ./services/api/dist
# Readiness compares the database schema_migrations table with the SQL files shipped in this image.
COPY --from=build --chown=node:node /repo/infra/migrations ./infra/migrations

USER node
STOPSIGNAL SIGTERM
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "--max-old-space-size=32", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 4000}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "services/api/dist/main.js"]
