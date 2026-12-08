# syntax=docker/dockerfile:1
# AiTool — all-in-one AI toolbox. One container runs the CLI server
# (dashboard + local API + usage tracker) and the AI proxy layer (external
# CLIProxyAPI core, pinned in core-version.txt).
#
#   docker build -t aitool:local .
#   docker run -d --name aitool \
#     -p 127.0.0.1:7680:7680 -p 127.0.0.1:8318:8318 \
#     aitool:local
#
# Data persists in two volumes: /root/.tokentracker (usage tracker queue and
# per-tool state) and /root/.aitool (proxy core config, auths, usage records,
# provider-switch presets). The core binary is pre-fetched for the image
# platform and staged at /opt/aitool/cli-proxy-api (outside the data dirs, so
# a mounted volume cannot shadow it); the proxy layer copies it into
# ~/.aitool/proxy/bin on first start via AITOOL_CORE_BIN.

FROM node:24-bookworm-slim AS build

WORKDIR /app

# Keep the toolchain and dependency caches out of the runtime image. An
# optional tar of npm's _prebuilds cache supports builds without GitHub access:
# docker build --secret id=npm-prebuilds,src=/tmp/npm-prebuilds.tgz -t aitool:local .
COPY package.json package-lock.json ./
COPY dashboard/package.json dashboard/package-lock.json ./dashboard/
RUN --mount=type=cache,target=/root/.npm \
    --mount=type=secret,id=npm-prebuilds \
    if [ -f /run/secrets/npm-prebuilds ]; then \
      mkdir -p /root/.npm/_prebuilds \
      && tar -xzf /run/secrets/npm-prebuilds -C /root/.npm/_prebuilds; \
    fi \
    && npm ci && npm ci --prefix dashboard

COPY . .
RUN --mount=type=cache,target=/root/.npm \
    npm run dashboard:build \
    && npm prune --omit=dev

# Backend/dashboard edits should not force another core release download.
FROM node:24-bookworm-slim AS core
WORKDIR /app
COPY core-version.txt ./
COPY scripts/fetch-core.cjs ./scripts/
COPY src/lib/system-ca.js ./src/lib/
COPY src/lib/proxy/paths.js ./src/lib/proxy/
RUN node scripts/fetch-core.cjs \
    && mkdir -p /opt/aitool \
    && cp /root/.aitool/proxy/bin/cli-proxy-api /opt/aitool/cli-proxy-api

FROM node:24-bookworm-slim AS runtime

# Reachability: a container-bound 127.0.0.1 can never be reached through a
# published port, so the image binds all interfaces by default. Exposure is
# still controlled by which ports you publish (see docker-compose.yml).
ENV AITOOL_BIND_HOST=0.0.0.0 \
    AITOOL_CORE_BIN=/opt/aitool/cli-proxy-api

WORKDIR /app

COPY --from=build /app/package.json /app/package-lock.json /app/core-version.txt /app/LICENSE /app/README.md ./
COPY --from=build /app/bin ./bin
COPY --from=build /app/src ./src
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dashboard/dist ./dashboard/dist
COPY --from=core /opt/aitool /opt/aitool

# A shared-config server must not register the host AI-CLIs' interactive usage
# hooks (it would write its own $HOME path into the host-shared settings.json,
# breaking the host's Stop hook). Placed after the heavy build steps so toggling
# it never busts the npm/dashboard/core layer cache. See passiveHooksMode().
ENV NODE_ENV=production \
    AITOOL_PASSIVE_HOOKS=1

EXPOSE 7680 8318
VOLUME ["/root/.tokentracker", "/root/.aitool"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "require('node:http').get('http://127.0.0.1:7680/api/health',r=>{r.resume();process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1)).setTimeout(3000,()=>process.exit(1))"

CMD ["node", "bin/tracker.js", "serve"]
