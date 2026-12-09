#!/usr/bin/env bash
set -euo pipefail

# Faz 3: Bridge Servisi ve Mobil PWA Kurulumu
# Proje kok dizininden sudo ile calistirin: sudo bash deploy/setup-bridge.sh

if [[ $EUID -ne 0 ]]; then
  echo "Hata: Lutfen bu betigi sudo ile calistirin."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "[1/4] Bridge ve PWA dosyalari /home/agentuser altina kopyalaniyor..."
mkdir -p /home/agentuser/bridge /home/agentuser/pwa /home/agentuser/.npm /home/agentuser/workspace
cp -r "$REPO_ROOT/bridge/"* /home/agentuser/bridge/
cp -r "$REPO_ROOT/pwa/"* /home/agentuser/pwa/
if [[ ! -f /home/agentuser/workspace/AGENTS.md && -f "$REPO_ROOT/deploy/config/AGENTS.md.example" ]]; then
  cp "$REPO_ROOT/deploy/config/AGENTS.md.example" /home/agentuser/workspace/AGENTS.md
fi
chown agentuser:agentuser /home/agentuser
chown -R agentuser:agentuser /home/agentuser/bridge /home/agentuser/pwa /home/agentuser/.npm /home/agentuser/workspace

echo "[2/4] Node.js bagimliliklari yukleniyor..."
su - agentuser -c 'cd ~/bridge && npm install --omit=dev'

echo "[3/4] .env dosyasi kontrol ediliyor..."
if [[ ! -f /home/agentuser/bridge/.env ]]; then
  SECRET=$(openssl rand -hex 32)
  cat << EOF > /home/agentuser/bridge/.env
AGENT_SECRET=${SECRET}
WORKSPACE_DIR=/home/agentuser/workspace
HOST=127.0.0.1
PORT=8080
ALLOWED_ORIGINS=https://agent.alanadiniz.com
AGY_CMD=agy
DISPLAY=:99
EOF
  chown agentuser:agentuser /home/agentuser/bridge/.env
  chmod 600 /home/agentuser/bridge/.env
  echo "Yeni AGENT_SECRET olusturuldu: /home/agentuser/bridge/.env"
else
  echo "Mevcut /home/agentuser/bridge/.env korundu."
fi

echo "[4/4] systemd servisi kuruluyor ve yeniden baslatiliyor..."
cp "$SCRIPT_DIR/systemd/antigravity-bridge.service" /etc/systemd/system/antigravity-bridge.service
systemctl daemon-reload
systemctl enable antigravity-bridge
systemctl restart antigravity-bridge

echo ""
echo "Kurulum tamamlandi! Durum kontrolu: sudo systemctl status antigravity-bridge"
echo "Caddy icin deploy/caddy/Caddyfile ornegini /etc/caddy/Caddyfile dosyasina uyarlayip 'sudo systemctl reload caddy' calistirin."
