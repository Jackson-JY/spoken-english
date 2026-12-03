#!/usr/bin/env bash
# 在 ECS 上更新并重启服务。需要仓库根目录存在 .env（含 DATABASE_URL 与各项密钥）。
# 用法：bash deploy/deploy.sh [--skip-web]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env ]; then
  echo "缺少 $ROOT/.env，请先按 .env.example 写入生产配置" >&2
  exit 1
fi
if ! grep -q '^DATABASE_URL=postgres' .env; then
  echo "生产部署要求 .env 中 DATABASE_URL 指向 PostgreSQL" >&2
  exit 1
fi
for key in ADMIN_PASSWORD USER_PASSWORD WEB_ORIGIN; do
  if ! grep -q "^${key}=." .env; then
    echo "生产部署要求 .env 中设置 ${key}" >&2
    exit 1
  fi
done

set -a
# shellcheck disable=SC1091
. ./.env
set +a

mkdir -p deploy/web

if [ "${1:-}" != "--skip-web" ]; then
  echo "==> 构建前端产物到 deploy/web"
  docker compose --profile build run --rm web-build
fi

echo "==> 构建并重启 api / worker"
docker compose up -d --build --remove-orphans api worker

WEB_ROOT="${WEB_ROOT:-/var/www/spoken}"
if [ "${1:-}" != "--skip-web" ]; then
  if [ "$(id -u)" -eq 0 ] || [ -w "$(dirname "$WEB_ROOT")" ]; then
    echo "==> 发布静态文件到 $WEB_ROOT"
    mkdir -p "$WEB_ROOT"
    find "$WEB_ROOT" -mindepth 1 -delete
    cp -a deploy/web/. "$WEB_ROOT"/
  else
    echo "跳过静态发布：$WEB_ROOT 不可写，请用 sudo 运行或先手动复制 deploy/web/ 到该目录" >&2
  fi
fi

echo "==> 等待健康检查"
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:3000/api/health || {
  echo "API 健康检查失败，请运行 docker compose logs api --tail 100" >&2
  exit 1
}
echo

if command -v nginx >/dev/null 2>&1; then
  if [ -n "${SERVER_NAME:-}" ] && [ -f deploy/nginx/spoken.conf ]; then
    echo "==> 写入 nginx 站点配置（server_name=$SERVER_NAME, port=${SPOKEN_PORT:-8088}）"
    sed -e "s/@@SERVER_NAME@@/$SERVER_NAME/" -e "s/@@SPOKEN_PORT@@/${SPOKEN_PORT:-8088}/g" \
      deploy/nginx/spoken.conf > /etc/nginx/conf.d/spoken.conf
  fi
  nginx -t
  systemctl reload nginx
  echo "nginx 已重新加载"
fi

docker compose ps
