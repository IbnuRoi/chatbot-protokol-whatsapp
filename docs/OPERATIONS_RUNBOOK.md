# Panduan Operasional & Troubleshooting (*Operations Runbook*)

Dokumen ini menjadi acuan tim IT/operasional untuk mengelola server VPS, variabel `.env`, proses deploy otomatis, serta penanganan insiden Meta WhatsApp Cloud API.

---

## 1. Katalog Variabel `.env` Utama

| Variabel | Wajib? | Keterangan |
|---|---|---|
| `WHATSAPP_PROVIDER` | Ya | Gunakan `"meta"` di produksi (`"baileys"` untuk mode lokal QR). |
| `META_WEBHOOK_PORT` | Ya | Port lokal HTTP webhook server (default `3000`, di-proxy Nginx dari `/webhook-chatbot`). |
| `META_VERIFY_TOKEN` | Ya | Token bebas untuk verifikasi `GET` webhook di Meta Developer Dashboard. |
| `META_WA_TOKEN` | Ya | **Permanent System User Token** Meta (bukan token 24 jam). Jangan sampai tertempel ganda. |
| `META_PHONE_NUMBER_ID` | Ya | Phone Number ID nomor bot Menaker di Meta Cloud API. |
| `META_PHONE_NUMBER_ID_WAMEN` | Opsional | Phone Number ID terpisah jika Wamen menggunakan nomor WhatsApp berbeda. |
| `META_APP_SECRET` | Opsional | **App Secret** asli dari *Meta Developer Dashboard → App Settings → Basic*. Jika diisi, server otomatis memverifikasi header `X-Hub-Signature-256` pada setiap `POST` webhook dan menolak request palsu (`401`). |
| `PUBLIC_BASE_URL` | Ya | Domain publik produksi (contoh: `https://protokol.gatsu51.com`) tanpa garis miring di akhir. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Ya | Koneksi PostgreSQL Menaker (di VPS gunakan `SSH_ENABLED="false"`). |
| `DB_NAME_WAMEN` / `DATABASE_URL_WAMEN` | Opsional | Koneksi PostgreSQL Wamen (multi-tenancy). |
| `CHAT_API_KEY` / `OPENROUTER_API_KEY` | Ya | API Key OpenRouter untuk NLU chat. |
| `PDF_EXTRACTION_PROVIDER`, `PDF_EXTRACTION_API_KEY`, `PDF_EXTRACTION_MODEL` | Ya | Provider & model Vision untuk ekstraksi PDF/gambar surat & disposisi (mis. `anthropic/claude-sonnet-4.5` via OpenRouter). |

> **Aktivasi `META_APP_SECRET` di VPS:** Tambahkan baris `META_APP_SECRET="<app-secret-asli-meta>"` ke `/home/gatsu51/app/chatbot-protokol-whatsapp/.env`, lalu jalankan `pm2 restart chatbot-protokol-wa --update-env`. Pastikan `GET /webhook-chatbot/health` menampilkan `"webhookSignatureVerification": true`.

---

## 2. Alur CI/CD, Healthcheck, & Auto-Rollback

1. Setiap push ke branch `main` memicu workflow `.github/workflows/deploy.yml`:
   - **Job 1 (`ci`):** `npm ci` → `npx prisma generate` → `npm run lint` → `npm run typecheck` → `npm test` → `npm run build`.
   - **Job 2 (`deploy`):** Menjalankan `scripts/deploy.sh` di VPS via SSH (`VPS_PORT`).
2. `scripts/deploy.sh` mencatat commit lama (`PREV_SHA`), membangun `dist/`, menjalankan `pm2 reload chatbot-protokol-wa --update-env`, lalu memverifikasi `http://127.0.0.1:${PORT}/health` (hingga 5 percobaan).
3. Jika healthcheck gagal, skrip **otomatis melakukan rollback** ke `PREV_SHA`, rebuild, reload PM2, dan menandai workflow gagal.

---

## 3. Perintah Operasional Harian di VPS

```bash
# Masuk ke VPS
ssh gatsu51@103.67.78.54 -p 2222

# Cek status PM2 & konsumsi memori
pm2 status chatbot-protokol-wa

# Pantau log live (termasuk traceId, Meta error code, dan fbtraceId)
pm2 logs chatbot-protokol-wa --lines 100

# Cek kesehatan layanan & koneksi DB Menaker/Wamen
curl -sS http://127.0.0.1:3000/health

# Restart setelah mengubah .env
pm2 restart chatbot-protokol-wa --update-env
```

---

## 4. Troubleshooting Cepat Jika Chatbot Tidak Merespons

1. **Cek Endpoint & DB:** Akses `https://protokol.gatsu51.com/webhook-chatbot/health`. Pastikan status `200` dengan `"menaker": "up"`.
2. **Pantau `pm2 logs` sambil mengirim pesan `"halo"`:**
   - **Tidak ada log `Menerima event POST dari Meta`:** Periksa *Meta Developer Dashboard → WhatsApp → Configuration*:
     - Callback URL = `https://protokol.gatsu51.com/webhook-chatbot`
     - Field `messages` berstatus **Subscribed** (uji dengan tombol **Test**)
     - Mode App = **Live**
     - Pastikan nomor bot tidak sedang login di aplikasi WhatsApp HP (konflik *coexistence*).
   - **Muncul error `401 INVALID_SIGNATURE`:** Periksa apakah nilai `META_APP_SECRET` di `.env` VPS sudah persis sama dengan *App Secret* di Meta Dashboard.
   - **Muncul error outbound Meta API (`metaCode`):**
     - `code=190`: Token `META_WA_TOKEN` kedaluwarsa/tercabut → ganti dengan System User Token permanen & restart PM2.
     - `code=133010`: Nomor belum teregistrasi (`code_verification_status: EXPIRED`) → verifikasi ulang nomor di WhatsApp Manager.
     - `code=131042`: Masalah metode pembayaran/billing WABA di Meta Business Settings.
3. **Sesi Pengguna Setelah Redeploy:** Snapshot sesi disimpan otomatis di `storage/.sessions.json` dan dipulihkan saat boot sehingga draft pengguna aktif (≤ 30 menit) tidak hilang saat `pm2 reload`.
