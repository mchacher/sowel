# ============================================================
# Sowel — Multi-stage Docker build
# ============================================================

# ── Stage 1: Build Backend ────────────────────────────────
FROM node:24 AS backend-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ src/
RUN npx tsc

# ── Stage 2: Build UI ────────────────────────────────────
FROM node:24-slim AS ui-build
WORKDIR /app/ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci
# Design system tokens are imported from ui/src/index.css via ../../design-system/
# (spec 094). The folder lives outside ui/ so copy it explicitly.
COPY design-system/ /app/design-system/
# The shared binding-candidates module is imported from ui/src/lib via
# ../../../src/shared/ (spec 150) — same out-of-ui/ situation as the design
# system: copy it explicitly so tsc/vite resolve it inside this stage.
COPY src/shared/ /app/src/shared/
# The UI's tests are compiled with it, and the equipment safety net reads its
# tables from the core's test helpers. Nothing of it reaches the final image.
COPY src/test-helpers/safety-net/ /app/src/test-helpers/safety-net/
# The UI's test fixtures read both catalogs, and tsc checks them too.
COPY services/registry.json services/capabilities.json /app/services/
COPY plugins/registry.json /app/plugins/registry.json
COPY ui/ ./
RUN npm run build

# ── Stage 3: Production dependencies ─────────────────────
# Apart from the runtime stage, so the compiler never reaches the image: a layer
# keeps its weight even when a later one deletes its files.
FROM node:24 AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
# npm's hidden lockfile carries Sowel's own version. Without it, the folder is
# identical from one release to the next when no dependency changed, and so is
# its layer.
RUN npm ci --omit=dev --ignore-scripts \
    && npm rebuild better-sqlite3 \
    && rm -f node_modules/.package-lock.json

# ── Stage 4: Production runtime (Debian Trixie for Python 3.13+) ─
FROM debian:trixie-slim
WORKDIR /app

# Release builds reuse this layer from the previous image, so an instance does
# not download it again at every update. The release workflow passes the current
# month: the packages, Node.js included, are never more than a month old.
ARG SYSTEM_PACKAGES_MONTH=unset

# Install Node.js 24 + Python 3.13 + gosu (for entrypoint privilege drop)
RUN echo "System packages: ${SYSTEM_PACKAGES_MONTH}" && apt-get update && apt-get install -y --no-install-recommends \
      curl ca-certificates python3 python3-venv gosu \
    && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Create non-root sowel user (uid/gid 1000). The entrypoint drops to this user
# at runtime, after fixing volume ownership idempotently. See docker-entrypoint.sh.
RUN groupadd -g 1000 sowel && useradd -u 1000 -g 1000 -m -s /bin/bash sowel

# Copy production dependencies. Before anything that changes at every release,
# package.json (it holds the version) included.
COPY --from=prod-deps /app/node_modules/ node_modules/

# Copy compiled backend
COPY --from=backend-build /app/dist/ dist/

# Copy built UI
COPY --from=ui-build /app/ui/dist/ ui-dist/

# Copy migrations + plugin registry
COPY migrations/ migrations/
COPY plugins/registry.json plugins/registry.json
COPY services/registry.json services/capabilities.json services/

# Copy package.json (for version reading)
COPY package.json package-lock.json ./

# Prepare directories (ownership fixed at runtime by entrypoint)
RUN mkdir -p data plugins

# Entrypoint script: chown data/plugins then drop to sowel user via gosu
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENV NODE_ENV=production
ENV SQLITE_PATH=/app/data/sowel.db

# No USER directive — entrypoint controls the privilege drop so existing
# root-owned volumes from a previous version can be re-chowned transparently.

EXPOSE 3000

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "dist/index.js"]
