import { sessionService, BotState, UserSession } from '../../services/sessionService';
import { suratService } from '../../services/suratService';
import { jadwalService, formatTanggalIndo } from '../../services/jadwalService';
import { nluService, NluResult } from '../../services/nluService';
import { cariSuratHandler } from './cariSuratHandler';
import { menuHandler } from './menuHandler';
import { BotResponse } from '../types';
import {
  scoreTextMatch,
  cleanQueryForSelection,
  getLetterFileUrl,
  getLetterShortUrl,
  isPureGreeting,
  formatStatusBadge,
  formatListSummary,
  formatDetailBullets,
  formatSuratListItem,
  cleanPicContact,
} from '../../utils/textHelper';
import { formatWaktuDisplay, getGreetingWib, formatWaktuProtokol } from '../../utils/dateHelper';
import { NormalizedSurat } from '../../services/suratService';
import { NormalizedJadwal } from '../../services/jadwalService';

export interface HybridSearchContext {
  startDate?: Date;
  endDate?: Date;
  location?: string;
  sender?: string;
  dateLabel?: string;
  onlyDiagendakan?: boolean;
  strictTimeFilter?: boolean;
}

export class HybridSearchHandler {
  /**
   * Menjalankan pencarian terpadu di arsip Surat Masuk dan Agenda Jadwal Kegiatan secara paralel
   * dengan memperhitungkan konteks topik, pengirim, lokasi, dan rentang waktu.
   */
  public async handleSearch(
    session: UserSession,
    input: string,
    context?: HybridSearchContext
  ): Promise<BotResponse> {
    let clean = input.trim();

    if (clean.toLowerCase() === 'batal' || clean.toLowerCase() === 'menu') {
      sessionService.resetSession(session.whatsappNumber);
      return menuHandler.getMainGreeting(session);
    }

    const extracted = nluService.extractSearchKeyword(clean);
    if (extracted && extracted.length >= 2) {
      clean = extracted;
    }

    if (clean.length < 2) {
      return {
        text: `Topik pencarian terlalu singkat. Boleh berikan minimal 2 karakter kata atau topik yang ingin dicari? 😊`,
      };
    }

    // 1. Eksekusi pencarian dengan filter konteks (waktu, pengirim, lokasi) jika tersedia
    let [letters, schedules] = await Promise.all([
      suratService.searchSuratByPerihal(
        clean,
        {
          dateStart: context?.startDate,
          dateEnd: context?.endDate,
          sender: context?.sender,
        },
        session.scope
      ),
      jadwalService.searchJadwal(
        clean,
        {
          startDate: context?.startDate,
          endDate: context?.endDate,
          location: context?.location,
          onlyDiagendakan: context?.onlyDiagendakan ?? true,
        },
        session.scope
      ),
    ]);

    // Simpan ke sesi
    session.searchKeyword = clean;
    session.searchResults = letters;
    session.jadwalSearchKeyword = clean;
    session.jadwalSearchResults = schedules;

    // Skenario 1: Keduanya memiliki hasil yang cocok -> Tampilkan dalam SATU bubble chat bersamaan
    if (letters.length > 0 && schedules.length > 0) {
      sessionService.setState(session.whatsappNumber, BotState.SEARCH_HYBRID_HASIL);
      return this.renderHybridResults(session);
    }

    // Skenario 2: Hanya Surat Masuk yang ditemukan
    if (letters.length > 0 && schedules.length === 0) {
      sessionService.setState(session.whatsappNumber, BotState.CARI_SURAT_HASIL_LIST);
      return cariSuratHandler.renderSearchResults(session);
    }

    // Skenario 3: Hanya Jadwal Kegiatan yang ditemukan
    if (letters.length === 0 && schedules.length > 0) {
      sessionService.setState(session.whatsappNumber, BotState.JADWAL_CARI_HASIL);

      const greeting = getGreetingWib();
      const listText = schedules
        .map((j, idx) => {
          const waktuStr = formatWaktuProtokol(j.waktuMulai, j.waktuSelesai, j.sampaiSelesai);
          const tglIndo = formatTanggalIndo(j.tanggalKegiatan, true);
          const headerItem = `*${idx + 1}. ${tglIndo} | Pukul ${waktuStr}*`;

          let statusKeterangan = '';
          const statusLower = (j.statusDisposisi || '').toLowerCase();
          const arahanLower = (j.arahan || '').toLowerCase();

          if (j.statusDisposisiCode === 2 || statusLower.includes('diwakilkan')) {
            const mewakiliLabel = session.scope === 'WAMEN' ? 'mewakili Wakil Menteri' : 'mewakili Menteri';
            if (j.pejabatHadir && j.pejabatHadir !== '-' && !j.pejabatHadir.toLowerCase().includes('diwakilkan')) {
              const pejabatClean = j.pejabatHadir.trim();
              const suffixMewakili = /\bmewakili\s+(?:wakil\s+)?menteri\b/i.test(pejabatClean)
                ? pejabatClean
                : `${pejabatClean} ${mewakiliLabel}`;
              statusKeterangan = ` *(Diwakilkan ${suffixMewakili})*`;
            } else if (j.arahan && j.arahan.trim() !== '') {
              const arahanClean = j.arahan.trim().replace(/^[\(\[]|[\)\]]$/g, '');
              statusKeterangan = ` *(${arahanClean})*`;
            } else {
              statusKeterangan = ` *(Diwakilkan ${mewakiliLabel})*`;
            }
          } else if (j.statusDisposisiCode === 3 || statusLower.includes('reschedule') || statusLower.includes('jadwalkan ulang')) {
            statusKeterangan = ` *(Dijadwalkan Ulang)*`;
          } else if (j.statusDisposisiCode === 4 || statusLower.includes('cancel') || statusLower.includes('batal')) {
            statusKeterangan = ` *(Dibatalkan)*`;
          } else if (
            j.statusDisposisiCode === null ||
            statusLower.includes('belum') ||
            statusLower.includes('tidak ada') ||
            (!j.statusDisposisi && !j.arahan)
          ) {
            statusKeterangan = ` *(Belum ada disposisi)*`;
          } else if (j.arahan && j.arahan.trim() !== '' && !arahanLower.includes('agendakan')) {
            const arahanClean = j.arahan.trim().replace(/^[\(\[]|[\)\]]$/g, '');
            statusKeterangan = ` *(${arahanClean})*`;
          }

          let cleanNama = j.namaKegiatan.trim();
          if (!cleanNama.endsWith('.') && !cleanNama.endsWith('!') && !cleanNama.endsWith('?')) {
            cleanNama += '.';
          }
          const quoteLines = `> ${cleanNama}${statusKeterangan}`;

          const rawLokasi = j.lokasi && j.lokasi !== '-' ? j.lokasi.trim() : 'Belum ditentukan';
          const lokasiStr = rawLokasi.endsWith('.') ? rawLokasi : `${rawLokasi}.`;
          const lokasiLine = `*Lokasi:* ${lokasiStr}`;

          let picLine = '';
          const cleanPic = cleanPicContact(j.pic);
          if (cleanPic && cleanPic !== '-') {
            picLine = `\n*PIC:* ${cleanPic}`;
          }

          let fileLine = '';
          const fileUrl = getLetterShortUrl(j.surat?.id, j.surat?.fileName, session.scope);
          if (fileUrl) {
            fileLine = `\n*Berkas Surat:* ${fileUrl}`;
          }

          return `${headerItem}\n${quoteLines}\n\n${lokasiLine}${picLine}${fileLine}`;
        })
        .join('\n\n');

      return {
        text:
          `*JADWAL KEGIATAN PROTOKOL*\n` +
          `*HASIL PENCARIAN: "${clean.toUpperCase()}"*\n\n` +
          `${greeting}\n` +
          `Mohon izin menyampaikan jadwal kegiatan protokol terkait "${clean}", sebagai berikut:\n\n` +
          `${listText}\n\n` +
          `Demikian informasi kami sampaikan. Terima kasih.`,
        buttons: [
          { id: 'MENU', text: '📋 Menu Utama' },
        ],
      };
    }

    // Skenario 4: Tidak ditemukan hasil di kedua layanan
    sessionService.setState(session.whatsappNumber, BotState.MAIN_MENU);
    const greeting = getGreetingWib();
    if (context?.dateLabel || (context?.startDate && context?.endDate)) {
      const label = context?.dateLabel || 'tanggal tersebut';
      return {
        text:
          `*PENCARIAN JADWAL & SURAT PROTOKOL*\n` +
          `*HASIL PENCARIAN: "${clean.toUpperCase()}"*\n\n` +
          `${greeting}\n` +
          `Mohon izin menyampaikan bahwa tidak ditemukan agenda kegiatan maupun arsip surat masuk terkait *"${clean}"* untuk ${label}.\n\n` +
          `Demikian informasi kami sampaikan. Terima kasih.`,
        buttons: [
          { id: 'MENU', text: '📋 Menu Utama' },
        ],
      };
    }

    return {
      text:
        `🔎 *HASIL PENCARIAN TERPADU*\n` +
        `Kata Kunci: *"${clean}"*\n\n` +
        `⚠️ _Tidak ditemukan agenda kegiatan maupun arsip surat masuk yang berkaitan dengan kata kunci tersebut._\n\n` +
        `Boleh coba dengan topik atau kata kunci pencarian yang lain? 😊`,
      buttons: [
        { id: 'MENU', text: '📋 Menu Utama' },
      ],
    };
  }

  /**
   * Merender hasil pencarian gabungan (Jadwal & Surat) di dalam SATU bubble chat
   */
  public renderHybridResults(session: UserSession): BotResponse {
    const letters = session.searchResults || [];
    const schedules = session.jadwalSearchResults || [];
    const keyword = session.searchKeyword || '';

    const maxItems = 5;
    const displayedSchedules = schedules.slice(0, maxItems);
    const displayedLetters = letters.slice(0, maxItems);

    // 1. Format bagian Jadwal Kegiatan (dengan tanggal pelaksanaan)
    const jadwalListText = displayedSchedules
      .map((j, idx) => {
        const waktu = formatWaktuDisplay(j.waktuMulai, j.waktuSelesai, j.sampaiSelesai);
        const formattedDate = formatTanggalIndo(j.tanggalKegiatan);
        const statusBadge = formatStatusBadge(j.statusDisposisi, j.statusDisposisiCode);
        const lines = [
          `*${idx + 1}.* 📌 *${j.namaKegiatan}*`,
          `   📅 *Tanggal* : ${formattedDate} · 🕒 ${waktu}`,
          `   📍 *Lokasi*  : ${j.lokasi && j.lokasi !== '-' ? j.lokasi : 'Belum ditentukan'}`,
          `   📋 *Status*  : ${statusBadge}`,
        ];

        if (j.arahan && j.arahan.trim() !== '') {
          lines.push(`   📝 *Arahan*  : ${j.arahan.trim()}`);
        }
        if (j.peserta && j.peserta.trim() !== '') {
          const pSummary = formatListSummary(j.peserta, 2);
          if (pSummary) lines.push(`   👥 *Peserta* : ${pSummary}`);
        }
        if (j.pendamping && j.pendamping.trim() !== '') {
          const pdSummary = formatListSummary(j.pendamping, 2);
          if (pdSummary) lines.push(`   🤝 *Pendamping* : ${pdSummary}`);
        } else if (j.pejabatHadir && j.pejabatHadir !== '-') {
          lines.push(`   👥 *Hadir*   : ${j.pejabatHadir}`);
        }
        const cleanPic = cleanPicContact(j.pic);
        if (cleanPic && cleanPic !== '-') {
          lines.push(`   👤 *PIC*     : ${cleanPic}`);
        }
        const fileUrl = getLetterShortUrl(j.surat?.id, j.surat?.fileName, session.scope);
        if (fileUrl) {
          lines.push(`   📎 *Berkas*  : ${fileUrl}`);
        }
        if (j.catatan && j.catatan.trim() !== '') {
          const cSummary = formatListSummary(j.catatan, 1);
          if (cSummary) lines.push(`   ℹ️ *Catatan* : ${cSummary}`);
        }

        return lines.join('\n');
      })
      .join('\n\n');

    // 2. Format bagian Arsip Surat Masuk
    const suratListText = displayedLetters
      .map((s, idx) => formatSuratListItem(s, idx + 1, session.scope))
      .join('\n\n');

    const scheduleNote = schedules.length > maxItems ? ` _(Menampilkan ${maxItems} dari total ${schedules.length} kegiatan)_` : '';
    const letterNote = letters.length > maxItems ? ` _(Menampilkan ${maxItems} dari total ${letters.length} surat)_` : '';

    const text =
      `🔎 *HASIL PENCARIAN TERPADU (JADWAL & SURAT)*\n` +
      `Kata Kunci: *"${keyword}"*\n\n` +
      `Ditemukan *${schedules.length} agenda kegiatan* dan *${letters.length} surat masuk* dengan topik yang serupa:\n\n` +
      `📅 *AGENDA KEGIATAN PROTOKOL*${scheduleNote}:\n` +
      `${jadwalListText}\n\n` +
      `─────────────────────────\n\n` +
      `📑 *ARSIP SURAT MASUK*${letterNote}:\n` +
      `${suratListText}\n\n` +
      `─────────────────────────\n` +
      `💡 *Petunjuk:*\n` +
      `Silakan ketik nomor (contoh: *jadwal 1* atau *surat 1*), atau cukup sebutkan *nama agenda* / *perihal surat* untuk melihat rincian lengkapnya ya. 😊`;

    return {
      text,
      buttons: [
        { id: 'MENU', text: '📋 Menu Utama' },
      ],
    };
  }

  /**
   * Merender detail lengkap agenda kegiatan protokol
   */
  public renderDetailJadwal(item: NormalizedJadwal, session?: UserSession): BotResponse {
    const waktu = formatWaktuDisplay(item.waktuMulai, item.waktuSelesai, item.sampaiSelesai);
    const formattedDate = formatTanggalIndo(item.tanggalKegiatan);

    let suratNote = '';
    const fileUrl = getLetterShortUrl(item.surat?.id, item.surat?.fileName, session?.scope);
    if (item.surat?.nomorAgenda && item.surat.nomorAgenda !== '-') {
      suratNote = `\n• *Surat Terkait*        : ${item.surat.nomorAgenda}`;
      if (fileUrl) {
        suratNote += `\n• *Berkas Surat*         : ${fileUrl}`;
      }
    } else if (fileUrl) {
      suratNote = `\n• *Berkas Surat*         : ${fileUrl}`;
    }

    const statusBadge = formatStatusBadge(item.statusDisposisi, item.statusDisposisiCode);
    const arahanLine = item.arahan && item.arahan.trim() !== '' ? `\n• *Arahan Pimpinan*     : ${item.arahan.trim()}` : '';

    const cleanPic = cleanPicContact(item.pic);
    const picLine = cleanPic && cleanPic !== '-' ? `\n• *PIC & Kontak*        : ${cleanPic}` : '';

    let pesertaSection = '';
    if (item.peserta && item.peserta.trim() !== '') {
      const bullets = formatDetailBullets(item.peserta);
      if (bullets) {
        pesertaSection = `\n\n👥 *Daftar Peserta Rapat*:\n${bullets}`;
      }
    }

    let pendampingSection = '';
    if (item.pendamping && item.pendamping.trim() !== '') {
      const bullets = formatDetailBullets(item.pendamping);
      if (bullets) {
        pendampingSection = `\n\n🤝 *Daftar Pendamping*:\n${bullets}`;
      }
    } else if (item.pejabatHadir && item.pejabatHadir.trim() !== '-') {
      pendampingSection = `\n• *Pejabat Hadir*       : ${item.pejabatHadir.trim()}`;
    }

    let catatanSection = '';
    if (item.catatan && item.catatan.trim() !== '') {
      const bullets = formatDetailBullets(item.catatan);
      if (bullets) {
        catatanSection = `\n\nℹ️ *Catatan Khusus*:\n${bullets}`;
      }
    }

    return {
      text:
        `📌 *RINCIAN AGENDA KEGIATAN*\n\n` +
        `• *Kegiatan*            : *${item.namaKegiatan}*\n` +
        `• *Tanggal Pelaksanaan* : ${formattedDate}\n` +
        `• *Waktu*               : ${waktu}\n` +
        `• *Lokasi*              : ${item.lokasi && item.lokasi !== '-' ? item.lokasi : 'Belum ditentukan'}\n` +
        `• *Status Disposisi*    : ${statusBadge}` +
        arahanLine +
        picLine +
        suratNote +
        pesertaSection +
        pendampingSection +
        catatanSection +
        `\n\nBila Anda ingin melihat dokumen surat terkait atau mencari agenda lainnya, silakan beri tahu saya ya. 😊`,
      buttons: [
        { id: 'MENU', text: '📋 Menu Utama' },
      ],
    };
  }

  /**
   * Menangani navigasi atau pemilihan detail saat berada di tampilan hasil pencarian terpadu
   */
  public async handleHybridListInput(
    session: UserSession,
    input: string,
    nlu?: NluResult
  ): Promise<BotResponse> {
    const clean = input.trim();
    const lower = clean.toLowerCase();

    // 1. Pembatalan atau kembali ke menu
    if (isPureGreeting(clean) || lower === '0' || lower === 'menu' || lower === 'batal' || nlu?.intent === 'BATAL') {
      sessionService.resetSession(session.whatsappNumber);
      return menuHandler.getMainGreeting(session);
    }

    const letters = session.searchResults || [];
    const schedules = session.jadwalSearchResults || [];

    // 2. Pemilihan eksplisit nomor surat (misal "surat 1", "surat ke 2")
    const suratMatch = lower.match(/^surat\s*(?:ke\s*)?(\d+)$/i);
    if (suratMatch) {
      const suratIdx = parseInt(suratMatch[1], 10);
      if (suratIdx >= 1 && suratIdx <= letters.length) {
        const chosen = letters[suratIdx - 1];
        return cariSuratHandler.showDetailSurat(session, chosen.id);
      }
    }

    // 3. Pemilihan eksplisit nomor jadwal (misal "jadwal 1", "agenda 2", "kegiatan 1")
    const jadwalMatch = lower.match(/^(?:jadwal|agenda|kegiatan)\s*(?:ke\s*)?(\d+)$/i);
    if (jadwalMatch) {
      const jIdx = parseInt(jadwalMatch[1], 10);
      if (jIdx >= 1 && jIdx <= schedules.length) {
        return this.renderDetailJadwal(schedules[jIdx - 1], session);
      }
    }

    // 4. Pemilihan angka tunggal langsung (misal "1", "2")
    const numericIndex = parseInt(clean, 10);
    if (!isNaN(numericIndex) && numericIndex >= 1 && clean === String(numericIndex)) {
      if (numericIndex <= letters.length && numericIndex > schedules.length) {
        return cariSuratHandler.showDetailSurat(session, letters[numericIndex - 1].id);
      }
      if (numericIndex <= schedules.length && numericIndex > letters.length) {
        return this.renderDetailJadwal(schedules[numericIndex - 1], session);
      }
      if (numericIndex <= letters.length && numericIndex <= schedules.length) {
        return cariSuratHandler.showDetailSurat(session, letters[numericIndex - 1].id);
      }
    }

    // 5. PENCARIAN FLUID BERDASARKAN PERIHAL SURAT ATAU NAMA KEGIATAN DARI HASIL YANG SEDANG TAMPIL
    const isExplicitSurat = lower.startsWith('surat ') || lower.includes('surat');
    const isExplicitJadwal =
      lower.startsWith('jadwal ') ||
      lower.startsWith('agenda ') ||
      lower.startsWith('kegiatan ') ||
      lower.includes('jadwal') ||
      lower.includes('kegiatan');

    const cleanQuery = cleanQueryForSelection(clean);

    if (cleanQuery.length >= 2) {
      // Hitung skor kecocokan dengan seluruh surat di daftar hasil saat ini
      let bestLetter: { item: NormalizedSurat; score: number } | null = null;
      for (const letter of letters) {
        const score = Math.max(
          scoreTextMatch(cleanQuery, letter.perihal),
          scoreTextMatch(cleanQuery, letter.subject),
          scoreTextMatch(cleanQuery, letter.nomorAgenda),
          scoreTextMatch(cleanQuery, letter.nomorSurat),
          scoreTextMatch(cleanQuery, letter.asalSurat),
          letter.event ? scoreTextMatch(cleanQuery, letter.event) : 0
        );
        if (!bestLetter || score > bestLetter.score) {
          bestLetter = { item: letter, score };
        }
      }

      // Hitung skor kecocokan dengan seluruh jadwal di daftar hasil saat ini
      let bestSchedule: { item: NormalizedJadwal; score: number } | null = null;
      for (const schedule of schedules) {
        const score = Math.max(
          scoreTextMatch(cleanQuery, schedule.namaKegiatan),
          scoreTextMatch(cleanQuery, schedule.lokasi),
          scoreTextMatch(cleanQuery, schedule.pejabatHadir),
          scoreTextMatch(cleanQuery, schedule.pic)
        );
        if (!bestSchedule || score > bestSchedule.score) {
          bestSchedule = { item: schedule, score };
        }
      }

      // Keputusan pemilihan detail cerdas
      if (isExplicitSurat && bestLetter && bestLetter.score >= 20) {
        return cariSuratHandler.showDetailSurat(session, bestLetter.item.id);
      }

      if (isExplicitJadwal && bestSchedule && bestSchedule.score >= 20) {
        return this.renderDetailJadwal(bestSchedule.item, session);
      }

      const letterScore = bestLetter?.score || 0;
      const scheduleScore = bestSchedule?.score || 0;

      if (letterScore >= 25 || scheduleScore >= 25) {
        if (letterScore > scheduleScore && bestLetter) {
          return cariSuratHandler.showDetailSurat(session, bestLetter.item.id);
        } else if (scheduleScore > letterScore && bestSchedule) {
          return this.renderDetailJadwal(bestSchedule.item, session);
        } else if (bestLetter) {
          // Bila skor berimbang, tampilkan detail surat yang relevan
          return cariSuratHandler.showDetailSurat(session, bestLetter.item.id);
        }
      }
    }

    // 6. Jika tidak cocok dengan item manapun yang sedang tampil di layar, jalankan pencarian baru
    if (clean.length >= 2) {
      return this.handleSearch(session, clean);
    }

    return {
      text:
        `Silakan ketik nomor (contoh: _surat 1_), atau sebutkan perihal surat / nama kegiatan yang ingin Anda lihat rinciannya ya. 😊`,
    };
  }
}

export const hybridSearchHandler = new HybridSearchHandler();

