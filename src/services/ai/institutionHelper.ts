import { parseIndonesianDateToDate, formatTanggalIndo, isValidDate } from '../../utils/dateHelper';
import { splitPicNameAndPhone } from '../../utils/textHelper';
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

