# Arsitektur Sistem — Chatbot WhatsApp Protokol Kemnaker

Dokumen ini menjelaskan arsitektur tingkat tinggi, alur pemrosesan pesan, isolasi basis data dual-scope (**Menaker** & **Wamen**), serta struktur modul kode pada **Chatbot WhatsApp Administrasi Protokol Kemnaker**.

---

## 1. Alur Pemrosesan Pesan End-to-End

```mermaid
flowchart LR
    WA["WhatsApp User"] --> META["Meta WhatsApp Cloud API"]
    META --> NGINX["Nginx HTTPS Reverse Proxy\n(/webhook-chatbot)"]
    NGINX --> WH["MetaWebhookServer\n(HMAC-SHA256 Opsional + Per-User Queue)"]
    WH --> AUTH["AuthHandler\n(TTL Cache 60s + Parallel DB)"]
    AUTH --> ROUTER["MessageRouter & Handlers"]
    ROUTER --> NLU["NluService\n(Fast-Path < 5ms + Cache + OpenRouter 6s + Heuristic)"]
    ROUTER --> AI["AI Extraction Modules\n(src/services/ai/* + Zod)"]
    ROUTER --> DB["DatabaseManager (Prisma)\nMenaker DB & Wamen DB"]
    ROUTER --> SESS["SessionService\n(In-Memory + Snapshot .sessions.json)"]
    ROUTER --> OUT["MetaClient\n(Retry 5xx + Read Receipt + Fallback Text)"]
    OUT --> META
```

---

## 2. Isolasi Dual-Scope (Menaker & Wamen)

Sistem mendukung dua ruang lingkup basis data secara terpisah melalui `src/database/dbManager.ts`:
- **`MENAKER`**: Database utama Protokol Menteri (`DB_NAME_MENAKER` / `DB_NAME`) + penyimpanan berkas `UPLOAD_STORAGE_PATH` & `DISPOSITION_STORAGE_PATH`.
- **`WAMEN`**: Database Protokol Wakil Menteri (`DB_NAME_WAMEN` / `DATABASE_URL_WAMEN`) + penyimpanan berkas `UPLOAD_STORAGE_PATH_WAMEN` & `DISPOSITION_STORAGE_PATH_WAMEN`.

Setiap permintaan masuk diotentikasi secara paralel ke kedua database melalui `AuthHandler` (dengan TTL cache 60 detik dan *cache-miss bypass*). Pengguna yang terdaftar di satu database terkunci pada ruang lingkup tersebut; pengguna dual-scope (terdaftar di kedua database) dapat beralih scope melalui menu atau perintah `/menaker` dan `/wamen`.

---

## 3. Peta Struktur Modul (`src/`)

| Direktori / File | Tanggung Jawab Utama |
|---|---|
| `src/index.ts` | Entrypoint aplikasi: validasi `.env` (Zod), cleanup temp lama, inisialisasi DB, shutdown snapshot flush, dan pemilihan mode (`--meta`, `--simulate`, atau Baileys). |
| `src/config/env.ts` | Pemetaan seluruh variabel `.env` dan fungsi `validateEnvConfig()` berbasis Zod. |
| `src/bot/providers/metaWebhookServer.ts` | Server HTTP webhook Meta: endpoint `/health` & `/webhook-chatbot/health`, short-link berkas (`/s/...`), verifikasi `X-Hub-Signature-256`, antrean per-user non-blocking, ack upload instan, dan anti *silent-failure*. |
| `src/bot/providers/metaClient.ts` | Pengiriman pesan teks/tombol/list, *read receipt*, unduh media CDN Meta, timeout, retry 5xx/jaringan, serta structured error logging (`metaCode`, `fbtraceId`). |
| `src/bot/messageRouter.ts` | Pengarah pesan utama: autentikasi, state machine, perintah cepat, deteksi upload berkas, dan dispatch intent NLU. |
| `src/bot/handlers/` | Handler per domain fitur (`authHandler`, `menuHandler`, `suratMasukHandler`, `disposisiHandler`, `jadwalHandler`, `arahanLangsungHandler`, `cariSuratHandler`, `hybridSearchHandler`, `riwayatHandler`, `bantuanHandler`). |
| `src/bot/handlers/suratMasuk/registrationPresenter.ts` | Presenter murni untuk kartu status jadwal (`WR`/`TAP`/`AU`/`LP`/`UND`), peringatan bentrok, dan duplikasi nomor surat. |
| `src/services/ai/` | Modul AI terpisah: `schemas.ts` (Zod), `perihalFormatter.ts` (template perihal & judul event), `institutionHelper.ts` (kamus instansi & sanitasi metadata). |
| `src/services/aiService.ts` | Orkestrasi ekstraksi PDF/Vision (OpenRouter/Claude/Gemini) + facade re-export ke modul `src/services/ai/*`. |
| `src/services/nluService.ts` | Klasifikasi intent & entitas: deterministic fast-path (< 5ms), LRU/TTL cache, OpenRouter timeout 6 detik + validasi Zod, dan fallback heuristik. |
| `src/services/suratService.ts` | Kebijakan auto-jadwal (`evaluateSuratAutoEventPolicy`), penyimpanan `letters` & `events`, serta auto-sync sequence PostgreSQL. |
| `src/services/jadwalService.ts` | Query paralel agenda kegiatan (`events` & `letters`), filter kategori non-kalender (`TAP`/`WR`/`LP`), dan input jadwal arahan langsung. |
| `src/services/disposisiService.ts` | Pencatatan lembar disposisi, pencocokan jabatan/arahan (`dispositionMatcher`), dan sinkronisasi status `Diagendakan` / `Diwakilkan` / `Reschedule`. |
| `src/services/sessionService.ts` | Manajemen state percakapan + persistensi snapshot atomik (`storage/.sessions.json`) agar draft aman saat `pm2 reload`. |
| `src/utils/logger.ts` | Logger Pino terstruktur dengan `traceId` dan redaksi otomatis field sensitif. |
| `src/utils/dateHelper.ts` | Parsing & formatting tanggal/jam/rentang bahasa Indonesia (zona WIB) serta validasi ketat tanggal acara surat. |
