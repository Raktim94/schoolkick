# syntax=docker/dockerfile:1
# Marketing site only: the static Next.js export behind nginx. No database, no app, no secrets.
# Build from the repository root: docker build -f deploy/site/Dockerfile --build-arg DEMO_URL=https://demo.example -t schoolkick-site .
FROM --platform=$BUILDPLATFORM node:22-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace web --include-workspace-root=false
COPY web web
RUN npm -w web run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
ARG DEMO_URL=https://schoolkick-demo.nodedrdev.com
ARG DEB_VERSION=0.5.0
COPY --from=web /src/web/next-build /usr/share/nginx/html
COPY packaging/install.sh packaging/deb/install-linux.sh /usr/share/nginx/html/
COPY deploy/site/nginx.conf.template /etc/nginx/templates/default.conf.template
# Point every link to the app at the demo host, and keep the version used by the .deb redirects in one place.
USER root
RUN find /usr/share/nginx/html -name '*.html' -exec sed -i "s#href=\"/app/\\?\"#href=\"${DEMO_URL}/app/\"#g" {} + \
 && printf 'DEMO_URL=%s\nDEB_VERSION=%s\n' "$DEMO_URL" "$DEB_VERSION" > /etc/nginx/site.env
USER nginx
ENV DEMO_URL=${DEMO_URL} DEB_VERSION=${DEB_VERSION}
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/readyz >/dev/null || exit 1
