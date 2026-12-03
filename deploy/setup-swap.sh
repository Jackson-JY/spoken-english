#!/usr/bin/env bash
# 在 ECS（1.6 GiB 内存）上创建 2 GiB swap 并降低换页倾向。
# 用法：sudo bash deploy/setup-swap.sh
set -euo pipefail

SWAP_FILE=/swapfile
SWAP_SIZE=2G

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 或 sudo 运行" >&2
  exit 1
fi

if swapon --show=NAME --noheadings | grep -qx "$SWAP_FILE"; then
  echo "swap 已启用：$(swapon --show --noheadings | grep "$SWAP_FILE" || true)"
else
  if [ ! -f "$SWAP_FILE" ]; then
    echo "创建 $SWAP_SIZE 的 $SWAP_FILE"
    fallocate -l "$SWAP_SIZE" "$SWAP_FILE" || dd if=/dev/zero of="$SWAP_FILE" bs=1M count=2048 status=progress
    chmod 600 "$SWAP_FILE"
    mkswap "$SWAP_FILE"
  fi
  swapon "$SWAP_FILE"
  if ! grep -q "^$SWAP_FILE " /etc/fstab; then
    echo "$SWAP_FILE none swap sw 0 0" >> /etc/fstab
  fi
fi

cat >/etc/sysctl.d/99-spoken.conf <<'EOF'
vm.swappiness = 10
vm.vfs_cache_pressure = 50
EOF
sysctl --system >/dev/null

echo "--- swap ---"
swapon --show
free -m
