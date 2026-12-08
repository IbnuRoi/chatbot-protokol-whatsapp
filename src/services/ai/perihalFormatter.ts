import { ExtractedSuratData } from '../sessionService';
import { cleanTemplatePrefix, buildNarasiPenayanganTap } from '../../utils/textHelper';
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
