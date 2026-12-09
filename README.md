# Antigravity Remote — VPS Üzerinde Uzaktan Kontrollü Agent & Mobil PWA

Bir Linux VPS üzerinde çalışan **Antigravity CLI (`agy`)** ajanını telefonunuzdaki veya bilgisayarınızdaki **Mobil PWA** üzerinden güvenli biçimde yönetmek için geliştirilmiş tam kapsamlı uzaktan kontrol altyapısıdır.

## Özellikler

- **Mobil & Masaüstü PWA (`pwa/`):** Ana ekrana kurulabilir koyu tema arayüz, canlı terminal akışı ve WebSocket keepalive desteği.
- **Türkçe Sesli Komut:** Web Speech API (`tr-TR`) üzerinden mikrofonla doğrudan komut yazdırma.
- **Model Seçici:** `agy models` çıktısını otomatik çeker ve seçilen modeli `--model` ile uygular.
- **Sohbet Geçmişi Yönetimi:** Kayıtlı sohbetleri başlık/tarih/boyut ile listeleme, kalınan yerden devam etme (`--conversation` / `--continue`), tekil silme ve toplu temizleme (`--keep-recent 5`).
- **Çift Yönlü Dosya & ZIP Yönetimi:** Telefon/PC'den `.agent-inbox` veya `~/workspace` içine güvenli yükleme (Path Traversal, Zip Slip, Zip Bomb ve symlink korumalı) ve ajanın ürettiği dosyaları cihaza indirme (`GET /download`).
- **Çift Katmanlı MCP Erişimi:**
  - **Google Workspace MCP:** Gmail, Calendar, Drive, Docs, Sheets.
  - **Kalıcı Google Chrome (`chrome-headless`):** `127.0.0.1:9222` üzerinden web otomasyonu.
- **GitHub Actions CI/CD:** `main` dalına her push'ta `npm test` çalıştırıp VPS'e otomatik dağıtım yapar.

---

## Proje Yapısı

```text
├── bridge/                  # Node.js 24 / Fastify köprü servisi (127.0.0.1:8080)
│   ├── lib/security.js      # Path traversal, Zip Slip/Bomb, sabit zamanlı token doğrulama
│   ├── tests/server.test.js # Güvenlik, HTTP, WebSocket ve sohbet ayrıştırma testleri
│   ├── server.js            # /ws, /upload, /download, /files, /models, /conversations, /health
│   └── .env.example
├── pwa/                     # Mobil PWA istemcisi (HTML/CSS/JS)
├── deploy/                  # VPS kurulum betikleri, systemd ve Caddy şablonları
│   ├── install-vps.sh       # İzole agentuser, Caddy, Node.js 24, agy ve uv kurulumu
│   ├── setup-bridge.sh      # Bridge/PWA dağıtımı, .env üretimi ve servis yeniden başlatma
│   ├── caddy/Caddyfile      # Otomatik HTTPS/WSS ters vekil
│   ├── config/              # AGENTS.md, settings.json ve workspace.env şablonları
│   └── systemd/             # antigravity-bridge.service ve chrome-headless.service
└── .github/workflows/deploy.yml
```

---

## Güvenlik Mimarisi

1. **3 Ayrı Kullanıcı İzolasyonu:**
   - **Ana yönetici kullanıcı (`sudo`):** Günlük sunucu yönetimi (`root` SSH girişi ve şifreli SSH kapalı).
   - **`deployuser`:** Yalnızca GitHub Actions'ın SSH ile bağlandığı, yalnızca `/opt/antiG-remote` dizinine yazabilen ve `sudo` ile **sadece** `setup-bridge.sh` çalıştırabilen kısıtlı kullanıcı.
   - **`agentuser`:** `sudo` yetkisi **hiç olmayan**, yalnızca `agy`, Chrome ve köprü servisini çalıştıran izole kullanıcı.
2. **Sıfır Açık Port:** `ufw` üzerinde yalnızca `22`, `80` ve `443` açıktır. Köprü (`8080`) ve Chrome (`9222`) yalnızca `127.0.0.1` dinler.
3. **Kimlik Doğrulama:** Tarayıcı WebSocket bağlantısı gizli anahtarı URL'ye (loglara) koymak yerine ilk mesajda (`{ type: "auth", token }`) gönderir ve sunucuda `crypto.timingSafeEqual` ile doğrular.

---

## Sıfırdan VPS Kurulum Rehberi (Ubuntu 22.04 / 24.04)

### Adım 1: DNS Subdomain Ayarı
Alan adı panelinizden (cPanel Zone Editor, Cloudflare vb.) bir **A kaydı** ekleyin:
- **Ad:** `agent` *(ör. `agent.alanadiniz.com`)*
- **Tür:** `A`
- **Değer:** VPS IPv4 adresi *(Cloudflare kullanıyorsanız ilk kurulumda Proxy'yi kapatıp **DNS Only** yapın)*

### Adım 2: Firewall ve `deployuser` Kurulumu
VPS'te `sudo` yetkili kullanıcınızla:
```bash
sudo apt-get update && sudo apt-get install -y ufw git
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

# Kısıtlı CI/CD kullanıcısı
sudo adduser --disabled-password --gecos "" deployuser
sudo -u deployuser mkdir -p /home/deployuser/.ssh
sudo -u deployuser chmod 700 /home/deployuser/.ssh

# GitHub Actions için SSH anahtarı
sudo -u deployuser ssh-keygen -t ed25519 -f /home/deployuser/.ssh/github_deploy -N "" -C "github-actions"
sudo cp /home/deployuser/.ssh/github_deploy.pub /home/deployuser/.ssh/authorized_keys
sudo chown deployuser:deployuser /home/deployuser/.ssh/authorized_keys
sudo chmod 600 /home/deployuser/.ssh/authorized_keys

# Depo klonlama için Deploy Key (private repo ise GitHub -> Settings -> Deploy keys'e ekleyin)
sudo -u deployuser ssh-keygen -t ed25519 -f /home/deployuser/.ssh/github_repo -N "" -C "vps-deploy-key"
sudo cat /home/deployuser/.ssh/github_repo.pub
```

SSH yapılandırmasını ekleyip depoyu `/opt/antiG-remote` içine klonlayın:
```bash
sudo tee /home/deployuser/.ssh/config > /dev/null << 'EOF'
Host github.com
  HostName github.com
  User git
  IdentityFile /home/deployuser/.ssh/github_repo
  IdentitiesOnly yes
EOF
sudo chown deployuser:deployuser /home/deployuser/.ssh/config
sudo chmod 600 /home/deployuser/.ssh/config
sudo -u deployuser ssh-keyscan github.com | sudo -u deployuser tee -a /home/deployuser/.ssh/known_hosts > /dev/null

sudo mkdir -p /opt/antiG-remote
sudo chown -R deployuser:deployuser /opt/antiG-remote
sudo -u deployuser git clone git@github.com:KULLANICI_ADINIZ/antiG-remote.git /opt/antiG-remote

# deployuser'a sadece setup-bridge.sh için şifresiz sudo izni
echo "deployuser ALL=(root) NOPASSWD: /opt/antiG-remote/deploy/setup-bridge.sh" | sudo tee /etc/sudoers.d/deployuser > /dev/null
sudo chmod 440 /etc/sudoers.d/deployuser
```

### Adım 3: Temel Paketler, Google Chrome ve Köprü Kurulumu
```bash
sudo bash /opt/antiG-remote/deploy/install-vps.sh
sudo bash /opt/antiG-remote/deploy/setup-bridge.sh

# Caddy ters vekil (Caddyfile içindeki alan adını kendi subdomain'inizle değiştirin)
sudo cp /opt/antiG-remote/deploy/caddy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

> **Ubuntu 22.04 Snap Notu:** Ubuntu 22.04'te `chromium-browser` Snap olarak kurulduğu için `agentuser` altında `systemd` servisi olarak çalışamaz (`status=46`). Bunun yerine resmi Google Chrome `.deb` paketini kurup `chrome-headless.service` dosyasını başlatın:
```bash
wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -O /tmp/chrome.deb
sudo apt-get install -y /tmp/chrome.deb
rm -f /tmp/chrome.deb

sudo cp /opt/antiG-remote/deploy/systemd/chrome-headless.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now chrome-headless
curl -s http://127.0.0.1:9222/json/version
```

### Adım 4: `agy` Girişi ve Google Workspace MCP (OAuth 2.0)
1. [Google Cloud Console](https://console.cloud.google.com/) üzerinde ücretsiz bir proje oluşturun.
2. **APIs & Services → Library** menüsünden **Gmail API**, **Google Calendar API**, **Google Drive API**, **Google Docs API**, **Google Sheets API** servislerini etkinleştirin.
3. **Google Auth Platform → Audience** bölümünde **External** seçip **Publish App** yapın *(7 günde bir token düşmesini önler)*.
4. **Clients → Create Client → Desktop app** oluşturup `Client ID` ve `Client Secret` değerlerini alın *(AI-powered agent kutucuğunu işaretlemeyin)*.
5. `agentuser` oturumuna geçip `agy` ve MCP sunucularını yapılandırın:
```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' | sudo -u agentuser tee -a /home/agentuser/.bashrc > /dev/null
sudo -iu agentuser

agy -p "merhaba"   # Çıkan linkten Antigravity CLI girişini tamamlayın

cp /opt/antiG-remote/deploy/config/workspace.env.example ~/.gemini/antigravity-cli/workspace.env
nano ~/.gemini/antigravity-cli/workspace.env   # Client ID ve Secret değerlerini yapıştırın
chmod 600 ~/.gemini/antigravity-cli/workspace.env

set -a; source ~/.gemini/antigravity-cli/workspace.env; set +a
agy mcp add -e GOOGLE_OAUTH_CLIENT_ID="$GOOGLE_OAUTH_CLIENT_ID" -e GOOGLE_OAUTH_CLIENT_SECRET="$GOOGLE_OAUTH_CLIENT_SECRET" google-workspace -- uvx workspace-mcp --tools gmail calendar drive docs sheets
agy mcp add chrome-browser -- npx -y chrome-devtools-mcp@latest --browserUrl http://127.0.0.1:9222

# Headless (-p) modunda MCP araçlarının otomatik reddedilmemesi için izin kuralı:
node -e '
  const fs = require("fs");
  const p = process.env.HOME + "/.gemini/antigravity-cli/settings.json";
  const s = JSON.parse(fs.readFileSync(p, "utf8"));
  s.permissions = s.permissions || {};
  s.permissions.allow = ["mcp(google-workspace/*)", "mcp(chrome-browser/*)"];
  fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
'
chmod 600 ~/.gemini/antigravity-cli/settings.json
```
6. **İlk Workspace OAuth Onayı (SSH Tüneli ile):** Bilgisayarınızdan `ssh -L 8001:localhost:8001 -L 8000:localhost:8000 KULLANICI@VPS_IP` ile bağlanıp `sudo -iu agentuser` → `agy` başlatın ve *"Google hesabım MAIL@gmail.com, bugünkü takvimimi listele"* deyin. Çıkan linki tarayıcıda onayladığınızda token kalıcı olarak sunucuya kaydedilir.

### Adım 5: GitHub Actions Secrets ve Mobil PWA Bağlantısı
1. GitHub deponuzda **Settings → Secrets and variables → Actions → Repository secrets** altına ekleyin:
   - `VPS_HOST`: VPS IP adresiniz
   - `VPS_USER`: `deployuser`
   - `VPS_PORT`: `22`
   - `VPS_SSH_KEY`: `sudo cat /home/deployuser/.ssh/github_deploy` çıktısı *(ekledikten sonra sunucudaki kopyayı `sudo rm /home/deployuser/.ssh/github_deploy` ile silebilirsiniz)*
2. `/home/agentuser/bridge/.env` içindeki `AGENT_SECRET` değerini alın:
   ```bash
   sudo grep AGENT_SECRET /home/agentuser/bridge/.env
   ```
   *(Varsa `ALLOWED_ORIGINS` değerini kendi alan adınız olarak düzenleyip `sudo systemctl restart antigravity-bridge` çalıştırın.)*
3. Telefonunuzdan veya bilgisayarınızdan `https://agent.alanadiniz.com` adresini açıp **Ayarlar** kısmına `AGENT_SECRET` anahtarını kaydedin. Tarayıcı menüsünden **Ana Ekrana Ekle / Yükle** diyerek uygulama gibi kullanabilirsiniz.

---

## Yerel Geliştirme ve Test

```bash
cd bridge
npm install
npm test
```
