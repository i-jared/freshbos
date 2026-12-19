FROM node:24-bookworm-slim AS builder
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@12.29.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml cloudflare.config.ts ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data /secrets \
    && chown -R node:node /app /data /secrets

COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/.cloudflare ./.cloudflare
COPY --from=builder --chown=node:node /app/server ./server

USER node

ENV NODE_ENV=production \
    ENVIRONMENT=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data \
    GOOGLE_VERTEX_LOCATION=global \
    AI_FAST_MODEL=gemini-helium \
    AI_PRO_MODEL=gemini-4-neon

EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/api/health || exit 1

CMD ["node", "server/runtime.mjs"]
