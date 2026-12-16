#!/usr/bin/env bash
# Install the Space-backed CONNECT proxy as a systemd service.
#   sudo PROXY_TOKEN=<agent token> ./install.sh
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)"; exit 1; }
: "${PROXY_TOKEN:?set PROXY_TOKEN to an agent token from proxyctl env <agent>}"
SRC="$(cd "$(dirname "$0")/.." && pwd)/spaceproxy.py"
DEST=/opt/tinyproxy-proxy

command -v python3 >/dev/null || { echo "python3 is required"; exit 1; }
id tinyproxy >/dev/null 2>&1 || useradd --system --home "$DEST" --shell /usr/sbin/nologin tinyproxy

install -d -m 0755 "$DEST"
install -m 0755 "$SRC" "$DEST/spaceproxy.py"
install -m 0644 "$(dirname "$0")/README.md" "$DEST/README.md" 2>/dev/null || true

umask 077
printf 'PROXY_TOKEN=%s\n' "$PROXY_TOKEN" > /etc/tinyproxy-proxy.env
chown root:root /etc/tinyproxy-proxy.env
chmod 600 /etc/tinyproxy-proxy.env

install -m 0644 "$(dirname "$0")/tinyproxy-space-proxy.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now tinyproxy-space-proxy.service
sleep 2
systemctl --no-pager --lines=5 status tinyproxy-space-proxy.service || true

echo
echo "proxy: http://127.0.0.1:8890"
echo "test:  curl -x http://127.0.0.1:8890 https://api.openai.com/v1/models   # 401 = reachable"
