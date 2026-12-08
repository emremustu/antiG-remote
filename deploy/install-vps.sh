#!/usr/bin/env bash
set -euo pipefail

# Faz 1 & 2: VPS Sunucu Hazirligi, Izole Kullanici ve Antigravity CLI Kurulumu
# Bu betigi root veya sudo yetkili ana kullanici ile calistirin.

if [[ $EUID -ne 0 ]]; then
  echo "Hata: Lutfen bu betigi sudo ile calistirin (sudo bash install-vps.sh)."
  exit 1
fi

echo "[1/4] Sistem paketleri, Node.js 24 ve Caddy kuruluyor..."
apt-get update
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https ca-certificates gnupg curl git unzip xvfb x11vnc tmux chromium-browser

# Caddy resmi deposu (Ubuntu/Debian)
if ! command -v caddy &>/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list > /dev/null
  apt-get update
  apt-get install -y caddy
fi

# Fastify v5 ve guncel LTS icin Node.js >= 24 kurulumu
NEED_NODE=0
if ! command -v node &>/dev/null; then
  NEED_NODE=1
else
  NODE_MAJOR=$(node -v | sed 's/v\([0-9]*\).*/\1/')
  if [[ "$NODE_MAJOR" -lt 24 ]]; then
    NEED_NODE=1
  fi
fi

if [[ "$NEED_NODE" -eq 1 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

echo "[2/4] Izole 'agentuser' kullanicisi olusturuluyor..."
if ! id "agentuser" &>/dev/null; then
  adduser --disabled-password --gecos "" agentuser
fi
chown -R agentuser:agentuser /home/agentuser

# Guvenlik kontrolu: agentuser sudo grubunda olmamali
if id -nG agentuser | grep -qw "sudo"; then
  echo "UYARI: agentuser sudo grubunda bulundu, cikariliyor..."
  deluser agentuser sudo || true
fi

echo "[3/4] Dizin yapisi ve izinler ayarlaniyor..."
su - agentuser -c '
  mkdir -p ~/workspace ~/workspace/.agent-inbox ~/bridge ~/pwa ~/.chrome-agent-profile ~/.gemini/antigravity-cli
  chmod 700 ~/.chrome-agent-profile ~/.gemini/antigravity-cli ~/bridge
'

echo "[4/4] agentuser icin Antigravity CLI (agy) ve uv kuruluyor..."
su - agentuser -c '
  curl -fsSL https://antigravity.google/cli/install.sh | bash
  curl -LsSf https://astral.sh/uv/install.sh | sh
  if ! grep -q ".local/bin" ~/.bashrc; then
    echo '\''export PATH="$HOME/.local/bin:$PATH"'\'' >> ~/.bashrc
  fi
'

echo ""
echo "Faz 1 kurulumu tamamlandi!"
echo "Sonraki adimlar:"
echo "  1. Google OAuth bilgilerinizi ~/.gemini/antigravity-cli/workspace.env dosyasina ekleyin (chmod 600)."
echo "  2. ~/.gemini/antigravity-cli/settings.json dosyasini olusturun (chmod 600)."
echo "  3. 'sudo bash setup-bridge.sh' ile kopru servisini ve Mobil PWA'yi kurun."
