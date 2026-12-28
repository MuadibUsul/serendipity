# Hardened multi-stage production image for the public marketing & legal website (linux/amd64).
# Serves sanitized static HTML/CSS/JS + Google Play /delete-account.html + /.well-known/security.txt
# + sitemap.xml + manifest.webmanifest from an unprivileged Nginx Alpine container (~8 MB RSS).
#
#   docker build --platform linux/amd64 -f infra/docker/website.Dockerfile -t serendipity-website:latest .

FROM nginx:1.27-alpine AS assets
WORKDIR /site
COPY website/ ./
RUN find . -type f \( -name '*.zip' -o -name '*.tar*' -o -name '*.tgz' -o -name '*.bak' -o -name '.DS_Store' -o -name 'Thumbs.db' \) -delete \
  && chmod -R a+rX .

FROM nginx:1.27-alpine
LABEL org.opencontainers.image.title="serendipity-website" \
      org.opencontainers.image.description="Serendipity public marketing and legal website"

RUN sed -i 's/^[[:space:]]*user[[:space:]].*;//; s|/var/run/nginx.pid|/tmp/nginx.pid|g; s|/run/nginx.pid|/tmp/nginx.pid|g' /etc/nginx/nginx.conf \
  && rm -rf /usr/share/nginx/html/* /etc/nginx/conf.d/default.conf \
  && mkdir -p /var/cache/nginx /var/log/nginx /usr/share/nginx/html/.well-known \
  && chown -R nginx:nginx /var/cache/nginx /var/log/nginx /etc/nginx/conf.d /usr/share/nginx/html

COPY --chown=nginx:nginx infra/docker/website.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=assets --chown=nginx:nginx /site/ /usr/share/nginx/html/

USER nginx
EXPOSE 8080
STOPSIGNAL SIGQUIT

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]

CMD ["nginx", "-g", "daemon off;"]
