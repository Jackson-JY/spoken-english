# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS deps
ENV CI=true \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile

FROM deps AS web-dist
RUN pnpm --filter @spoken/web build

FROM node:22-bookworm-slim AS api-runtime
ENV NODE_ENV=production \
    NODE_OPTIONS=--no-experimental-websocket
WORKDIR /app
COPY --from=deps /app /app
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
EXPOSE 3000
CMD ["./node_modules/.bin/tsx", "apps/api/src/index.ts"]

# worker 额外安装 ffmpeg，用于上传音频转码；api 镜像不承载转码
FROM api-runtime AS worker-runtime
USER root
ARG APT_MIRROR=mirrors.aliyun.com
RUN for f in /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources; do \
      [ -f "$f" ] && sed -i "s|deb.debian.org|${APT_MIRROR}|g" "$f" || true; \
    done \
    && apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
USER node
CMD ["./node_modules/.bin/tsx", "apps/worker/src/index.ts"]
