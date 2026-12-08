# Standar Penulisan Kode (*Coding Standards*)

Dokumen ini menetapkan standar pengembangan yang wajib diikuti oleh setiap kontributor pada repositori **Chatbot WhatsApp Protokol Kemnaker**.

---

## 1. Tooling & Quality Gate Wajib

Sebelum melakukan commit atau push ke `main`, jalankan perintah berikut dan pastikan **0 error**:

```bash
npm run verify   # Menjalankan: biome lint -> tsc --noEmit -> vitest run
npm run build    # Memastikan kompilasi dist/ bersih
```

Perintah bantu lainnya:
- `npm run lint` — Analisis statis TypeScript menggunakan **Biome** (`biome.json`).
- `npm run format` — Memformat kode secara otomatis (2 spasi, single quote, LF, lebar baris 110).
- `npm run typecheck` — Pengecekan tipe ketat TypeScript (`tsc --noEmit`).
- `npm test` / `npm run test:watch` — Menjalankan *Golden Regression Test Suite* menggunakan **Vitest**.

> GitHub Actions (`.github/workflows/deploy.yml`) memblokir proses deploy ke VPS apabila salah satu dari `lint`, `typecheck`, `test`, atau `build` gagal.

---

## 2. Konvensi TypeScript & Modularitas

1. **Hindari `any` baru:** Gunakan tipe eksplisit (`unknown`, tipe Prisma, atau interface) untuk kode baru. Validasi data eksternal (JSON LLM, `.env`, payload HTTP) dengan **Zod**.
2. **Batas Ukuran & Tanggung Jawab Modul:**
   - Pisahkan logika presentasi (*formatting pesan WA*), aturan bisnis (*policy*), dan akses basis data/API eksternal.
   - Saat memfaktorkan ulang file lama yang besar, pertahankan **facade re-export** pada file asal sampai seluruh pemanggil selesai bermigrasi.
3. **Line Ending & Encoding:** Selalu UTF-8 dengan LF (`.editorconfig` dan `.gitattributes` sudah menegakkan ini otomatis).

---

## 3. Aturan Keandalan (*Zero Silent Failure*)

1. **Setiap pesan masuk harus menghasilkan kejelasan:** Jangan pernah menelan error di blok `catch` webhook tanpa memberi balasan informatif kepada pengguna.
2. **Operasi berat harus memiliki timeout:** Setiap panggilan `fetch` eksternal (Meta API, OpenRouter, upstream file proxy) wajib memakai `AbortSignal.timeout(...)` atau konfigurasi `timeout` client.
3. **Bersihkan file sementara:** File di `storage/temp` harus dihapus setelah selesai atau gagal (dan dibersihkan otomatis saat boot oleh `pdfService.cleanupStaleTempFiles()`).
4. **Lindungi sesi aktif:** Jangan menyimpan state penting yang hanya hidup di memori tanpa memanggil persistensi `SessionService`.

---

## 4. Logging & Keamanan Rahasia

1. **Gunakan `createLogger(moduleName)` & `withTrace(log, wamid)`** dari `src/utils/logger.ts` (berbasis Pino).
2. **Dilarang mencetak rahasia ke log atau git:** Jangan pernah mencetak nilai `META_WA_TOKEN`, `META_APP_SECRET`, `OPENROUTER_API_KEY`, `CHAT_API_KEY`, `DB_PASSWORD`, atau `SSH_PASSWORD`. Logger Pino telah menyertakan aturan redaksi otomatis untuk key sensitif.

---

## 5. Standar Pengujian (*Testing Policy*)

- Setiap aturan bisnis baru (mis. aturan kategori surat, parser tanggal, intent NLU, verifikasi signature, caching) **wajib disertai unit test** di folder `tests/`.
- Seluruh unit test di `tests/` harus berjalan **offline & deterministik** (tanpa memanggil DB produksi maupun API eksternal) agar selalu cepat (< 5 detik) dan stabil di CI.
