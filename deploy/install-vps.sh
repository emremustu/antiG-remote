#!/usr/bin/env bash
set -euo pipefail

# Faz 1 & 2: VPS Sunucu Hazirligi, Izole Kullanici ve Antigravity CLI Kurulumu
# Bu betigi root veya sudo yetkili ana kullanici ile calistirin.

if [[ $EUID -ne 0 ]]; then
  echo "Hata: Lutfen bu betigi sudo ile calistirin (sudo bash install-vps.sh)."
  exit 1
fi

echo "[1/4] Sistem paketleri kuruluyor..."
apt-get update
apt-get install -y chromium-browser xvfb x11vnc tmux curl git caddy unzip nodejs npm

echo "[2/4] Izole 'agentuser' kullanicisi olusturuluyor..."
if ! id "agentuser" &>/dev/null; then
  adduser --disabled-password --gecos "" agentuser
fi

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
