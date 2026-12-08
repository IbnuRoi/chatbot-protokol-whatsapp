import { UserSession, isGufronation } from '../../../services/sessionService';
import { SuratRegistrationResult, evaluateSuratAutoEventPolicy } from '../../../services/suratService';
import { menuHandler } from '../menuHandler';
import { BotResponse } from '../../types';
import { cleanHtml, buildNarasiPenayanganTap } from '../../../utils/textHelper';
import { formatTanggalIndo, formatWaktuInputIndo } from '../../../utils/dateHelper';

export const KATEGORI_LABEL_MAP: Record<string, string> = {
  UND: 'UND',
  PH: 'PH',
  UNR: 'UNR',
  AU: 'AU',
  WR: 'WR',
  TAP: 'TAP',
  LP: 'LP',
};

/**
 * Menyusun baris status jadwal dan catatan footer setelah registrasi surat berhasil disimpan
 */
export function buildJadwalRegistrationNotice(params: {
  result: SuratRegistrationResult;
  jenisCode?: string;
  dateEvent?: string;
  timeEvent?: string;
  placeEvent?: string;
  isConcise?: boolean;
}): { jadwalLine: string; noteFooter: string } {
  const { result, jenisCode, dateEvent, timeEvent, placeEvent, isConcise } = params;
  const policy = evaluateSuratAutoEventPolicy({
    kategori: jenisCode,
    nomorAgenda: result.nomorAgenda,
    dateEvent,
  });
  const isTap = Boolean(result.isTapCategory || policy.isTapCategory);
  const isLp = Boolean(result.isLpCategory || policy.isLpCategory);
  const isWr = Boolean(result.isWrCategory || policy.isWrCategory);
  const isAuWithoutDate = Boolean(
    result.isAuWithoutDate || (policy.isAuCategory && !result.eventId && !policy.hasValidEventDate)
  );

  if (isLp) {
    return {
      jadwalLine: `• 📅 *Jadwal Acara*  : ⚪ Tidak Masuk Kalender Kegiatan (Kategori LP / Laporan)\n`,
      noteFooter: isConcise
        ? `\nBerkas PDF telah disimpan di sistem. Khusus surat kategori LP (Laporan), berkas hanya diarsipkan ke sistem dan tidak dimasukkan ke kalender kegiatan protokol. Silakan beri tahu saya jika ada hal lain yang bisa dibantu.`
        : `\n_Catatan: Khusus surat kategori LP (Laporan), berkas hanya diarsipkan ke dalam sistem dan tidak dimasukkan ke kalender jadwal kegiatan._\n\n`,
    };
  }

  if (isTap) {
    const narasiTayang = result.narasiPenayangan || buildNarasiPenayanganTap({ dateEvent, timeEvent, placeEvent });
    return {
      jadwalLine: `• 🎬 *Rencana Tayang*: ${narasiTayang}\n• 📅 *Jadwal Acara*  : ⚪ Tidak Masuk Kalender Kegiatan (Kategori TAP / Video Ucapan)\n`,
      noteFooter: isConcise
        ? `\nBerkas PDF telah disimpan di sistem. Khusus surat kategori TAP (Video Ucapan / Taping), jadwal tidak langsung dimasukkan ke kalender kegiatan dan ${narasiTayang}. Silakan beri tahu saya jika ada hal lain yang bisa dibantu.`
        : `\n_Catatan: Khusus surat kategori TAP (Video Ucapan / Taping), jadwal tidak langsung dimasukkan ke kalender kegiatan dan ${narasiTayang}._\n\n`,
    };
  }

  if (isWr) {
    return {
      jadwalLine: `• 📅 *Jadwal Acara*  : ⚪ Tidak Masuk Kalender Kegiatan (Kategori WR / Wawancara)\n`,
      noteFooter: isConcise
        ? `\nBerkas PDF telah disimpan di sistem. Khusus surat kategori WR (Wawancara), berkas hanya diarsipkan ke daftar surat dan tidak langsung dimasukkan ke jadwal kegiatan. Silakan beri tahu saya jika ada hal lain yang bisa dibantu.`
        : `\n_Catatan: Khusus surat kategori WR (Wawancara), berkas hanya disimpan ke arsip surat dan tidak langsung dimasukkan ke jadwal kegiatan._\n\n`,
    };
  }

  if (isAuWithoutDate) {
    return {
      jadwalLine: `• 📅 *Jadwal Acara*  : ⚪ Belum Masuk Kalender Kegiatan (Kategori AU Tanpa Tanggal Acara)\n`,
      noteFooter: isConcise
        ? `\nBerkas PDF telah disimpan di sistem. Karena surat kategori AU (Audiensi) ini tidak mencantumkan tanggal acara, berkas hanya diarsipkan ke daftar surat dan belum dimasukkan ke jadwal kegiatan. Silakan beri tahu saya jika ada hal lain yang bisa dibantu.`
        : `\n_Catatan: Khusus surat kategori AU (Audiensi) yang belum mencantumkan tanggal acara, berkas hanya disimpan ke arsip surat dan belum dimasukkan ke jadwal kegiatan agar tidak mengganggu jadwal saat ini._\n\n`,
    };
  }

  return {
    jadwalLine: `• 📅 *Jadwal Acara*  : 🟢 Otomatis Terjadwal (Diagendakan)\n`,
    noteFooter: isConcise
      ? `\nBerkas PDF telah disimpan dan otomatis diagendakan pada jadwal kegiatan protokol. Silakan beri tahu saya jika ada hal lain yang bisa dibantu.`
      : `\n_Catatan: Surat telah tersimpan di database dan otomatis langsung masuk ke agenda jadwal kegiatan protokol._\n\n`,
  };
}

/**
 * Menyusun catatan peringatan bentrok waktu jika terdapat agenda lain pada jam yang sama
 */
export function buildConflictNote(result: SuratRegistrationResult): string {
  if (!result.hasTimeConflict || !result.conflictingEvents || result.conflictingEvents.length === 0) {
    return '';
  }
  const firstConflict = result.conflictingEvents[0];
  const cleanConflictTitle = cleanHtml(firstConflict.title) || firstConflict.title;
  const conflictCount = result.conflictingEvents.length;
  const otherText = conflictCount > 1 ? ` dan ${conflictCount - 1} agenda lainnya` : '';
  return (
    `\n⚠️ *Perhatian (Jadwal Bersamaan/Bentrok):*\n` +
    `Terdapat agenda kegiatan lain pada waktu yang sama: *${cleanConflictTitle}*${otherText}.\n` +
    `_Jadwal tetap berhasil didaftarkan ke sistem dengan jam yang sama persis sesuai surat masuk._\n`
  );
}

/**
 * Menghasilkan teks respon pembatalan registrasi karena nomor surat sudah ada di database
 */
export function formatDuplicateNomorSuratResponse(
  nomorSurat: string,
  existing: any,
  session?: UserSession
): BotResponse {
  const rawPerihal = cleanHtml(existing.note || existing.subject || '-');
  const cleanPerihal = rawPerihal.replace(/\s+/g, ' ').trim();
  const tglSuratStr = existing.date_letter ? formatTanggalIndo(new Date(existing.date_letter)) : '-';
  const waktuInputStr = existing.created_at ? formatWaktuInputIndo(new Date(existing.created_at)) : '-';
  const penginput = existing.created_by || 'Petugas Protokol';

  const text =
    `🚫 *REGISTRASI SURAT DIBATALKAN!*\n\n` +
    `Proses input surat tidak dapat dilanjutkan karena *Nomor Surat* yang Anda masukkan telah terdaftar sebelumnya di database sistem Protokol.\n\n` +
    `📄 *Rincian Surat yang Sudah Ada di Sistem:*\n` +
    `• 🔢 *Nomor Surat*  : *${existing.number_or_date || nomorSurat}*\n` +
    `• 📌 *Nomor Agenda* : *${existing.agenda_number || '-'}*\n` +
    `• 🏢 *Asal Surat*   : ${existing.from || '-'}\n` +
    `• 📋 *Subject*      : ${existing.subject || '-'}\n` +
    `• 📝 *Perihal*      : ${cleanPerihal || '-'}\n` +
    `• 🗓️ *Tanggal Surat*: ${tglSuratStr}\n` +
    `• 👤 *Diinput Oleh* : ${penginput}\n` +
    `• ⏰ *Waktu Input*  : ${waktuInputStr}\n\n` +
    `⚠️ *Alasan:* Sistem Protokol menerapkan validasi anti-duplikasi untuk mencegah pencatatan nomor surat yang sama ke dalam buku agenda.\n\n` +
    `_Draft registrasi dan berkas sementara telah dibatalkan secara otomatis._ Silakan periksa kembali berkas fisik surat Anda atau hubungi penginput sebelumnya jika diperlukan.`;

  return {
    text,
    list: menuHandler.getMainMenuInteractiveList(session?.scope || 'MENAKER', isGufronation(session)),
  };
}
