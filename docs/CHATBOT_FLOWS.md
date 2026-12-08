# Spesifikasi Alur Bisnis Chatbot (*Chatbot Flows*)

Dokumen ini merangkum seluruh alur layanan dan aturan bisnis aktif pada **Chatbot WhatsApp Protokol Kemnaker**.

---

## 1. Autentikasi & Dual-Scope
- Setiap pesan masuk dinormalisasi nomornya (`08xx`, `+62`, `6208`, JID `@s.whatsapp.net`, `@lid`) lalu dicek paralel ke DB **Menaker** dan **Wamen** (`AuthHandler`, TTL cache 60 detik + *cache-miss bypass*).
- Nomor yang tidak terdaftar di kedua database menerima pesan penolakan akses (`⛔ AKSES DITOLAK`).
- Pengguna yang terdaftar di kedua database dapat berpindah ruang lingkup lewat tombol menu atau perintah `/menaker` dan `/wamen`.

---

## 2. Alur Registrasi Surat Masuk (`SuratMasukHandler` & `SuratService`)
1. Pengguna mengunggah berkas **PDF** atau **Foto/Gambar** surat (bot langsung membalas `"⏳ Berkas diterima, sedang membaca isi dokumen Anda..."`).
2. Sistem mengecek duplikasi nomor surat dan mengekstrak metadata + klasifikasi kategori (`UND`, `PH`, `UNR`, `AU`, `WR`, `TAP`, `LP`) menggunakan AI/Vision dengan validasi skema.
3. Pengguna meninjau ringkasan hasil ekstraksi dan dapat memilih **Simpan Data**, **Koreksi / Edit** (via template atau koreksi langsung), atau **Batalkan**.
4. **Aturan Otomatisasi Masuk Jadwal Kegiatan (`evaluateSuratAutoEventPolicy`):**

| Kategori | Deskripsi | Masuk Arsip `letters` | Langsung Masuk Kalender `events` |
|---|---|---|---|
| **UND** | Undangan Acara | Ya | **Ya** |
| **UNR** | Undangan Resepsi / Pernikahan | Ya | **Ya** |
| **PH** | Permohonan Sambutan / Narasumber / Keynote | Ya | **Ya** |
| **AU** (dengan tanggal acara valid) | Permohonan Audiensi yang sudah mencantumkan tanggal acara | Ya | **Ya** |
| **AU** (tanpa tanggal acara) | Permohonan Audiensi tanpa tanggal acara / masih tentatif (`-`, `Menyesuaikan`, `Belum ditentukan`) | Ya | **Tidak** |
| **WR** | Permohonan Wawancara / Peliputan | Ya | **Tidak** |
| **TAP** | Permohonan Video Ucapan / Taping | Ya | **Tidak** |
| **LP** | Laporan | Ya | **Tidak** |

---

## 3. Alur Input & Pelacakan Disposisi (`DisposisiHandler` & `DisposisiService`)
- Mendukung unggah berkas lembar disposisi (PDF/foto) dengan ekstraksi Vision (kompresi JPEG ≤ 5 MB kompatibel Claude Sonnet 4.5 + fallback model aktif) dan pencocokan cerdas jabatan/arahan (`dispositionMatcher`).
- Tanggal disposisi menggunakan **tanggal unggah hari ini (WIB)**.
- Label sumber disposisi otomatis disesuaikan dengan ruang lingkup (`Disposisi Menaker` / `Disposisi Wamen`).
- Pemetaan status acara dari arahan disposisi:
  - `Diagendakan` (`status = 1`)
  - `Diwakilkan` (`status = 2`)
  - `Reschedule` (`status = 3`)

---

## 4. Alur Jadwal Kegiatan & Arahan Langsung (`JadwalHandler`, `ArahanLangsungHandler`, `JadwalService`)
- Mendukung pertanyaan cepat (*fast-path* < 5ms): `"jadwal hari ini"`, `"jadwal besok"`, `"jadwal selanjutnya"`, `"jadwal mendatang"`, `"jadwal N hari ke depan"`, serta pencarian tanggal/topik tertentu.
- Query `events` dan `letters` dijalankan secara **paralel** (`Promise.all`). Surat berkategori `TAP`, `WR`, dan `LP` yang belum memiliki entri resmi di `events` tidak akan ditarik ke daftar jadwal.
- Mendukung pencatatan **Jadwal Arahan Langsung** pimpinan melalui template interaktif.

---

## 5. Pencarian Terpadu & Riwayat (`HybridSearchHandler`, `CariSuratHandler`, `RiwayatHandler`)
- Pencarian terpadu menjalankan pencarian arsip surat dan agenda kegiatan secara paralel (`Promise.all`) dan menggabungkannya dalam satu respons terstruktur.
- Tautan berkas menggunakan short-link proxy `/webhook-chatbot/s/{m|w}/{id}` sehingga staf dapat membuka PDF/gambar tanpa halaman login web.
