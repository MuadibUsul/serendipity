# Hardened multi-stage production image for @serendipity/admin (linux/amd64).
# Compiles the Vite/TypeScript Ops Console locally and serves static assets + /api proxy
# from an unprivileged read-only Nginx Alpine container (~8 MB RSS).
#
#   docker build --platform linux/amd64 -f infra/docker/admin.Dockerfile -t serendipity-admin:latest .

FROM node:22.23.4-bookworm-slim AS build
WORKDIR /repo
COPY . .
RUN npm ci --no-audit --no-fund --ignore-scripts \
  && npm run build --workspace @serendipity/admin

FROM nginx:1.27-alpine
LABEL org.opencontainers.image.title="serendipity-admin" \
      org.opencontainers.image.description="Serendipity Operations & Trust Console"

RUN sed -i 's/^[[:space:]]*user[[:space:]].*;//; s|/var/run/nginx.pid|/tmp/nginx.pid|g; s|/run/nginx.pid|/tmp/nginx.pid|g' /etc/nginx/nginx.conf \
  && rm -rf /usr/share/nginx/html/* /etc/nginx/conf.d/default.conf \
  && mkdir -p /var/cache/nginx /var/log/nginx \
  && chown -R nginx:nginx /var/cache/nginx /var/log/nginx /etc/nginx/conf.d /usr/share/nginx/html

COPY --chown=nginx:nginx infra/docker/admin.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build --chown=nginx:nginx /repo/apps/admin/dist/ /usr/share/nginx/html/

USER nginx
EXPOSE 8080
STOPSIGNAL SIGQUIT

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]

CMD ["nginx", "-g", "daemon off;"]
