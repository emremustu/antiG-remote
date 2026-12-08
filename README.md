# Antigravity Remote — VPS Üzerinde Uzaktan Kontrollü Agent & Mobil PWA

Bu proje, bir Linux VPS üzerinde çalışan **Antigravity CLI (`agy`)** ajanını telefonunuzdaki **Mobil PWA** üzerinden güvenli biçimde yönetmek, belge/ZIP yüklemek ve canlı terminal çıktısını takip etmek için hazırlanmıştır.

## Proje Yapısı

```text
├── bridge/                  # Node.js / Fastify köprü servisi (127.0.0.1:8080)
│   ├── lib/security.js      # Path traversal, Zip Slip, Zip Bomb ve sabit zamanlı token doğrulama
│   ├── tests/server.test.js # Güvenlik ve API entegrasyon testleri
│   ├── server.js            # /ws, /upload, /files, /health ve statik PWA sunumu
│   ├── .env.example         # Ortam değişkeni şablonu
│   └── package.json
├── pwa/                     # Mobil PWA istemcisi (kurulum gerektirmeyen HTML/CSS/JS)
│   ├── index.html           # Ana kontrol paneli ve ayarlar modalı
│   ├── app.js               # WebSocket akışı, onay/iptal kontrolü ve dosya yükleme
│   ├── styles.css           # Mobil uyumlu koyu tema arayüzü
│   ├── manifest.json        # Ana ekrana ekleme (PWA) bildirimi
│   ├── sw.js                # Çevrimdışı kabuk önbelleği (Service Worker)
│   └── icon.svg
└── deploy/                  # VPS kurulum betikleri ve servis şablonları
    ├── install-vps.sh       # Faz 1: izole agentuser, sistem paketleri, agy ve uv kurulumu
    ├── setup-bridge.sh      # Faz 3: bridge/pwa kurulumu, .env üretimi ve systemd kaydı
    ├── caddy/Caddyfile      # Otomatik HTTPS/WSS ters vekil yapılandırması
    ├── config/              # settings.json ve workspace.env şablonları
    └── systemd/             # antigravity-bridge ve chrome-headless servisleri
```

## Rehbere Göre Yapılan Güvenlik İyileştirmeleri

1. **Tarayıcı WebSocket Kimlik Doğrulaması:** Tarayıcıdaki `WebSocket` API'si özel `Authorization` başlığı gönderemediği için `/ws` uç noktası ilk mesaj tabanlı kimlik doğrulamayı (`{ type: "auth", token }`) ve sabit zamanlı (`crypto.timingSafeEqual`) karşılaştırmayı destekler; böylece gizli anahtar URL sorgu parametrelerine (loglara) sızmaz.
2. **Sıkı Dizin Sınırı (`isInsideDir`):** `path.sep` kontrolü ile kardeş dizin atlatma (ör. `workspace-evil`) riski kapatılmıştır.
3. **Gelişmiş Arşiv Koruması:** ZIP açma işleminde Zip Slip ve Zip Bomb (200 MB) kontrollerine ek olarak dosya sayısı sınırı (`2000`) ve sembolik bağlantı (`symlink`) engellemesi eklenmiştir.
4. **Canlı Onay ve İptal:** Çalışan `agy` sürecine mobil arayüzden `Onayla (y)`, `Reddet (n)` veya `Durdur` sinyali gönderilebilir.
5. **Tek Çatı Altında Sunum:** Köprü servisi `pwa/` klasörünü doğrudan servis ettiği için Caddy yalnızca `127.0.0.1:8080` adresini yönlendirir.

## Yerel Geliştirme ve Test

```bash
cd bridge
npm install
npm test
```

## VPS Kurulum Özeti

1. Depoyu VPS'e kopyalayın ve Faz 1 kurulumunu çalıştırın:
   ```bash
   sudo bash deploy/install-vps.sh
   ```
2. `agentuser` hesabında Google OAuth (`~/.gemini/antigravity-cli/workspace.env`) ve MCP (`~/.gemini/antigravity-cli/settings.json`) dosyalarını `deploy/config/` altındaki örneklere göre `chmod 600` ile oluşturun.
3. Köprü servisini ve PWA'yı kurun:
   ```bash
   sudo bash deploy/setup-bridge.sh
   ```
4. `/etc/caddy/Caddyfile` dosyasını alan adınıza göre güncelleyip `sudo systemctl reload caddy` çalıştırın.
5. `/home/agentuser/bridge/.env` içindeki `AGENT_SECRET` değerini telefonunuzdan açtığınız PWA'nın **Ayarlar** ekranına girin.
   t
