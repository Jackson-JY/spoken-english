#!/usr/bin/env bash
# 为 spoken 启用 HTTPS：TLS-ALPN-01 签发证书（不依赖 80 端口），写入 nginx 并切换为安全 Cookie。
# 用法：bash deploy/setup-https.sh [域名]（默认读 .env 的 SERVER_NAME）
# 前置：域名 A 记录已解析到本机；acme.sh 已安装（https://get.acme.sh）。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env ]; then
  echo "缺少 $ROOT/.env" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
. ./.env
set +a

DOMAIN="${1:-${SERVER_NAME:-}}"
if [ -z "$DOMAIN" ] || [ "$DOMAIN" = "_" ]; then
  echo "用法：bash deploy/setup-https.sh <域名>，或先在 .env 设置 SERVER_NAME" >&2
  exit 1
fi

PUBLIC_IP="$(curl -fsS --max-time 8 https://api.ipify.org || true)"
RESOLVED="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
if [ -z "$RESOLVED" ]; then
  echo "域名 $DOMAIN 尚未解析，请先添加 A 记录指向本机" >&2
  exit 1
fi
if [ -n "$PUBLIC_IP" ] && [ "$RESOLVED" != "$PUBLIC_IP" ]; then
  echo "警告：$DOMAIN 解析到 $RESOLVED，本机公网 IP 为 $PUBLIC_IP，继续可能失败" >&2
fi

ACME=/root/.acme.sh/acme.sh
if [ ! -x "$ACME" ]; then
  echo "未找到 acme.sh，请先执行：curl -sSL https://get.acme.sh | sh -s email=you@example.com" >&2
  exit 1
fi

echo "==> 通过 TLS-ALPN-01 签发 $DOMAIN 证书（暂停 nginx 约 15 秒）"
systemctl stop nginx
trap 'systemctl start nginx' EXIT
"$ACME" --issue --alpn -d "$DOMAIN" --server letsencrypt \
  --pre-hook "systemctl stop nginx" --post-hook "systemctl start nginx" --force
systemctl start nginx
trap - EXIT

echo "==> 安装证书到 /etc/nginx/ssl/spoken"
mkdir -p /etc/nginx/ssl/spoken
"$ACME" --install-cert -d "$DOMAIN" --ecc \
  --key-file /etc/nginx/ssl/spoken/privkey.pem \
  --fullchain-file /etc/nginx/ssl/spoken/fullchain.pem \
  --reloadcmd "systemctl reload nginx" >/dev/null

echo "==> 写入 nginx 站点配置"
sed "s/@@SERVER_NAME@@/$DOMAIN/" deploy/nginx/spoken.conf > /etc/nginx/conf.d/spoken.conf
nginx -t
systemctl reload nginx

echo "==> 切换应用为 HTTPS 配置"
sed -i "s|^WEB_ORIGIN=.*|WEB_ORIGIN=https://$DOMAIN|" .env
grep -q '^COOKIE_SECURE=' .env && sed -i 's|^COOKIE_SECURE=.*|COOKIE_SECURE=true|' .env || echo 'COOKIE_SECURE=true' >> .env
sed -i "s|^SERVER_NAME=.*|SERVER_NAME=$DOMAIN|" .env
# 前面 source 过旧值，避免 compose 插值继续用 false
unset COOKIE_SECURE
docker compose up -d api >/dev/null

echo "==> 验证"
for _ in $(seq 1 20); do
  curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS -k --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health"; echo
curl -fsS -k --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/" -o /dev/null
echo "HTTPS 已启用：https://$DOMAIN"
