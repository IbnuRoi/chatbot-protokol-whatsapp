import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { ENV } from '../config/env';
import { ProtocolScope } from '../database/dbManager';
import { ExtractedSuratData, ExtractedDisposisiData } from './sessionService';
import { splitPicNameAndPhone, sanitizePlaceEvent, cleanTemplatePrefix, buildNarasiPenayanganTap } from '../utils/textHelper';
import { parseIndonesianDateToDate, formatTanggalIndo, isValidDate, extractWaktuAcaraFromText, getTodayWibFormatted } from '../utils/dateHelper';
import { imageService } from './imageService';
import { pdfService } from './pdfService';

/**
 * Memformat rumusan Perihal resmi sesuai formula template resmi berdasarkan kategori surat:
 * - UND - Undangan Menghadiri (Nama Acara) dengan tema (Tema Acara) yang diselenggarakan oleh (Penyelenggara)
 * - PH - Permohonan Memberikan (Sesi Acara(Sambutan/Keynote Speech/Arahan dll) pada kegiatan (Nama Acara) dengan tema (Tema Acara) yang diselenggarakan oleh (Penyelenggara)
 * - UNR - Undangan Menghadiri Pernikahan (Nama Mempelai) (Putri Bapak … dan Ibu …) dengan (Nama Mempelai) (Putri Bapak … dan Ibu …)
 * - WR, AU - Permohonan Wawancara/Audiensi dari (Nama Instansi) terkait (Pokok Bahasan)
 * - TAP - Permohonan Memberikan Video Ucapan dalam rangka …. yang akan ditayangkan pada ….
 */
function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Cek apakah nama instansi/organisasi sudah disebutkan di dalam teks acara
 */
export function isOrganizationMentioned(org: string, text: string): boolean {
  if (!org || !text) return false;
  const cleanOrg = org.trim().toLowerCase();
  const cleanText = text.trim().toLowerCase();

  if (cleanOrg === 'penyelenggara' || cleanOrg === 'instansi terkait' || cleanOrg === '-') return true;

  // 1. Cek exact inclusion
  if (cleanText.includes(cleanOrg)) return true;

  // 2. Cek akronim di dalam tanda kurung, misal "FSPTI" dari "Federasi Serikat Pekerja Transport Indonesia (FSPTI - KSPSI)"
  const parenMatch = org.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1]) {
    const acronyms = parenMatch[1].split(/[-–—/,\s]+/).map(s => s.trim()).filter(s => s.length >= 3);
    for (const acr of acronyms) {
      if (new RegExp(`\\b${escapeRegExp(acr)}\\b`, 'i').test(cleanText)) {
        return true;
      }
    }
  }

  // 3. Cek nama pokok sebelum tanda kurung jika minimal 8 karakter
  const mainName = cleanOrg.replace(/\s*\([^)]*\)/g, '').trim();
  if (mainName.length >= 8 && cleanText.includes(mainName)) {
    return true;
  }

  // 4. Cek token kapital/akronim mandiri pada nama instansi (misal: "KSPSI", "APINDO", "BPJS", "KADIN", "TELKOM")
  const tokens = org.split(/[\s,./()\-–—]+/).filter(t => t.length >= 3 && t === t.toUpperCase() && !/^\d+$/.test(t));
  for (const token of tokens) {
    if (new RegExp(`\\b${escapeRegExp(token)}\\b`, 'i').test(cleanText)) {
      return true;
    }
  }

  return false;
}

/**
 * Membersihkan sesi acara (khusus kategori PH) agar tidak mengulang nama acara atau frasa pengantar
 */
export function cleanSesiAcara(rawSesi: string | undefined, namaAcara?: string): string {
  if (!rawSesi || rawSesi.trim() === '-' || rawSesi.trim() === '') {
    return 'Sambutan dan Arahan';
  }

  let s = rawSesi.trim();

  // Bersihkan prefix seperti "permohonan memberikan", "memberikan", "hadir untuk", dll.
  s = s.replace(/^(?:permohonan|surat)\s+(?:memberikan|menjadi|hadir)?\s*/i, '')
       .replace(/^(?:memberikan|menjadi|sebagai)\s+/i, '')
       .trim();

  const lowerSesi = s.toLowerCase();
  const lowerAcara = (namaAcara || '').toLowerCase();

  // Standarisasi sesi umum jika AI mengekstrak terlalu bertele-tele
  if (lowerSesi.includes('keynote speech') || lowerSesi.includes('keynote')) {
    return 'Keynote Speech';
  }
  if (lowerSesi.includes('narasumber') || lowerSesi.includes('pembicara')) {
    return 'Narasumber';
  }
  if (lowerSesi.includes('membuka')) {
    return 'Membuka Acara';
  }
  if (lowerSesi.includes('sambutan') && lowerSesi.includes('arahan')) {
    return 'Sambutan dan Arahan';
  }
  if (lowerSesi.includes('sambutan')) {
    if (lowerSesi.includes('pembukaan') && !lowerAcara.includes('pembukaan')) {
      return 'Sambutan pada Pembukaan';
    }
    return 'Sambutan';
  }
  if (lowerSesi.includes('arahan')) {
    return 'Arahan';
  }

  // Jika sesi masih mengandung nama acara yang sama, potong bagian pengulangan acara
  if (lowerAcara) {
    s = s.replace(/\s+(?:pada|dalam|terkait|dalam rangka)\s+(?:kegiatan|acara)?\s*.*$/i, '').trim();
  }

  return s || 'Sambutan dan Arahan';
}

/**
 * Membersihkan nama acara agar bebas dari awalan permohonan/undangan, judul lampiran, dan imbuhan penyelenggara di akhir
 */
export function cleanNamaAcara(rawAcara: string, penyelenggara?: string): string {
  if (!rawAcara || rawAcara === '-' || rawAcara.trim() === '') return 'Kegiatan';

  let clean = rawAcara.trim();

  // 1. Bersihkan judul lampiran, tabel, daftar hadir, atau rundown yang keliru terbaca sebagai nama acara
  clean = clean
    .replace(/^lampiran\s*(?:surat)?\s*(?:undangan)?\s*(?:nomor\s*[:\w\/\.\-]+)?\s*[:\-–—]?\s*/i, '')
    .replace(/^(?:tabel\s+status\s+perkembangan|tabel\s+status|tabel\s+perkembangan|tabel|daftar\s+undangan|susunan\s+acara|rundown|jadwal\s+acara)\s*[:\-–—]?\s*/i, '')
    .replace(/^lampiran\s*[:\-–—]?\s*/i, '')
    .trim();

  // 2. Bersihkan awalan permohonan / undangan / surat
  clean = clean
    .replace(/^(?:permohonan|undangan|surat)\s+(?:memberikan|menjadi|menghadiri|kehadiran|resmi)?\s*/i, '')
    .replace(/^(?:keynote speech|sambutan|arahan|narasumber)?\s*(?:pada|dalam rangka)?\s*(?:kegiatan|acara|pembukaan)?\s*/i, '')
    .replace(/^(?:kegiatan|acara)\s+/i, '')
    .trim();

  // 3. Jika nama acara mengulang "Pembukaan X pada X", sederhanakan
  const repeatEventMatch = clean.match(/^pembukaan\s+(.+?)\s+pada\s+(?:kegiatan|acara)?\s*(.+)$/i);
  if (repeatEventMatch) {
    const part1 = repeatEventMatch[1].trim();
    const part2 = repeatEventMatch[2].trim();
    if (part2.toLowerCase().includes(part1.toLowerCase()) || part1.toLowerCase().includes(part2.toLowerCase())) {
      clean = part2;
    }
  }

  // 4. Bersihkan jika nama acara memiliki akhiran "yang diselenggarakan oleh ..."
  clean = clean.replace(/\s+(?:yang\s+)?(?:diselenggarakan|diadakan|dilaksanakan)\s+oleh\s+.*$/i, '').trim();

  // 5. Bersihkan jika nama acara memiliki akhiran "dengan tema ..."
  clean = clean.replace(/\s+dengan tema\s+.*$/i, '').trim();

  // 6. Jika nama acara diakhiri dengan " - [Penyelenggara]" yang sama dengan instansi penyelenggara
  if (penyelenggara && penyelenggara !== '-' && penyelenggara !== 'Instansi Terkait') {
    const cleanP = penyelenggara.replace(/\s*\([^)]*\)/g, '').trim();
    const pRegex = new RegExp(`\\s*[-–—]\\s*(?:${escapeRegExp(penyelenggara)}|${escapeRegExp(cleanP)})\\s*$`, 'i');
    clean = clean.replace(pRegex, '').trim();
  }

  return clean || rawAcara.trim();
}

/**
 * Membersihkan frasa yang berulang secara redundant dalam sebuah kalimat
 */
export function cleanRedundantSentence(text: string): string {
  if (!text) return '';
  let clean = text.replace(/\s+/g, ' ').trim();

  // Bersihkan double prefix dan benturan preposisi
  clean = clean.replace(/\b(permohonan memberikan)\s+(?:permohonan\s+)?(?:memberikan\s+)?(sambutan|keynote speech|arahan|narasumber)\b/gi, '$1 $2')
               .replace(/\b(undangan menghadiri)\s+(?:undangan\s+)?(?:menghadiri\s+)?/gi, '$1 ')
               .replace(/\bpada\s+pembukaan\s+pada\s+kegiatan\b/gi, 'pada pembukaan')
               .replace(/\bpada\s+pembukaan\s+kegiatan\b/gi, 'pada pembukaan')
               .replace(/\bpada\s+kegiatan\s+pada\s+kegiatan\b/gi, 'pada kegiatan')
               .replace(/\b(pada kegiatan)\s+(?:pada\s+)?(?:kegiatan\s+)?/gi, '$1 ')
               .replace(/\b(yang diselenggarakan oleh)\s+(?:yang\s+)?(?:diselenggarakan\s+)?(?:oleh\s+)?/gi, '$1 ');

  // Bersihkan kata berulang berturut-turut (misal "Rakornas Rakornas", "pada pada")
  clean = clean.replace(/\b([a-zA-Z0-9]{3,})\s+\1\b/gi, '$1');

  // Bersihkan jika ada klausul penyelenggara yang berulang persis dua kali berturut-turut
  clean = clean.replace(/(yang diselenggarakan oleh\s+[^,.]+?)\s+yang diselenggarakan oleh\s+\1/gi, '$1');

  return clean.replace(/\s+/g, ' ').trim();
}

export function formatPerihalByTemplate(data: Partial<ExtractedSuratData>): string {
  const kat = (data.kategoriSurat || 'UND').toUpperCase();
  const penyelenggaraRaw = (data.penyelenggara || '').trim();
  let penyelenggara = penyelenggaraRaw;
  if (!penyelenggara || penyelenggara === '-' || penyelenggara === 'Instansi Terkait') {
    if (data.asalSurat && !data.asalSurat.includes(' - ')) {
      penyelenggara = data.asalSurat.trim();
    } else {
      penyelenggara = 'Penyelenggara';
    }
  }

  const rawAcara = (data.namaAcara || data.event || data.subject || 'Kegiatan').trim();
  const namaAcara = cleanNamaAcara(rawAcara, penyelenggara);

  const rawTema = data.temaAcara && data.temaAcara !== '-' ? data.temaAcara.trim() : '';
  const tema = rawTema && rawTema.toLowerCase() !== namaAcara.toLowerCase() ? rawTema : '';

  // Periksa apakah penyelenggara sudah disebut di dalam namaAcara agar tidak redundant
  const orgAlreadyMentioned = isOrganizationMentioned(penyelenggara, namaAcara);
  const byPenyelenggaraClause = !orgAlreadyMentioned && penyelenggara !== 'Penyelenggara' && penyelenggara !== 'Instansi Terkait'
    ? ` yang diselenggarakan oleh ${penyelenggara}`
    : '';

  let result = '';

  switch (kat) {
    case 'UND': {
      if (tema) {
        result = `Undangan Menghadiri ${namaAcara} dengan tema "${tema}"${byPenyelenggaraClause}`;
      } else {
        result = `Undangan Menghadiri ${namaAcara}${byPenyelenggaraClause}`;
      }
      break;
    }

    case 'PH': {
      const sesi = cleanSesiAcara(data.sesiAcara, namaAcara);
      let verbPrefix = 'Permohonan Memberikan';
      let connector = ' pada kegiatan ';

      if (sesi.toLowerCase() === 'narasumber' || sesi.toLowerCase() === 'pembicara') {
        verbPrefix = 'Permohonan Menjadi';
        connector = ' pada kegiatan ';
      } else if (sesi.toLowerCase().startsWith('membuka')) {
        verbPrefix = 'Permohonan';
        connector = ' ';
      } else if (sesi.toLowerCase().includes('pada pembukaan') || sesi.toLowerCase().includes('dalam pembukaan')) {
        verbPrefix = 'Permohonan Memberikan';
        connector = ' ';
      } else if (sesi.toLowerCase().includes('pada ') || sesi.toLowerCase().includes('dalam ')) {
        verbPrefix = 'Permohonan Memberikan';
        connector = ' ';
      }

      if (tema) {
        result = `${verbPrefix} ${sesi}${connector}${namaAcara} dengan tema "${tema}"${byPenyelenggaraClause}`;
      } else {
        result = `${verbPrefix} ${sesi}${connector}${namaAcara}${byPenyelenggaraClause}`;
      }
      break;
    }

    case 'UNR': {
      const m1 = data.mempelai1 && data.mempelai1 !== '-' ? data.mempelai1.trim() : '';
      const m2 = data.mempelai2 && data.mempelai2 !== '-' ? data.mempelai2.trim() : '';
      let weddingDesc = '';
      if (m1 && m2) {
        weddingDesc = `${m1} dengan ${m2}`;
      } else if (m1 || m2) {
        weddingDesc = m1 || m2;
      } else {
        weddingDesc = namaAcara;
      }

      // Pastikan referensi orang tua / keluarga pengundang tidak hilang
      const hasParentInfo =
        /\b(?:putra|putri|anak|bapak|ibu|bpk|keluarga|bin|binti)\b/i.test(weddingDesc) ||
        /\(.*?\)/.test(weddingDesc);

      if (!hasParentInfo && data?.asalSurat && data.asalSurat !== '-') {
        const pengundang = data.asalSurat.split(' - ')[0]?.trim();
        if (pengundang && !weddingDesc.toLowerCase().includes(pengundang.toLowerCase())) {
          weddingDesc = weddingDesc ? `${weddingDesc} (Keluarga ${pengundang})` : `Keluarga ${pengundang}`;
        }
      }

      result = `Undangan Menghadiri Pernikahan ${weddingDesc}`;
      break;
    }

    case 'WR': {
      const pokok = data.pokokBahasan && data.pokokBahasan !== '-' ? data.pokokBahasan.trim() : (data.subject || 'Isu Terkini Ketenagakerjaan');
      result = `Permohonan Wawancara dari ${penyelenggara} terkait ${pokok}`;
      break;
    }

    case 'AU': {
      const pokok = data.pokokBahasan && data.pokokBahasan !== '-' ? data.pokokBahasan.trim() : (data.subject || 'Silaturahmi dan Pembahasan Isu Ketenagakerjaan');
      result = `Permohonan Audiensi dari ${penyelenggara} terkait ${pokok}`;
      break;
    }

    case 'TAP': {
      const rangka = data.rangkaUcapan && data.rangkaUcapan !== '-' ? data.rangkaUcapan.trim() : (namaAcara || 'Peringatan Hari Besar');
      let base = `Permohonan Memberikan Video Ucapan dalam rangka ${rangka}`;
      if (!base.toLowerCase().includes('ditayangkan')) {
        const narasiTayang = buildNarasiPenayanganTap({
          dateEvent: data.dateEvent,
          timeEvent: data.timeEvent,
          placeEvent: data.placeEvent,
        });
        if (data.dateEvent && data.dateEvent !== '-') {
          base = `${base} yang ${narasiTayang}`;
        }
      }
      result = base;
      break;
    }

    case 'LP': {
      const judul = namaAcara || data.subject || 'Pelaksanaan Kegiatan';
      result = `Laporan ${judul}${byPenyelenggaraClause}`;
      break;
    }

    default: {
      result = `Surat dari ${penyelenggara} terkait ${namaAcara}`;
      break;
    }
  }

  return cleanRedundantSentence(result);
}

/**
 * Menghasilkan judul agenda kegiatan protokol resmi untuk kolom `events.title`
 * sesuai pola standar operasional pimpinan di database protokol Kemnaker.
 * Mengubah perspektif permohonan pasif surat masuk menjadi kalimat aktif tindakan pimpinan.
 */
export function generateEventTitleFromSurat(
  data?: Partial<ExtractedSuratData>,
  fallbackPerihal?: string
): string {
  if (!data && !fallbackPerihal) return 'Agenda Kegiatan Protokol';

  const cleanFallbackPerihal = (fallbackPerihal || '').trim();
  const kat = (data?.kategoriSurat || '').toUpperCase();
  const rawPenyelenggara = (data?.penyelenggara || '').trim();
  let penyelenggara = rawPenyelenggara;
  if (!penyelenggara || penyelenggara === '-' || penyelenggara === 'Instansi Terkait') {
    if (data?.asalSurat && !data.asalSurat.includes(' - ')) {
      penyelenggara = data.asalSurat.trim();
    } else {
      penyelenggara = '';
    }
  }

  // Jika fallbackPerihal ada dan definitif (misalnya hasil editan user atau perihal resmi), jadikan rujukan utama judul acara
  if (cleanFallbackPerihal && cleanFallbackPerihal !== '-' && cleanFallbackPerihal.length > 5) {
    const cleanedActionTitle = cleanTemplatePrefix(cleanFallbackPerihal);
    if (cleanedActionTitle && cleanedActionTitle.length > 3) {
      const hasActionVerb = /^(?:menghadiri|memberikan|menjadi|menerima|membuka|pembuatan|rapat|audiensi|kunjungan|pertemuan|pelantikan|upacara|peresmian)\b/i.test(cleanedActionTitle);

      let baseTitle = '';
      if (hasActionVerb) {
        baseTitle = cleanedActionTitle;
      } else {
        switch (kat) {
          case 'UND':
            baseTitle = `Menghadiri ${cleanedActionTitle}`;
            break;
          case 'PH': {
            const sesi = cleanSesiAcara(data?.sesiAcara, cleanedActionTitle);
            let actionVerb = 'Memberikan Sambutan';
            if (/narasumber|pembicara|pemateri/i.test(sesi)) actionVerb = 'Menjadi Narasumber';
            else if (/keynote/i.test(sesi)) actionVerb = 'Menjadi Keynote Speaker';
            else if (/kuliah\s+umum/i.test(sesi)) actionVerb = 'Memberikan Kuliah Umum';
            else if (/orasi\s+ilmiah/i.test(sesi)) actionVerb = 'Menjadi Narasumber Orasi Ilmiah';
            else if (/arahan/i.test(sesi)) actionVerb = 'Memberikan Arahan';
            else if (/membuka/i.test(sesi)) actionVerb = 'Membuka Acara';
            baseTitle = `${actionVerb} pada ${cleanedActionTitle}`;
            break;
          }
          case 'AU':
            baseTitle = `Menerima audiensi terkait ${cleanedActionTitle}`;
            break;
          case 'WR':
            baseTitle = `Menerima wawancara terkait ${cleanedActionTitle}`;
            break;
          case 'TAP':
            baseTitle = `Pembuatan Video Ucapan dalam rangka ${cleanedActionTitle}`;
            break;
          case 'UNR':
            baseTitle = `Menghadiri acara Resepsi Pernikahan ${cleanedActionTitle}`;
            break;
          default:
            baseTitle = `Menghadiri ${cleanedActionTitle}`;
            break;
        }
      }

      // Khusus UNR, pastikan info orang tua/pengundang tidak hilang
      if (kat === 'UNR') {
        const hasParentInfo =
          /\b(?:putra|putri|anak|bapak|ibu|bpk|keluarga|bin|binti)\b/i.test(baseTitle) ||
          /\(.*?\)/.test(baseTitle);
        if (!hasParentInfo && data?.asalSurat && data.asalSurat !== '-') {
          const pengundang = data.asalSurat.split(' - ')[0]?.trim();
          if (pengundang && !baseTitle.toLowerCase().includes(pengundang.toLowerCase())) {
            baseTitle = `${baseTitle} (Keluarga ${pengundang})`;
          }
        }
      }

      return cleanRedundantSentence(cleanTemplatePrefix(baseTitle)) || 'Agenda Kegiatan Protokol';
    }
  }

  const rawAcara = (data?.namaAcara || data?.event || data?.subject || '').trim();
  const namaAcara = cleanNamaAcara(rawAcara, penyelenggara);

  const rawTema = data?.temaAcara && data.temaAcara !== '-' ? data.temaAcara.trim() : '';
  const tema = rawTema && rawTema.toLowerCase() !== namaAcara.toLowerCase() ? rawTema : '';
  const temaClause = tema ? ` dengan tema "${tema}"` : '';

  const orgAlreadyMentioned = isOrganizationMentioned(penyelenggara, namaAcara);
  const byPenyelenggaraClause = !orgAlreadyMentioned && penyelenggara && penyelenggara !== 'Penyelenggara' && penyelenggara !== 'Instansi Terkait'
    ? ` yang diselenggarakan oleh ${penyelenggara}`
    : '';

  let eventTitle = '';

  switch (kat) {
    case 'PH': {
      const sesi = cleanSesiAcara(data?.sesiAcara, namaAcara);
      const lowerSesi = sesi.toLowerCase();

      let actionVerb = 'Memberikan Sambutan';
      let connector = ' pada ';

      if (lowerSesi.includes('narasumber') || lowerSesi.includes('pembicara') || lowerSesi.includes('pemateri')) {
        actionVerb = 'Menjadi Narasumber';
        connector = ' pada ';
      } else if (lowerSesi.includes('keynote speaker') || lowerSesi.includes('keynote speech') || lowerSesi.includes('keynote')) {
        actionVerb = 'Menjadi Keynote Speaker';
        connector = ' pada ';
      } else if (lowerSesi.includes('orasi ilmiah')) {
        actionVerb = 'Menjadi Narasumber Orasi Ilmiah';
        connector = ' pada ';
      } else if (lowerSesi.includes('kuliah umum')) {
        actionVerb = 'Memberikan Kuliah Umum';
        connector = ' pada ';
      } else if (lowerSesi.includes('sambutan') && lowerSesi.includes('arahan')) {
        actionVerb = 'Memberikan Sambutan dan Arahan';
        connector = ' pada ';
      } else if (lowerSesi.startsWith('membuka')) {
        actionVerb = 'Membuka Acara';
        connector = ' ';
      } else if (lowerSesi.includes('arahan')) {
        actionVerb = 'Memberikan Arahan';
        connector = ' pada ';
      } else if (lowerSesi.includes('sambutan')) {
        actionVerb = 'Memberikan Sambutan';
        connector = ' pada ';
      } else {
        actionVerb = sesi;
        connector = ' pada ';
      }

      eventTitle = `${actionVerb}${connector}${namaAcara}${temaClause}${byPenyelenggaraClause}`;
      break;
    }

    case 'UND': {
      eventTitle = `Menghadiri ${namaAcara}${temaClause}${byPenyelenggaraClause}`;
      break;
    }

    case 'UNR': {
      // Pertahankan nama orang tua secara utuh tanpa menghilangkan tanda kurung
      const m1 = data?.mempelai1 && data.mempelai1 !== '-' ? data.mempelai1.trim() : '';
      const m2 = data?.mempelai2 && data.mempelai2 !== '-' ? data.mempelai2.trim() : '';

      const cleanFallbackPerihal = (fallbackPerihal || '').trim();
      let weddingDesc = '';

      if (m1 && m2) {
        weddingDesc = `${m1} dengan ${m2}`;
      } else if (m1 || m2) {
        weddingDesc = m1 || m2;
      } else if (cleanFallbackPerihal && /pernikahan|resepsi/i.test(cleanFallbackPerihal)) {
        weddingDesc = cleanFallbackPerihal
          .replace(/^(?:undangan\s+(?:menghadiri\s+)?)?(?:acara\s+)?(?:resepsi\s+)?(?:pernikahan\s+)?/i, '')
          .trim();
      } else if (namaAcara && namaAcara !== 'Surat Masuk' && namaAcara !== 'Undangan Acara') {
        weddingDesc = namaAcara
          .replace(/^(?:undangan\s+(?:menghadiri\s+)?)?(?:acara\s+)?(?:resepsi\s+)?(?:pernikahan\s+)?/i, '')
          .trim();
      }

      // Pastikan acuan orang tua/pengundang disertakan jika belum ada
      const hasParentInfo =
        /\b(?:putra|putri|anak|bapak|ibu|bpk|keluarga|bin|binti)\b/i.test(weddingDesc) ||
        /\(.*?\)/.test(weddingDesc);

      if (!hasParentInfo && data?.asalSurat && data.asalSurat !== '-') {
        const pengundang = data.asalSurat.split(' - ')[0]?.trim();
        if (pengundang && !weddingDesc.toLowerCase().includes(pengundang.toLowerCase())) {
          weddingDesc = weddingDesc ? `${weddingDesc} (Keluarga ${pengundang})` : `Keluarga ${pengundang}`;
        }
      }

      if (weddingDesc) {
        if (/^(?:resepsi\s+pernikahan|acara\s+resepsi)/i.test(weddingDesc)) {
          eventTitle = `Menghadiri ${weddingDesc}`;
        } else {
          eventTitle = `Menghadiri acara Resepsi Pernikahan ${weddingDesc}`;
        }
      } else {
        eventTitle = 'Menghadiri acara Resepsi Pernikahan';
      }
      break;
    }

    case 'AU': {
      const pokok = data?.pokokBahasan && data.pokokBahasan !== '-' ? data.pokokBahasan.trim() : '';
      const targetInstansi = penyelenggara || data?.asalSurat?.split(' - ')[0]?.trim() || '';
      if (targetInstansi && pokok) {
        eventTitle = `Menerima audiensi ${targetInstansi} terkait ${pokok}`;
      } else if (targetInstansi) {
        eventTitle = `Menerima audiensi ${targetInstansi}`;
      } else if (pokok) {
        eventTitle = `Audiensi terkait ${pokok}`;
      } else {
        eventTitle = `Audiensi bersama ${namaAcara}`;
      }
      break;
    }

    case 'WR': {
      const pokok = data?.pokokBahasan && data.pokokBahasan !== '-' ? data.pokokBahasan.trim() : '';
      const targetMedia = penyelenggara || data?.asalSurat?.split(' - ')[0]?.trim() || '';
      if (targetMedia && pokok) {
        eventTitle = `Menerima Wawancara ${targetMedia} terkait ${pokok}`;
      } else if (targetMedia) {
        eventTitle = `Menerima Wawancara ${targetMedia}`;
      } else {
        eventTitle = `Wawancara terkait ${pokok || namaAcara}`;
      }
      break;
    }

    case 'TAP': {
      const rangka = data?.rangkaUcapan && data.rangkaUcapan !== '-' ? data.rangkaUcapan.trim() : namaAcara;
      eventTitle = `Pembuatan Video Ucapan dalam rangka ${rangka}`;
      break;
    }

    case 'LP': {
      const judul = namaAcara || data?.subject || 'Pelaksanaan Kegiatan';
      eventTitle = `Menerima Laporan ${judul}${byPenyelenggaraClause}`;
      break;
    }

    default: {
      if (fallbackPerihal && fallbackPerihal.trim()) {
        eventTitle = cleanTemplatePrefix(fallbackPerihal);
      } else if (namaAcara && namaAcara !== 'Kegiatan') {
        eventTitle = `Menghadiri ${namaAcara}${byPenyelenggaraClause}`;
      } else {
        eventTitle = 'Agenda Kegiatan Protokol';
      }
      break;
    }
  }

  // Bersihkan redundansi kalimat & pastikan tidak ada awalan "Permohonan ..." yang tersisa
  eventTitle = cleanRedundantSentence(cleanTemplatePrefix(eventTitle));

  return eventTitle || 'Agenda Kegiatan Protokol';
}

/**
 * Kamus pemetaan nama panjang kementerian, lembaga, BUMN, universitas, dan organisasi ke bentuk singkatannya.
 */
export const INSTITUTION_ACRONYM_MAP: Record<string, string> = {
  'kementerian koordinator bidang perekonomian': 'Kemenko Perekonomian',
  'kementerian koordinator bidang pembangunan manusia dan kebudayaan': 'Kemenko PMK',
  'kementerian koordinator bidang kemaritiman dan investasi': 'Kemenko Marves',
  'kementerian koordinator bidang politik, hukum, dan keamanan': 'Kemenko Polhukam',
  'kementerian ketenagakerjaan': 'Kemnaker',
  'kemenaker': 'Kemnaker',
  'kementerian keuangan': 'Kemenkeu',
  'kementerian sekretariat negara': 'Kemensetneg',
  'sekretariat kabinet': 'Setkab',
  'kementerian perencanaan pembangunan nasional': 'Bappenas',
  'kementerian ppn/bappenas': 'Bappenas',
  'kementerian ppn': 'Bappenas',
  'kementerian pendidikan, kebudayaan, riset, dan teknologi': 'Kemendikbudristek',
  'kementerian pendidikan dasar dan menengah': 'Kemendikdasmen',
  'kementerian pendidikan tinggi, sains, dan teknologi': 'Kemendiktisaintek',
  'kementerian dalam negeri': 'Kemendagri',
  'kementerian luar negeri': 'Kemlu',
  'kementerian hukum dan hak asasi manusia': 'Kemenkumham',
  'kementerian hukum': 'Kemenkum',
  'kementerian hak asasi manusia': 'KemenHAM',
  'kementerian pertahanan': 'Kemenhan',
  'kementerian perindustrian': 'Kemenperin',
  'kementerian perdagangan': 'Kemendag',
  'kementerian pertanian': 'Kementan',
  'kementerian kesehatan': 'Kemenkes',
  'kementerian sosial': 'Kemensos',
  'kementerian agama': 'Kemenag',
  'kementerian perhubungan': 'Kemenhub',
  'kementerian kelautan dan perikanan': 'KKP',
  'kementerian energi dan sumber daya mineral': 'Kementerian ESDM',
  'kementerian pekerjaan umum dan perumahan rakyat': 'Kementerian PUPR',
  'kementerian pekerjaan umum': 'Kementerian PU',
  'kementerian perumahan dan kawasan permukiman': 'Kementerian PKP',
  'kementerian lingkungan hidup dan kehutanan': 'KLHK',
  'kementerian lingkungan hidup': 'KLH',
  'kementerian kehutanan': 'Kemenhut',
  'kementerian desa, pembangunan daerah tertinggal, dan transmigrasi': 'Kemendes PDTT',
  'kementerian desa dan pembangunan daerah tertinggal': 'Kemendes',
  'kementerian transmigrasi': 'Kementrans',
  'kementerian agraria dan tata ruang/badan pertanahan nasional': 'ATR/BPN',
  'kementerian agraria dan tata ruang': 'Kementerian ATR',
  'badan pertanahan nasional': 'BPN',
  'kementerian komunikasi dan informatika': 'Kominfo',
  'kementerian komunikasi dan digital': 'Kemkomdigi',
  'kementerian badan usaha milik negara': 'Kementerian BUMN',
  'kementerian koperasi dan usaha kecil dan menengah': 'Kemenkop UKM',
  'kementerian koperasi': 'Kemenkop',
  'kementerian usaha mikro, kecil, dan menengah': 'Kementerian UMKM',
  'kementerian pariwisata dan ekonomi kreatif': 'Kemenparekraf',
  'kementerian pariwisata': 'Kemenpar',
  'kementerian ekonomi kreatif': 'KemenEkraf',
  'kementerian pemberdayaan perempuan dan perlindungan anak': 'KemenPPPA',
  'kementerian pendayagunaan aparatur negara dan reformasi birokrasi': 'KemenPAN-RB',
  'kementerian pemuda dan olahraga': 'Kemenpora',
  'kementerian investasi/badan koordinasi penanaman modal': 'BKPM',
  'kementerian investasi dan hilirisasi/bkpm': 'BKPM',
  'kementerian investasi': 'BKPM',
  'kementerian perlindungan pekerja migran indonesia': 'KPPMI',
  'dewan perwakilan rakyat republik indonesia': 'DPR RI',
  'dewan perwakilan rakyat': 'DPR RI',
  'majelis permusyawaratan rakyat republik indonesia': 'MPR RI',
  'majelis permusyawaratan rakyat': 'MPR RI',
  'dewan perwakilan daerah': 'DPD RI',
  'badan pemeriksa keuangan': 'BPK RI',
  'mahkamah konstitusi': 'MK RI',
  'mahkamah agung': 'MA RI',
  'badan penyelenggara jaminan sosial ketenagakerjaan': 'BPJS Ketenagakerjaan',
  'badan penyelenggara jaminan sosial kesehatan': 'BPJS Kesehatan',
  'badan pelindungan pekerja migran indonesia': 'BP2MI',
  'badan perlindungan pekerja migran indonesia': 'BP2MI',
  'badan nasional penanggulangan bencana': 'BNPB',
  'badan nasional sertifikasi profesi': 'BNSP',
  'badan pusat statistik': 'BPS',
  'badan riset dan inovasi nasional': 'BRIN',
  'badan pengawas obat dan makanan': 'BPOM',
  'komisi pemberantasan korupsi': 'KPK',
  'komisi pemilihan umum': 'KPU',
  'badan pengawas pemilihan umum': 'Bawaslu',
  'kejaksaan agung': 'Kejagung',
  'kepolisian negara republik indonesia': 'Polri',
  'kepolisian ri': 'Polri',
  'tentara nasional indonesia': 'TNI',
  'asosiasi pengusaha indonesia': 'APINDO',
  'kamar dagang dan industri indonesia': 'KADIN',
  'kamar dagang dan industri': 'KADIN',
  'konfederasi serikat pekerja seluruh indonesia': 'KSPSI',
  'konfederasi serikat buruh seluruh indonesia': 'KSBSI',
  'konfederasi serikat buruh sejahtera indonesia': 'KSBSI',
  'konfederasi serikat pekerja indonesia': 'KSPI',
  'federasi serikat pekerja transport indonesia': 'FSPTI',
  'federasi serikat pekerja metal indonesia': 'FSPMI',
  'serikat pekerja nasional': 'SPN',
  'serikat buruh nasionalis indonesia': 'SBNI',
  'universitas indonesia': 'UI',
  'institut pertanian bogor': 'IPB',
  'institut teknologi bandung': 'ITB',
  'universitas gadjah mada': 'UGM',
  'universitas airlangga': 'UNAIR',
  'universitas diponegoro': 'UNDIP',
  'universitas brawijaya': 'UB',
  'universitas padjadjaran': 'UNPAD',
  'universitas sebelas maret': 'UNS',
  'universitas negeri jakarta': 'UNJ',
  'institut teknologi sepuluh nopember': 'ITS',
  'universitas hasanuddin': 'UNHAS',
  'pt telekomunikasi indonesia tbk': 'PT Telkom',
  'pt telekomunikasi indonesia': 'PT Telkom',
  'pt perusahaan listrik negara': 'PT PLN',
  'pt pertamina': 'PT Pertamina',
  'pt bank rakyat indonesia': 'PT BRI',
  'pt bank mandiri': 'Bank Mandiri',
  'pt bank negara indonesia': 'Bank BNI',
  'pt kereta api indonesia': 'PT KAI',
  'pt pos indonesia': 'Pos Indonesia',
  'pt garuda indonesia': 'Garuda Indonesia',
  'pt jasa raharja': 'Jasa Raharja',
  'pt taspen': 'PT Taspen',
};

/**
 * Menyingkat nama instansi/organisasi secara cerdas jika memiliki singkatan/akronim umum
 */
export function shortenInstitutionName(raw: string | undefined): string {
  if (!raw || raw.trim() === '-' || raw.trim() === '' || raw.trim() === 'Instansi Terkait') return '';
  const s = raw.trim();

  // 1. Cek jika nama instansi memiliki tanda kurung dengan akronim, misal "Federasi Serikat Pekerja Transport Indonesia (FSPTI)" -> "FSPTI"
  const parenMatch = s.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1]) {
    const inside = parenMatch[1].trim();
    if (!/^(?:persero|tbk|ltd|inc|co)$/i.test(inside) && inside.length >= 2 && inside.length <= 25) {
      if (inside === inside.toUpperCase() || /^[A-Z0-9\s/–-]+$/.test(inside)) {
        return inside;
      }
    }
  }

  // 2. Bersihkan suffix "Republik Indonesia", "RI", "Persero", "Tbk"
  const clean = s.replace(/\s*,?\s*(?:republik indonesia|RI|persero|tbk)\s*$/i, '').trim().toLowerCase();

  for (const [k, v] of Object.entries(INSTITUTION_ACRONYM_MAP)) {
    if (clean === k || clean.startsWith(k)) {
      return v;
    }
  }

  return s.replace(/\s*,?\s*(?:republik indonesia|RI)\s*$/i, '').trim();
}

/**
 * Menggabungkan Jabatan dan Instansi secara padu tanpa strip pemisah
 */
export function combineJabatanInstansi(jabatan: string | undefined, instansi: string | undefined): string {
  const cleanJab = (jabatan || '').replace(/[,;\s]+$/, '').trim();
  const shortInst = shortenInstitutionName(instansi);

  if (!shortInst || shortInst === '-' || shortInst === 'Instansi Terkait') {
    return cleanJab;
  }

  if (!cleanJab || cleanJab === '-') {
    return shortInst;
  }

  // Jika jabatan sudah memuat singkatan atau nama instansi (misal: "Rektor IPB" atau "Dirjen Binwasnaker Kemnaker")
  const lowerJab = cleanJab.toLowerCase();
  const lowerInst = shortInst.toLowerCase();
  if (lowerJab.includes(lowerInst)) {
    return cleanJab;
  }

  return `${cleanJab} ${shortInst}`.trim();
}

/**
 * Memformat dan merapikan kolom Asal Surat:
 * Format WAJIB: "Nama Pengirim - Jabatan Nama Instansi"
 * ATURAN:
 * 1. Pemisah tanda hubung (strip) HANYA ada di antara Nama Pengirim dan Jabatan Nama Instansi.
 * 2. TIDAK ADA pemisah strip antara Jabatan dan Instansi.
 * 3. Jika nama instansi memiliki singkatan, gunakan singkatannya saja.
 * 4. Jika ada beberapa orang penandatangan (misal: Ketua & Sekretaris), pilih salah satu saja.
 */
export function formatAsalSurat(raw: string, fallbackJabatan?: string, fallbackInstansi?: string): string {
  if (!raw || raw.trim() === '-' || raw.trim() === '') return '-';
  let clean = raw.trim().replace(/^[\*•\-\s]+/, '');

  // 1. Bersihkan penomoran awal seperti "1. ", "1) ", dsb.
  clean = clean.replace(/^(?:(?:1\.|1\)|nomor\s*1|ke-?1)\s*)/i, '').trim();

  const cleanFallbackInstansi = (fallbackInstansi && fallbackInstansi !== '-' && fallbackInstansi !== 'Instansi Terkait')
    ? fallbackInstansi.trim()
    : undefined;

  // Kasus 1: Menggunakan pemisah tanda kurung: "Nama (Jabatan) Instansi" atau "Nama (Jabatan)"
  const parenMatch = clean.match(/^([^\(\)\n]+?)\s*\(([^\)\n]+)\)(?:\s*[-–—]?\s*(.*))?$/);
  if (parenMatch && !clean.includes(' - ')) {
    let name = parenMatch[1].trim();
    let jab = parenMatch[2].trim();
    let inst = parenMatch[3] ? parenMatch[3].trim() : cleanFallbackInstansi;

    if (/\s+(?:dan|&|serta)\s+/i.test(name)) {
      name = name.split(/\s+(?:dan|&|serta)\s+/i)[0].trim();
    }
    if (/\s+(?:dan|&|serta)\s+/i.test(jab)) {
      jab = jab.split(/\s+(?:dan|&|serta)\s+/i)[0].trim();
    }

    const combined = combineJabatanInstansi(jab, inst);
    return combined ? `${name} - ${combined}`.slice(0, 220) : name.slice(0, 220);
  }

  // Kasus 2: Format dengan strip " - "
  if (clean.includes(' - ')) {
    const rawParts = clean.split(' - ').map(p => p.trim());

    if (rawParts.length >= 2) {
      let name = rawParts[0];

      // Jika pada nama ada "Budi Santoso dan Ahmad Fauzi"
      if (/\s+(?:dan|&|serta)\s+/i.test(name)) {
        name = name.split(/\s+(?:dan|&|serta)\s+/i)[0].trim();
      }

      // Jika rawParts memiliki 3 bagian atau lebih (Nama - Jabatan - Instansi)
      if (rawParts.length >= 3) {
        let jabatan = rawParts[1].replace(/[,;\s]+$/, '').trim();
        let instansi = rawParts.slice(2).join(' - ').replace(/[,;\s]+$/, '').trim();

        if (/\s+(?:dan|&|serta)\s+/i.test(jabatan)) {
          jabatan = jabatan.split(/\s+(?:dan|&|serta)\s+/i)[0].trim().replace(/[,;\s]+$/, '');
        }

        const combined = combineJabatanInstansi(jabatan, instansi || cleanFallbackInstansi);
        return `${name} - ${combined}`.slice(0, 220);
      }

      // Jika rawParts tepat 2 bagian (Nama - JabatanInstansi atau Nama - Jabatan)
      if (rawParts.length === 2) {
        let jabOrCombined = rawParts[1].replace(/[,;\s]+$/, '').trim();
        if (/\s+(?:dan|&|serta)\s+/i.test(jabOrCombined)) {
          jabOrCombined = jabOrCombined.split(/\s+(?:dan|&|serta)\s+/i)[0].trim().replace(/[,;\s]+$/, '');
        }

        const combined = combineJabatanInstansi(jabOrCombined, cleanFallbackInstansi);
        return `${name} - ${combined}`.slice(0, 220);
      }
    }
  }

  // Kasus 3: Format "Nama, Jabatan"
  const commaJabatanMatch = clean.match(
    /^(.*),\s*(Menteri|Wakil Menteri|Sekretaris Jenderal|Sekjen|Sekretaris|Direktur Jenderal|Dirjen|Direktur Utama|Direktur|Kepala Badan|Kepala Dinas|Kepala Biro|Kepala Bagian|Kepala|Ketua Umum|Ketua Panitia|Ketua|Rektor|Dekan|Pimpinan|Deputi|Manager|General Manager|Presiden Direktur|Presiden|Bupati|Walikota|Gubernur|Koordinator|Kuasa Direksi|Kuasa)(.*)$/i
  );
  if (commaJabatanMatch) {
    let name = commaJabatanMatch[1].trim();
    let jabatan = `${commaJabatanMatch[2]}${commaJabatanMatch[3]}`.trim();
    if (/\s+(?:dan|&|serta)\s+/i.test(jabatan)) {
      jabatan = jabatan.split(/\s+(?:dan|&|serta)\s+/i)[0].trim();
    }
    if (/\s+(?:dan|&|serta)\s+/i.test(name)) {
      name = name.split(/\s+(?:dan|&|serta)\s+/i)[0].trim();
    }
    const combined = combineJabatanInstansi(jabatan, cleanFallbackInstansi);
    return `${name} - ${combined}`.slice(0, 220);
  }

  // Fallback jika belum ada strip
  if (fallbackJabatan && fallbackJabatan !== '-') {
    const combined = combineJabatanInstansi(fallbackJabatan, cleanFallbackInstansi);
    return `${clean} - ${combined}`.slice(0, 220);
  } else if (cleanFallbackInstansi) {
    return `${clean} - ${shortenInstitutionName(cleanFallbackInstansi)}`.slice(0, 220);
  }

  return clean.slice(0, 220);
}

/**
 * Menghasilkan ringkasan padat untuk kolom Subject (maksimal 200 karakter)
 * yang diringkas secara cerdas dari Perihal resmi yang telah di-generate sebelumnya.
 */
export function generateSubjectSummary(perihal: string, data?: Partial<ExtractedSuratData>): string {
  if (!perihal || perihal === '-') return '-';

  const kat = (data?.kategoriSurat || '').toUpperCase();
  const penyelenggara = (data?.penyelenggara || '').trim();
  const rawAcara = (data?.namaAcara || data?.event || '').trim();
  const cleanAcara = cleanNamaAcara(rawAcara, penyelenggara);

  let shortAcara = cleanAcara;
  if (shortAcara.length > 90 && shortAcara.includes(' - ')) {
    shortAcara = shortAcara.split(' - ')[0].trim();
  }

  let summary = '';

  switch (kat) {
    case 'PH': {
      const sesi = cleanSesiAcara(data?.sesiAcara, shortAcara);
      const pokokSesi = sesi.replace(/\s+(?:pada|dalam)\s+.*$/i, '').trim();
      summary = `Permohonan ${pokokSesi || sesi} - ${shortAcara}`;
      break;
    }
    case 'UND': {
      summary = `Undangan - ${shortAcara}`;
      break;
    }
    case 'UNR': {
      const m1 = data?.mempelai1 && data.mempelai1 !== '-' ? data.mempelai1.trim() : '';
      const m2 = data?.mempelai2 && data.mempelai2 !== '-' ? data.mempelai2.trim() : '';
      let weddingSummary = '';
      if (m1 && m2) {
        weddingSummary = `${m1} & ${m2}`;
      } else if (m1 || m2) {
        weddingSummary = m1 || m2;
      } else {
        weddingSummary = shortAcara;
      }

      const hasParentInfo =
        /\b(?:putra|putri|anak|bapak|ibu|bpk|keluarga|bin|binti)\b/i.test(weddingSummary) ||
        /\(.*?\)/.test(weddingSummary);

      if (!hasParentInfo && data?.asalSurat && data.asalSurat !== '-') {
        const pengundang = data.asalSurat.split(' - ')[0]?.trim();
        if (pengundang && !weddingSummary.toLowerCase().includes(pengundang.toLowerCase())) {
          weddingSummary = weddingSummary ? `${weddingSummary} (Keluarga ${pengundang})` : `Keluarga ${pengundang}`;
        }
      }

      const fullSummary = `Undangan Pernikahan ${weddingSummary}`;
      if (fullSummary.length <= 195) {
        summary = fullSummary;
      } else {
        // Jika melebihi batas 200 karakter, sederhanakan nama mempelai namun tetap cantumkan keluarga pengundang
        const cleanM1 = m1.replace(/\s*\(.*?\)/g, '').trim();
        const cleanM2 = m2.replace(/\s*\(.*?\)/g, '').trim();
        const pengundang = data?.asalSurat?.split(' - ')[0]?.trim();
        if (pengundang && pengundang !== '-') {
          summary = `Undangan Pernikahan ${cleanM1} & ${cleanM2} (Keluarga ${pengundang})`.slice(0, 200);
        } else {
          summary = fullSummary.slice(0, 200);
        }
      }
      break;
    }
    case 'AU': {
      const pokok = data?.pokokBahasan && data.pokokBahasan !== '-' ? data.pokokBahasan.trim() : '';
      if (penyelenggara && pokok && !isOrganizationMentioned(penyelenggara, pokok)) {
        summary = `Permohonan Audiensi ${penyelenggara} - ${pokok}`;
      } else if (penyelenggara && penyelenggara !== 'Instansi Terkait' && penyelenggara !== 'Penyelenggara') {
        summary = `Permohonan Audiensi - ${penyelenggara}`;
      } else {
        summary = `Permohonan Audiensi - ${shortAcara}`;
      }
      break;
    }
    case 'WR': {
      const pokok = data?.pokokBahasan && data.pokokBahasan !== '-' ? data.pokokBahasan.trim() : '';
      if (penyelenggara && pokok && !isOrganizationMentioned(penyelenggara, pokok)) {
        summary = `Permohonan Wawancara ${penyelenggara} - ${pokok}`;
      } else if (penyelenggara && penyelenggara !== 'Instansi Terkait' && penyelenggara !== 'Penyelenggara') {
        summary = `Permohonan Wawancara - ${penyelenggara}`;
      } else {
        summary = `Permohonan Wawancara - ${shortAcara}`;
      }
      break;
    }
    case 'TAP': {
      const rangka = data?.rangkaUcapan && data.rangkaUcapan !== '-' ? data.rangkaUcapan.trim() : shortAcara;
      summary = `Permohonan Video Ucapan - ${rangka}`;
      break;
    }
    case 'LP': {
      summary = `Laporan Pelaksanaan - ${shortAcara}`;
      break;
    }
    default:
      summary = perihal;
      break;
  }

  // Jika formula belum menghasilkan ringkasan atau sama persis dengan perihal, pangkas klausul panjang dari perihal
  if (!summary || summary === perihal) {
    summary = perihal
      .replace(/\s+dengan tema\s+"[^"]+"/i, '')
      .replace(/\s+dengan tema\s+[^\s,]+/i, '')
      .replace(/\s+yang diselenggarakan oleh\s+.*$/i, '')
      .trim();
  }

  summary = cleanRedundantSentence(summary);

  // Pastikan maksimal 200 karakter
  if (summary.length > 200) {
    summary = summary.slice(0, 197).trim() + '...';
  }

  return summary || perihal.slice(0, 200);
}

/**
 * Membersihkan nomor surat dari kotoran OCR, kutipan liar, spasi berlebih, dan format rusak
 */
export function cleanNomorSurat(raw: string | undefined, docText?: string): string {
  let s = (raw || '').trim();

  // Jika kosong atau '-', coba cari langsung di docText
  if (!s || s === '-' || s === 'null' || s === 'undefined') {
    if (docText) {
      const match = docText.match(/(?:nomor|no)\s*[:.]\s*([A-Za-z0-9\/\.\-_ ]+)/i);
      if (match && match[1]) {
        s = match[1].trim();
      }
    }
  }

  if (!s || s === '-') return '-';

  // 1. Bersihkan awalan label "Nomor :", "No :", "Nomor Surat :"
  s = s.replace(/^(?:nomor(?:\s*surat)?|no\.?)\s*[:.]\s*/i, '').trim();

  // 2. Bersihkan kotoran OCR berupa tanda kutip, backticks, pipes, tilde, caret, underscore liar
  s = s.replace(/['"`|~^_]/g, '');

  // 3. Normalisasi backslash dan slash ganda menjadi satu garis miring
  s = s.replace(/[\\/]+/g, '/');

  // 4. Hilangkan spasi di sekitar slash dan titik (" / " -> "/", " . " -> ".")
  s = s.replace(/\s*\/\s*/g, '/');
  s = s.replace(/\s*\.\s*/g, '.');

  // 5. Perbaiki artefak OCR pada angka romawi/bulan (misal "/I 1/" -> "/11/", "/I X/" -> "/IX/")
  s = s.replace(/\/I\s+1\//gi, '/11/')
       .replace(/\/I\s+X\//gi, '/IX/')
       .replace(/\/V\s+I\//gi, '/VI/')
       .replace(/\/V\s+I\s+I\//gi, '/VII/')
       .replace(/\/V\s+I\s+I\s+I\//gi, '/VIII/')
       .replace(/\/X\s+I\//gi, '/XI/')
       .replace(/\/X\s+I\s+I\//gi, '/XII/');

  // 6. Bersihkan slash dan titik yang menggantung di akhir
  s = s.replace(/[\/\.\s]+$/, '').trim();

  // Jika nomor menyerupai alamat kantor/jalan (misal "2-4" atau "Kav. 51")
  if (/^\d+\s*-\s*\d+$/.test(s) || /^(?:kav|rt|rw|no)\b/i.test(s)) {
    return '-';
  }

  return s || '-';
}

/**
 * Menstandarisasi tanggal surat ke dalam format bahasa Indonesia (misal: "1 November 2026")
 */
export function cleanTanggalSurat(rawTanggal: string | undefined, docText?: string): string {
  let s = (rawTanggal || '').trim();

  // 1. Jika berformat ISO YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(s);
    if (isValidDate(d)) {
      return formatTanggalIndo(d);
    }
  }

  // 2. Jika berformat DD/MM/YYYY atau DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1;
    const year = parseInt(dmyMatch[3], 10);
    const d = new Date(year, month, day);
    if (isValidDate(d)) {
      return formatTanggalIndo(d);
    }
  }

  // 3. Jika sudah format teks tanggal Indonesia (misal: "15 September 2026")
  if (/^\d{1,2}\s+[A-Za-z]+\s+\d{4}$/.test(s)) {
    return s;
  }

  // 4. Jika model gagal, coba cari langsung di docText (teks dokumen surat)
  if (docText) {
    const tglMatch = docText.match(
      /(\d{1,2}\s+(?:Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4})/i
    );
    if (tglMatch && tglMatch[1]) {
      return tglMatch[1].trim();
    }
  }

  return s || formatTanggalIndo(new Date());
}

/**
 * Daftar instansi, kementerian, dan lembaga beserta pola kode surat resminya
 */
export const KNOWN_INSTITUTIONS: Array<{ pattern: RegExp; fullName: string; shortName: string }> = [
  { pattern: /\b(?:SES\.M\.EKON|M\.EKON|D\.IV\.M\.EKON|D\.[I|V|X]+\.M\.EKON|EKON|PEREKONOMIAN)\b/i, fullName: 'Kementerian Koordinator Bidang Perekonomian', shortName: 'Kemenko Perekonomian' },
  { pattern: /\b(?:SES\.M\.PMK|M\.PMK|PMK)\b/i, fullName: 'Kementerian Koordinator Bidang Pembangunan Manusia dan Kebudayaan', shortName: 'Kemenko PMK' },
  { pattern: /\b(?:SES\.M\.POLHUKAM|POLHUKAM)\b/i, fullName: 'Kementerian Koordinator Bidang Politik, Hukum, dan Keamanan', shortName: 'Kemenko Polhukam' },
  { pattern: /\b(?:KEMENSETNEG|SETNEG)\b/i, fullName: 'Kementerian Sekretariat Negara', shortName: 'Kemensetneg' },
  { pattern: /\b(?:SETKAB)\b/i, fullName: 'Sekretariat Kabinet', shortName: 'Setkab' },
  { pattern: /\b(?:KEMENKEU|DJP|DJBC|DJA|DJKR)\b/i, fullName: 'Kementerian Keuangan', shortName: 'Kemenkeu' },
  { pattern: /\b(?:KEMNAKER|BINAPENTA|BINWASNAKER|BINALAVOTAS|PHIJSK)\b/i, fullName: 'Kementerian Ketenagakerjaan', shortName: 'Kemnaker' },
  { pattern: /\b(?:KEMENHAN|HAN)\b/i, fullName: 'Kementerian Pertahanan', shortName: 'Kemenhan' },
  { pattern: /\b(?:KEMLU)\b/i, fullName: 'Kementerian Luar Negeri', shortName: 'Kemlu' },
  { pattern: /\b(?:KEMENKUMHAM|KEMENKUM)\b/i, fullName: 'Kementerian Hukum', shortName: 'Kemenkum' },
  { pattern: /\b(?:KEMENDAGRI)\b/i, fullName: 'Kementerian Dalam Negeri', shortName: 'Kemendagri' },
  { pattern: /\b(?:KEMENDIKBUD|KEMENDIKDASMEN|KEMENDIKTISAINTEK)\b/i, fullName: 'Kementerian Pendidikan', shortName: 'Kemendikbud' },
  { pattern: /\b(?:KEMENKES)\b/i, fullName: 'Kementerian Kesehatan', shortName: 'Kemenkes' },
  { pattern: /\b(?:KEMENSOS)\b/i, fullName: 'Kementerian Sosial', shortName: 'Kemensos' },
  { pattern: /\b(?:KEMENAG)\b/i, fullName: 'Kementerian Agama', shortName: 'Kemenag' },
  { pattern: /\b(?:KEMENHUB)\b/i, fullName: 'Kementerian Perhubungan', shortName: 'Kemenhub' },
  { pattern: /\b(?:KOMINFO|KOMDIGI|KEMKOMDIGI)\b/i, fullName: 'Kementerian Komunikasi dan Digital', shortName: 'Kemkomdigi' },
  { pattern: /\b(?:KEMENPERIN)\b/i, fullName: 'Kementerian Perindustrian', shortName: 'Kemenperin' },
  { pattern: /\b(?:KEMENDAG)\b/i, fullName: 'Kementerian Perdagangan', shortName: 'Kemendag' },
  { pattern: /\b(?:KEMENTAN)\b/i, fullName: 'Kementerian Pertanian', shortName: 'Kementan' },
  { pattern: /\b(?:PANRB|KEMENPANRB)\b/i, fullName: 'Kementerian Pendayagunaan Aparatur Negara dan Reformasi Birokrasi', shortName: 'KemenPAN-RB' },
  { pattern: /\b(?:BAPPENAS|MPPN|KEMENTERIAN\s+PPN)\b/i, fullName: 'Kementerian PPN/Bappenas', shortName: 'Bappenas' },
  { pattern: /\b(?:KEMENBUMN)\b/i, fullName: 'Kementerian BUMN', shortName: 'Kementerian BUMN' },
  { pattern: /\b(?:KEMENPORA)\b/i, fullName: 'Kementerian Pemuda dan Olahraga', shortName: 'Kemenpora' },
  { pattern: /\b(?:KEMENPAREKRAF|KEMENPAR)\b/i, fullName: 'Kementerian Pariwisata', shortName: 'Kemenpar' },
  { pattern: /\b(?:KLHK|KLH|KEMENHUT)\b/i, fullName: 'Kementerian Lingkungan Hidup dan Kehutanan', shortName: 'KLHK' },
  { pattern: /\b(?:PUPR|KEMENPU)\b/i, fullName: 'Kementerian Pekerjaan Umum', shortName: 'Kementerian PU' },
  { pattern: /\b(?:KEMENKOP|KEMENKOPUKM)\b/i, fullName: 'Kementerian Koperasi', shortName: 'Kemenkop' },
  { pattern: /\b(?:KEMENPPPA)\b/i, fullName: 'Kementerian Pemberdayaan Perempuan dan Perlindungan Anak', shortName: 'KemenPPPA' },
  { pattern: /\b(?:ATR\/BPN|BPN)\b/i, fullName: 'Kementerian ATR/BPN', shortName: 'ATR/BPN' },
  { pattern: /\b(?:BKPM)\b/i, fullName: 'Kementerian Investasi/BKPM', shortName: 'BKPM' },
  { pattern: /\b(?:BPJS)\b/i, fullName: 'BPJS Ketenagakerjaan', shortName: 'BPJS Ketenagakerjaan' },
  { pattern: /\b(?:BPS)\b/i, fullName: 'Badan Pusat Statistik', shortName: 'BPS' },
  { pattern: /\b(?:BRIN)\b/i, fullName: 'Badan Riset dan Inovasi Nasional', shortName: 'BRIN' },
  { pattern: /\b(?:BPOM)\b/i, fullName: 'Badan Pengawas Obat dan Makanan', shortName: 'BPOM' },
];

/**
 * Deteksi instansi penyelenggara dari nomor surat atau kepala surat (KOP)
 */
export function detectInstitutionFromText(text: string, nomorSurat?: string): { fullName: string; shortName: string } | null {
  // 1. Cek kode instansi pada nomor surat terlebih dahulu (sangat akurat)
  if (nomorSurat && nomorSurat !== '-') {
    for (const inst of KNOWN_INSTITUTIONS) {
      if (inst.pattern.test(nomorSurat)) {
        return { fullName: inst.fullName, shortName: inst.shortName };
      }
    }
  }

  // 2. Cek kop surat / kepala dokumen (1000 karakter pertama)
  if (text) {
    const headerSlice = text.slice(0, 1000);
    for (const inst of KNOWN_INSTITUTIONS) {
      if (inst.pattern.test(headerSlice)) {
        return { fullName: inst.fullName, shortName: inst.shortName };
      }
    }

    // Cek kamus nama instansi umum (INSTITUTION_ACRONYM_MAP)
    const lowerHeader = headerSlice.toLowerCase();
    for (const [k, v] of Object.entries(INSTITUTION_ACRONYM_MAP)) {
      if (lowerHeader.includes(k)) {
        const fullCapitalized = k.replace(/\b\w/g, l => l.toUpperCase());
        return { fullName: fullCapitalized, shortName: v };
      }
    }
  }

  return null;
}

/**
 * Ekstraksi PIC dan Narahubung langsung dari isi teks surat jika AI tidak menemukannya
 */
export function extractPicFromText(text: string): { picName: string; picPhone: string } {
  if (!text) return { picName: '-', picPhone: '-' };

  let picName = '-';
  let picPhone = '-';

  // Mendukung format HP dengan atau tanpa tanda strip/spasi/titik (misal: 0812-3456-7890, 081234567890, +62 812-3456-789)
  const phoneRegex = /(?:(?:\+62|62|0)8[1-9][0-9\-\s.]{6,14}[0-9])\b/g;
  const matches = [...text.matchAll(phoneRegex)];

  if (matches.length > 0) {
    for (const m of matches) {
      const idx = m.index ?? 0;
      const rawPhone = m[0];
      const cleanDigits = rawPhone.replace(/[^\d+]/g, '');
      const surrounding = text.slice(Math.max(0, idx - 120), Math.min(text.length, idx + 80));

      if (/(?:narahubung|contact\s*person|cp\b|pic\b|hubungi|informasi|konfirmasi|wa\b|whatsapp|sdr\.?|sdri\.?)/i.test(surrounding)) {
        picPhone = cleanDigits.startsWith('0')
          ? cleanDigits
          : (cleanDigits.startsWith('+62') ? '0' + cleanDigits.slice(3) : (cleanDigits.startsWith('62') ? '0' + cleanDigits.slice(2) : cleanDigits));

        const nameMatch = surrounding.match(/(?:\b(?:narahubung|contact\s*person|cp|pic)\b\s*[:.\-]?\s*(?:(?:sdr|sdri)\.?\s*)?|\b(?:sdr|sdri)\.?\s*)([A-Za-z\s.,'-]{3,40})/i);
        if (nameMatch && nameMatch[1]) {
          const rawName = nameMatch[1].replace(/^(?:sdr|sdri)\.?\s*/i, '').trim();
          if (!/^(?:dapat|bisa|melalui|telepon|hp|nomor|wa|pada|lebih|lanjut)$/i.test(rawName) && rawName.length >= 3) {
            picName = rawName;
            break;
          }
        }
      }
    }
  }

  return { picName, picPhone };
}

export class AiService {
  private genAiClient: GoogleGenAI | null = null;
  private openAiClient: OpenAI | null = null;

  constructor() {
    this.initClients();
  }

  private initClients(): void {
    const pdfKey = (ENV.PDF_EXTRACTION_API_KEY || ENV.GEMINI_API_KEY || '').trim();
    const chatKey = (ENV.CHAT_API_KEY || ENV.OPENROUTER_API_KEY || '').trim();
    const openRouterKey = pdfKey.startsWith('sk-') ? pdfKey : chatKey;
    const rawGeminiKey = process.env.GEMINI_API_KEY?.trim() || (!pdfKey.startsWith('sk-') ? pdfKey : '');

    if (rawGeminiKey && !rawGeminiKey.startsWith('sk-')) {
      this.genAiClient = new GoogleGenAI({ apiKey: rawGeminiKey });
    }

    if (openRouterKey) {
      this.openAiClient = new OpenAI({
        baseURL: 'https://openrouter.ai/api/v1',
        apiKey: openRouterKey,
        timeout: 90000,
        defaultHeaders: {
          'HTTP-Referer': 'https://kemnaker.go.id',
          'X-Title': 'Kemnaker Protokol PDF Extractor',
        },
      });
    }
  }

  private static readonly RETIRED_OPENROUTER_MODELS = new Set([
    'google/gemini-2.5-flash',
    'google/gemini-2.0-flash-001',
    'google/gemini-2.0-flash',
    'google/gemini-2.0-flash-exp:free',
    'google/gemini-1.5-flash',
    'google/gemini-1.5-pro',
  ]);

  private normalizeOpenRouterModelId(rawModel: string): string {
    const clean = (rawModel || '').trim();
    if (!clean) return '';
    if (clean.includes('/')) return clean;
    if (clean.startsWith('gemini-')) return `google/${clean}`;
    if (clean.startsWith('claude-')) return `anthropic/${clean}`;
    if (clean.startsWith('gpt-') || clean.startsWith('o1') || clean.startsWith('o3') || clean.startsWith('o4')) {
      return `openai/${clean}`;
    }
    return clean;
  }

  /**
   * Menentukan model ekstraksi dokumen sesuai provider aktif (OpenRouter vs Gemini native).
   * Secara otomatis menormalisasi prefix provider (google/, anthropic/, openai/) dan mengalihkan
   * model OpenRouter yang sudah retired/404 (mis. gemini-2.5-flash) ke model aktif (memprioritaskan
   * CHAT_MODEL non-free di .env server jika ada, mis. anthropic/claude-sonnet-4.5).
   */
  private resolvePdfExtractionModel(isUsingOpenRouter: boolean): string {
    const configured = (ENV.PDF_EXTRACTION_MODEL || '').trim();
    if (isUsingOpenRouter) {
      const normalizedPdf = this.normalizeOpenRouterModelId(configured);
      if (normalizedPdf && !AiService.RETIRED_OPENROUTER_MODELS.has(normalizedPdf.toLowerCase())) {
        return normalizedPdf;
      }
      const normalizedChat = this.normalizeOpenRouterModelId(ENV.CHAT_MODEL || '');
      if (
        normalizedChat &&
        !this.isOpenRouterFreeModel(normalizedChat) &&
        !AiService.RETIRED_OPENROUTER_MODELS.has(normalizedChat.toLowerCase())
      ) {
        return normalizedChat;
      }
      return 'google/gemini-3-flash-preview';
    }
    return (configured.includes('/') ? configured.split('/').pop() : configured) || 'gemini-2.5-flash';
  }

  private isOpenRouterFreeModel(model: string): boolean {
    const lower = (model || '').toLowerCase();
    return lower === 'openrouter/free' || lower.endsWith(':free');
  }

  private isQuotaOrCreditError(err: any): boolean {
    const status = err?.status ?? err?.code;
    const msg = String(err?.message || '').toLowerCase();
    return (
      status === 402 ||
      (status === 403 && (msg.includes('limit exceeded') || msg.includes('credit') || msg.includes('spend'))) ||
      msg.includes('key limit exceeded') ||
      msg.includes('insufficient credits')
    );
  }

  /**
   * Daftar kandidat model OpenRouter berurutan (model utama, CHAT_MODEL non-free jika ada,
   * cadangan berbayar, lalu cadangan gratis :free)
   */
  private getOpenRouterCandidateModels(primaryModel: string, isVision: boolean): string[] {
    const normalizedChat = this.normalizeOpenRouterModelId(ENV.CHAT_MODEL || '');
    const extraServerModel =
      normalizedChat && !this.isOpenRouterFreeModel(normalizedChat) ? [normalizedChat] : [];
    const fallbacks = isVision
      ? [
          ...extraServerModel,
          'google/gemini-3-flash-preview',
          'google/gemini-3.8-flash',
          'google/gemini-2.5-flash-lite',
          'openai/gpt-4.1-mini',
          'openai/gpt-4o-mini',
          'openrouter/free',
          'nvidia/nemotron-3.5-super-vl:free',
          'google/gemma-4-31b-it:free',
          'particle-ai/particle-1:free',
        ]
      : [
          ...extraServerModel,
          'google/gemini-3-flash-preview',
          'google/gemini-2.5-flash-lite',
          'openai/gpt-4.1-mini',
          'openai/gpt-4o-mini',
          'openrouter/free',
        ];
    return [this.normalizeOpenRouterModelId(primaryModel), ...fallbacks].filter(
      (m, i, arr) =>
        Boolean(m) &&
        !AiService.RETIRED_OPENROUTER_MODELS.has(m.toLowerCase()) &&
        arr.indexOf(m) === i
    );
  }

  private shouldPreferGeminiNative(): boolean {
    const provider = (ENV.PDF_EXTRACTION_PROVIDER || '').toLowerCase();
    return Boolean(this.genAiClient) && (provider === 'gemini' || !this.openAiClient);
  }

  /**
   * Membangun fallback terstruktur dari nama file bila seluruh upaya AI & teks gagal,
   * sekaligus menandai extractionFailed = true agar petugas mendapat peringatan di layar review.
   */
  private buildFilenameFallbackExtraction(originalFileName?: string, errorReason?: string): ExtractedSuratData {
    const cleanFileName = (originalFileName || 'dokumen.pdf').trim();
    const baseName = cleanFileName.replace(/\.[a-zA-Z0-9]+$/, '').trim();
    const lower = baseName.toLowerCase();

    let kategoriSurat: ExtractedSuratData['kategoriSurat'] = 'UND';
    let sesiAcara = 'Sambutan dan Arahan';
    if (/video\s+ucapan|ucapan\s+video/i.test(lower)) {
      kategoriSurat = 'TAP';
    } else if (/wawancara|peliputan/i.test(lower)) {
      kategoriSurat = 'WR';
    } else if (/audiensi|silaturahmi|tatap\s+muka/i.test(lower)) {
      kategoriSurat = 'AU';
    } else if (/pernikahan|resepsi|akad\s+nikah/i.test(lower)) {
      kategoriSurat = 'UNR';
    } else if (/laporan\s+(?:kegiatan|pelaksanaan|pertanggungjawaban)/i.test(lower)) {
      kategoriSurat = 'LP';
    } else if (/sambutan|keynote|arahan|narasumber|pembicara|membuka/i.test(lower)) {
      kategoriSurat = 'PH';
      if (/keynote/i.test(lower)) sesiAcara = 'Keynote Speech';
      else if (/narasumber|pembicara/i.test(lower)) sesiAcara = 'Narasumber';
      else if (/arahan/i.test(lower)) sesiAcara = 'Arahan';
      else sesiAcara = 'Sambutan';
    }

    const detectedInst = detectInstitutionFromText(baseName);
    const penyelenggara = detectedInst?.fullName || 'Instansi Terkait';
    const shortInst = detectedInst?.shortName || 'Instansi Terkait';

    // Ambil bagian judul setelah kode nomor/instansi jika dipisahkan " - "
    const dashSplit = baseName.split(/\s+-\s+/);
    const candidateTopic = dashSplit.length >= 2 ? dashSplit.slice(1).join(' - ').trim() : baseName;
    const cleanedAcara = candidateTopic.length >= 5 ? cleanNamaAcara(candidateTopic, penyelenggara) : 'Kegiatan';

    const draftData: ExtractedSuratData = {
      kategoriSurat,
      alasanKategori: 'Fallback berbasis nama berkas karena pembacaan dokumen scan oleh AI gagal.',
      tanggalSurat: this.getTodayFormatted(),
      nomorSurat: `REF-${baseName}`,
      subject: `Surat Masuk (${cleanFileName})`,
      asalSurat: `Pimpinan - ${shortInst}`,
      event: cleanedAcara,
      perihal: '',
      picPengirim: '-',
      picName: '-',
      picPhoneNumber: '-',
      penyelenggara,
      namaAcara: cleanedAcara,
      sesiAcara,
      extractionFailed: true,
      extractionErrorReason: errorReason,
    };

    if (cleanedAcara !== 'Kegiatan' || penyelenggara !== 'Instansi Terkait') {
      draftData.perihal = formatPerihalByTemplate(draftData);
      draftData.subject = generateSubjectSummary(draftData.perihal, draftData);
      draftData.event = draftData.perihal;
    } else {
      draftData.perihal = 'Surat dari Instansi Terkait terkait Kegiatan';
      draftData.event = draftData.perihal;
    }

    return draftData;
  }

  /**
   * Ekstraksi metadata surat dari dokumen (mendukung PDF digital maupun PDF hasil scan fisik/kamera)
   */
  public async extractSuratData(
    pdfText: string,
    originalFileName?: string,
    pdfFilePath?: string
  ): Promise<ExtractedSuratData> {
    // 1. Cek apakah dokumen PDF merupakan PDF hasil scan (tanpa layer teks atau teks sangat sedikit/rusak)
    const isScanned = pdfFilePath ? await pdfService.isScannedPdf(pdfFilePath, pdfText) : false;
    if (pdfFilePath && isScanned) {
      console.log(
        `[AiService] Dokumen PDF '${originalFileName || path.basename(pdfFilePath)}' terdeteksi sebagai PDF hasil scan (tanpa teks digital). Mengalihkan ke Multimodal Vision AI...`
      );
      const totalPages = await pdfService.getPdfPageCount(pdfFilePath);
      const selectedPages =
        totalPages > 4
          ? [1, 2, Math.max(3, totalPages - 1), totalPages]
          : undefined;
      const renderedPages = await pdfService.renderPdfPagesToImages(pdfFilePath, 4, 1.5, selectedPages);

      if (renderedPages.length > 0) {
        try {
          const visionResult = await this.extractSuratFromImages(renderedPages, originalFileName, pdfText);
          return visionResult;
        } catch (visionErr) {
          console.warn('[AiService] Vision AI pada PDF scan gagal, mencoba fallback parser:', visionErr);
        } finally {
          pdfService.cleanupRenderedPages(renderedPages);
        }
      }

      return this.buildFilenameFallbackExtraction(originalFileName, 'Halaman PDF scan gagal dirender');
    }

    return this.extractDocumentMetadata(pdfText, originalFileName);
  }

  public async extractDocumentMetadata(pdfText: string, originalFileName?: string): Promise<ExtractedSuratData> {
    const preferGemini = this.shouldPreferGeminiNative();

    // 1. Ekstraksi cerdas menggunakan AI
    if ((this.genAiClient || this.openAiClient) && pdfText.trim().length > 20) {
      const prompt = `Anda adalah asisten AI Protokol Kementerian Ketenagakerjaan (Kemnaker) yang ahli dan sangat teliti dalam menganalisis dokumen surat dinas masuk.

TUGAS UTAMA:
Pahami isi dokumen surat resmi di bawah ini secara cermat dari bagian KOP SURAT teratas, nomor registrasi, tanggal terbit, perihal, isi acara, hingga pejabat penandatangan dan kontak narahubung di alinea penutup.

1. Tentukan KATEGORI SURAT (kategoriSurat) secara akurat dari salah satu kode berikut:
   - "UND" : Undangan Menghadiri acara/rapat/seminar/konferensi/FGD/diskusi/lokakarya/dies natalis/peringatan umum (BUKAN pernikahan, BUKAN meminta pimpinan memberi sambutan/speech khusus).
   - "PH"  : Permohonan Hadir yang meminta Menteri / Pimpinan Kemnaker untuk MEMBERIKAN SAMBUTAN, KEYNOTE SPEECH, ARAHAN, MEMBUKA ACARA, atau menjadi NARASUMBER / PEMBICARA.
   - "UNR" : Undangan Pernikahan (akad nikah, resepsi pernikahan, walimah, ngunduh mantu).
   - "AU"  : Permohonan Audiensi / Silaturahmi resmi / Tatap muka / Kunjungan kehormatan dari instansi, organisasi, atau serikat pekerja.
   - "WR"  : Permohonan Wawancara / Peliputan khusus dari media / pers / jurnalis.
   - "TAP" : Permohonan pembuatan atau rekaman Video Ucapan (selamat ulang tahun, harlah, milad, perayaan hari jadi).
   - "LP"  : Dokumen Laporan (laporan kegiatan, laporan pelaksanaan, pertanggungjawaban).

2. Aturan ekstraksi kolom secara presisi dan bebas halusinasi:
   - "kategoriSurat": "UND" | "PH" | "UNR" | "WR" | "AU" | "TAP" | "LP"
   - "alasanKategori": "penjelasan singkat mengapa dokumen masuk kategori ini"
   - "nomorSurat": "nomor registrasi surat dinas resmi di kepala surat (CONTOH: 'HM.4.6/189/D.IV.M.EKON/09/2026' atau 'UND-307/SES.M.EKON/XI/2026'). BERSIHKAN kotoran OCR seperti tanda petik, coretan paraf tanda tangan, atau spasi acak di sekitar garis miring. DILARANG KERAS mengambil nomor jalan/alamat kantor (seperti 'No. 2-4' atau 'Kav. 51')!"
   - "tanggalSurat": "tanggal surat diterbitkan/ditandatangani yang tertulis di kepala surat atau di atas tanda tangan pejabat dalam bahasa Indonesia (CONTOH: '1 November 2026' atau '15 September 2026'). BUKAN tanggal pelaksanaan acara!"
   - "namaPengirim": "nama lengkap pejabat pengirim yang menandatangani surat di bagian paling bawah surat beserta gelarnya jika ada (CONTOH: 'Susiwijono Moegiarso' atau 'Dr. Ir. Rudy Salahuddin, MEM' atau 'Budi Santoso, S.E.'). BUKAN instansi! JIKA ADA BEBERAPA ORANG PENANDATANGAN, PILIH SALAH SATU NAMA SAJA (utamakan penandatangan pertama/jabatan tertinggi). JANGAN menggabungkan beberapa nama!"
   - "jabatanPengirim": "jabatan resmi pejabat yang menandatangani surat di bagian bawah yang SESUAI DENGAN namaPengirim yang dipilih (CONTOH: 'Sekretaris Kementerian Koordinator' atau 'Deputi Bidang Koordinasi Ekonomi Digital' atau 'Direktur Utama'). BUKAN instansi!"
   - "asalSurat": "gabungan nama pejabat pengirim yang bertanda tangan di paling bawah, jabatannya, dan asal instansi dengan format 'Nama Pengirim - Jabatan Singkatan Instansi' (pemisah strip HANYA di antara nama pengirim dan jabatan instansi, TIDAK ADA strip antara jabatan dan instansi, serta jika nama instansi memiliki singkatan gunakan singkatannya saja, CONTOH: 'Susiwijono Moegiarso - Sesmenko Perekonomian' atau 'Dr. Ir. Rudy Salahuddin, MEM - Deputi Bidang Koordinasi Ekonomi Digital Kemenko Perekonomian' atau 'Budi Santoso, S.E. - Direktur Utama PT Telkom'). Jika penandatangan hanya berupa stempel/barcode tanpa nama orang, isi 'Pimpinan - Singkatan Instansi' (misal: 'Pimpinan - Kemenko Perekonomian'). DILARANG MENGISI '-' JIKA INSTANSI DAPAT DIKETAHUI!"
   - "penyelenggara": "nama lembaga/instansi/organisasi pengirim atau penyelenggara acara dari KOP SURAT teratas atau stempel resmi (CONTOH: 'Kementerian Koordinator Bidang Perekonomian' atau 'PT Telekomunikasi Indonesia Tbk' atau 'Institut Pertanian Bogor'). Jika KOP SURAT tidak terbaca jelas, simpulkan dari kode instansi pada nomor surat (misal: 'SES.M.EKON' adalah Kementerian Koordinator Bidang Perekonomian). JANGAN MENGISI '-'!"
   - "namaAcara": "SANGAT PENTING: Ambil nama acara dan topik HANYA dari halaman pertama pada baris 'Hal :' atau 'Perihal :'. DILARANG KERAS mengambil teks dari judul lampiran atau tabel lampiran (seperti 'LAMPIRAN SURAT UNDANGAN', 'Tabel Status Perkembangan...', 'Daftar Undangan', 'Susunan Acara / Rundown') sebagai nama acara atau perihal! Tuliskan nama murni acara/kegiatan saja (CONTOH: 'Rapat Kerja Nasional (Rakornas) VII' atau 'Rapat Koordinasi Status Perkembangan Proses Aksesi OECD'). HAPUS kata pengantar seperti 'Permohonan Sambutan pada Pembukaan' atau 'Undangan Menghadiri'!"
   - "temaAcara": "tema spesifik acara jika ada tertulis (misal: 'Transformasi Tenaga Kerja Menuju Indonesia Emas 2045', atau '-' jika tidak ada tema)"
   - "sesiAcara": "khusus kategori PH, peran/sesi yang dimohonkan kepada Menteri / Pimpinan Kemnaker (CONTOH: 'Sambutan', 'Keynote Speech', 'Sambutan dan Arahan', 'Membuka Acara', 'Narasumber'). HANYA sebutkan jenis perannya saja tanpa mengulang nama acara/penyelenggara!"
   - "mempelai1": "KHUSUS UNR: nama mempelai 1 BESERTA nama orang tua lengkapnya di dalam tanda kurung (misal: 'Anisa Rahmawati, S.E. (Putri Bapak Ahmad dan Ibu Siti)', atau '-')."
   - "mempelai2": "KHUSUS UNR: nama mempelai 2 BESERTA nama orang tua lengkapnya di dalam tanda kurung (misal: 'Dimas Pratama, S.T. (Putra Bapak Bambang dan Ibu Sri)', atau '-')."
   - "pokokBahasan": "jika WR/AU, pokok bahasan audiensi atau wawancara (atau '-')"
   - "rangkaUcapan": "jika TAP, rangka pembuatan video ucapan (misal: 'Hari Ulang Tahun ke-75 PT Aneka Tambang Tbk', atau '-')"
   - "picName": "nama lengkap orang PIC / Narahubung / Contact Person jika tertera di alinea penutup surat (CONTOH: 'Sdr. Ahmad Fauzi' atau 'Budi Santoso'). BUKAN nomor telepon! Jika tidak ada, isi '-'"
   - "picPhoneNumber": "nomor HP / telepon / WhatsApp dari PIC (CONTOH: '081234567890' atau '+6281234567890'). HANYA digit nomor kontak! Jika tidak ada, isi '-'"
   - "picPengirim": "gabungan nama PIC dan nomor telepon (CONTOH: 'Ahmad Fauzi (081234567890)'). Jika tidak ada, isi '-'"
   - "dateEvent": "hari/tanggal pelaksanaan acara/kegiatan yang disebutkan di dalam isi surat (CONTOH: 'Senin, 20 Oktober 2026' atau '20 Oktober 2026' atau '25 - 27 November 2026'). BUKAN tanggal surat dibuat! Jika surat tidak memuat tanggal acara, isi '-'. KHUSUS kategori AU (Audiensi): jika surat hanya memohon kesediaan waktu/jadwal pimpinan tanpa mencantumkan tanggal pelaksanaan audiensi secara eksplisit, WAJIB isi '-' (JANGAN mengambil tanggal surat atau tanggal referensi lain)!"
   - "timeEvent": "jam/waktu mulai dan/atau selesai pelaksanaan acara/kegiatan yang tercantum di dalam surat (CONTOH: '09.00 WIB' atau '08.30 - 12.00 WIB' atau '13.00 WIB s.d. selesai' atau '10.00 WITA'). Jika surat tidak memuat jam acara, isi '-'"
   - "placeEvent": "lokasi/tempat diselenggarakannya acara/kegiatan yang tercantum di dalam isi surat (CONTOH: 'Hotel Bidakara Jakarta' atau 'Ruang Rapat Ali Sadikin Lantai 2' atau 'Aplikasi Zoom Meeting / Daring'). SANGAT PENTING: JANGAN PERNAH mengisi placeEvent dengan teks perihal atau nama acara! HANYA lokasi fisik/daring acara! Jika tidak ada, WAJIB ISI '-'"

KEMBALIKAN OUTPUT HANYA DALAM FORMAT JSON VALID TANPA MARKDOWN (\`\`\`json) DAN TANPA PENJELASAN LAIN:

TEKS SURAT:
${pdfText.slice(0, 6000)}
`;

      const tryGeminiText = async (): Promise<ExtractedSuratData | null> => {
        if (!this.genAiClient) return null;
        const gModel = this.resolvePdfExtractionModel(false);
        try {
          const res = await this.genAiClient.models.generateContent({ model: gModel, contents: prompt });
          return this.parseAiExtractionResponse(res.text || '', originalFileName, pdfText);
        } catch (err: any) {
          console.warn(`[AiService] Ekstraksi teks Gemini (${gModel}) gagal:`, err?.message || err);
          return null;
        }
      };

      const tryOpenRouterText = async (): Promise<ExtractedSuratData | null> => {
        if (!this.openAiClient) return null;
        const candidates = this.getOpenRouterCandidateModels(this.resolvePdfExtractionModel(true), false);
        for (const candidate of candidates) {
          try {
            const res = await this.openAiClient.chat.completions.create({
              model: candidate,
              messages: [{ role: 'user', content: prompt }],
              temperature: 0.1,
              max_tokens: 2500,
            });
            let rawText = res.choices?.[0]?.message?.content || '';
            if (!rawText && (res.choices?.[0]?.message as any)?.reasoning) {
              rawText = (res.choices?.[0]?.message as any).reasoning;
            }
            const parsed = this.parseAiExtractionResponse(rawText, originalFileName, pdfText);
            if (parsed) return parsed;
          } catch (modelErr: any) {
            console.warn(`[AiService] Percobaan ekstraksi AI model ${candidate} gagal:`, modelErr?.message || modelErr);
          }
        }
        return null;
      };

      const aiResult = preferGemini
        ? (await tryGeminiText()) || (await tryOpenRouterText())
        : (await tryOpenRouterText()) || (await tryGeminiText());

      if (aiResult) return aiResult;
    }

    // 2. Fallback Rule-Based Parser (Jika AI Key kosong atau seluruh model teks gagal)
    return this.fallbackRuleBasedExtraction(pdfText, originalFileName);
  }

  /**
   * Menjalankan ekstraksi Vision AI terhadap sekumpulan payload gambar dengan fallback model & provider
   */
  private async tryExtractImagesWithModels(
    imagePayloads: Array<{ mimeType: string; base64: string }>,
    prompt: string,
    originalFileName?: string,
    docText?: string
  ): Promise<{ result: ExtractedSuratData | null; lastError?: string }> {
    let lastError = '';
    const preferGemini = this.shouldPreferGeminiNative();

    const tryGeminiVision = async (): Promise<ExtractedSuratData | null> => {
      if (!this.genAiClient) return null;
      const gModel = this.resolvePdfExtractionModel(false);
      try {
        const parts: any[] = [{ text: prompt }];
        for (const item of imagePayloads) {
          parts.push({ inlineData: { mimeType: item.mimeType, data: item.base64 } });
        }
        const res = await this.genAiClient.models.generateContent({
          model: gModel,
          contents: [{ role: 'user', parts }],
        });
        const parsed = this.parseAiExtractionResponse(res.text || '', originalFileName, docText);
        if (!parsed) lastError = `Output Vision Gemini (${gModel}) bukan JSON valid`;
        return parsed;
      } catch (err: any) {
        lastError = err?.message || String(err);
        console.warn(`[AiService] Ekstraksi Vision AI Gemini (${gModel}, ${imagePayloads.length} hal) gagal:`, lastError);
        return null;
      }
    };

    const tryOpenRouterVision = async (): Promise<ExtractedSuratData | null> => {
      if (!this.openAiClient) return null;
      const candidates = this.getOpenRouterCandidateModels(this.resolvePdfExtractionModel(true), true);
      const content: any[] = [{ type: 'text', text: prompt }];
      for (const item of imagePayloads) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:${item.mimeType};base64,${item.base64}` },
        });
      }

      let skipPaidModels = false;
      for (const candidate of candidates) {
        if (skipPaidModels && !this.isOpenRouterFreeModel(candidate)) {
          continue;
        }
        try {
          const res = await this.openAiClient.chat.completions.create({
            model: candidate,
            messages: [{ role: 'user', content }],
            temperature: 0.1,
            max_tokens: 2500,
          });
          let rawText = res.choices?.[0]?.message?.content || '';
          if (!rawText && (res.choices?.[0]?.message as any)?.reasoning) {
            rawText = (res.choices?.[0]?.message as any).reasoning;
          }
          const parsed = this.parseAiExtractionResponse(rawText, originalFileName, docText);
          if (parsed) return parsed;
          lastError = `Output Vision (${candidate}) bukan JSON valid`;
        } catch (err: any) {
          lastError = err?.message || String(err);
          console.warn(
            `[AiService] Ekstraksi Vision AI gambar (${candidate}, ${imagePayloads.length} hal) gagal:`,
            lastError
          );
          if (this.isQuotaOrCreditError(err)) {
            skipPaidModels = true;
          }
        }
      }
      return null;
    };

    const result = preferGemini
      ? (await tryGeminiVision()) || (await tryOpenRouterVision())
      : (await tryOpenRouterVision()) || (await tryGeminiVision());

    return { result, lastError };
  }

  /**
   * Ekstraksi metadata dan isi surat dinas langsung dari berkas gambar atau kumpulan halaman scan (Multimodal Vision AI)
   * Mendukung dokumen satu halaman maupun multi-halaman (misal: halaman surat dinas & lembar lampiran rundown acara)
   */
  public async extractSuratFromImages(
    imagePaths: string[],
    originalFileName?: string,
    docText?: string
  ): Promise<ExtractedSuratData> {
    const validPaths = imagePaths.filter((p) => fs.existsSync(p));
    let lastError = 'AI belum dikonfigurasi';

    if ((this.genAiClient || this.openAiClient) && validPaths.length > 0) {
      const imagePayloads: Array<{ mimeType: string; base64: string }> = [];
      for (const imgPath of validPaths) {
        const buffer = fs.readFileSync(imgPath);
        const ext = path.extname(imgPath).toLowerCase();
        const mimeType = imageService.detectImageMimeType(buffer, ext) || 'image/jpeg';
        imagePayloads.push({
          mimeType,
          base64: buffer.toString('base64'),
        });
      }

      const prompt = `Anda adalah asisten AI Protokol Kementerian Ketenagakerjaan (Kemnaker) yang ahli dan sangat teliti dalam menganalisis berkas dokumen surat dinas resmi (baik dokumen hasil scan scanner/kamera HP, foto fisik surat, maupun berkas gambar dokumen dinas).

TUGAS UTAMA:
Bacalah seluruh isi dokumen surat dinas terlampir secara teliti dan menyeluruh dari gambar halaman yang disediakan (dari KOP SURAT teratas, nomor registrasi, tanggal terbit, perihal, isi acara, hingga pejabat penandatangan dan kontak narahubung di alinea penutup). Jika terdapat lebih dari satu halaman terlampir, rangkum dan gabungkan informasinya secara lengkap.

1. Tentukan KATEGORI SURAT (kategoriSurat) secara akurat dari salah satu kode berikut:
   - "UND" : Undangan Menghadiri acara/rapat/seminar/konferensi/FGD/diskusi/lokakarya/dies natalis/peringatan umum (BUKAN pernikahan, BUKAN meminta pimpinan memberi sambutan/speech khusus).
   - "PH"  : Permohonan Hadir yang meminta Menteri / Pimpinan Kemnaker untuk MEMBERIKAN SAMBUTAN, KEYNOTE SPEECH, ARAHAN, MEMBUKA ACARA, atau menjadi NARASUMBER / PEMBICARA.
   - "UNR" : Undangan Pernikahan (akad nikah, resepsi pernikahan, walimah, ngunduh mantu).
   - "AU"  : Permohonan Audiensi / Silaturahmi resmi / Tatap muka / Kunjungan kehormatan dari instansi, organisasi, atau serikat pekerja.
   - "WR"  : Permohonan Wawancara / Peliputan khusus dari media / pers / jurnalis.
   - "TAP" : Permohonan pembuatan atau rekaman Video Ucapan (selamat ulang tahun, harlah, milad, perayaan hari jadi).
   - "LP"  : Dokumen Laporan (laporan kegiatan, laporan pelaksanaan, pertanggungjawaban).

2. Aturan ekstraksi entitas secara presisi sesuai gambar:
   - "kategoriSurat": "UND" | "PH" | "UNR" | "WR" | "AU" | "TAP" | "LP"
   - "alasanKategori": "penjelasan singkat mengapa dokumen masuk kategori ini berdasarkan gambar"
   - "nomorSurat": "nomor registrasi surat dinas resmi di kepala surat (CONTOH: 'HM.4.6/189/D.IV.M.EKON/09/2026' atau 'UND-307/SES.M.EKON/XI/2026'). BERSIHKAN kotoran OCR seperti tanda petik, coretan paraf tanda tangan, atau spasi acak di sekitar garis miring. DILARANG KERAS mengambil nomor jalan/alamat kantor!"
   - "tanggalSurat": "tanggal surat diterbitkan/ditandatangani yang tertulis di kepala surat atau di atas tanda tangan dalam bahasa Indonesia (CONTOH: '1 November 2026' atau '15 September 2026'). BUKAN tanggal pelaksanaan acara!"
   - "namaPengirim": "nama lengkap pejabat pengirim yang menandatangani surat di bagian paling bawah surat beserta gelar lengkapnya (CONTOH: 'Susiwijono Moegiarso' atau 'Dr. Ir. Rudy Salahuddin, MEM' atau 'Budi Santoso, S.E.'). BUKAN instansi! JIKA ADA BEBERAPA ORANG PENANDATANGAN, PILIH SALAH SATU NAMA SAJA (utamakan penandatangan pertama/jabatan tertinggi). JANGAN menggabungkan beberapa nama!"
   - "jabatanPengirim": "jabatan resmi pejabat yang menandatangani surat di bagian paling bawah surat yang SESUAI DENGAN namaPengirim yang dipilih (CONTOH: 'Sekretaris Kementerian Koordinator' atau 'Deputi Bidang Koordinasi Ekonomi Digital' atau 'Direktur Utama'). BUKAN instansi!"
   - "asalSurat": "gabungan nama pejabat pengirim yang bertanda tangan di paling bawah, jabatannya, dan asal instansi dengan format 'Nama Pengirim - Jabatan Singkatan Instansi' (pemisah strip HANYA di antara nama pengirim dan jabatan instansi, TIDAK ADA strip antara jabatan dan instansi, serta jika nama instansi memiliki singkatan gunakan singkatannya saja, CONTOH: 'Susiwijono Moegiarso - Sesmenko Perekonomian' atau 'Dr. Ir. Rudy Salahuddin, MEM - Deputi Bidang Koordinasi Ekonomi Digital Kemenko Perekonomian' atau 'Budi Santoso, S.E. - Direktur Utama PT Telkom'). Jika penandatangan hanya berupa stempel/barcode tanpa nama orang, isi 'Pimpinan - Singkatan Instansi' (misal: 'Pimpinan - Kemenko Perekonomian'). DILARANG MENGISI '-' JIKA INSTANSI DAPAT DIKETAHUI!"
   - "penyelenggara": "nama lembaga/instansi/organisasi pengirim atau penyelenggara acara dari KOP SURAT teratas atau stempel resmi pada gambar (CONTOH: 'Kementerian Koordinator Bidang Perekonomian' atau 'PT Telekomunikasi Indonesia Tbk' atau 'Institut Pertanian Bogor'). Jika KOP SURAT tidak terbaca jelas, simpulkan dari kode instansi pada nomor surat (misal: 'SES.M.EKON' adalah Kementerian Koordinator Bidang Perekonomian). JANGAN MENGISI '-'!"
   - "namaAcara": "SANGAT PENTING: Ambil nama acara dan topik HANYA dari halaman pertama pada baris 'Hal :' atau 'Perihal :'. DILARANG KERAS mengambil teks dari judul lampiran atau tabel lampiran (seperti 'LAMPIRAN SURAT UNDANGAN', 'Tabel Status Perkembangan...', 'Daftar Undangan', 'Susunan Acara / Rundown') sebagai nama acara atau perihal! Tuliskan nama murni acara/kegiatan saja (CONTOH: 'Rapat Kerja Nasional (Rakornas) VII' atau 'Rapat Koordinasi Status Perkembangan Proses Aksesi OECD'). HAPUS kata pengantar seperti 'Permohonan Sambutan pada Pembukaan' atau 'Undangan Menghadiri'!"
   - "temaAcara": "tema spesifik acara jika ada tertulis di gambar (misal: 'Transformasi Tenaga Kerja Menuju Indonesia Emas 2045', atau '-' jika tidak ada tema)"
   - "sesiAcara": "khusus kategori PH, peran/sesi yang dimohonkan kepada Menteri / Pimpinan Kemnaker (CONTOH: 'Sambutan', 'Keynote Speech', 'Sambutan dan Arahan', 'Membuka Acara', 'Narasumber'). HANYA sebutkan jenis perannya saja tanpa mengulang nama acara/instansi!"
   - "mempelai1": "KHUSUS UNR: nama mempelai 1 BESERTA nama orang tua lengkapnya di dalam tanda kurung (misal: 'Anisa Rahmawati, S.E. (Putri Bapak Ahmad dan Ibu Siti)', atau '-')."
   - "mempelai2": "KHUSUS UNR: nama mempelai 2 BESERTA nama orang tua lengkapnya di dalam tanda kurung (misal: 'Dimas Pratama, S.T. (Putra Bapak Bambang dan Ibu Sri)', atau '-')."
   - "pokokBahasan": "jika WR/AU, pokok bahasan audiensi atau wawancara (atau '-')"
   - "rangkaUcapan": "jika TAP, rangka pembuatan video ucapan (misal: 'Hari Ulang Tahun ke-75 PT Aneka Tambang Tbk', atau '-')"
   - "picName": "nama lengkap orang PIC / Narahubung / Contact Person jika tertera di alinea penutup surat (CONTOH: 'Sdr. Ahmad Fauzi' atau 'Budi Santoso'). BUKAN nomor telepon! Jika tidak ada, isi '-'"
   - "picPhoneNumber": "nomor HP / telepon / WhatsApp dari PIC yang tertera di gambar (CONTOH: '081234567890' atau '+6281234567890'). HANYA digit nomor kontak! Jika tidak ada, isi '-'"
   - "picPengirim": "gabungan nama PIC dan nomor telepon (CONTOH: 'Ahmad Fauzi (081234567890)'). Jika tidak ada, isi '-'"
   - "dateEvent": "hari/tanggal pelaksanaan acara/kegiatan yang disebutkan di dalam isi surat pada gambar (CONTOH: 'Senin, 20 Oktober 2026' atau '20 Oktober 2026' atau '25 - 27 November 2026'). BUKAN tanggal pembuatan surat! Jika surat tidak memuat tanggal acara, isi '-'. KHUSUS kategori AU (Audiensi): jika surat hanya memohon kesediaan waktu/jadwal pimpinan tanpa mencantumkan tanggal pelaksanaan audiensi secara eksplisit, WAJIB isi '-' (JANGAN mengambil tanggal surat atau tanggal referensi lain)!"
   - "timeEvent": "jam/waktu mulai dan/atau selesai pelaksanaan acara/kegiatan yang tercantum di dalam gambar surat (CONTOH: '09.00 WIB' atau '08.30 - 12.00 WIB' atau '13.00 WIB s.d. selesai' atau '10.00 WITA'). Jika surat tidak memuat jam acara, isi '-'"
   - "placeEvent": "lokasi/tempat diselenggarakannya acara/kegiatan yang tercantum di dalam gambar surat (CONTOH: 'Hotel Bidakara Jakarta' atau 'Ruang Rapat Ali Sadikin Lantai 2' atau 'Aplikasi Zoom Meeting / Daring'). SANGAT PENTING: JANGAN PERNAH mengisi placeEvent dengan teks perihal atau nama acara! HANYA nama tempat/lokasi fisik/daring acara! Jika tidak ada, WAJIB ISI '-'"

KEMBALIKAN OUTPUT HANYA DALAM FORMAT JSON VALID TANPA MARKDOWN (\`\`\`json) DAN TANPA PENJELASAN LAIN:
`;

      const firstAttempt = await this.tryExtractImagesWithModels(imagePayloads, prompt, originalFileName, docText);
      if (firstAttempt.result) {
        return firstAttempt.result;
      }
      lastError = firstAttempt.lastError || 'Gagal memanggil Vision AI';

      // Retry khusus Halaman 1 saja jika pengiriman multi-halaman gagal / timeout
      if (imagePayloads.length > 1) {
        console.warn(
          `[AiService] Ekstraksi ${imagePayloads.length} halaman gagal (${lastError}). Mencoba ulang khusus Halaman 1 saja...`
        );
        const pageOneAttempt = await this.tryExtractImagesWithModels(
          [imagePayloads[0]],
          prompt,
          originalFileName,
          docText
        );
        if (pageOneAttempt.result) {
          return pageOneAttempt.result;
        }
        if (pageOneAttempt.lastError) {
          lastError = pageOneAttempt.lastError;
        }
      }
    } else if (validPaths.length === 0) {
      lastError = 'Halaman PDF gagal dirender ke gambar';
    }

    const cleanFileName = originalFileName || (validPaths[0] ? path.basename(validPaths[0]) : 'dokumen.pdf');
    return this.buildFilenameFallbackExtraction(cleanFileName, lastError.slice(0, 120));
  }

  /**
   * Ekstraksi metadata dan isi surat dinas langsung dari satu berkas gambar (Multimodal Vision AI)
   */
  public async extractSuratFromImage(imagePath: string, originalFileName?: string): Promise<ExtractedSuratData> {
    return this.extractSuratFromImages([imagePath], originalFileName);
  }

  /**
   * Helper parsing terpusat untuk output JSON dari model AI (baik teks PDF maupun Vision Gambar)
   */
  private parseAiExtractionResponse(rawText: string, _originalFileName?: string, docText?: string): ExtractedSuratData | null {
    if (!rawText || !rawText.trim()) return null;

    try {
      const clean = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      const cleanJson = clean.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);

      if (!jsonMatch) return null;

      const parsed = JSON.parse(jsonMatch[0]);

      const kategori: 'UND' | 'PH' | 'UNR' | 'WR' | 'AU' | 'TAP' | 'LP' =
        parsed.kategoriSurat && ['UND', 'PH', 'UNR', 'WR', 'AU', 'TAP', 'LP'].includes(parsed.kategoriSurat)
          ? parsed.kategoriSurat
          : 'UND';

      // 1. Bersihkan dan standarisasi nomor surat & tanggal surat
      const cleanNomor = cleanNomorSurat(parsed.nomorSurat, docText);
      const cleanTanggal = cleanTanggalSurat(parsed.tanggalSurat, docText);

      // 2. Deteksi instansi penyelenggara (utamakan AI, jika kosong deteksi dari KOP atau nomor surat)
      let extractedPenyelenggara = (parsed.penyelenggara || '').trim();
      if (!extractedPenyelenggara || extractedPenyelenggara === '-' || extractedPenyelenggara === 'Instansi Terkait') {
        const detected = detectInstitutionFromText(docText || '', cleanNomor);
        if (detected) {
          extractedPenyelenggara = detected.fullName;
        }
      }

      // 3. Bersihkan nama acara dan peran sesi acara (cegah mengambil judul lampiran/tabel)
      let rawAcara = (parsed.namaAcara || parsed.event || '-').trim();
      if (/lampiran\s*(?:surat)?\s*(?:undangan)?|tabel\s+status/i.test(rawAcara) && docText) {
        const halMatch = docText.match(/(?:(?:Hal|Perihal)\s*[:.]\s*)([^\n\r]+)/i);
        if (halMatch && halMatch[1]) {
          const candidate = halMatch[1].trim();
          if (!/lampiran|tabel\s+status/i.test(candidate) && candidate.length > 5) {
            rawAcara = candidate;
          }
        }
      }
      const cleanAcara = cleanNamaAcara(rawAcara, extractedPenyelenggara);
      const cleanSesi = cleanSesiAcara(parsed.sesiAcara, cleanAcara);

      // 4. Format asalSurat: WAJIB "Nama Pengirim - Jabatan Singkatan Instansi"
      let finalAsalSurat = (parsed.asalSurat || '').trim();
      const namaPengirim = (parsed.namaPengirim || '').trim();
      const jabatanPengirim = (parsed.jabatanPengirim || '').trim();
      const instansiPenyelenggara = extractedPenyelenggara && extractedPenyelenggara !== '-' ? extractedPenyelenggara : '';

      if (namaPengirim && jabatanPengirim && !finalAsalSurat.includes(' - ')) {
        const jabInst = combineJabatanInstansi(jabatanPengirim, instansiPenyelenggara);
        finalAsalSurat = jabInst ? `${namaPengirim} - ${jabInst}` : namaPengirim;
      } else if (!finalAsalSurat || finalAsalSurat === '-') {
        if (namaPengirim && jabatanPengirim) {
          const jabInst = combineJabatanInstansi(jabatanPengirim, instansiPenyelenggara);
          finalAsalSurat = jabInst ? `${namaPengirim} - ${jabInst}` : namaPengirim;
        } else if (namaPengirim) {
          const shortInst = shortenInstitutionName(instansiPenyelenggara);
          finalAsalSurat = shortInst
            ? `${namaPengirim} - Pengirim ${shortInst}`
            : `${namaPengirim} - Pengirim`;
        } else {
          const shortInst = shortenInstitutionName(instansiPenyelenggara);
          finalAsalSurat = shortInst ? `Pimpinan - ${shortInst}` : '-';
        }
      }
      finalAsalSurat = formatAsalSurat(finalAsalSurat, jabatanPengirim, instansiPenyelenggara);

      // Fallback: Jika finalAsalSurat masih '-' padahal ada instansi penyelenggara
      if ((!finalAsalSurat || finalAsalSurat === '-') && instansiPenyelenggara) {
        const shortInst = shortenInstitutionName(instansiPenyelenggara);
        finalAsalSurat = `Pimpinan - ${shortInst || instansiPenyelenggara}`;
      }

      // 5. Ekstraksi PIC dan Narahubung
      const rawPicName = (parsed.picName || '').trim();
      const rawPicPhone = (parsed.picPhoneNumber || '').trim();
      const rawPicPengirim = (parsed.picPengirim || '').trim();

      let finalPicName = rawPicName && rawPicName !== '-' ? rawPicName : '-';
      let finalPicPhone = rawPicPhone && rawPicPhone !== '-' ? rawPicPhone : '-';

      // Jika salah satu belum terisi, coba pisahkan dari picPengirim atau saling melengkapi
      if ((finalPicName === '-' || finalPicPhone === '-') && rawPicPengirim && rawPicPengirim !== '-') {
        const splitted = splitPicNameAndPhone(rawPicPengirim);
        if (finalPicName === '-' && splitted.name !== '-') finalPicName = splitted.name;
        if (finalPicPhone === '-' && splitted.phone !== '-') finalPicPhone = splitted.phone;
      } else if (finalPicName !== '-' && finalPicPhone === '-') {
        const splitted = splitPicNameAndPhone(finalPicName);
        if (splitted.phone !== '-') {
          finalPicPhone = splitted.phone;
          finalPicName = splitted.name;
        }
      }

      // Jika masih kosong, coba scan docText langsung
      if ((finalPicName === '-' || finalPicPhone === '-') && docText) {
        const scannedPic = extractPicFromText(docText);
        if (finalPicPhone === '-' && scannedPic.picPhone !== '-') finalPicPhone = scannedPic.picPhone;
        if (finalPicName === '-' && scannedPic.picName !== '-') finalPicName = scannedPic.picName;
      }

      // Normalisasi nomor telepon PIC
      if (finalPicPhone !== '-') {
        finalPicPhone = finalPicPhone.replace(/[^\d+]/g, '').trim();
        if (finalPicPhone.startsWith('+62')) {
          finalPicPhone = '0' + finalPicPhone.slice(3);
        } else if (finalPicPhone.startsWith('62')) {
          finalPicPhone = '0' + finalPicPhone.slice(2);
        }
      }

      finalPicName = finalPicName.slice(0, 100);
      finalPicPhone = finalPicPhone.slice(0, 50);

      const finalPicCombined = finalPicName !== '-' && finalPicPhone !== '-'
        ? `${finalPicName} (${finalPicPhone})`
        : (finalPicName !== '-' ? finalPicName : finalPicPhone);

      const rawDateEvent = (parsed.dateEvent || '').trim();
      let cleanDateEvent = (rawDateEvent && rawDateEvent !== '-' && !/^(?:tidak\s+ada|belum\s+ada|null|undefined|-)$/i.test(rawDateEvent))
        ? rawDateEvent.replace(/^[\*•\-\s]+/, '').slice(0, 100)
        : undefined;

      const rawTimeEvent = (parsed.timeEvent || '').trim();
      let cleanTimeEvent = (rawTimeEvent && rawTimeEvent !== '-' && !/^(?:tidak\s+ada|belum\s+ada|null|undefined|-)$/i.test(rawTimeEvent))
        ? rawTimeEvent.replace(/^[\*•\-\s]+/, '').slice(0, 100)
        : undefined;

      const rawPlaceEvent = (parsed.placeEvent || '').trim();
      const sanitizedPlace = sanitizePlaceEvent(rawPlaceEvent, parsed.perihal, parsed.subject, cleanAcara);
      let cleanPlaceEvent = sanitizedPlace ? sanitizedPlace.slice(0, 220) : undefined;

      // 1. Jika cleanTimeEvent belum ada tetapi cleanDateEvent memuat pola jam (misal: "20 Oktober 2026, Pukul 09.00 WIB")
      if (!cleanTimeEvent && cleanDateEvent) {
        const timeInDateMatch = cleanDateEvent.match(/(?:pukul|jam)?\s*(\d{1,2}[:.]\d{2}(?:\s*(?:-|s\.?d\.?|sampai|\/)\s*(?:\d{1,2}[:.]\d{2}|selesai))?\s*(?:WIB|WITA|WIT)?)/i);
        if (timeInDateMatch && timeInDateMatch[1]) {
          cleanTimeEvent = timeInDateMatch[1].trim();
          cleanDateEvent = cleanDateEvent.replace(/[,;]?\s*(?:pukul|jam)?\s*\d{1,2}[:.]\d{2}(?:\s*(?:-|s\.?d\.?|sampai|\/)\s*(?:\d{1,2}[:.]\d{2}|selesai))?\s*(?:WIB|WITA|WIT)?/i, '').trim();
        }
      }

      // 2. Fallback: Jika model AI tidak mengisi timeEvent, ekstrak langsung dari teks asli dokumen surat
      if (!cleanTimeEvent && docText) {
        const extractedTimeFromDoc = extractWaktuAcaraFromText(docText);
        if (extractedTimeFromDoc) {
          cleanTimeEvent = extractedTimeFromDoc;
        }
      }

      const extracted: ExtractedSuratData = {
        kategoriSurat: kategori,
        alasanKategori: parsed.alasanKategori || '',
        tanggalSurat: cleanTanggal,
        nomorSurat: cleanNomor,
        subject: cleanAcara || parsed.subject || 'Surat Masuk',
        asalSurat: finalAsalSurat.slice(0, 220),
        event: cleanAcara,
        dateEvent: cleanDateEvent,
        timeEvent: cleanTimeEvent,
        placeEvent: cleanPlaceEvent,
        picPengirim: finalPicCombined.slice(0, 100),
        picName: finalPicName,
        picPhoneNumber: finalPicPhone,
        namaAcara: cleanAcara,
        temaAcara: parsed.temaAcara && parsed.temaAcara !== '-' ? parsed.temaAcara : undefined,
        penyelenggara: extractedPenyelenggara && extractedPenyelenggara !== '-' ? extractedPenyelenggara : 'Instansi Terkait',
        sesiAcara: cleanSesi,
        mempelai1: parsed.mempelai1 && parsed.mempelai1 !== '-' ? parsed.mempelai1 : undefined,
        mempelai2: parsed.mempelai2 && parsed.mempelai2 !== '-' ? parsed.mempelai2 : undefined,
        pokokBahasan: parsed.pokokBahasan && parsed.pokokBahasan !== '-' ? parsed.pokokBahasan : undefined,
        rangkaUcapan: parsed.rangkaUcapan && parsed.rangkaUcapan !== '-' ? parsed.rangkaUcapan : undefined,
        perihal: '', // Akan diformat di bawah
      };

      // Format perihal secara ketat mengikuti formula template resmi berdasarkan kategori
      extracted.perihal = formatPerihalByTemplate(extracted);
      // Kolom subject merupakan ringkasan dari isi perihal yang telah digenerate (maks 200 karakter)
      extracted.subject = generateSubjectSummary(extracted.perihal, extracted);
      // Samakan isi dari acara seperti yang ada di perihal, templatenya sama
      extracted.event = extracted.perihal;

      return extracted;
    } catch (parseErr) {
      console.warn('[AiService] Gagal mem-parse JSON hasil respons AI:', parseErr);
      return null;
    }
  }

  /**
   * Rekomendasi perihal standar birokrasi berdasarkan konteks surat
   */
  public async generatePerihalRecommendation(context: {
    subject: string;
    asalSurat: string;
    event?: string;
    fullText?: string;
  }): Promise<string> {
    return formatPerihalByTemplate({
      kategoriSurat: 'UND',
      namaAcara: context.event || context.subject,
      penyelenggara: context.asalSurat,
      asalSurat: context.asalSurat,
      subject: context.subject,
    });
  }

  /**
   * Ekstraksi berbasis aturan regex/heuristik jika AI offline
   */
  private fallbackRuleBasedExtraction(text: string, fileName?: string): ExtractedSuratData {
    const lower = text.toLowerCase();

    // 1. Deteksi Kategori berbasis kata kunci
    let kategoriSurat: 'UND' | 'PH' | 'UNR' | 'WR' | 'AU' | 'TAP' | 'LP' = 'UND';
    let sesiAcara: string | undefined;

    if (/pernikahan|akad nikah|resepsi pernikahan|walimatul/i.test(lower)) {
      kategoriSurat = 'UNR';
    } else if (/video ucapan|ucapan video|rekaman ucapan/i.test(lower)) {
      kategoriSurat = 'TAP';
    } else if (/wawancara|peliputan media|liputan pers/i.test(lower)) {
      kategoriSurat = 'WR';
    } else if (/audiensi|silaturahmi|kunjungan kehormatan|tatap muka/i.test(lower)) {
      kategoriSurat = 'AU';
    } else if (/keynote speech|memberikan arahan|sambutan|narasumber|pembicara|membuka acara/i.test(lower)) {
      kategoriSurat = 'PH';
      if (/keynote speech/i.test(lower)) {
        sesiAcara = 'Keynote Speech';
      } else if (/narasumber|pembicara/i.test(lower)) {
        sesiAcara = 'Narasumber';
      } else if (/arahan/i.test(lower)) {
        sesiAcara = 'Arahan';
      } else {
        sesiAcara = 'Sambutan dan Arahan';
      }
    } else if (/laporan kegiatan|laporan pertanggungjawaban|laporan hasil/i.test(lower)) {
      kategoriSurat = 'LP';
    } else {
      kategoriSurat = 'UND';
    }

    // 2. Cari nomor surat (hindari nomor jalan / alamat seperti Jl. ... No. 2-4)
    const lines = text.split('\n');
    let nomorSurat = '-';
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^(?:jalan|jl\.|kav\.|gedung|lantai)/i.test(trimmed)) continue;
      const m = trimmed.match(/(?:nomor|no)\s*[:.]\s*([A-Za-z0-9\/\.\-_ ]+)/i);
      if (m && m[1]) {
        const candidate = m[1].trim();
        // Nomor surat resmi biasanya memiliki slash atau minimal 4 karakter dan bukan hanya rentang digit alamat (seperti 2-4)
        if (candidate.includes('/') || (candidate.length >= 4 && !/^\d+\s*-\s*\d+$/.test(candidate))) {
          nomorSurat = candidate;
          break;
        }
      }
    }
    if (nomorSurat === '-' && fileName) {
      nomorSurat = `REF-${fileName.replace('.pdf', '')}`;
    }
    nomorSurat = cleanNomorSurat(nomorSurat, text);

    // 3. Cari tanggal surat
    const tanggalMatch = text.match(
      /(\d{1,2}\s+(?:Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember|Jan|Feb|Mar|Apr|Mei|Jun|Jul|Ags|Sep|Okt|Nov|Des)\s+\d{4})/i
    );
    const tanggalSurat = cleanTanggalSurat(tanggalMatch ? tanggalMatch[1].trim() : undefined, text);

    // 4. Cari hal/perihal
    const halMatch = text.match(/(?:Hal|Perihal|HAL|PERIHAL)\s*[:.]\s*([^\n]+)/i);
    const subject = halMatch ? halMatch[1].trim() : 'Surat Dinas / Undangan Acara';

    // 5. Cari instansi pengirim pada kop surat untuk penyelenggara
    const detectedInst = detectInstitutionFromText(text, nomorSurat);
    let penyelenggara = detectedInst ? detectedInst.fullName : 'Instansi Terkait';
    if (penyelenggara === 'Instansi Terkait') {
      const instansiMatch = text.match(
        /(?:Kementerian|Direktorat|Dinas|Badan|PT|CV|Dewan|Pengurus|Sekretariat)\s+[A-Za-z0-9\s,.-]+/i
      );
      if (instansiMatch) {
        penyelenggara = instansiMatch[0].trim().split('\n')[0].slice(0, 60);
      }
    }

    // 6. Cari nama pengirim & jabatan yang bertanda tangan di paling bawah surat (Asal Surat: Nama - Jabatan)
    let namaPengirim = '';
    let jabatanPengirim = '';

    const allLines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    let endIdx = allLines.length;
    for (let i = 0; i < allLines.length; i++) {
      if (/^tembusan\s*[:.]/i.test(allLines[i])) {
        endIdx = i;
        break;
      }
    }

    // Ambil maksimal 25 baris terakhir sebelum tembusan / akhir dokumen
    const signatureLines = allLines.slice(Math.max(0, endIdx - 25), endIdx);

    let nameIdx = -1;
    // Cari baris NIP terlebih dahulu (baris tepat sebelum NIP adalah nama penandatangan)
    for (let i = 0; i < signatureLines.length; i++) {
      const line = signatureLines[i];
      if (/^NIP[\s.:0-9\-]+/i.test(line) && i > 0) {
        const candidateName = signatureLines[i - 1].replace(/[\(\)]/g, '').trim();
        if (candidateName.length >= 3 && !/^(?:ttd|tanda\s+tangan)$/i.test(candidateName)) {
          namaPengirim = candidateName;
          nameIdx = i - 1;
          break;
        }
      }
    }

    // Jika belum ketemu nama dari NIP, cari baris yang mengandung gelar atau nama orang bertanda tangan
    if (!namaPengirim) {
      for (let i = signatureLines.length - 1; i >= 0; i--) {
        const line = signatureLines[i].replace(/[\(\)]/g, '').trim();
        if (/^(?:ttd|tanda\s+tangan|hormat\s+kami|wassalamu|demikian|atas\s+perhatian|catatan|lampiran)/i.test(line)) continue;
        if (/^(?:jalan|jl\.|gedung|telp|fax|email|website|www\.)/i.test(line)) continue;
        if (/^NIP[\s.:0-9\-]+/i.test(line)) continue;

        const hasTitle = /(?:Prof\.|Dr\.|Drs\.|Ir\.|H\.|Hj\.)\s+[A-Z]/i.test(line) ||
          /,\s*(?:S\.[A-Z]+|M\.[A-Z]+|Ph\.D|M\.B\.A|MEM|M\.Si|M\.M|S\.E|S\.H|S\.T|S\.Sos|Sp\.)/i.test(line);
        const isAllCapsName = /^[A-Z\s.,'-]{4,45}$/.test(line) && !/^(?:KEMENTERIAN|DIREKTORAT|DEWAN|SEKRETARIAT|REPUBLIK|INDONESIA|UNIVERSITAS|PEMERINTAH)/i.test(line);

        if (hasTitle || isAllCapsName) {
          namaPengirim = line;
          nameIdx = i;
          break;
        }
      }
    }

    // Cari jabatan penandatangan:
    // Paling akurat adalah baris tepat di sekitar namaPengirim (1-4 baris di atas nama, atau 1-2 baris di bawah)
    const isInstitution = (l: string) =>
      /^(?:kementerian|pemerintah|universitas|institut|politeknik|pt\b|cv\b|yayasan|direktorat\s+jenderal\s+[a-z]+|badan\s+[a-z]+|dinas\s+[a-z]+)/i.test(l);

    const jabatanRegex = /(?:Menteri|Wakil Menteri|Sekretaris Jenderal|Sekjen|Direktur Jenderal|Dirjen|Direktur Utama|Direktur|Kepala Badan|Kepala Dinas|Kepala Biro|Kepala Bagian|Kepala|Ketua Umum|Ketua Panitia|Ketua|Rektor|Dekan|Presiden Direktur|General Manager|Manager|Pimpinan|Deputi|Bupati|Walikota|Gubernur|Koordinator|Kuasa Direksi)/i;

    if (nameIdx !== -1) {
      // 1. Cek baris di ATAS namaPengirim (biasanya ada 'ttd' di antaranya)
      for (let offset = 1; offset <= 4; offset++) {
        const checkIdx = nameIdx - offset;
        if (checkIdx < 0) break;
        const line = signatureLines[checkIdx];
        if (jabatanRegex.test(line) && !isInstitution(line)) {
          let fullJabatan = line.replace(/^(?:a\.n\.|plt\.|pj\.)\s*/i, '').trim();
          // Cek jika baris tepat di bawahnya adalah kelanjutan jabatan (sebelum 'ttd')
          if (checkIdx + 1 < nameIdx) {
            const nextL = signatureLines[checkIdx + 1];
            if (!/^(?:ttd|tanda|hormat|nip)/i.test(nextL) && !jabatanRegex.test(nextL) && nextL.length < 60) {
              fullJabatan += ` ${nextL}`;
            }
          }
          jabatanPengirim = fullJabatan;
          break;
        }
      }

      // 2. Jika tidak ada di atas nama, cek baris di BAWAH namaPengirim (seperti: Budi Santoso \n Direktur Utama)
      if (!jabatanPengirim) {
        for (let offset = 1; offset <= 3; offset++) {
          const checkIdx = nameIdx + offset;
          if (checkIdx >= signatureLines.length) break;
          const line = signatureLines[checkIdx];
          if (jabatanRegex.test(line) && !isInstitution(line)) {
            jabatanPengirim = line.replace(/^(?:a\.n\.|plt\.|pj\.)\s*/i, '').trim();
            break;
          }
        }
      }
    }

    // Jika belum ketemu di sekitar nama, scan dari bawah ke atas pada signatureLines
    if (!jabatanPengirim) {
      for (let i = signatureLines.length - 1; i >= 0; i--) {
        const line = signatureLines[i];
        if (jabatanRegex.test(line) && line !== namaPengirim && !isInstitution(line)) {
          jabatanPengirim = line.replace(/^(?:a\.n\.|plt\.|pj\.)\s*/i, '').trim();
          break;
        }
      }
    }

    // Susun format: "Nama Pengirim - Jabatan Singkatan Instansi"
    let asalSurat = '-';
    const instansiClean = penyelenggara && penyelenggara !== 'Instansi Terkait' ? penyelenggara : '';
    if (namaPengirim && jabatanPengirim) {
      const jabInst = combineJabatanInstansi(jabatanPengirim, instansiClean);
      asalSurat = jabInst ? `${namaPengirim} - ${jabInst}` : namaPengirim;
    } else if (namaPengirim) {
      const shortInst = shortenInstitutionName(instansiClean);
      asalSurat = shortInst
        ? `${namaPengirim} - Pengirim ${shortInst}`
        : `${namaPengirim} - Pengirim`;
    } else if (jabatanPengirim) {
      const jabInst = combineJabatanInstansi(jabatanPengirim, instansiClean);
      asalSurat = jabInst ? `Pengirim - ${jabInst}` : `Pengirim - ${jabatanPengirim}`;
    } else {
      const shortInst = shortenInstitutionName(instansiClean);
      asalSurat = shortInst ? `Pimpinan - ${shortInst}` : 'Pimpinan - Instansi Terkait';
    }
    asalSurat = formatAsalSurat(asalSurat, jabatanPengirim, instansiClean);

    // 7. Cari PIC / kontak (pisahkan nama dan nomor HP)
    const scannedPic = extractPicFromText(text);
    let picPhone = scannedPic.picPhone;
    let picName = scannedPic.picName;

    if (picPhone === '-' && picName === '-') {
      const hpMatch = text.match(/(?:08\d{2}[- ]?\d{4}[- ]?\d{3,4}|\+62\d{2}[- ]?\d{4}[- ]?\d{3,4})/);
      if (hpMatch) {
        picPhone = hpMatch[0].replace(/[^\d+]/g, '').slice(0, 50);
        const idx = text.indexOf(hpMatch[0]);
        const surrounding = text.slice(Math.max(0, idx - 100), Math.min(text.length, idx + 50));
        const nameMatch = surrounding.match(/(?:narahubung|contact\s+person|cp|pic|hubungi|sdr\.?|sdri\.?)\s*[:.-]?\s*([A-Za-z\s.,'-]{3,40})/i);
        if (nameMatch && nameMatch[1]) {
          picName = nameMatch[1].replace(/^(?:sdr|sdri)\.?\s*/i, '').trim().slice(0, 100);
        }
      }
    }

    const picPengirim = picName !== '-' && picPhone !== '-'
      ? `${picName} (${picPhone})`
      : (picPhone !== '-' ? picPhone : (picName !== '-' ? picName : '-'));

    // 8. Cari nama acara
    const eventMatch = text.match(
      /(?:Rapat|Audiensi|Seminar|Sosialisasi|Upacara|Lokakarya|Kunjungan|FGD|Bimtek|Kongres|Konferensi)\s+[A-Za-z0-9\s,.-]+/i
    );
    const rawEvent = eventMatch ? eventMatch[0].trim().split('\n')[0].slice(0, 60) : subject;
    const cleanEventName = cleanNamaAcara(rawEvent, penyelenggara);
    const cleanSesi = cleanSesiAcara(sesiAcara, cleanEventName);

    // 9. Cari tema jika ada
    const temaMatch = text.match(/(?:tema|bertema)\s*[:"']\s*([^"'\n]+)/i);
    const temaAcara = temaMatch ? temaMatch[1].trim() : undefined;

    // 10. Cari tanggal kegiatan/acara di dalam isi surat jika ada
    let dateEvent: string | undefined = undefined;
    const dateEventMatch = text.match(
      /(?:hari\s*(?:\/|\s*dan\s*)?\s*tanggal|pada\s+hari\s*[,/]?\s*tanggal|tanggal\s+pelaksanaan|diselenggarakan\s+pada)\s*[:.-]?\s*([A-Za-z0-9\s,/-]{5,60})/i
    );
    if (dateEventMatch && dateEventMatch[1]) {
      const candidate = dateEventMatch[1].trim().split('\n')[0].replace(/[\(\)]/g, '').trim();
      if (candidate.length >= 5 && candidate !== tanggalSurat) {
        dateEvent = candidate.slice(0, 100);
      }
    }

    // 11. Cari jam/waktu pelaksanaan kegiatan jika ada
    let timeEvent: string | undefined = undefined;
    const extractedTime = extractWaktuAcaraFromText(text);
    if (extractedTime) {
      timeEvent = extractedTime.slice(0, 100);
    }

    // 12. Cari tempat/lokasi pelaksanaan kegiatan jika ada
    let placeEvent: string | undefined = undefined;
    const placeEventMatch = text.match(
      /(?:tempat|lokasi|bertempat\s+di|venue|ruang(?:an)?)\s*[:.-]?\s*([^\n\r,]+(?:,\s*[^\n\r,]+)?)/i
    );
    if (placeEventMatch && placeEventMatch[1]) {
      const candidate = placeEventMatch[1].trim().replace(/^[\*•\-\s]+/, '');
      const sanitized = sanitizePlaceEvent(candidate, cleanEventName, cleanEventName, cleanEventName);
      if (sanitized && sanitized.length >= 3 && !/^(?:pukul|jam|hari|tanggal|-)$/i.test(sanitized)) {
        placeEvent = sanitized.slice(0, 220);
      }
    }

    let fallbackMempelai1: string | undefined = undefined;
    let fallbackMempelai2: string | undefined = undefined;
    if (kategoriSurat === 'UNR') {
      const nikahMatch = text.match(/(?:pernikahan|akad nikah|resepsi)\s+([A-Za-z0-9\s.,'()\-]+?)\s+(?:dengan|&|\bdan\b)\s+([A-Za-z0-9\s.,'()\-]+?)(?:\s+(?:pada|di|hari|tanggal|\n|$))/i);
      if (nikahMatch && nikahMatch[1] && nikahMatch[2]) {
        fallbackMempelai1 = nikahMatch[1].trim();
        fallbackMempelai2 = nikahMatch[2].trim();
      }
    }

    const isLowConfidence = nomorSurat.startsWith('REF-') && !dateEvent && !timeEvent;

    const data: ExtractedSuratData = {
      kategoriSurat,
      tanggalSurat,
      nomorSurat,
      subject: cleanEventName,
      asalSurat,
      event: cleanEventName,
      dateEvent,
      timeEvent,
      placeEvent,
      picPengirim: picPengirim.slice(0, 100),
      picName: picName.slice(0, 100),
      picPhoneNumber: picPhone.slice(0, 50),
      namaAcara: cleanEventName,
      temaAcara,
      penyelenggara,
      sesiAcara: cleanSesi,
      mempelai1: fallbackMempelai1,
      mempelai2: fallbackMempelai2,
      perihal: '',
      ...(isLowConfidence
        ? {
            extractionFailed: true,
            extractionErrorReason: 'AI tidak tersedia atau teks dokumen tidak terbaca',
          }
        : {}),
    };

    // Format perihal berdasarkan template resmi
    data.perihal = formatPerihalByTemplate(data);
    // Kolom subject merupakan ringkasan dari isi perihal (maks 200 karakter)
    data.subject = generateSubjectSummary(data.perihal, data);
    // Samakan isi dari acara seperti yang ada di perihal, templatenya sama
    data.event = data.perihal;
    return data;
  }

  private getTodayFormatted(): string {
    return getTodayWibFormatted();
  }

  /**
   * Ekstraksi tanggal lembar disposisi menggunakan regex pattern dari teks HALAMAN 1 dokumen disposisi fisik.
   * Memprioritaskan kolom "Tanggal :" di baris Nomor Agenda, bukan "Nomor / Tanggal :" (tanggal surat) maupun tanggal acara.
   */
  public extractTanggalDisposisiFromText(docText: string, referenceYear?: number): string | null {
    if (!docText || typeof docText !== 'string') return null;

    const clean = docText.replace(/\r/g, '');
    const dateCapture = '([0-9]{1,2}\\s+[a-zA-Z]+\\s+[0-9]{4}|[0-9]{1,2}[-/.][0-9]{1,2}(?:[-/.][0-9]{2,4})?)';

    // 1. Pola berlabel khusus untuk Tanggal Disposisi (hindari "Nomor / Tanggal" maupun "Tanggal Surat")
    const explicitPatterns = [
      new RegExp(`Nomor\\s+Agenda[^\\n]{0,120}?(?:Tgl\\.?|Tanggal)\\s*[:.]?\\s*${dateCapture}`, 'i'),
      new RegExp(`(?:tgl\\.?|tanggal)\\s*(?:pemberian\\s+)?disposisi\\s*[:.]?\\s*${dateCapture}`, 'i'),
      new RegExp(`(?:tgl\\.?|tanggal)\\s*(?:penerimaan|diterima)\\s*[:.]?\\s*${dateCapture}`, 'i'),
      new RegExp(`(?:^|\\n)\\s*(?:tgl\\.?|tanggal)\\s*[:.]\\s*${dateCapture}`, 'i'),
    ];

    for (const pattern of explicitPatterns) {
      const m = clean.match(pattern);
      if (m && m[1]) {
        const parsed = parseIndonesianDateToDate(m[1].trim(), referenceYear);
        if (parsed && isValidDate(parsed)) {
          return formatTanggalIndo(parsed, false);
        }
      }
    }

    return null;
  }

  /**
   * Ekstraksi metadata dan isi Lembar Disposisi dari berkas PDF (baik PDF digital maupun scan fisik).
   * Pada lembar disposisi, centangan checklist, tanda tangan, dan paraf adalah elemen visual fisik,
   * sehingga Multimodal Vision AI SELALU diprioritaskan pada HALAMAN 1 berkas PDF dalam format lossless PNG resolusi tinggi.
   */
  public async extractDisposisiFromPdf(
    pdfFilePath: string,
    originalFileName?: string,
    scope: ProtocolScope = 'MENAKER'
  ): Promise<ExtractedDisposisiData> {
    // Ambil HANYA teks halaman 1 agar tanggal/konten surat masuk di halaman 2+ tidak mencemari lembar disposisi
    const page1Text = await pdfService.extractFirstPageText(pdfFilePath);

    try {
      console.log(
        `[AiService ${scope}] Memproses ekstraksi lembar disposisi '${originalFileName || path.basename(pdfFilePath)}' dengan Vision AI (Page 1 High-Res PNG)...`
      );
      const renderedPages = await pdfService.renderPdfPagesToImages(pdfFilePath, 1, 3.0, [1], {
        format: 'png',
        maxWidthPx: 2200,
      });
      if (renderedPages.length > 0) {
        try {
          const visionResult = await this.extractDisposisiFromImages(renderedPages, originalFileName, page1Text, scope);
          if (
            (visionResult.nomorAgenda && visionResult.nomorAgenda !== '-') ||
            (visionResult.perihal && visionResult.perihal !== '-')
          ) {
            return visionResult;
          }
        } finally {
          pdfService.cleanupRenderedPages(renderedPages);
        }
      }
    } catch (visionErr) {
      console.warn(`[AiService ${scope}] Upaya ekstraksi Vision AI gagal, beralih ke analisis teks:`, visionErr);
    }

    // Fallback ekstraksi berbasis teks digital halaman 1 jika Vision AI gagal
    if (page1Text && page1Text.trim().length > 30) {
      return this.extractDisposisiFromText(page1Text, originalFileName, scope);
    }

    return this.parseDisposisiResponse('', originalFileName, page1Text || '', scope);
  }

  /**
   * Ekstraksi Lembar Disposisi dari teks digital
   */
  public async extractDisposisiFromText(
    text: string,
    originalFileName?: string,
    scope: ProtocolScope = 'MENAKER'
  ): Promise<ExtractedDisposisiData> {
    const preferGemini = this.shouldPreferGeminiNative();
    const defaultPemberi = scope === 'WAMEN' ? 'Wakil Menteri Ketenagakerjaan RI' : 'Menteri Ketenagakerjaan RI';
    const sampleAgenda = scope === 'WAMEN' ? '308/WM/PH/IX/2026' : '308/M/PH/IX/2026';

    const prompt = `Anda adalah asisten AI Protokol Kementerian Ketenagakerjaan (Kemnaker) yang bertugas mengekstrak formulir LEMBAR DISPOSISI resmi Kemnaker (${scope === 'WAMEN' ? 'Wakil Menteri Ketenagakerjaan' : 'Menteri Ketenagakerjaan'}).

Teks dokumen Lembar Disposisi:
"""
${text.slice(0, 10000)}
"""

PANDUAN EKSTRAKSI FORMULIR LEMBAR DISPOSISI KEMNAKER:
1. "isDisposisi": boolean (true jika dokumen adalah formulir lembar disposisi).
2. "sifat": sifat dokumen jika dicentang ("Rahasia", "Penting/Segera", "Biasa", "Tembusan").
3. "nomorAgenda": nomor agenda disposisi pada kolom "Nomor Agenda" (misal: "${sampleAgenda}"). JANGAN mengambil nomor surat pengirim!
4. "tanggalDisposisi": selalu isi "${this.getTodayFormatted()}" (tanggal hari ini saat disposisi diinput; jangan mengambil tanggal yang tertulis di lembar disposisi).
5. "nomorSurat": nomor surat dinas pengirim pada baris "Nomor / Tanggal :" (misal: "Panasonic.2026").
6. "tanggalSurat": tanggal surat dinas pengirim di sebelah kanan nomor surat (misal: "3 September 2026").
7. "asalSurat": nama / instansi pengirim surat pada baris "Asal surat :" (misal: "Mohammad Arif Rachmat Gobel - Direktur Panasonic Gobel Indonesia").
8. "perihal": isi perihal surat secara lengkap.
9. Rincian kegiatan jika tertera:
   - "tanggalAcara": misal "Kamis, 8 Oktober 2026"
   - "waktuAcara": misal "08:30 WIB - selesai"
   - "tempatAcara": misal "Auditorium Universitas Darma Persada (UNSADA), Jakarta Timur"
10. "pemberiDisposisi": pejabat pemberi disposisi (default: "${defaultPemberi}").
11. "namaPemberiDisposisi": nama pimpinan jika tertera (misal: "${scope === 'WAMEN' ? 'Immanuel Ebenezer' : 'Yassierli'}").
12. "diteruskanKepada": array string nama-nama pejabat yang dituju/dicentang. HANYA masukkan yang benar-benar dipilih/dicentang. Kembalikan [] jika tidak ada yang dicentang.
13. "arahanDisposisi": array string instruksi tindakan pada lajur disposisi (misal: ["Agendakan / Acarakan"]). Kembalikan [] jika lajur disposisi tidak dicentang sama sekali.
14. "catatan": catatan teks tertulis instruksi khusus pimpinan (misal: "Dipamitkan", "Di pamitkan", dsb). Kembalikan "-" jika tidak ada catatan teks khusus.

KEMBALIKAN OUTPUT HANYA DALAM FORMAT JSON VALID TANPA MARKDOWN (\`\`\`json) DAN TANPA PENJELASAN LAIN:
`;

    const tryOpenRouterText = async (): Promise<ExtractedDisposisiData | null> => {
      if (!this.openAiClient) return null;
      const candidates = this.getOpenRouterCandidateModels(this.resolvePdfExtractionModel(true), false);
      let skipPaidModels = false;
      for (const candidate of candidates) {
        if (skipPaidModels && !this.isOpenRouterFreeModel(candidate)) {
          continue;
        }
        try {
          const res = await this.openAiClient.chat.completions.create({
            model: candidate,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.1,
            max_tokens: 1500,
          });
          let rawText = res.choices?.[0]?.message?.content || '';
          if (!rawText && (res.choices?.[0]?.message as any)?.reasoning) {
            rawText = (res.choices?.[0]?.message as any).reasoning;
          }
          if (rawText.trim()) {
            const parsed = this.parseDisposisiResponse(rawText, originalFileName, text, scope);
            if (parsed.nomorAgenda || (parsed.perihal && parsed.perihal !== '-')) {
              return parsed;
            }
          }
        } catch (err: any) {
          console.warn(`[AiService ${scope}] Ekstraksi disposisi teks (${candidate}) gagal:`, err?.message || err);
          if (this.isQuotaOrCreditError(err)) {
            skipPaidModels = true;
          }
        }
      }
      return null;
    };

    const tryGeminiText = async (): Promise<ExtractedDisposisiData | null> => {
      if (!this.genAiClient) return null;
      const gModel = this.resolvePdfExtractionModel(false);
      try {
        const res = await this.genAiClient.models.generateContent({
          model: gModel,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
        });
        const rawText = res.text || '';
        if (rawText.trim()) {
          const parsed = this.parseDisposisiResponse(rawText, originalFileName, text, scope);
          if (parsed.nomorAgenda || (parsed.perihal && parsed.perihal !== '-')) {
            return parsed;
          }
        }
      } catch (err: any) {
        console.warn(`[AiService ${scope}] Ekstraksi disposisi teks Gemini (${gModel}) gagal:`, err?.message || err);
      }
      return null;
    };

    const result = preferGemini
      ? (await tryGeminiText()) || (await tryOpenRouterText())
      : (await tryOpenRouterText()) || (await tryGeminiText());

    return result || this.parseDisposisiResponse('', originalFileName, text, scope);
  }

  /**
   * Menjalankan Vision AI untuk lembar disposisi dengan fallback berjenjang antar model & provider
   */
  private async tryExtractDisposisiVisionWithFallback(
    prompt: string,
    imagePayloads: Array<{ mimeType: string; base64: string }>,
    scope: ProtocolScope,
    originalFileName?: string,
    fallbackDocText?: string,
    maxTokens: number = 1500
  ): Promise<ExtractedDisposisiData | null> {
    const preferGemini = this.shouldPreferGeminiNative();

    const tryOpenRouterVision = async (): Promise<ExtractedDisposisiData | null> => {
      if (!this.openAiClient) return null;
      const candidates = this.getOpenRouterCandidateModels(this.resolvePdfExtractionModel(true), true);
      const content: any[] = [{ type: 'text', text: prompt }];
      for (const item of imagePayloads) {
        content.push({
          type: 'image_url',
          image_url: {
            url: `data:${item.mimeType};base64,${item.base64}`,
          },
        });
      }

      let skipPaidModels = false;
      for (const candidate of candidates) {
        if (skipPaidModels && !this.isOpenRouterFreeModel(candidate)) {
          continue;
        }
        try {
          const res = await this.openAiClient.chat.completions.create({
            model: candidate,
            messages: [{ role: 'user', content }],
            temperature: 0.05,
            max_tokens: maxTokens,
          });
          let rawText = res.choices?.[0]?.message?.content || '';
          if (!rawText && (res.choices?.[0]?.message as any)?.reasoning) {
            rawText = (res.choices?.[0]?.message as any).reasoning;
          }
          if (!rawText.trim()) {
            console.warn(`[AiService ${scope}] Ekstraksi Vision AI disposisi (${candidate}) mengembalikan respons kosong.`);
            continue;
          }
          const parsed = this.parseDisposisiResponse(rawText, originalFileName, fallbackDocText, scope);
          if (parsed.nomorAgenda || (parsed.perihal && parsed.perihal !== '-') || (parsed.nomorSurat && parsed.nomorSurat !== '-')) {
            console.log(`[AiService ${scope}] Ekstraksi Vision AI disposisi berhasil menggunakan model: ${candidate}`);
            return parsed;
          }
          console.warn(`[AiService ${scope}] Output Vision AI disposisi (${candidate}) tidak memuat nomor agenda/perihal, mencoba model cadangan...`);
        } catch (err: any) {
          console.warn(
            `[AiService ${scope}] Ekstraksi Vision AI disposisi (${candidate}, ${imagePayloads.length} gambar) gagal:`,
            err?.message || err
          );
          if (this.isQuotaOrCreditError(err)) {
            skipPaidModels = true;
          }
        }
      }
      return null;
    };

    const tryGeminiVision = async (): Promise<ExtractedDisposisiData | null> => {
      if (!this.genAiClient) return null;
      const gModel = this.resolvePdfExtractionModel(false);
      try {
        const parts: any[] = [{ text: prompt }];
        for (const item of imagePayloads) {
          parts.push({
            inlineData: {
              mimeType: item.mimeType,
              data: item.base64,
            },
          });
        }
        const res = await this.genAiClient.models.generateContent({
          model: gModel,
          contents: [{ role: 'user', parts }],
        });
        const rawText = res.text || '';
        if (rawText.trim()) {
          const parsed = this.parseDisposisiResponse(rawText, originalFileName, fallbackDocText, scope);
          if (parsed.nomorAgenda || (parsed.perihal && parsed.perihal !== '-') || (parsed.nomorSurat && parsed.nomorSurat !== '-')) {
            console.log(`[AiService ${scope}] Ekstraksi Vision AI disposisi berhasil menggunakan Gemini native (${gModel})`);
            return parsed;
          }
        }
      } catch (err: any) {
        console.warn(`[AiService ${scope}] Ekstraksi Vision AI disposisi Gemini (${gModel}) gagal:`, err?.message || err);
      }
      return null;
    };

    return preferGemini
      ? (await tryGeminiVision()) || (await tryOpenRouterVision())
      : (await tryOpenRouterVision()) || (await tryGeminiVision());
  }

  private async buildImagePayload(imgPath: string): Promise<{ mimeType: string; base64: string }> {
    const buffer = fs.readFileSync(imgPath);
    const ext = path.extname(imgPath).toLowerCase();
    const mimeType = imageService.detectImageMimeType(buffer, ext) || 'image/png';

    // Anthropic Claude (termasuk via OpenRouter) memiliki batas ketat 5 MB per gambar (base64 ~3,75 MB raw).
    // Jika file gambar melebihi 3,2 MB raw, konversi ke JPEG berkualitas tinggi agar tetap tajam dan tidak ditolak.
    if (buffer.length > 3_200_000) {
      const compressed = await imageService.compressImageBufferToJpeg(imgPath, 2000, 88);
      if (compressed && compressed.length < buffer.length) {
        return {
          mimeType: 'image/jpeg',
          base64: compressed.toString('base64'),
        };
      }
    }

    return {
      mimeType,
      base64: buffer.toString('base64'),
    };
  }

  public async extractDisposisiFromImages(
    imagePaths: string[],
    originalFileName?: string,
    fallbackDocText?: string,
    scope: ProtocolScope = 'MENAKER'
  ): Promise<ExtractedDisposisiData> {
    const validPaths = imagePaths.filter((p) => fs.existsSync(p));
    const tempCropsToCleanup: string[] = [];

    if ((this.genAiClient || this.openAiClient) && validPaths.length > 0) {
      try {
        // Pre-processing ink-purification (hapus sisa pensil pudar) + split 5 crop zoom PNG lossless
        const cropResult = await imageService.prepareDispositionVisionCrops(validPaths[0]);
        tempCropsToCleanup.push(...cropResult.tempFilesToCleanup);
        const visionPaths = cropResult.cropPaths.length > 0 ? cropResult.cropPaths : validPaths;
        const imagePayloads = await Promise.all(visionPaths.map((p) => this.buildImagePayload(p)));
        const isCropped5 = cropResult.cropPaths.length === 5;
        const isCropped4 = cropResult.cropPaths.length === 4;

        const defaultPemberi = scope === 'WAMEN' ? 'Wakil Menteri Ketenagakerjaan RI' : 'Menteri Ketenagakerjaan RI';
        const sampleAgenda = scope === 'WAMEN' ? '308/WM/PH/IX/2026' : '308/M/PH/IX/2026';
        const scopeTitle = scope === 'WAMEN' ? 'Wakil Menteri Ketenagakerjaan' : 'Menteri Ketenagakerjaan';
        const targetLeaderWord = scope === 'WAMEN' ? 'Wakil Menteri' : 'Menteri';

        const singleImageGuide = `DOKUMEN TERLAMPIR:
- 1 gambar halaman penuh formulir LEMBAR DISPOSISI resmi Kemnaker (${scopeTitle}).`;

        const imageGuide = isCropped5
          ? `DOKUMEN TERLAMPIR (5 potongan zoom resolusi tinggi dari HALAMAN 1 Lembar Disposisi ${scopeTitle}, sudah dibersihkan dari bayangan/noda abu-abu tipis):
- Gambar 1: Bagian HEADER (4 kotak Sifat paling atas, Nomor Agenda, kolom "Tanggal :" di kanan atas, Nomor/Tanggal Surat, Asal Surat, dan Perihal).
- Gambar 2: Bagian DITERUSKAN KEPADA - KOLOM KIRI SAJA (daftar kotak centang pejabat kiri).
- Gambar 3: Bagian DITERUSKAN KEPADA - KOLOM KANAN SAJA (daftar kotak centang pejabat kanan).
- Gambar 4: Bagian LAJUR DISPOSISI KIRI SAJA (16 kotak centang instruksi dari atas ke bawah).
- Gambar 5: Bagian KANAN BAWAH (Catatan tulisan tangan, Jabatan & Tanda Tangan Pimpinan, dan Paraf tanggal di bagian bawah).`
          : isCropped4
            ? `DOKUMEN TERLAMPIR (4 potongan zoom resolusi tinggi dari HALAMAN 1 Lembar Disposisi ${scopeTitle}):
- Gambar 1: HEADER & Sifat & Tanggal.
- Gambar 2: DITERUSKAN KEPADA Kolom Kiri.
- Gambar 3: DITERUSKAN KEPADA Kolom Kanan.
- Gambar 4: LAJUR DISPOSISI, Catatan & Tanda Tangan.`
            : singleImageGuide;

        const buildPrompt = (guide: string) => `Anda adalah asisten AI Protokol Kementerian Ketenagakerjaan Republik Indonesia (Kemnaker) yang sangat presisi dalam membaca formulir LEMBAR DISPOSISI resmi Kemnaker (${scopeTitle}).

${guide}

PANDUAN EKSTRAKSI KETAT:
1. SIFAT DOKUMEN (Lihat 4 kotak paling atas pada Gambar 1):
   Pilihan: "Rahasia", "Penting/Segera", "Biasa", "Tembusan".
   - ATURAN KETAT: KEEMPAT KOTAK SIFAT SERING KALI KOSONG SEMUA! Hanya pilih jika di dalam salah satu kotak tersebut ada tanda centang/silang TINTA PULPEN yang nyata. Jika keempat kotak kosong, WAJIB isi "sifat": "-"! JANGAN PERNAH menebak "Penting/Segera"!
2. TABEL IDENTITAS SURAT (Lihat Gambar 1):
   - "nomorAgenda": nomor pada kolom "Nomor Agenda" (misal: "${sampleAgenda}"). JANGAN mengambil nomor surat pengirim!
   - "tanggalDisposisi": selalu isi "${this.getTodayFormatted()}" (tanggal hari ini saat disposisi diupload; sistem menggunakan tanggal upload hari ini, bukan tanggal yang tertulis di lembar disposisi).
   - "nomorSurat": nomor surat dinas pengirim pada baris "Nomor / Tanggal :".
   - "tanggalSurat": tanggal surat dinas pengirim di sisi kanan baris "Nomor / Tanggal :".
   - "asalSurat": pengirim surat pada baris "Asal surat :".
   - "perihal": isi lengkap pada kolom "Perihal :".
   - Jika di bawah perihal tertera rincian acara, ekstrak "tanggalAcara", "waktuAcara", "tempatAcara". Jika tidak ada, isi "-".
3. DITERUSKAN KEPADA (Periksa TELITI Gambar 2 & Gambar 3):
   Daftar opsi kolom kiri:
   - Wakil Menteri Ketenagakerjaan (jika tercantum pada formulir)
   - Sekretaris Jenderal
   - Dirjen Pembinaan Pelatihan Vokasi dan Produktivitas
   - Dirjen Pembinaan Penempatan Tenaga Kerja dan Perluasan Kesempatan Kerja
   - Dirjen Pembinaan Hubungan Industrial dan Jaminan Sosial Tenaga Kerja
   - Dirjen Pembinaan Pengawasan Ketenagakerjaan dan K3
   - Inspektur Jenderal
   - Kepala Badan Perencanaan dan Pengembangan Ketenagakerjaan
   - Staf Ahli Bidang Ekonomi Ketenagakerjaan
   Daftar opsi kolom kanan:
   - Staf Ahli Bidang Hubungan Internasional
   - Staf Ahli Bidang Hubungan Antarlembaga
   - Staf Ahli Bidang Sosial, Politik dan Kebijakan Publik
   - Staf Khusus
   - Kepala Pusat Pengembangan SDM Ketenagakerjaan
   - Kepala Pusat Pasar Kerja
   - Kabag TU Pimpinan dan Protokol Kementerian
   - Kasubbag Protokol
4. LAJUR DISPOSISI (Periksa TELITI Gambar 4 sisi kiri):
   Daftar 16 opsi berurutan dari atas ke bawah:
   1. Dipelajari / Dicermati
   2. Ditindaklanjuti
   3. Agar dimonitor
   4. Dikoordinasikan
   5. Segera buat laporan
   6. Siapkan bahan
   7. Bahas dengan saya
   8. Saran / Penjelasan
   9. Siapkan jawaban
   10. Copy buat saya
   11. Dipedomani
   12. Untuk diketahui
   13. File / Simpan / Arsip
   14. Agendakan / Acarakan
   15. Mendampingi ${targetLeaderWord}
   16. Mewakili ${targetLeaderWord}

=== ATURAN SUPER KETAT PENGECEKAN KOTAK CENTANG [ ] ===
1. HANYA PULPEN TEGAS DI TENGAH KOTAK: Kotak dianggap tercentang HANYA jika titik pusat / lekukan tanda centang (✔) atau silang (X) dengan tinta pulpen nyata berada DI DALAM AREA TENGAH kotak tersebut.
2. PENANDA TITIK HIJAU VERIFIKASI PIKSEL (●): Jika pada suatu bagian (Gambar 2, Gambar 3, atau Gambar 4) terlihat penanda titik bulat HIJAU (●) di sebelah kiri kotak [ ], maka sistem piksel telah membuktikan secara matematis bagian tengah kotak tersebut berisi tinta pulpen nyata. Untuk setiap kolom yang sudah memiliki penanda ●, WAJIB prioritaskan HANYA kotak bertanda ● HIJAU dan DILARANG memilih kotak tetangga di atas/bawahnya yang TIDAK memiliki titik hijau ●!
3. ANTI-EKOR MENYILANG KE KOTAK ATAS (WAJIB DIPATUHI!):
   - Goresan panjang ujung kanan-atas tanda centang ✔ dari kotak baris N+1 (bawah) SANGAT SERING melewati sudut bawah/kanan kotak baris N (atas) yang sebenarnya KOSONG!
   - Contoh nyata: centangan ✔ pada "Agendakan / Acarakan" ekornya sering menyentuh sisi bawah kotak "File / Simpan / Arsip"; centangan pada "Ditindaklanjuti" menyentuh "Dipelajari / Dicermati"; centangan pada "Kabag TU Pimpinan" menyentuh "Kepala Pusat Pasar Kerja"; centangan pada "Staf Ahli Sosial, Politik" atau "Staf Khusus" bisa berdekatan dengan "Staf Ahli Hubungan Antarlembaga"; centangan pada "Kepala Badan Perencanaan" menyentuh "Inspektur Jenderal"; centangan pada "Mewakili" ekornya menyentuh "Mendampingi".
   - Periksa BAGIAN TENGAH & KIRI DALAM setiap kotak: jika bagian dalam kotak hanya berisi goresan ekor tipis lurus dari kotak di bawahnya sementara tengah kotaknya kosong, JANGAN masukkan kotak atas tersebut!
3. ANTI BEKAS PENSIL: Jika tampak bercak sangat samar/kabur tanpa tinta pulpen tegas, ABAIKAN.
4. JIKA SEMUA KOTAK LAJUR DISPOSISI KOSONG: WAJIB kembalikan "arahanDisposisi": []. JANGAN mengarang!
5. CATATAN & PEMBERI DISPOSISI (Lihat Gambar 5):
   - "catatan": baca tulisan tangan di area "Catatan" atas dengan cermat (misal: "Kirim bunga.", "Bu Esti wakili", "Jam 14.", "Dipamitkan", "TA Iwan"). Jika kosong atau hanya ada tanda tangan & paraf tanggal di bawah, isi "-".
   - "pemberiDisposisi": "${defaultPemberi}" (atau sesuai jabatan yang tercetak di kolom tanda tangan).
   - "namaPemberiDisposisi": nama pimpinan di bawah tanda tangan (misal: "${scope === 'WAMEN' ? 'Afriansyah Noor' : 'Yassierli'}").

OUTPUT FORMAT: Kembalikan HANYA JSON valid tanpa blok markdown:
{
  "isDisposisi": true,
  "sifat": "-",
  "nomorAgenda": "${sampleAgenda}",
  "tanggalDisposisi": "${this.getTodayFormatted()}",
  "nomorSurat": "B/123/XI/2026",
  "tanggalSurat": "13 November 2026",
  "asalSurat": "Nama Pengirim - Instansi",
  "perihal": "...",
  "tanggalAcara": "-",
  "waktuAcara": "-",
  "tempatAcara": "-",
  "pemberiDisposisi": "${defaultPemberi}",
  "namaPemberiDisposisi": "${scope === 'WAMEN' ? 'Afriansyah Noor' : 'Yassierli'}",
  "diteruskanKepada": [],
  "arahanDisposisi": [],
  "catatan": "-"
}`;

        const visionResult = await this.tryExtractDisposisiVisionWithFallback(
          buildPrompt(imageGuide),
          imagePayloads,
          scope,
          originalFileName,
          fallbackDocText,
          4096
        );
        if (visionResult) {
          return visionResult;
        }

        // Fallback: jika 5 crop multi-gambar gagal dibaca semua model, coba ulang dengan 1 gambar halaman penuh asli
        if (visionPaths.length > 1 && validPaths[0]) {
          console.warn(`[AiService ${scope}] Ekstraksi multi-crop gagal, mencoba fallback 1 gambar halaman penuh...`);
          const fullPayload = [await this.buildImagePayload(validPaths[0])];
          const fullResult = await this.tryExtractDisposisiVisionWithFallback(
            buildPrompt(singleImageGuide),
            fullPayload,
            scope,
            originalFileName,
            fallbackDocText,
            4096
          );
          if (fullResult) {
            return fullResult;
          }
        }
      } catch (err) {
        console.warn(`[AiService ${scope}] Ekstraksi Vision AI disposisi gagal:`, err);
      } finally {
        pdfService.cleanupRenderedPages(tempCropsToCleanup);
      }
    }

    return this.parseDisposisiResponse('', originalFileName, fallbackDocText, scope);
  }

  /**
   * Helper parsing JSON output disposisi
   */
  private parseDisposisiResponse(
    rawText: string,
    _originalFileName?: string,
    sourceDocumentText?: string,
    scope: ProtocolScope = 'MENAKER'
  ): ExtractedDisposisiData {
    let cleanJson = (rawText || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```(?:json)?/gi, '')
      .replace(/```/g, '')
      .trim();
    const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);

    let parsed: any = {};
    if (jsonMatch) {
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch (e) {}
    }

    const diteruskan = Array.isArray(parsed.diteruskanKepada)
      ? parsed.diteruskanKepada.map((s: any) => String(s).trim()).filter(Boolean)
      : (typeof parsed.diteruskanKepada === 'string' && parsed.diteruskanKepada.trim() !== '-'
          ? parsed.diteruskanKepada.split(/[,;\n]+/).map((s: string) => s.trim()).filter(Boolean)
          : []);

    const arahan = Array.isArray(parsed.arahanDisposisi)
      ? parsed.arahanDisposisi.map((s: any) => String(s).trim()).filter(Boolean)
      : (typeof parsed.arahanDisposisi === 'string' && parsed.arahanDisposisi.trim() !== '-'
          ? parsed.arahanDisposisi.split(/[,;\n]+/).map((s: string) => s.trim()).filter(Boolean)
          : []);

    const cleanAgenda = String(parsed.nomorAgenda || '').trim();
    const rawTanggalSurat = String(parsed.tanggalSurat || '').trim() || '-';

    // Tanggal disposisi SELALU menggunakan tanggal hari ini (WIB) saat berkas diupload/diinput,
    // bukan tanggal yang tercantum di lembar disposisi maupun tanggal surat masuk.
    const finalTanggalDisposisi = this.getTodayFormatted();

    // Pembersihan artefak atau paraf yang salah terbaca pada kolom catatan (misal "g%2", "%2", "8/9")
    let cleanCatatan = String(parsed.catatan || '').trim();
    if (
      !cleanCatatan ||
      cleanCatatan === '-' ||
      /^(?:-|null|undefined|tidak\s+ada|kosong|g%?\d*|%\d+|\d+\/\d+)$/i.test(cleanCatatan) ||
      cleanCatatan.length < 3
    ) {
      cleanCatatan = '-';
    }

    let cleanSifat = String(parsed.sifat || '').trim();
    if (!cleanSifat || /^(?:-|null|undefined|tidak\s+ada|kosong|none)$/i.test(cleanSifat)) {
      cleanSifat = '-';
    }

    return {
      nomorAgenda: cleanAgenda && cleanAgenda !== '-' ? cleanAgenda : '',
      nomorSurat: String(parsed.nomorSurat || '').trim() || '-',
      tanggalSurat: rawTanggalSurat,
      sifat: cleanSifat,
      asalSurat: String(parsed.asalSurat || '').trim() || '-',
      perihal: String(parsed.perihal || '').trim() || '-',
      tanggalAcara: String(parsed.tanggalAcara || '').trim() || '-',
      waktuAcara: String(parsed.waktuAcara || '').trim() || '-',
      tempatAcara: String(parsed.tempatAcara || '').trim() || '-',
      tanggalDisposisi: finalTanggalDisposisi,
      pemberiDisposisi:
        String(parsed.pemberiDisposisi || '').trim() ||
        (scope === 'WAMEN' ? 'Wakil Menteri Ketenagakerjaan RI' : 'Menteri Ketenagakerjaan RI'),
      namaPemberiDisposisi: String(parsed.namaPemberiDisposisi || '').trim() || '-',
      diteruskanKepada: diteruskan,
      arahanDisposisi: arahan,
      catatan: cleanCatatan,
    };
  }
}

export const aiService = new AiService();
