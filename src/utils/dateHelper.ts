/**
 * Helper untuk parsing dan formatting tanggal dalam bahasa Indonesia
 */

const MONTH_MAP: Record<string, number> = {
  januari: 1,
  jan: 1,
  februari: 2,
  feb: 2,
  maret: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  jun: 6,
  juli: 7,
  jul: 7,
  agustus: 8,
  ags: 8,
  agu: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nov: 11,
  desember: 12,
  des: 12,
  dec: 12,
};

const INDO_MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const INDO_DAY_NAMES = [
  'Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'
];

export interface ParsedDateResult {
  dateStr: string; // Format ISO: YYYY-MM-DD
  formattedIndo: string; // Contoh: "Jumat, 18 September 2026"
  year: number;
  month: number;
  day: number;
}

/**
 * Memformat objek Date atau string YYYY-MM-DD ke string tanggal bahasa Indonesia
 */
export function formatTanggalIndo(dateInput: string | Date, withDay: boolean = true): string {
  if (!dateInput) return '';

  let dateObj: Date;
  let y: number;
  let m: number;
  let d: number;

  if (typeof dateInput === 'string') {
    const parts = dateInput.trim().split('-');
    if (parts.length === 3) {
      y = parseInt(parts[0], 10);
      m = parseInt(parts[1], 10) - 1;
      d = parseInt(parts[2], 10);
      dateObj = new Date(y, m, d);
    } else {
      dateObj = new Date(dateInput);
      y = dateObj.getFullYear();
      m = dateObj.getMonth();
      d = dateObj.getDate();
    }
  } else {
    dateObj = dateInput;
    y = dateObj.getFullYear();
    m = dateObj.getMonth();
    d = dateObj.getDate();
  }

  if (isNaN(dateObj.getTime())) {
    return String(dateInput);
  }

  const dayName = INDO_DAY_NAMES[dateObj.getDay()];
  const monthName = INDO_MONTH_NAMES[m] || '';

  if (withDay) {
    return `${dayName}, ${d} ${monthName} ${y}`;
  }
  return `${d} ${monthName} ${y}`;
}

/**
 * Memformat jam mulai dan jam selesai ke string tampilan waktu yang rapi
 * Contoh:
 * - ("08:00", "12:00") -> "08:00 - 12:00 WIB"
 * - ("08:00", null, true) -> "08:00 - Selesai WIB"
 * - ("11:39", "11:39") -> "11:39 WIB"
 * - ("00:00", "00:00") -> "Sepanjang Hari (All Day)"
 * - ("09:00", null) -> "09:00 WIB"
 */
export function formatWaktuDisplay(
  waktuMulai: string,
  waktuSelesai?: string | null,
  sampaiSelesai: boolean = false
): string {
  if (!waktuMulai || (waktuMulai === '00:00' && !sampaiSelesai && (!waktuSelesai || waktuSelesai === '00:00'))) {
    return 'Sepanjang Hari (All Day)';
  }
  if (sampaiSelesai) {
    return `${waktuMulai} - Selesai WIB`;
  }
  if (waktuSelesai && waktuSelesai !== waktuMulai && waktuSelesai !== '00:00') {
    return `${waktuMulai} - ${waktuSelesai} WIB`;
  }
  return `${waktuMulai} WIB`;
}

/**
 * Mengembalikan sapaan waktu bahasa Indonesia sesuai zona WIB
 * - 04.00 - 10.59: "Selamat pagi."
 * - 11.00 - 14.59: "Selamat siang."
 * - 15.00 - 18.29: "Selamat sore."
 * - 18.30 - 03.59: "Selamat malam."
 */
export function getGreetingWib(): string {
  const now = new Date();
  const wibHours = (now.getUTCHours() + 7) % 24;
  const wibMinutes = now.getUTCMinutes();
  const totalMinutes = wibHours * 60 + wibMinutes;

  if (totalMinutes >= 4 * 60 && totalMinutes < 11 * 60) return 'Selamat pagi.';
  if (totalMinutes >= 11 * 60 && totalMinutes < 15 * 60) return 'Selamat siang.';
  if (totalMinutes >= 15 * 60 && totalMinutes < 18 * 60 + 30) return 'Selamat sore.';
  return 'Selamat malam.';
}

/**
 * Format waktu standar protokol kegiatan (contoh: "08.30–11.00 WIB", "08.00 - Selesai WIB", atau "09.00 WIB")
 */
export function formatWaktuProtokol(
  waktuMulai: string,
  waktuSelesai?: string | null,
  sampaiSelesai: boolean = false
): string {
  const clean = (t: string | null | undefined): string => {
    if (!t) return '';
    return t.replace(':', '.').replace(/\s*wib/i, '').trim();
  };

  const start = clean(waktuMulai);
  const finish = clean(waktuSelesai);

  if (!start || (start === '00.00' && !sampaiSelesai && (!finish || finish === '00.00'))) {
    return 'Sepanjang Hari';
  }

  if (sampaiSelesai) {
    return `${start} - Selesai WIB`;
  }

  if (finish && finish !== start && finish !== '00.00') {
    return `${start}–${finish} WIB`;
  }

  return `${start} WIB`;
}

/**
 * Memformat tanggal dan waktu input surat ke format bahasa Indonesia (WIB)
 * Contoh output: "Senin, 28 September 2026 pukul 08:30 WIB"
 */
export function formatWaktuInputIndo(dateInput: Date | string | null | undefined, withDay: boolean = true): string {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);

  const wibMs = d.getTime() + 7 * 3600000;
  const w = new Date(wibMs);

  const y = w.getUTCFullYear();
  const m = w.getUTCMonth();
  const dateNum = w.getUTCDate();
  const dayIndex = w.getUTCDay();
  const hh = String(w.getUTCHours()).padStart(2, '0');
  const mm = String(w.getUTCMinutes()).padStart(2, '0');

  const dayName = INDO_DAY_NAMES[dayIndex];
  const monthName = INDO_MONTH_NAMES[m] || '';

  if (withDay) {
    return `${dayName}, ${dateNum} ${monthName} ${y} pukul ${hh}:${mm} WIB`;
  }
  return `${dateNum} ${monthName} ${y} pukul ${hh}:${mm} WIB`;
}

/**
 * Mengekstrak tanggal dari teks percakapan bahasa Indonesia
 * Contoh input:
 * - "kirim jadwal tanggal 18 september dong"
 * - "jadwal 18 sep 2026"
 * - "jadwal tanggal 23/09/2026"
 * - "ada apa tanggal 18-09"
 * - "jadwal tanggal 15" / "tgl 20"
 * - "jadwal besok" / "hari ini" / "lusa"
 */
export function extractDateFromText(text: string, referenceDate: Date = new Date()): ParsedDateResult | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.toLowerCase().trim();

  // Konversi referenceDate ke zona WIB (UTC+7)
  const utcMs = referenceDate.getTime() + referenceDate.getTimezoneOffset() * 60000;
  const wibRef = new Date(utcMs + 7 * 3600000);
  const refYear = wibRef.getFullYear();
  const refMonth = wibRef.getMonth() + 1;
  const refDay = wibRef.getDate();

  // 1. Cek kata relatif: "hari ini", "besok", "lusa", "kemarin"
  if (clean.includes('hari ini')) {
    return toResult(refYear, refMonth, refDay);
  }
  if (clean.includes('besok') || clean.includes('esok')) {
    const d = new Date(wibRef);
    d.setDate(d.getDate() + 1);
    return toResult(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  if (clean.includes('lusa')) {
    const d = new Date(wibRef);
    d.setDate(d.getDate() + 2);
    return toResult(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  if (clean.includes('kemarin')) {
    const d = new Date(wibRef);
    d.setDate(d.getDate() - 1);
    return toResult(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  const monthWords = Object.keys(MONTH_MAP).join('|');

  // 2. Format tanggal teks: "18 September 2026", "18 september", "tgl 18 sep", "tanggal 18 sept"
  const textDateRegex = new RegExp(
    `(?:(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)[,\\s]+)?(?:tanggal|tgl)?\\s*\\b(3[01]|[12][0-9]|0?[1-9])\\s*(?:-|/|\\s)?\\s*(${monthWords})(?:\\s*(?:-|/|\\s)?\\s*(\\d{2,4}))?\\b`,
    'i'
  );
  const textMatch = clean.match(textDateRegex);
  if (textMatch) {
    const day = parseInt(textMatch[1], 10);
    const month = MONTH_MAP[textMatch[2].toLowerCase()];
    let year = textMatch[3] ? parseInt(textMatch[3], 10) : refYear;
    if (year < 100) {
      year = 2000 + year;
    }
    if (day >= 1 && day <= 31 && month) {
      return toResult(year, month, day);
    }
  }

  // 2b. Format bulan mendahului hari: "oktober 18", "okt 18 2026"
  const monthFirstRegex = new RegExp(
    `(?:(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)[,\\s]+)?(?:tanggal|tgl)?\\s*\\b(${monthWords})\\s*(?:-|/|\\s)?\\s*(3[01]|[12][0-9]|0?[1-9])(?:\\s*(?:-|/|\\s)?\\s*(\\d{2,4}))?\\b`,
    'i'
  );
  const monthFirstMatch = clean.match(monthFirstRegex);
  if (monthFirstMatch) {
    const month = MONTH_MAP[monthFirstMatch[1].toLowerCase()];
    const day = parseInt(monthFirstMatch[2], 10);
    let year = monthFirstMatch[3] ? parseInt(monthFirstMatch[3], 10) : refYear;
    if (year < 100) {
      year = 2000 + year;
    }
    if (day >= 1 && day <= 31 && month) {
      return toResult(year, month, day);
    }
  }

  // 3. Format ISO: "2026-09-18"
  const isoMatch = clean.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return toResult(year, month, day);
    }
  }

  // 4. Format Numerik: "18/09/2026", "18-09-2026", "18/09", "18-09"
  const numMatch = clean.match(
    /(?:(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)[,\s]+)?(?:tanggal|tgl)?\s*\b(3[01]|[12][0-9]|0?[1-9])[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/i
  );
  if (numMatch) {
    const day = parseInt(numMatch[1], 10);
    const month = parseInt(numMatch[2], 10);
    let year = numMatch[3] ? parseInt(numMatch[3], 10) : refYear;
    if (year < 100) {
      year = 2000 + year;
    }
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return toResult(year, month, day);
    }
  }

  // 5. Format tanggal tanpa bulan: "tanggal 15", "tgl 20", "tanggal 5" (menggunakan bulan & tahun berjalan WIB)
  const dayOnlyMatch = clean.match(/(?:tanggal|tgl)\s*(?:ke-?\s*)?\b(3[01]|[12][0-9]|0?[1-9])\b/i);
  if (dayOnlyMatch) {
    const day = parseInt(dayOnlyMatch[1], 10);
    if (day >= 1 && day <= 31) {
      return toResult(refYear, refMonth, day);
    }
  }

  return null;
}

/**
 * Menghapus penyebutan tanggal/waktu dari teks percakapan agar menyisakan topik/kata kunci pencarian
 */
export function removeDateMention(text: string): string {
  if (!text || typeof text !== 'string') return '';
  const monthWords = Object.keys(MONTH_MAP).join('|');

  let clean = text;

  // 1. Pola tanggal teks lengkap: "(senin, )?(pada )?(tanggal|tgl )?18 september (2026)?"
  const textDateRegex = new RegExp(
    `(?:(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)[,\\s]+)?(?:pada\\s+)?(?:tanggal|tgl)?\\s*\\b(?:3[01]|[12][0-9]|0?[1-9])\\s*(?:-|/|\\s)?\\s*(?:${monthWords})(?:\\s*(?:-|/|\\s)?\\s*\\d{2,4})?\\b`,
    'gi'
  );
  clean = clean.replace(textDateRegex, ' ');

  // 1b. Pola bulan mendahului hari: "oktober 18 (2026)"
  const monthFirstRegex = new RegExp(
    `(?:pada\\s+)?(?:${monthWords})\\s*(?:-|/|\\s)?\\s*\\b(?:3[01]|[12][0-9]|0?[1-9])\\b(?:\\s*(?:-|/|\\s)?\\s*\\d{2,4})?\\b`,
    'gi'
  );
  clean = clean.replace(monthFirstRegex, ' ');

  // 2. Pola ISO YYYY-MM-DD
  clean = clean.replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ');

  // 3. Pola DD/MM/YYYY atau DD-MM-YYYY
  clean = clean.replace(
    /(?:(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)[,\s]+)?(?:pada\s+)?(?:tanggal|tgl)?\s*\b(?:3[01]|[12][0-9]|0?[1-9])[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/gi,
    ' '
  );

  // 4. Pola "tanggal X" / "tgl X" tanpa bulan
  clean = clean.replace(/(?:pada\s+)?(?:tanggal|tgl)\s*(?:ke-?\s*)?\b(?:3[01]|[12][0-9]|0?[1-9])\b/gi, ' ');

  // 5. Pola kata relatif: hari ini, besok, esok, lusa, kemarin
  clean = clean.replace(/\b(hari ini|besok|esok|lusa|kemarin)\b/gi, ' ');

  // 6. Pola kata rentang waktu: "2 hari ke depan", "seminggu ke depan", dll.
  clean = clean.replace(/\b\d+\s*hari\s*(?:ke\s*depan|kedepan)\b/gi, ' ');
  clean = clean.replace(/\b(?:seminggu|dua minggu|1 minggu|2 minggu)\s*(?:ke\s*depan|kedepan)\b/gi, ' ');

  // Rapikan spasi ganda
  clean = clean.replace(/\s+/g, ' ').trim();
  return clean;
}

/**
 * Mengonversi string tanggal bahasa Indonesia ke objek Date standar JavaScript
 * Mendukung format:
 * - "Senin, 20 Oktober 2026" / "20 Oktober 2026"
 * - "2026-10-20"
 * - "20/10/2026" / "20-10-2026"
 * - "20 Okt 2026"
 */
export function getTodayWibFormatted(): string {
  const now = new Date();
  const wib = new Date(now.getTime() + 7 * 3600000);
  return `${wib.getUTCDate()} ${INDO_MONTH_NAMES[wib.getUTCMonth()]} ${wib.getUTCFullYear()}`;
}

export function parseIndonesianDateToDate(
  input: string | null | undefined,
  referenceYear?: number
): Date | null {
  if (!input || input.trim() === '-' || input.trim() === '') return null;
  const clean = input.trim();
  const fallbackYear = referenceYear || new Date(Date.now() + 7 * 3600000).getUTCFullYear();

  // 1. Format ISO YYYY-MM-DD
  const isoMatch = clean.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(Date.UTC(y, m - 1, d));
    }
  }

  // 2. Format DD/MM/YYYY atau DD-MM-YYYY (mendukung tahun 2 digit atau 4 digit)
  const numMatch = clean.match(/\b(3[01]|[12][0-9]|0?[1-9])[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (numMatch) {
    const d = parseInt(numMatch[1], 10);
    const m = parseInt(numMatch[2], 10);
    let y = parseInt(numMatch[3], 10);
    if (y < 100) {
      y = 2000 + y;
    }
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(Date.UTC(y, m - 1, d));
    }
  }

  // 3. Format dengan nama bulan bahasa Indonesia
  const monthWords = Object.keys(MONTH_MAP).join('|');
  const textRegex = new RegExp(
    `\\b(3[01]|[12][0-9]|0?[1-9])\\s*(?:-|/|\\s)\\s*(${monthWords})(?:\\s*(?:-|/|\\s)?\\s*(\\d{2,4}))?\\b`,
    'i'
  );
  const m = clean.match(textRegex);
  if (m) {
    const d = parseInt(m[1], 10);
    const mon = MONTH_MAP[m[2].toLowerCase()];
    let y = m[3] ? parseInt(m[3], 10) : fallbackYear;
    if (y < 100) y = 2000 + y;
    if (mon && d >= 1 && d <= 31) {
      return new Date(Date.UTC(y, mon - 1, d));
    }
  }

  // 4. Format ringkas DD/MM atau DD-MM (khas paraf tanggal disposisi, mis. "20/11" atau "G 20/11")
  const shortSlashMatch = clean.match(/(?:^|\s|[A-Za-z])(3[01]|[12][0-9]|0?[1-9])[/\-](1[0-2]|0?[1-9])(?=$|\s|[.,;)\]])/);
  if (shortSlashMatch) {
    const d = parseInt(shortSlashMatch[1], 10);
    const mon = parseInt(shortSlashMatch[2], 10);
    if (mon >= 1 && mon <= 12 && d >= 1 && d <= 31) {
      return new Date(Date.UTC(fallbackYear, mon - 1, d));
    }
  }

  // 5. Fallback ke standard Date parse (hanya jika string memuat tanggal lengkap eksplisit, bukan angka tahun saja)
  const looksLikeExplicitFullDate =
    /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(clean) ||
    /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+\d{1,2},?\s+\d{4}\b/i.test(
      clean
    ) ||
    /\b\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+\d{4}\b/i.test(
      clean
    );

  if (looksLikeExplicitFullDate) {
    const fallback = new Date(clean);
    if (!isNaN(fallback.getTime())) {
      return fallback;
    }
  }

  return null;
}

/**
 * Mem-parsing string tanggal pelaksanaan acara (termasuk kemungkinan rentang tanggal)
 * menjadi startDate dan endDate dalam objek Date UTC.
 * Contoh input:
 * - "20 Oktober 2026" -> startDate: 2026-10-20, endDate: null
 * - "25 - 27 November 2026" -> startDate: 2026-11-25, endDate: 2026-11-27
 * - "25 s.d. 27 November 2026" -> startDate: 2026-11-25, endDate: 2026-11-27
 * - "28 Oktober - 2 November 2026" -> startDate: 2026-10-28, endDate: 2026-11-02
 */
export function parseIndonesianDateEventRange(input?: string | null): {
  startDate: Date | null;
  endDate: Date | null;
} {
  const result = {
    startDate: null as Date | null,
    endDate: null as Date | null,
  };

  if (!input || input.trim() === '-' || /^(?:tidak\s+ada|belum\s+ada|null|undefined|-)$/i.test(input.trim())) {
    return result;
  }

  const clean = input.trim();
  const monthWords = Object.keys(MONTH_MAP).join('|');

  // Format 1: "25 - 27 November 2026" atau "25 s.d. 27 November 2026" (bulan yang sama)
  const sameMonthRangeRegex = new RegExp(
    `\\b(3[01]|[12][0-9]|0?[1-9])\\s*(?:-|s\\.?d\\.?|sampai|hingga|\\/)\\s*(3[01]|[12][0-9]|0?[1-9])\\s+(${monthWords})(?:\\s+(\\d{4}))?\\b`,
    'i'
  );
  const m1 = clean.match(sameMonthRangeRegex);
  if (m1) {
    const d1 = parseInt(m1[1], 10);
    const d2 = parseInt(m1[2], 10);
    const mon = MONTH_MAP[m1[3].toLowerCase()];
    const y = m1[4] ? parseInt(m1[4], 10) : new Date().getFullYear();
    if (mon) {
      result.startDate = new Date(Date.UTC(y, mon - 1, d1));
      result.endDate = new Date(Date.UTC(y, mon - 1, d2));
      return result;
    }
  }

  // Format 2: "28 Oktober - 2 November 2026" (beda bulan)
  const diffMonthRangeRegex = new RegExp(
    `\\b(3[01]|[12][0-9]|0?[1-9])\\s+(${monthWords})\\s*(?:-|s\\.?d\\.?|sampai|hingga|\\/)\\s*(3[01]|[12][0-9]|0?[1-9])\\s+(${monthWords})(?:\\s+(\\d{4}))?\\b`,
    'i'
  );
  const m2 = clean.match(diffMonthRangeRegex);
  if (m2) {
    const d1 = parseInt(m2[1], 10);
    const mon1 = MONTH_MAP[m2[2].toLowerCase()];
    const d2 = parseInt(m2[3], 10);
    const mon2 = MONTH_MAP[m2[4].toLowerCase()];
    const y = m2[5] ? parseInt(m2[5], 10) : new Date().getFullYear();
    if (mon1 && mon2) {
      result.startDate = new Date(Date.UTC(y, mon1 - 1, d1));
      result.endDate = new Date(Date.UTC(y, mon2 - 1, d2));
      return result;
    }
  }

  // Single date fallback
  const single = parseIndonesianDateToDate(clean);
  if (single) {
    result.startDate = single;
  }

  return result;
}

/**
 * Mem-parsing tanggal acara surat (mendukung rentang bahasa Indonesia maupun ISO/Date standar)
 * dan mengembalikan flag apakah tanggal mulai acara valid ditemukan.
 */
export function parseLetterEventDates(dateEvent?: string | null): {
  startDate: Date | null;
  endDate: Date | null;
  hasValidStartDate: boolean;
} {
  const trimmed = (dateEvent || '').trim();
  if (
    !trimmed ||
    trimmed === '-' ||
    /^(?:tidak\s+ada|belum\s+ada|belum\s+ditentukan|menyesuaikan|tentatif|fleksibel|menyusul|kosong|null|undefined)$/i.test(
      trimmed
    )
  ) {
    return {
      startDate: null,
      endDate: null,
      hasValidStartDate: false,
    };
  }

  const dateEventRange = parseIndonesianDateEventRange(trimmed);
  let startDate: Date | null = isValidDate(dateEventRange.startDate) ? dateEventRange.startDate : null;
  const endDate: Date | null = isValidDate(dateEventRange.endDate) ? dateEventRange.endDate : null;

  if (!startDate) {
    // Hanya terima fallback Date native untuk format tanggal lengkap eksplisit (ISO YYYY-MM-DD atau tanggal Inggris lengkap)
    // agar angka tahun saja ("2026") atau frasa umum tidak salah terbaca sebagai tanggal acara valid.
    const looksLikeExplicitFullDate =
      /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(trimmed) ||
      /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+\d{4}\b/i.test(
        trimmed
      ) ||
      /\b\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\b/i.test(
        trimmed
      );

    if (looksLikeExplicitFullDate) {
      const parsed = new Date(trimmed);
      if (isValidDate(parsed)) {
        startDate = parsed;
      }
    }
  }

  return {
    startDate,
    endDate,
    hasValidStartDate: isValidDate(startDate),
  };
}

/**
 * Mem-parsing string jam/waktu pelaksanaan acara dalam bahasa Indonesia
 * menjadi objek Date UTC untuk kolom time_event dan time_event_finish (@db.Time(6)) pada tabel letters.
 * Contoh input:
 * - "09.00 WIB" -> startTime: 09:00:00 UTC, finishTime: null, timeZone: "WIB"
 * - "08.30 - 12.00 WIB" -> startTime: 08:30:00 UTC, finishTime: 12:00:00 UTC, timeZone: "WIB"
 * - "13.00 s.d. selesai" -> startTime: 13:00:00 UTC, finishTime: null, timeZone: "WIB"
 */
/**
 * Mengecek apakah sebuah nilai adalah objek Date yang valid (bukan NaN)
 */
export function isValidDate(d: any): d is Date {
  return d instanceof Date && !isNaN(d.getTime());
}

/**
 * Mem-parsing string jam/waktu pelaksanaan acara dalam bahasa Indonesia
 * menjadi objek Date UTC untuk kolom time_event dan time_event_finish (@db.Time(6)) pada tabel letters.
 * Contoh input:
 * - "09.00 WIB" -> startTime: 09:00:00 UTC, finishTime: null, timeZone: "WIB"
 * - "08.30 - 12.00 WIB" -> startTime: 08:30:00 UTC, finishTime: 12:00:00 UTC, timeZone: "WIB"
 * - "13.00 s.d. selesai" -> startTime: 13:00:00 UTC, finishTime: null, timeZone: "WIB"
 * - "09:00:00" -> startTime: 09:00:00 UTC, finishTime: null, timeZone: "WIB"
 */
export function parseIndonesianTimeToDates(timeStr?: string): {
  startTime: Date | null;
  finishTime: Date | null;
  timeZone: string;
} {
  const result = {
    startTime: null as Date | null,
    finishTime: null as Date | null,
    timeZone: 'WIB',
  };

  if (!timeStr || timeStr.trim() === '-' || /^(?:tidak\s+ada|belum\s+ada|null|undefined|-)$/i.test(timeStr.trim())) {
    return result;
  }

  const clean = timeStr.trim();

  // 1. Ekstrak zona waktu (WIB, WITA, WIT)
  const tzMatch = clean.match(/\b(WIB|WITA|WIT)\b/i);
  if (tzMatch) {
    result.timeZone = tzMatch[1].toUpperCase();
  }

  // 2. Cari format jam HH:mm atau HH.mm atau HH:mm:ss
  const timeMatches = Array.from(clean.matchAll(/\b(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\b/g));
  if (timeMatches.length > 0) {
    const h1 = parseInt(timeMatches[0][1], 10);
    const m1 = parseInt(timeMatches[0][2], 10);
    if (h1 >= 0 && h1 < 24 && m1 >= 0 && m1 < 60) {
      result.startTime = new Date(Date.UTC(1970, 0, 1, h1, m1, 0, 0));
    }

    // Jika ada jam kedua, ambil sebagai waktu selesai (finishTime)
    if (timeMatches.length > 1) {
      const h2 = parseInt(timeMatches[1][1], 10);
      const m2 = parseInt(timeMatches[1][2], 10);
      if (h2 >= 0 && h2 < 24 && m2 >= 0 && m2 < 60) {
        result.finishTime = new Date(Date.UTC(1970, 0, 1, h2, m2, 0, 0));
      }
    }
  } else {
    // 3. Fallback jika format jam tunggal tanpa menit (misal: "pukul 9 WIB" atau "jam 14")
    const singleHourMatch = clean.match(/(?:pukul|jam)\s*[:.]?\s*(\d{1,2})\b/i);
    if (singleHourMatch) {
      const h = parseInt(singleHourMatch[1], 10);
      if (h >= 0 && h < 24) {
        result.startTime = new Date(Date.UTC(1970, 0, 1, h, 0, 0, 0));
      }
    }
  }

  return result;
}

/**
 * Ekstraktor regex fallback cerdas untuk mengambil waktu/jam acara dari teks dokumen surat
 * Mendukung berbagai format penulisan:
 * - "Pukul 09.00 - 12.00 WIB"
 * - "Waktu: 08.30 s.d. selesai"
 * - "Jam 10.00 WITA"
 * - "09:00 s/d 11:30"
 */
export function extractWaktuAcaraFromText(text?: string | null): string | null {
  if (!text || !text.trim()) return null;

  // 1. Cari dengan penanda waktu/pukul/jam
  const labeledMatch = text.match(
    /(?:waktu|pukul|jam)\s*[:.-]?\s*(\d{1,2}[:.]\d{2}(?:\s*(?:-|s\.?d\.?|sampai|s\/d|\/)\s*(?:\d{1,2}[:.]\d{2}|selesai))?(?:\s*(?:WIB|WITA|WIT))?)/i
  );
  if (labeledMatch && labeledMatch[1]) {
    return labeledMatch[1].trim();
  }

  // 2. Cari format rentang jam (misal: 08.30 - 11.30 WIB atau 09:00 - selesai)
  const rangeMatch = text.match(
    /\b(\d{1,2}[:.]\d{2}\s*(?:-|s\.?d\.?|sampai|s\/d|\/)\s*(?:\d{1,2}[:.]\d{2}|selesai)\s*(?:WIB|WITA|WIT)?)\b/i
  );
  if (rangeMatch && rangeMatch[1]) {
    return rangeMatch[1].trim();
  }

  // 3. Cari format jam tunggal dengan zona waktu (misal: 09.00 WIB)
  const singleWithTz = text.match(/\b(\d{1,2}[:.]\d{2}\s*(?:WIB|WITA|WIT))\b/i);
  if (singleWithTz && singleWithTz[1]) {
    return singleWithTz[1].trim();
  }

  return null;
}

export interface ParsedDateRangeResult {
  daysCount: number; // Jumlah hari ke depan (misal: 2, 3, 5, 7, 14)
  startDateStr: string; // Format ISO: YYYY-MM-DD (hari ini)
  endDateStr: string; // Format ISO: YYYY-MM-DD (hari ini + N hari)
  formattedStart: string; // Contoh: "Senin, 21 September 2026"
  formattedEnd: string; // Contoh: "Rabu, 23 September 2026"
  formattedRange: string; // Contoh: "Senin, 21 September 2026 s.d. Rabu, 23 September 2026"
  label: string; // Contoh: "2 Hari ke Depan", "Seminggu ke Depan", "Dua Minggu ke Depan"
}

const INDO_NUMBER_WORDS: Record<string, number> = {
  satu: 1,
  se: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  sepuluh: 10,
  sebelas: 11,
  'dua belas': 12,
  'tiga belas': 13,
  'empat belas': 14,
};

/**
 * Mengekstrak rentang hari pencarian jadwal dari percakapan bahasa Indonesia
 * Contoh input:
 * - "berikan jadwal 2 hari kedepan"
 * - "berikan jadwal 3 hari ke depan"
 * - "berikan jadwal 5 hari kedepan"
 * - "berikan jadwal seminggu kedepan"
 * - "berikan jadwal dua minggu kedepan"
 * - "jadwal 7 hari ke depan", "agenda sebulan kedepan"
 */
export function extractDateRangeFromText(text: string, referenceDate: Date = new Date()): ParsedDateRangeResult | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.toLowerCase().trim();

  let daysCount: number | null = null;
  let label = '';

  // 1. Deteksi pola minggu / pekan
  if (
    clean.includes('dua minggu') ||
    clean.includes('2 minggu') ||
    clean.includes('dua pekan') ||
    clean.includes('2 pekan')
  ) {
    daysCount = 14;
    label = 'Dua Minggu ke Depan';
  } else if (
    clean.includes('seminggu') ||
    clean.includes('sepekan') ||
    clean.includes('1 minggu') ||
    clean.includes('1 pekan') ||
    clean.includes('satu minggu') ||
    clean.includes('satu pekan')
  ) {
    daysCount = 7;
    label = 'Seminggu ke Depan';
  } else if (clean.includes('tiga minggu') || clean.includes('3 minggu') || clean.includes('3 pekan')) {
    daysCount = 21;
    label = '3 Minggu ke Depan';
  } else if (
    clean.includes('sebulan') ||
    clean.includes('1 bulan') ||
    clean.includes('satu bulan') ||
    clean.includes('empat minggu') ||
    clean.includes('4 minggu')
  ) {
    daysCount = 30;
    label = 'Sebulan ke Depan';
  }

  // 2. Deteksi pola hari dengan angka atau kata:
  // contoh: "2 hari kedepan", "3 hari ke depan", "5 hari kedepan", "sepuluh hari ke depan"
  if (daysCount === null) {
    // Regex mendeteksi: [angka/kata] hari [ke depan / kedepan / mendatang / berikutnya]
    const daysRegex =
      /\b(\d+|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s*belas|tiga\s*belas|empat\s*belas)\s*hari(?:\s*(?:ke\s*depan|kedepan|mendatang|berikutnya|kedepannya))?\b/i;
    const match = clean.match(daysRegex);

    if (match) {
      // Pastikan ada konteks "ke depan / kedepan / mendatang / jadwal / agenda / berikan"
      const hasForwardContext =
        clean.includes('depan') ||
        clean.includes('mendatang') ||
        clean.includes('berikutnya') ||
        clean.includes('jadwal') ||
        clean.includes('agenda') ||
        clean.includes('kegiatan') ||
        clean.includes('berikan') ||
        clean.includes('minta') ||
        clean.includes('cari');

      if (hasForwardContext) {
        const rawNum = match[1].toLowerCase().replace(/\s+/g, ' ');
        if (/^\d+$/.test(rawNum)) {
          daysCount = parseInt(rawNum, 10);
        } else if (INDO_NUMBER_WORDS[rawNum]) {
          daysCount = INDO_NUMBER_WORDS[rawNum];
        }

        if (daysCount && daysCount > 0) {
          label = `${daysCount} Hari ke Depan`;
        }
      }
    }
  }

  // 3. Deteksi pola terbalik: "ke depan 3 hari" / "kedepan 5 hari"
  if (daysCount === null) {
    const reverseRegex = /(?:ke\s*depan|kedepan|mendatang)\s*(\d+|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\s*hari/i;
    const matchRev = clean.match(reverseRegex);
    if (matchRev) {
      const rawNum = matchRev[1].toLowerCase();
      if (/^\d+$/.test(rawNum)) {
        daysCount = parseInt(rawNum, 10);
      } else if (INDO_NUMBER_WORDS[rawNum]) {
        daysCount = INDO_NUMBER_WORDS[rawNum];
      }

      if (daysCount && daysCount > 0) {
        label = `${daysCount} Hari ke Depan`;
      }
    }
  }

  if (daysCount === null || daysCount <= 0) {
    return null;
  }

  // Hitung rentang tanggal (WIB UTC+7)
  const utcMs = referenceDate.getTime() + referenceDate.getTimezoneOffset() * 60000;
  const wibMs = utcMs + 7 * 3600000;
  const wibStart = new Date(wibMs);
  const y1 = wibStart.getFullYear();
  const m1 = wibStart.getMonth() + 1;
  const d1 = wibStart.getDate();
  const startDateStr = `${y1}-${String(m1).padStart(2, '0')}-${String(d1).padStart(2, '0')}`;

  const wibEnd = new Date(wibMs);
  wibEnd.setDate(wibEnd.getDate() + daysCount);
  const y2 = wibEnd.getFullYear();
  const m2 = wibEnd.getMonth() + 1;
  const d2 = wibEnd.getDate();
  const endDateStr = `${y2}-${String(m2).padStart(2, '0')}-${String(d2).padStart(2, '0')}`;

  const formattedStart = formatTanggalIndo(startDateStr, true);
  const formattedEnd = formatTanggalIndo(endDateStr, true);
  const formattedRange = `${formattedStart} s.d. ${formattedEnd}`;

  return {
    daysCount,
    startDateStr,
    endDateStr,
    formattedStart,
    formattedEnd,
    formattedRange,
    label,
  };
}

function toResult(year: number, month: number, day: number): ParsedDateResult {
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const formattedIndo = formatTanggalIndo(dateStr, true);
  return {
    dateStr,
    formattedIndo,
    year,
    month,
    day,
  };
}

/**
 * Membersihkan format waktu/jam dari teks tanggal agar hanya tersisa bagian tanggal
 * Contoh: "20 Oktober 2026, pukul 13.30 s.d. selesai WIB" -> "20 Oktober 2026"
 */
export function cleanDateStringFromTime(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/(?:pukul|jam)\s*\d{1,2}(?:[:.]\d{2})?(?:[:.]\d{2})?/gi, '')
    .replace(/\b\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:-|s\.?d\.?|sampai|hingga)\s*\d{1,2}[:.]\d{2}(?:[:.]\d{2})?)?\b/gi, '')
    .replace(/\b(?:WIB|WITA|WIT)\b/gi, '')
    .replace(/\b(?:s\.?d\.?|sampai|hingga|\/|-)\s*selesai\b/gi, '')
    .trim()
    .replace(/^[,;\s-]+|[,;\s-]+$/g, '')
    .trim();
}


