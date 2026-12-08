# Sistem Chatbot WhatsApp Administrasi Protokol Kemnaker

Sistem Chatbot WhatsApp otomatis berbasis **Node.js (TypeScript)**, **Meta WhatsApp Cloud API**, dan **Prisma ORM (PostgreSQL Dual-Scope: Menaker & Wamen)** untuk kebutuhan **Administrasi Protokol Kementerian Ketenagakerjaan Republik Indonesia**.

---

## Dokumentasi Lengkap

| Dokumen | Isi |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Arsitektur end-to-end, diagram alur webhook, isolasi dual-scope Menaker/Wamen, dan peta modul `src/` |
| [docs/CHATBOT_FLOWS.md](docs/CHATBOT_FLOWS.md) | Aturan bisnis lengkap: Surat Masuk (`UND`/`UNR`/`PH`/`AU`/`WR`/`TAP`/`LP`), Disposisi, Jadwal, Arahan Langsung, & Pencarian Terpadu |
| [docs/CODING_STANDARDS.md](docs/CODING_STANDARDS.md) | Standar TypeScript, Biome lint/format, Pino structured logging, Zod validation, & kebijakan automated testing |
| [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md) | Katalog `.env` (termasuk `META_APP_SECRET`), CI/CD + auto-rollback VPS, PM2, & troubleshooting Meta Cloud API |

---

## Fitur Utama

1. **Autentikasi & Dual-Scope (Menaker & Wamen):** Normalisasi nomor WA otomatis, paralel DB lookup dengan TTL cache 60 detik + *cache-miss bypass*, serta perpindahan scope untuk akun akses ganda (`/menaker`, `/wamen`).
2. **Registrasi Surat Masuk (PDF & Foto):** Ekstraksi otomatis via AI Vision, cek anti-duplikasi nomor surat, koreksi interaktif, dan kebijakan otomatis masuk kalender (`UND`/`UNR`/`PH`/`AU` dengan tanggal acara → masuk jadwal; `WR`/`TAP`/`LP`/`AU` tanpa tanggal → arsip surat saja).
3. **Input & Pelacakan Disposisi:** Ekstraksi lembar disposisi PDF/foto, pencocokan jabatan & arahan otomatis (`dispositionMatcher`), label `Disposisi Menaker`/`Disposisi Wamen`, dan pemetaan status `Diagendakan` / `Diwakilkan` / `Reschedule`.
4. **Jadwal Kegiatan & Arahan Langsung:** Respon instan via NLU fast-path (< 5ms) + query paralel `events` & `letters`, serta input jadwal arahan langsung pimpinan.
5. **Pencarian Terpadu & Riwayat:** Pencarian paralel arsip surat & agenda jadwal dengan short-link proxy berkas PDF/gambar.
6. **Keandalan Produksi:** Antrean pesan per-user non-blocking, *read receipt*, ack upload instan, anti *silent-failure*, persistensi sesi aman `pm2 reload`, endpoint `/health`, dan verifikasi opsional `X-Hub-Signature-256`.

---

## Persyaratan & Memulai Cepat

- **Node.js**: v20 atau v22+ LTS
- **PostgreSQL**: Database Menaker (& opsional Wamen)

```bash
# 1. Install dependencies & generate Prisma Client
npm ci
npx prisma generate

# 2. Salin konfigurasi environment
cp .env.example .env

# 3. Verifikasi kualitas kode & regression test suite
npm run verify

# 4. Build TypeScript
npm run build
```

### Mode Menjalankan

```bash
# Produksi / Webhook Meta WhatsApp Cloud API
npm run meta:webhook

# Mode Development (watch)
npm run meta:dev

# Simulator Interaktif di Terminal (tanpa WhatsApp)
npm run simulate
```

---

## Perintah Pengembangan & Quality Gate

| Perintah | Fungsi |
|---|---|
| `npm run verify` | Menjalankan seluruh quality gate: `lint` → `typecheck` → `test` |
| `npm run lint` | Analisis statis dengan **Biome** (`biome.json`) |
| `npm run format` | Format otomatis seluruh file `src/` & `tests/` |
| `npm run typecheck` | Pengecekan tipe TypeScript (`tsc --noEmit`) |
| `npm test` | Menjalankan seluruh *Golden Regression Test Suite* (**Vitest**) |
| `npm run build` | Kompilasi TypeScript ke `dist/` |
