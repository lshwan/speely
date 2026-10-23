# Production image: the Fastify API serving the compiled web build. Secrets arrive as
# runtime environment only; nothing secret, no ledger and no model file is baked in.

FROM node:24.22.0-bookworm-slim AS web-build
WORKDIR /build
COPY package.json package-lock.json ./
# Install scripts only fetch and patch native mobile artifacts, which the web build does not use.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:24.22.0-bookworm-slim AS runtime
WORKDIR /app
# The git revision deploy.sh builds, stamped on every log line.
ARG SPEELY_RELEASE=unknown
ENV SPEELY_RELEASE=${SPEELY_RELEASE}
# The image's own layout; deployment settings (NODE_ENV, origins, paths) come from the VM.
ENV SPEELY_WEB_ROOT=/app/dist
COPY package.json package-lock.json ./
# The server runs from TypeScript through tsx, pinned to the lockfile's version.
RUN npm ci --omit=dev --omit=optional --ignore-scripts \
  && npm install --global --ignore-scripts "tsx@$(node -p "require('./package-lock.json').packages['node_modules/tsx'].version")" \
  && npm cache clean --force
COPY tsconfig.json ./
COPY server ./server
COPY db ./db
COPY scripts/operations/backup-retention.ts scripts/operations/backup.ts ./scripts/operations/
# The nightly Postgres backup and the cutover copy run inside this image, on the VM's private network.
COPY scripts/operations/copy-ledger-to-postgres.ts ./scripts/operations/
COPY scripts/operations/ledger-copy ./scripts/operations/ledger-copy
COPY --from=web-build /build/domain ./domain
COPY --from=web-build /build/dist ./dist
RUN mkdir -p .data .models && chown node:node .data .models
USER node
EXPOSE 8787
CMD ["tsx", "server/index.ts"]
