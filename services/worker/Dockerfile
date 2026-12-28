FROM node:22.23.4-bookworm-slim AS build
WORKDIR /repo
COPY . .
RUN npm ci --no-audit --no-fund --ignore-scripts \
  && npm run build --workspace @serendipity/worker

FROM build AS runtime-deps
RUN rm -rf node_modules services/worker/node_modules \
  && npm ci --no-audit --no-fund --ignore-scripts --omit=dev --workspace @serendipity/worker \
  && rm -rf node_modules/@serendipity \
  && mkdir -p services/worker/node_modules

FROM node:22.23.4-bookworm-slim
ENV NODE_ENV=production \
    NODE_OPTIONS="--max-old-space-size=192"
WORKDIR /app
COPY --from=runtime-deps /repo/node_modules ./node_modules
COPY --from=runtime-deps /repo/services/worker/node_modules ./services/worker/node_modules
COPY --from=build /repo/services/worker/package.json ./services/worker/package.json
COPY --from=build /repo/services/worker/dist ./services/worker/dist
USER node
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "const fs=require('node:fs');const f=process.env.WORKER_HEARTBEAT_FILE||'/tmp/serendipity-worker.heartbeat';const max=Math.max(120000,(Number(process.env.WORKER_INTERVAL_MS)||30000)*3);const ts=Number(fs.readFileSync(f,'utf8').trim());process.exit(Date.now()-ts<=max?0:1)"]
CMD ["node", "--enable-source-maps", "services/worker/dist/main.js"]
