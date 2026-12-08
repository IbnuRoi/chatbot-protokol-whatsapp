import { sessionService, BotState, UserSession, isGufronation } from '../../services/sessionService';
import { suratService, SuratRegistrationResult, evaluateSuratAutoEventPolicy } from '../../services/suratService';
import { pdfService } from '../../services/pdfService';
import { imageService } from '../../services/imageService';
import { aiService, formatPerihalByTemplate, generateSubjectSummary, formatAsalSurat } from '../../services/aiService';
import { NluResult } from '../../services/nluService';
import { menuHandler } from './menuHandler';
import { BotResponse } from '../types';
import { cleanHtml, getLetterFileUrl, generateLetterFileName, splitPicNameAndPhone, formatCombinedPic, sanitizePlaceEvent, buildNarasiPenayanganTap, normalizeUnicodeText, cleanPhoneNumber } from '../../utils/textHelper';
import { formatTanggalIndo, formatWaktuInputIndo, parseIndonesianDateEventRange, parseLetterEventDates, parseIndonesianTimeToDates, cleanDateStringFromTime } from '../../utils/dateHelper';

export const KATEGORI_LABEL_MAP: Record<string, string> = {
  UND: 'UND',
  PH: 'PH',
  UNR: 'UNR',
  AU: 'AU',
  WR: 'WR',
  TAP: 'TAP',
  LP: 'LP',
};

export class SuratMasukHandler {
  /**
   * Menyusun baris status jadwal dan catatan footer setelah registrasi surat berhasil disimpan
   */
  private buildJadwalRegistrationNotice(params: {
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
   * Menghasilkan teks respon pembatalan registrasi karena nomor surat sudah ada di database
   */
  public formatDuplicateNomorSuratResponse(nomorSurat: string, existing: any, session?: UserSession): BotResponse {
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
  /**
   * Memulai alur Surat Masuk: Tampilkan instruksi kirim dokumen PDF
   */
  public async startFlow(session: UserSession): Promise<BotResponse> {
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_UPLOAD_PDF);
    sessionService.clearDraft(session.whatsappNumber);

    const text =
      `📥 *REGISTRASI SURAT MASUK*\n\n` +
      `Silakan langsung kirimkan berkas dokumen surat berformat *PDF* atau *Foto / Gambar Surat* (JPG, JPEG, PNG) ke chat ini. 📄🖼️\n\n` +
      `Sistem cerdas Protokol akan otomatis membaca isi surat dari teks maupun gambar secara presisi, menentukan kategori (*UND / PH / UNR / AU / WR / TAP / LP*), meng-generate nomor agenda sesuai kategori, dan menyusun perihal resmi sesuai template standar.\n\n` +
      `Ketik *batal* jika ingin membatalkan.`;

    return { text };
  }

  /**
   * Menangani pilihan Jenis Surat
   */
  public async handlePilihJenis(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim().toUpperCase();
    const lower = input.trim().toLowerCase();

    const mapJenis: Record<string, string> = {
      '1': 'UND',
      '2': 'UNR',
      '3': 'PH',
      '4': 'AU',
      '5': 'WR',
      '6': 'LP',
      '7': 'TAP',
      'UND': 'UND',
      'UNR': 'UNR',
      'PH': 'PH',
      'AU': 'AU',
      'WR': 'WR',
      'LP': 'LP',
      'TAP': 'TAP',
    };

    let selectedJenis: string | undefined = nlu?.entities?.jenisSurat || mapJenis[clean];

    if (!selectedJenis) {
      if (lower.includes('nikah') || lower.includes('resepsi') || lower.includes('pernikahan') || lower.includes('walimah') || lower.includes('manten')) {
        selectedJenis = 'UNR';
      } else if (lower.includes('undangan') || lower.includes('rapat')) {
        selectedJenis = 'UND';
      } else if (lower.includes('permohonan') || lower.includes('narasumber')) {
        selectedJenis = 'PH';
      } else if (lower.includes('audiensi')) {
        selectedJenis = 'AU';
      } else if (lower.includes('wawancara') || lower.includes('liputan')) {
        selectedJenis = 'WR';
      } else if (lower.includes('laporan')) {
        selectedJenis = 'LP';
      } else if (lower.includes('upacara') || lower.includes('protokol')) {
        selectedJenis = 'TAP';
      }
    }

    if (!selectedJenis) {
      return {
        text: `⚠️ Jenis surat belum dikenali.\n\n` +
        `Silakan ketik nama jenis surat (misal: *Undangan*, *Rapat*, *Permohonan*, *Audiensi*):`
      };
    }

    // Generate Nomor Agenda otomatis
    const generatedAgenda = await suratService.generateNomorAgenda(selectedJenis, session.scope);

    sessionService.updateDraft(session.whatsappNumber, {
      jenisSurat: selectedJenis,
      nomorAgenda: generatedAgenda,
    });
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_KONFIRMASI_AGENDA);

    const text =
      `📌 *Nomor Agenda yang digenerate sistem:*\n` +
      `👉 *${generatedAgenda}*\n\n` +
      `Apakah nomor agenda ini sudah sesuai? Anda bisa mengonfirmasi _"sudah sesuai"_ untuk melanjutkan, atau beri tahu saya jika ingin mengisi secara manual ya.`;

    return { text };
  }

  /**
   * Menangani konfirmasi Nomor Agenda
   */
  public async handleKonfirmasiAgenda(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim().toLowerCase();

    if (
      nlu?.entities?.agendaAction === 'CONFIRM' ||
      clean === '1' ||
      clean === 'ya' ||
      clean === 'y' ||
      clean.includes('sesuai') ||
      clean.includes('benar') ||
      clean.includes('oke') ||
      clean.includes('lanjut') ||
      clean.includes('gunakan')
    ) {
      return this.showPilihTipeSurat(session);
    } else if (
      nlu?.entities?.agendaAction === 'MANUAL' ||
      clean === '2' ||
      clean === 'tidak' ||
      clean === 't' ||
      clean.includes('manual') ||
      clean.includes('ubah') ||
      clean.includes('ganti')
    ) {
      sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_INPUT_AGENDA_MANUAL);
      return (
        `✏️ *Input Nomor Agenda Manual*\n` +
        `Silakan ketik Nomor Agenda yang diinginkan (contoh: *${session.draftSurat?.nomorAgenda || 'UND/2026/09/0001'}*):`
      );
    } else {
      return {
        text: `Apakah nomor agenda tersebut sudah sesuai? Silakan jawab _"sudah sesuai"_ atau beri tahu jika ingin input manual ya.`,
      };
    }
  }

  /**
   * Menangani input manual Nomor Agenda
   */
  public async handleInputAgendaManual(session: UserSession, input: string): Promise<BotResponse> {
    const cleanAgenda = input.trim();
    if (cleanAgenda.length < 3) {
      return `⚠️ Nomor Agenda terlalu pendek. Silakan masukkan nomor agenda yang valid:`;
    }

    const isExists = await suratService.isNomorAgendaExists(cleanAgenda, session.scope);
    if (isExists) {
      return (
        `⚠️ Nomor Agenda *${cleanAgenda}* sudah digunakan oleh surat lain di database!\n` +
        `Silakan masukkan nomor agenda lain:`
      );
    }

    sessionService.updateDraft(session.whatsappNumber, { nomorAgenda: cleanAgenda });
    return this.showPilihTipeSurat(session);
  }

  /**
   * Menampilkan pilihan Tipe Surat
   */
  private showPilihTipeSurat(session: UserSession): BotResponse {
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_PILIH_TIPE);
    return {
      text:
        `📑 *Tingkat Klasifikasi / Tipe Surat*\n\n` +
        `Surat ini termasuk klasifikasi yang mana ya?\n\n` +
        `• *Biasa*\n` +
        `• *Rahasia*\n` +
        `• *Penting*\n` +
        `• *Tembusan*\n\n` +
        `Silakan sebutkan tingkat klasifikasinya (misalnya: _Penting_ atau _Biasa_).`,
    };
  }

  /**
   * Menangani pilihan Tipe Surat
   */
  public async handlePilihTipe(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim().toUpperCase();
    const lower = input.trim().toLowerCase();

    const mapTipe: Record<string, string> = {
      '1': 'Biasa',
      '2': 'Rahasia',
      '3': 'Penting',
      '4': 'Tembusan',
      'BIASA': 'Biasa',
      'RAHASIA': 'Rahasia',
      'PENTING': 'Penting',
      'TEMBUSAN': 'Tembusan',
    };

    let tipe: string | undefined = nlu?.entities?.tipeSurat || mapTipe[clean];

    if (!tipe) {
      if (lower.includes('penting')) tipe = 'Penting';
      else if (lower.includes('rahasia')) tipe = 'Rahasia';
      else if (lower.includes('tembusan')) tipe = 'Tembusan';
      else if (lower.includes('biasa')) tipe = 'Biasa';
    }

    if (!tipe) {
      return this.showPilihTipeSurat(session);
    }

    sessionService.updateDraft(session.whatsappNumber, { tipeSurat: tipe });
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_UPLOAD_PDF);

    return (
      `📤 *UNGGAH DOKUMEN SURAT (PDF)*\n\n` +
      `Nomor Agenda: *${session.draftSurat?.nomorAgenda}*\n` +
      `Jenis Surat : *${session.draftSurat?.jenisSurat}* | Tipe: *${tipe}*\n\n` +
      `Silakan kirimkan berkas dokumen surat berformat *PDF* (maks. 20 MB) ke ruang percakapan ini ya.`
    );
  }

  /**
   * Menangani unggah berkas PDF langsung (tanpa melalui menu manual)
   */
  public async handleDirectPdfUpload(
    session: UserSession,
    tempFilePath: string,
    originalFileName: string
  ): Promise<BotResponse> {
    const scanResult = await pdfService.validateAndScanPdf(tempFilePath, originalFileName);

    if (!scanResult.isValid || !scanResult.isSafe) {
      return {
        text:
          `⚠️ *Unggahan Dokumen Ditolak!*\n\n` +
          `Alasan: ${scanResult.errorMessage || 'Berkas PDF tidak memenuhi standar keamanan sistem.'}\n\n` +
          `Silakan unggah kembali dokumen PDF yang valid.`,
      };
    }

    // Ekstraksi teks dari berkas PDF
    const rawPdfText = await pdfService.extractText(tempFilePath);

    // AI Ekstraksi Data Dokumen & Pemahaman Isi Surat (otomatis tangani PDF digital maupun PDF hasil scan fisik/kamera)
    const extractedData = await aiService.extractSuratData(rawPdfText, originalFileName, tempFilePath);

    // Validasi Anti-Duplikasi: Batalkan proses jika nomor surat sudah ada di database
    const extractedNomorSurat = (extractedData.nomorSurat || '').trim();
    if (extractedNomorSurat && extractedNomorSurat !== '-' && extractedNomorSurat.length >= 3) {
      const duplicate = await suratService.findExistingLetterByNomorSurat(extractedNomorSurat, session.scope);
      if (duplicate) {
        console.warn(`[SuratMasukHandler] Menolak upload PDF: Nomor surat "${extractedNomorSurat}" sudah terdaftar di database (Agenda: ${duplicate.agenda_number}).`);
        pdfService.deleteTempPdf(tempFilePath);
        sessionService.resetSession(session.whatsappNumber);
        return this.formatDuplicateNomorSuratResponse(extractedNomorSurat, duplicate, session);
      }
    }

    // Kategori surat hasil pemahaman AI (UND, PH, UNR, WR, AU, TAP, LP)
    const detectedJenis = (extractedData.kategoriSurat || 'UND').toUpperCase();
    const defaultTipe = 'Biasa';

    // Generate Nomor Agenda otomatis berdasarkan kategori surat yang dihasilkan chatbot
    const generatedAgenda = await suratService.generateNomorAgenda(detectedJenis, session.scope);
    const finalFileName = generateLetterFileName(originalFileName);

    const finalPerihal = extractedData.perihal || '-';
    const finalSubject = (extractedData.subject || generateSubjectSummary(finalPerihal, extractedData)).slice(0, 200);

    sessionService.updateDraft(session.whatsappNumber, {
      jenisSurat: detectedJenis,
      tipeSurat: defaultTipe,
      nomorAgenda: generatedAgenda,
      asalInstansi: 'Lainnya',
      tempPdfPath: tempFilePath,
      tempPdfName: originalFileName,
      finalFileName,
      fileSize: scanResult.fileSize,
      extractedData,
      finalPerihal,
      finalSubject,
    });

    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);

    return this.renderExtractedDataReview(session);
  }

  /**
   * Menangani unggah berkas gambar langsung (foto kamera, galeri, atau dokumen gambar)
   */
  public async handleDirectImageUpload(
    session: UserSession,
    tempFilePath: string,
    originalFileName: string
  ): Promise<BotResponse> {
    const scanResult = await imageService.validateAndScanImage(tempFilePath, originalFileName);

    if (!scanResult.isValid || !scanResult.isSafe) {
      return {
        text:
          `⚠️ *Unggahan Gambar Ditolak!*\n\n` +
          `Alasan: ${scanResult.errorMessage || 'Berkas gambar tidak memenuhi standar keamanan sistem.'}\n\n` +
          `Silakan kirimkan kembali gambar surat yang valid (JPG, JPEG, PNG, atau WEBP, maks. 20 MB).`,
      };
    }

    // AI Multimodal Vision Ekstraksi Data Dokumen & Pemahaman Isi Surat dari Gambar
    const extractedData = await aiService.extractSuratFromImage(tempFilePath, originalFileName);

    // Validasi Anti-Duplikasi: Batalkan proses jika nomor surat sudah ada di database
    const extractedNomorSurat = (extractedData.nomorSurat || '').trim();
    if (extractedNomorSurat && extractedNomorSurat !== '-' && extractedNomorSurat.length >= 3) {
      const duplicate = await suratService.findExistingLetterByNomorSurat(extractedNomorSurat, session.scope);
      if (duplicate) {
        console.warn(`[SuratMasukHandler] Menolak upload Gambar: Nomor surat "${extractedNomorSurat}" sudah terdaftar di database (Agenda: ${duplicate.agenda_number}).`);
        pdfService.deleteTempPdf(tempFilePath);
        sessionService.resetSession(session.whatsappNumber);
        return this.formatDuplicateNomorSuratResponse(extractedNomorSurat, duplicate, session);
      }
    }

    // Kategori surat hasil pemahaman AI (UND, PH, UNR, WR, AU, TAP, LP)
    const detectedJenis = (extractedData.kategoriSurat || 'UND').toUpperCase();
    const defaultTipe = 'Biasa';

    // Generate Nomor Agenda otomatis berdasarkan kategori surat yang dihasilkan chatbot
    const generatedAgenda = await suratService.generateNomorAgenda(detectedJenis, session.scope);
    const finalFileName = generateLetterFileName(originalFileName);

    const finalPerihal = extractedData.perihal || '-';
    const finalSubject = (extractedData.subject || generateSubjectSummary(finalPerihal, extractedData)).slice(0, 200);

    sessionService.updateDraft(session.whatsappNumber, {
      jenisSurat: detectedJenis,
      tipeSurat: defaultTipe,
      nomorAgenda: generatedAgenda,
      asalInstansi: 'Lainnya',
      tempPdfPath: tempFilePath,
      tempPdfName: originalFileName,
      finalFileName,
      fileSize: scanResult.fileSize,
      extractedData,
      finalPerihal,
      finalSubject,
    });

    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);

    return this.renderExtractedDataReview(session);
  }

  /**
   * Menangani berkas PDF yang diunggah dari menu manual
   */
  public async handlePdfUpload(
    session: UserSession,
    tempFilePath: string,
    originalFileName: string
  ): Promise<BotResponse> {
    return this.handleDirectPdfUpload(session, tempFilePath, originalFileName);
  }

  /**
   * Menampilkan hasil ekstraksi dokumen ke dalam satu bubble chat untuk dikonfirmasi
   */
  public renderExtractedDataReview(session: UserSession, isUpdated: boolean = false): BotResponse {
    const draft = session.draftSurat;
    const data = draft?.extractedData;
    const agendaDisplay = draft?.nomorAgenda || '-';
    const jenisCode = (draft?.jenisSurat || 'UND').toUpperCase();
    const finalPerihal = draft?.finalPerihal || data?.perihal || '-';
    const finalSubject = (draft?.finalSubject || data?.subject || generateSubjectSummary(finalPerihal, data)).slice(0, 200);

    let picName = data?.picName || '';
    let picPhone = data?.picPhoneNumber || '';
    if ((!picName || picName === '-' || !picPhone || picPhone === '-') && data?.picPengirim && data.picPengirim !== '-') {
      const splitted = splitPicNameAndPhone(data.picPengirim);
      if (!picName || picName === '-') picName = splitted.name;
      if (!picPhone || picPhone === '-') picPhone = splitted.phone;
    }
    if (!picName) picName = '-';
    if (!picPhone) picPhone = '-';

    // Pastikan data sesi terisi nilai PIC definitif agar saat disimpan ke tabel letters & events tidak hilang
    const targetExt = draft?.extractedData;
    if (targetExt) {
      if ((!targetExt.picName || targetExt.picName === '-') && picName !== '-') {
        targetExt.picName = picName;
      }
      if ((!targetExt.picPhoneNumber || targetExt.picPhoneNumber === '-') && picPhone !== '-') {
        targetExt.picPhoneNumber = picPhone;
      }
    }

    const title = isUpdated ? `📄 *DATA SURAT BERHASIL DIPERBARUI*` : `📄 *HASIL ANALISIS & EKSTRAKSI DOKUMEN*`;

    const autoEventPolicy = evaluateSuratAutoEventPolicy({
      kategori: jenisCode,
      nomorAgenda: agendaDisplay,
      dateEvent: data?.dateEvent,
    });
    const isTap = autoEventPolicy.isTapCategory;
    const isLp = autoEventPolicy.isLpCategory;
    const isWr = autoEventPolicy.isWrCategory;
    const isAuWithoutDate = autoEventPolicy.isAuWithoutDate;
    const narasiTayang = isTap
      ? buildNarasiPenayanganTap({
          dateEvent: data?.dateEvent,
          timeEvent: data?.timeEvent,
          placeEvent: data?.placeEvent,
        })
      : '';

    const extractionWarning = data?.extractionFailed
      ? `⚠️ *Catatan:* Dokumen PDF scan kurang terbaca oleh AI otomatis${data.extractionErrorReason ? ` (${data.extractionErrorReason})` : ''}. Sebagian isian diambil dari nama berkas — mohon periksa/lengkapi via *✏️ Koreksi / Edit* sebelum menyimpan.\n\n`
      : '';

    const text =
      `${title}\n\n` +
      extractionWarning +
      `Sistem telah membaca isi surat dan menentukan kategori serta perihalnya:\n\n` +
      `• 📌 *Nomor Agenda* : ${agendaDisplay}\n` +
      `• 📑 *Kategori Surat*: *${jenisCode}*\n` +
      `• 🏷️ *Tipe Klasifikasi*: ${draft?.tipeSurat || 'Biasa'}\n` +
      `• 🔢 *Nomor Surat*   : ${data?.nomorSurat || '-'}\n` +
      `• 📅 *Tanggal Surat* : ${data?.tanggalSurat || '-'}\n` +
      `• ✍️ *Asal Surat*    : ${data?.asalSurat || '-'}\n` +
      `• 📋 *Subject*       : ${finalSubject}\n` +
      `• 📝 *Perihal Resmi* : ${finalPerihal}\n` +
      (!isLp ? `• 🗓️ *Tanggal Acara*   : ${data?.dateEvent && data.dateEvent !== '-' ? data.dateEvent : '-'}\n` : '') +
      (!isLp ? `• ⏰ *Jam Acara*       : ${data?.timeEvent && data.timeEvent !== '-' ? data.timeEvent : '-'}\n` : '') +
      (!isLp ? `• 📍 *Tempat Acara*    : ${data?.placeEvent && data.placeEvent !== '-' ? data.placeEvent : '-'}\n` : '') +
      (isTap ? `• 🎬 *Rencana Tayang*: ${narasiTayang}\n` : '') +
      (isLp ? `• 📅 *Jadwal Acara*  : ⚪ Tidak Masuk Kalender Kegiatan (Kategori LP / Laporan)\n` : '') +
      (isTap ? `• 📅 *Jadwal Acara*  : ⚪ Tidak Masuk Kalender Kegiatan (Kategori TAP / Video Ucapan)\n` : '') +
      (isWr ? `• 📅 *Jadwal Acara*  : ⚪ Tidak Masuk Kalender Kegiatan (Kategori WR / Wawancara)\n` : '') +
      (isAuWithoutDate ? `• 📅 *Jadwal Acara*  : ⚪ Belum Masuk Kalender Kegiatan (Kategori AU Tanpa Tanggal Acara)\n` : '') +
      `• 👤 *Nama PIC*      : ${picName}\n` +
      `• 📞 *Nomor PIC*     : ${picPhone}\n` +
      `• 👤 *Petugas Input* : ${session.userName || 'Petugas Protokol'}\n\n` +
      `Apakah data di atas sudah benar?\n` +
      `👉 Sentuh tombol di bawah atau ketik *Ya* (Simpan) / *Koreksi* / *Batal*.`;

    return {
      text,
      buttons: [
        { id: '1', text: '✅ Simpan Data' },
        { id: '2', text: '✏️ Koreksi / Edit' },
        { id: '3', text: '❌ Batalkan' },
      ],
    };
  }

  /**
   * Menangani respon review data hasil ekstraksi
   */
  public async handleReviewData(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim();
    const lower = clean.toLowerCase();

    // Cek jika pengguna langsung mengirimkan teks template koreksi
    if (clean.includes(':') && this.hasTemplateFields(clean)) {
      return this.handleEditTemplateInput(session, clean);
    }

    // Cek koreksi spesifik / direct field correction (misal: "ubah perihal menjadi ...", "ganti nomor surat jadi ...")
    const directCorrection = await this.handleDirectCorrection(session, clean);
    if (directCorrection) {
      return directCorrection;
    }

    // 1. Konfirmasi YA / BENAR / SIMPAN
    const isConfirm =
      nlu?.entities?.reviewAction === 'CONFIRM' ||
      clean === '1' ||
      lower === 'ya' ||
      lower === 'iya' ||
      lower === 'y' ||
      lower === 'betul' ||
      lower === 'simpan' ||
      lower === 'oke' ||
      lower.includes('benar') ||
      lower.includes('sesuai') ||
      lower.includes('sudah benar') ||
      lower.includes('simpan');

    if (isConfirm) {
      if (!session.draftSurat) {
        sessionService.resetSession(session.whatsappNumber);
        return { text: `⚠️ Draft surat tidak ditemukan. Silakan kirimkan kembali berkas dokumen surat ya.` };
      }

      session.draftSurat.jenisSurat = session.draftSurat.jenisSurat || 'UND';
      session.draftSurat.tipeSurat = session.draftSurat.tipeSurat || 'Biasa';

      const result = await suratService.saveSuratDraft(session.draftSurat, session.userId, session.userName, session.scope);

      if (result.success) {
        const savedFileName = result.fileName || session.draftSurat.finalFileName || session.draftSurat.tempPdfName;
        const savedData = session.draftSurat.extractedData;
        const finalPerihal = session.draftSurat.finalPerihal || savedData?.perihal || '-';
        const finalSubject = (session.draftSurat.finalSubject || savedData?.subject || generateSubjectSummary(finalPerihal, savedData)).slice(0, 200);
        const fileUrl = getLetterFileUrl(savedFileName, session.scope);
        const fileLine = fileUrl ? `• 📎 *Link Berkas*    : ${fileUrl}\n` : '';
        const jenisCode = (session.draftSurat?.jenisSurat || 'UND').toUpperCase();
        const userPenginput = result.createdBy || session.userName || 'Petugas Protokol';
        const waktuInputStr = formatWaktuInputIndo(result.createdAt || new Date());

        sessionService.resetSession(session.whatsappNumber);

        let picName = savedData?.picName || '';
        let picPhone = savedData?.picPhoneNumber || '';
        if ((!picName || picName === '-' || !picPhone || picPhone === '-') && savedData?.picPengirim && savedData.picPengirim !== '-') {
          const splitted = splitPicNameAndPhone(savedData.picPengirim);
          if (!picName || picName === '-') picName = splitted.name;
          if (!picPhone || picPhone === '-') picPhone = splitted.phone;
        }
        if (!picName) picName = '-';
        if (!picPhone) picPhone = '-';

        let conflictNote = '';
        if (result.hasTimeConflict && result.conflictingEvents && result.conflictingEvents.length > 0) {
          const firstConflict = result.conflictingEvents[0];
          const cleanConflictTitle = cleanHtml(firstConflict.title) || firstConflict.title;
          const conflictCount = result.conflictingEvents.length;
          const otherText = conflictCount > 1 ? ` dan ${conflictCount - 1} agenda lainnya` : '';
          conflictNote =
            `\n⚠️ *Perhatian (Jadwal Bersamaan/Bentrok):*\n` +
            `Terdapat agenda kegiatan lain pada waktu yang sama: *${cleanConflictTitle}*${otherText}.\n` +
            `_Jadwal tetap berhasil didaftarkan ke sistem dengan jam yang sama persis sesuai surat masuk._\n`;
        }

        const { jadwalLine, noteFooter } = this.buildJadwalRegistrationNotice({
          result,
          jenisCode,
          dateEvent: savedData?.dateEvent,
          timeEvent: savedData?.timeEvent,
          placeEvent: savedData?.placeEvent,
          isConcise: false,
        });

        return {
          text:
            `✅ *SURAT BERHASIL DISIMPAN KE DATABASE!*\n\n` +
            `Data surat dan berkas fisik telah berhasil diregistrasi ke sistem:\n` +
            `• 📌 *Nomor Agenda*   : ${result.nomorAgenda}\n` +
            fileLine +
            `• 📑 *Kategori Surat* : *${jenisCode}*\n` +
            `• 🏷️ *Tipe Klasifikasi*: ${session.draftSurat?.tipeSurat || 'Biasa'}\n` +
            `• 🔢 *Nomor Surat*  : ${savedData?.nomorSurat || '-'}\n` +
            `• ✍️ *Asal Surat*   : ${savedData?.asalSurat || '-'}\n` +
            `• 📋 *Subject*      : ${finalSubject}\n` +
            `• 📝 *Perihal Resmi*: ${finalPerihal}\n` +
            (savedData?.dateEvent && savedData.dateEvent !== '-' ? `• 🗓️ *Tanggal Acara*   : ${savedData.dateEvent}\n` : '') +
            (savedData?.timeEvent && savedData.timeEvent !== '-' ? `• ⏰ *Jam Acara*       : ${savedData.timeEvent}\n` : '') +
            (savedData?.placeEvent && savedData.placeEvent !== '-' ? `• 📍 *Tempat Acara*    : ${savedData.placeEvent}\n` : '') +
            `• 👤 *Nama PIC*     : ${picName}\n` +
            `• 📞 *Nomor PIC*    : ${picPhone}\n` +
            jadwalLine +
            `• 📂 *Status Disposisi*: 🟡 Belum Ada Disposisi\n` +
            `• 👤 *Diinput Oleh*  : ${userPenginput}\n` +
            `• ⏰ *Waktu Input*   : ${waktuInputStr}\n` +
            conflictNote +
            noteFooter +
            `Bila ada hal lain yang ingin Anda kelola atau cari, silakan beri tahu saya ya. 😊`,
          list: menuHandler.getMainMenuInteractiveList(session.scope, isGufronation(session)),
        };
      } else {
        if (result.isDuplicateNomorSurat && result.duplicateLetter) {
          sessionService.resetSession(session.whatsappNumber);
          return this.formatDuplicateNomorSuratResponse(
            session.draftSurat?.extractedData?.nomorSurat || '-',
            result.duplicateLetter,
            session
          );
        }
        return {
          text: `❌ Gagal menyimpan surat: ${result.message}\n\nKetik *Ya* untuk mencoba menyimpan kembali, atau *Batal*.`,
        };
      }
    }

    // 2. Koreksi / Salah / Edit
    const isKoreksi =
      nlu?.entities?.reviewAction === 'KOREKSI' ||
      clean === '2' ||
      lower === 'salah' ||
      lower === 'tidak' ||
      lower === 't' ||
      lower.includes('koreksi') ||
      lower.includes('ubah') ||
      lower.includes('edit') ||
      lower.includes('ada yang salah') ||
      lower.includes('ganti');

    if (isKoreksi) {
      sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_EDIT_TEMPLATE);
      return this.renderEditTemplatePrompt(session);
    }

    // 3. Pembatalan
    if (clean === '3' || lower === 'batal' || lower.includes('cancel')) {
      await suratService.cancelDraft(session.draftSurat, session.userId, session.scope);
      sessionService.resetSession(session.whatsappNumber);
      return menuHandler.getMainGreeting(
        session,
        `🚫 *REGISTRASI DIBATALKAN*\n\nDraft registrasi surat telah dibatalkan dan berkas sementara telah dibersihkan.`
      );
    }

    // Default jika belum jelas
    return {
      text:
        `Apakah data di atas sudah benar?\n` +
        `👉 Sentuh tombol di bawah atau ketik *Ya* (Simpan) / *Koreksi* / *Batal*.`,
      buttons: [
        { id: '1', text: '✅ Simpan Data' },
        { id: '2', text: '✏️ Koreksi / Edit' },
        { id: '3', text: '❌ Batalkan' },
      ],
    };
  }

  /**
   * Menampilkan template teks koreksi yang bisa disalin langsung oleh pengguna tanpa menu pilihan.
   * Arahan dipisahkan ke bubble chat tersendiri (Bubble 1) dan template murni bersih di bubble chat tersendiri (Bubble 2),
   * sehingga pengguna di WhatsApp tinggal menyalin Bubble 2 tanpa perlu menghapus arahan/catatan manual.
   */
  public renderEditTemplatePrompt(session: UserSession, customGuidePrefix?: string): BotResponse {
    const draft = session.draftSurat;
    const data = draft?.extractedData;
    const perihal = draft?.finalPerihal || data?.perihal || '-';
    const subject = (draft?.finalSubject || data?.subject || generateSubjectSummary(perihal, data)).slice(0, 200);
    const kategori = (draft?.jenisSurat || 'UND').toUpperCase();

    let picName = data?.picName || '';
    let picPhone = data?.picPhoneNumber || '';
    if ((!picName || picName === '-' || !picPhone || picPhone === '-') && data?.picPengirim && data.picPengirim !== '-') {
      const splitted = splitPicNameAndPhone(data.picPengirim);
      if (!picName || picName === '-') picName = splitted.name;
      if (!picPhone || picPhone === '-') picPhone = splitted.phone;
    }
    if (!picName) picName = '-';
    if (!picPhone) picPhone = '-';

    // Pastikan data sesi terisi nilai PIC definitif agar saat disimpan ke tabel letters & events tidak hilang
    const targetExt = draft?.extractedData;
    if (targetExt) {
      if ((!targetExt.picName || targetExt.picName === '-') && picName !== '-') {
        targetExt.picName = picName;
      }
      if ((!targetExt.picPhoneNumber || targetExt.picPhoneNumber === '-') && picPhone !== '-') {
        targetExt.picPhoneNumber = picPhone;
      }
    }

    // Bubble 1: Petunjuk dan Catatan Pengisian
    const guideText =
      (customGuidePrefix ? `${customGuidePrefix}\n\n` : `✏️ *PANDUAN KOREKSI DATA SURAT*\n\n`) +
      `Silakan *salin (copy)* pesan template di bawah ini, ubah data pada bagian yang salah, lalu *langsung kirimkan kembali* ke chat ini tanpa perlu memilih menu:\n\n` +
      `📌 *Catatan Pengisian:*\n` +
      `• *Asal Surat*: Format _Nama Pengirim - Jabatan Singkatan Instansi_ (contoh: Dr. Ir. Rudy Salahuddin, MEM - Deputi Bidang Koordinasi Ekonomi Digital Kemenko Perekonomian)\n` +
      `• *Tanggal Acara*: Tanggal kegiatan (isi *-* jika tidak ada acara)\n` +
      `• *Jam Acara*: Waktu kegiatan (contoh: 09.00 WIB atau *-* jika tidak ada)\n` +
      `• *Tempat Acara*: Lokasi/tempat kegiatan (contoh: Hotel Bidakara Jakarta atau *-* jika tidak ada)\n` +
      `• *Nama PIC*: Nama lengkap narahubung/kontak person (contoh: Budi Santoso atau *-* jika tidak ada)\n` +
      `• *Nomor PIC*: Nomor HP/WhatsApp narahubung (contoh: 081234567890 atau *-* jika tidak ada)\n` +
      `• *Pilihan Kategori*: UND, PH, UNR, AU, WR, TAP, LP\n` +
      `• *Pilihan Tipe*: Biasa, Penting, Rahasia, Tembusan\n\n` +
      `_(Ketik *batal* jika ingin membatalkan)_`;

    // Bubble 2: Template Bersih (Murni Key-Value, Tanpa Arahan/Catatan agar 100% siap disalin dan diedit)
    const cleanTemplateText =
      `Kategori: ${kategori}\n` +
      `Tipe: ${draft?.tipeSurat || 'Biasa'}\n` +
      `Nomor Surat: ${data?.nomorSurat || '-'}\n` +
      `Tanggal Surat: ${data?.tanggalSurat || '-'}\n` +
      `Asal Surat: ${data?.asalSurat || '-'}\n` +
      `Subject: ${subject}\n` +
      `Perihal: ${perihal}\n` +
      `Tanggal Acara: ${data?.dateEvent || '-'}\n` +
      `Jam Acara: ${data?.timeEvent || '-'}\n` +
      `Tempat Acara: ${data?.placeEvent || '-'}\n` +
      `Nama PIC: ${picName}\n` +
      `Nomor PIC: ${picPhone}`;

    return {
      text: `${guideText}\n\n${cleanTemplateText}`,
      messages: [guideText, cleanTemplateText],
    };
  }

  /**
   * Menangani input template yang diedit dan dikirim kembali oleh pengguna
   */
  public async handleEditTemplateInput(session: UserSession, input: string): Promise<BotResponse> {
    const clean = input.trim();
    const lower = clean.toLowerCase();

    if (lower === 'batal' || lower.includes('cancel')) {
      await suratService.cancelDraft(session.draftSurat, session.userId, session.scope);
      sessionService.resetSession(session.whatsappNumber);
      return {
        text: `🚫 *REGISTRASI DIBATALKAN*\n\nDraft registrasi surat telah dibatalkan.`,
      };
    }

    if (!session.draftSurat) {
      sessionService.resetSession(session.whatsappNumber);
      return { text: `⚠️ Draft surat tidak ditemukan. Silakan kirimkan kembali berkas dokumen surat ya.` };
    }

    if (!session.draftSurat.extractedData) {
      session.draftSurat.extractedData = {
        nomorSurat: '-',
        tanggalSurat: '-',
        subject: '-',
        asalSurat: '-',
        event: '-',
        picPengirim: '-',
        perihal: '-',
      };
    }

    const parsed = this.parseSuratTemplate(clean);
    const updatedKeys: string[] = [];

    // Jika pengguna mengubah kategori surat
    if (parsed.kategori && parsed.kategori !== session.draftSurat.jenisSurat) {
      session.draftSurat.jenisSurat = parsed.kategori;
      session.draftSurat.extractedData.kategoriSurat = parsed.kategori as any;
      const newAgenda = await suratService.generateNomorAgenda(parsed.kategori, session.scope);
      session.draftSurat.nomorAgenda = newAgenda;
      updatedKeys.push(`Kategori (${parsed.kategori}) & Nomor Agenda (${newAgenda})`);

      // Jika perihal tidak diisi manual oleh user di koreksi, generate ulang template perihal sesuai kategori baru
      if (!parsed.perihal) {
        const autoPerihal = formatPerihalByTemplate(session.draftSurat.extractedData);
        session.draftSurat.finalPerihal = autoPerihal;
        session.draftSurat.extractedData.perihal = autoPerihal;
        session.draftSurat.extractedData.event = autoPerihal;
        if (!parsed.subject) {
          const autoSubj = generateSubjectSummary(autoPerihal, session.draftSurat.extractedData);
          session.draftSurat.finalSubject = autoSubj;
          session.draftSurat.extractedData.subject = autoSubj;
        }
      }
    }

    if (parsed.nomorSurat) {
      const candidateNomor = parsed.nomorSurat.trim().slice(0, 100);
      if (candidateNomor && candidateNomor !== '-' && candidateNomor.length >= 3) {
        const duplicate = await suratService.findExistingLetterByNomorSurat(candidateNomor, session.scope);
        if (duplicate) {
          console.warn(`[SuratMasukHandler] Menolak koreksi template: Nomor surat "${candidateNomor}" sudah terdaftar di database.`);
          if (session.draftSurat?.tempPdfPath) {
            try {
              pdfService.deleteTempPdf(session.draftSurat.tempPdfPath);
            } catch {}
          }
          sessionService.resetSession(session.whatsappNumber);
          return this.formatDuplicateNomorSuratResponse(candidateNomor, duplicate, session);
        }
      }
      session.draftSurat.extractedData.nomorSurat = candidateNomor;
      updatedKeys.push('Nomor Surat');
    }
    if (parsed.tanggalSurat) {
      session.draftSurat.extractedData.tanggalSurat = parsed.tanggalSurat.trim().slice(0, 50);
      updatedKeys.push('Tanggal Surat');
    }
    if (parsed.asalSurat) {
      session.draftSurat.extractedData.asalSurat = formatAsalSurat(parsed.asalSurat).slice(0, 220);
      updatedKeys.push('Asal Surat');
    }
    if (parsed.tipeSurat) {
      session.draftSurat.tipeSurat = parsed.tipeSurat;
      updatedKeys.push('Tipe Klasifikasi');
    }
    const oldSubject = session.draftSurat.finalSubject || session.draftSurat.extractedData.subject;
    if (parsed.perihal) {
      session.draftSurat.extractedData.perihal = parsed.perihal;
      session.draftSurat.extractedData.event = parsed.perihal;
      session.draftSurat.finalPerihal = parsed.perihal;
      session.draftSurat.extractedData.namaAcara = parsed.perihal;

      // Bila kategori UNR dan user mengubah perihal (misal menambahkan orang tua), sinkronkan mempelai1 dan mempelai2
      if (session.draftSurat.jenisSurat === 'UNR') {
        const unrMatch = parsed.perihal.match(/(?:pernikahan|resepsi)\s+(.+?)\s+(?:dengan|&)\s+(.+)/i);
        if (unrMatch && unrMatch[1] && unrMatch[2]) {
          session.draftSurat.extractedData.mempelai1 = unrMatch[1].trim();
          session.draftSurat.extractedData.mempelai2 = unrMatch[2].trim();
        }
      }
      if (!parsed.subject || parsed.subject === oldSubject) {
        const autoSubj = generateSubjectSummary(parsed.perihal, session.draftSurat.extractedData);
        session.draftSurat.finalSubject = autoSubj;
        session.draftSurat.extractedData.subject = autoSubj;
      }
      updatedKeys.push('Perihal');
    } else if (parsed.event) {
      session.draftSurat.extractedData.event = parsed.event;
      session.draftSurat.extractedData.perihal = parsed.event;
      session.draftSurat.finalPerihal = parsed.event;
      session.draftSurat.extractedData.namaAcara = parsed.event;
      if (!parsed.subject || parsed.subject === oldSubject) {
        const autoSubj = generateSubjectSummary(parsed.event, session.draftSurat.extractedData);
        session.draftSurat.finalSubject = autoSubj;
        session.draftSurat.extractedData.subject = autoSubj;
      }
      updatedKeys.push('Perihal');
    }

    if (parsed.subject && (!parsed.perihal || parsed.subject !== oldSubject)) {
      const cleanSubj = parsed.subject.slice(0, 200);
      session.draftSurat.finalSubject = cleanSubj;
      session.draftSurat.extractedData.subject = cleanSubj;
      if (!updatedKeys.includes('Subject')) updatedKeys.push('Subject');
    }
    if (parsed.dateEvent !== undefined) {
      if (parsed.dateEvent === '-' || /^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(parsed.dateEvent)) {
        session.draftSurat.extractedData.dateEvent = undefined;
      } else {
        session.draftSurat.extractedData.dateEvent = parsed.dateEvent.trim().slice(0, 100);
      }
      updatedKeys.push('Tanggal Acara');
    }
    if (parsed.timeEvent !== undefined) {
      if (parsed.timeEvent === '-' || /^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(parsed.timeEvent)) {
        session.draftSurat.extractedData.timeEvent = undefined;
      } else {
        session.draftSurat.extractedData.timeEvent = parsed.timeEvent.trim().slice(0, 100);
      }
      updatedKeys.push('Jam Acara');
    }
    if (parsed.placeEvent !== undefined) {
      const sanitizedPlace = sanitizePlaceEvent(
        parsed.placeEvent,
        session.draftSurat.finalPerihal || session.draftSurat.extractedData.perihal,
        session.draftSurat.extractedData.namaAcara
      );
      if (!sanitizedPlace || sanitizedPlace === '-' || /^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(sanitizedPlace)) {
        session.draftSurat.extractedData.placeEvent = undefined;
      } else {
        session.draftSurat.extractedData.placeEvent = sanitizedPlace.slice(0, 220);
      }
      updatedKeys.push('Tempat Acara');
    }
    if (parsed.picName) {
      const cleanPicName = normalizeUnicodeText(parsed.picName).slice(0, 100);
      session.draftSurat.extractedData.picName = cleanPicName;
      // Jika picName mengandung nomor telepon dan picPhoneNumber belum terisi, ekstrak nomornya
      const splittedFromName = splitPicNameAndPhone(cleanPicName);
      if (splittedFromName.phone !== '-' && (!parsed.picPhoneNumber || parsed.picPhoneNumber === '-')) {
        const cleanPhone = cleanPhoneNumber(splittedFromName.phone);
        session.draftSurat.extractedData.picPhoneNumber = (cleanPhone !== '-' ? cleanPhone : splittedFromName.phone).slice(0, 50);
        if (splittedFromName.name !== '-') {
          session.draftSurat.extractedData.picName = splittedFromName.name.slice(0, 100);
        }
      }
      updatedKeys.push('Nama PIC');
    }
    if (parsed.picPhoneNumber) {
      const splittedFromPhone = splitPicNameAndPhone(parsed.picPhoneNumber);
      const candidatePhone = splittedFromPhone.phone !== '-' ? splittedFromPhone.phone : parsed.picPhoneNumber;
      const cleanPhone = cleanPhoneNumber(candidatePhone);
      const finalPhone = (cleanPhone !== '-' ? cleanPhone : normalizeUnicodeText(candidatePhone)).slice(0, 50);
      session.draftSurat.extractedData.picPhoneNumber = finalPhone;
      // Jika di baris nomor PIC ternyata ada nama orangnya (misal "081234567890 (Budi)") dan picName belum diisi:
      if (splittedFromPhone.name !== '-' && (!session.draftSurat.extractedData.picName || session.draftSurat.extractedData.picName === '-')) {
        session.draftSurat.extractedData.picName = splittedFromPhone.name.slice(0, 100);
      }
      updatedKeys.push('Nomor PIC');
    }
    if (parsed.picPengirim && !parsed.picName && !parsed.picPhoneNumber) {
      const splitted = splitPicNameAndPhone(parsed.picPengirim);
      session.draftSurat.extractedData.picName = splitted.name.slice(0, 100);
      const cleanPhone = cleanPhoneNumber(splitted.phone);
      session.draftSurat.extractedData.picPhoneNumber = (cleanPhone !== '-' ? cleanPhone : splitted.phone).slice(0, 50);
      session.draftSurat.extractedData.picPengirim = parsed.picPengirim.trim().slice(0, 100);
      updatedKeys.push('PIC');
    } else if (parsed.picName || parsed.picPhoneNumber) {
      const curN = session.draftSurat.extractedData.picName && session.draftSurat.extractedData.picName !== '-'
        ? session.draftSurat.extractedData.picName
        : '';
      const curP = session.draftSurat.extractedData.picPhoneNumber && session.draftSurat.extractedData.picPhoneNumber !== '-'
        ? session.draftSurat.extractedData.picPhoneNumber
        : '';
      session.draftSurat.extractedData.picPengirim = formatCombinedPic(curN, curP);
    }

    // Jika pengguna tidak menggunakan format key-value sama sekali:
    if (updatedKeys.length === 0) {
      if (lower === 'ya' || lower === 'simpan' || lower === 'benar') {
        return this.handleReviewData(session, clean);
      }

      // Cek koreksi spesifik langsung (misal: "ubah perihal menjadi ...", "ganti nomor surat jadi ...")
      const directCorr = await this.handleDirectCorrection(session, clean);
      if (directCorr) {
        return directCorr;
      }

      // Cek apakah pengguna mengetikkan nomor telepon atau PIC secara langsung (misal: "081234567890" atau "Nomor PIC 081234567890")
      const directPic = this.handleDirectPicInput(session, clean);
      if (directPic) {
        return directPic;
      }

      return this.renderEditTemplatePrompt(session, `⚠️ *Format perubahan belum dikenali.*`);
    }

    // Kembali ke state REVIEW_DATA dengan tampilan hasil pembaruan
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);
    return this.renderExtractedDataReview(session, true);
  }

  /**
   * Menangani koreksi langsung (misal: "ubah perihal menjadi ...", "ganti nomor surat jadi ...", "perihal: ...")
   * tanpa mengharuskan pengguna menyalin seluruh template koreksi.
   */
  public async handleDirectCorrection(session: UserSession, input: string): Promise<BotResponse | null> {
    if (!session.draftSurat) return null;
    const clean = input.trim();
    if (!clean) return null;

    let targetField = '';
    let targetValue = '';

    const match1 = clean.match(/^(?:ubah|ganti|koreksi|set|edit)\s+([a-zA-Z\s/]+?)\s*(?:menjadi|ke|jadi|\:|\=)\s*(.+)$/i);
    if (match1) {
      targetField = match1[1].trim().toLowerCase();
      targetValue = match1[2].trim();
    } else {
      const match2 = clean.match(/^(?:ubah|ganti|koreksi|set|edit)\s+(perihal\s+resmi|perihal|subject|subjek|nomor\s+surat|no\s+surat|tanggal\s+surat|tgl\s+surat|asal\s+surat|pengirim|tanggal\s+acara|tgl\s+acara|jam\s+acara|waktu\s+acara|tempat\s+acara|lokasi\s+acara|lokasi|tempat|nama\s+pic|nomor\s+pic|no\s+pic|kontak\s+pic|pic|kategori|jenis|tipe)\s+(.+)$/i);
      if (match2) {
        targetField = match2[1].trim().toLowerCase();
        targetValue = match2[2].trim();
      }
    }

    if (!targetField || !targetValue) {
      const colonIdx = clean.indexOf(':');
      if (colonIdx > 0 && colonIdx < 35) {
        const potentialKey = clean.slice(0, colonIdx)
          .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji}\u200B-\u200D\uFE0F.*_•\-#()\[\]]/gu, '')
          .trim()
          .toLowerCase();
        const potentialVal = clean.slice(colonIdx + 1).trim();
        if (potentialVal && this.hasTemplateFields(potentialKey)) {
          targetField = potentialKey;
          targetValue = potentialVal;
        }
      }
    }

    if (!targetField || !targetValue) return null;

    let templateKey = 'Perihal';
    if (targetField.includes('perihal') || targetField === 'hal') templateKey = 'Perihal';
    else if (targetField.includes('subject') || targetField.includes('subjek') || targetField.includes('judul')) templateKey = 'Subject';
    else if (targetField.includes('nomor') || targetField.includes('no surat')) templateKey = 'Nomor Surat';
    else if (targetField.includes('tanggal surat') || targetField.includes('tgl surat')) templateKey = 'Tanggal Surat';
    else if (targetField.includes('asal') || targetField.includes('pengirim') || targetField.includes('instansi')) templateKey = 'Asal Surat';
    else if (targetField.includes('tanggal acara') || targetField.includes('tgl acara') || targetField.includes('date event')) templateKey = 'Tanggal Acara';
    else if (targetField.includes('jam') || targetField.includes('waktu') || targetField.includes('pukul')) templateKey = 'Jam Acara';
    else if (targetField.includes('tempat') || targetField.includes('lokasi') || targetField.includes('venue')) templateKey = 'Tempat Acara';
    else if (targetField.includes('nama pic') || targetField === 'nama') templateKey = 'Nama PIC';
    else if (targetField.includes('nomor pic') || targetField.includes('no pic') || targetField.includes('telepon') || targetField.includes('hp') || targetField.includes('wa')) templateKey = 'Nomor PIC';
    else if (targetField.includes('kategori') || targetField.includes('jenis')) templateKey = 'Kategori';
    else if (targetField.includes('tipe') || targetField.includes('klasifikasi')) templateKey = 'Tipe';
    else return null;

    const pseudoTemplate = `${templateKey}: ${targetValue}`;
    return this.handleEditTemplateInput(session, pseudoTemplate);
  }

  /**
   * Menangani input langsung nomor PIC atau nama+nomor PIC tanpa format template key-value
   * (contoh: "Nomor PIC 081234567890", "081234567890", "PIC Budi 081234567890", "No HP 081234567890")
   */
  public handleDirectPicInput(session: UserSession, input: string): BotResponse | null {
    if (!session.draftSurat) return null;
    if (!session.draftSurat.extractedData) {
      session.draftSurat.extractedData = {
        nomorSurat: '-',
        tanggalSurat: '-',
        subject: '-',
        asalSurat: '-',
        event: '-',
        picPengirim: '-',
        perihal: '-',
      };
    }

    const splitted = splitPicNameAndPhone(input);
    if (splitted.phone === '-') {
      return null;
    }

    const cleanPhone = cleanPhoneNumber(splitted.phone);
    const finalPhone = cleanPhone !== '-' ? cleanPhone : splitted.phone;

    session.draftSurat.extractedData.picPhoneNumber = finalPhone.slice(0, 50);

    if (splitted.name && splitted.name !== '-') {
      session.draftSurat.extractedData.picName = splitted.name.slice(0, 100);
    }

    const curN = session.draftSurat.extractedData.picName && session.draftSurat.extractedData.picName !== '-'
      ? session.draftSurat.extractedData.picName
      : '';
    session.draftSurat.extractedData.picPengirim = formatCombinedPic(curN, finalPhone);

    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);
    return this.renderExtractedDataReview(session, true);
  }

  /**
   * Mengecek apakah teks mengandung kata kunci template surat
   */
  public hasTemplateFields(text: string): boolean {
    const lower = text.toLowerCase();
    return (
      lower.includes('kategori') ||
      lower.includes('jenis') ||
      lower.includes('nomor surat') ||
      lower.includes('tanggal surat') ||
      lower.includes('asal surat') ||
      lower.includes('pengirim') ||
      lower.includes('penandatangan') ||
      lower.includes('ttd') ||
      lower.includes('subject') ||
      lower.includes('subjek') ||
      lower.includes('perihal') ||
      lower.includes('event') ||
      lower.includes('tanggal acara') ||
      lower.includes('tgl acara') ||
      lower.includes('jam acara') ||
      lower.includes('jam kegiatan') ||
      lower.includes('jam event') ||
      lower.includes('time event') ||
      lower.includes('waktu acara') ||
      lower.includes('tempat acara') ||
      lower.includes('tempat kegiatan') ||
      lower.includes('tempat event') ||
      lower.includes('lokasi acara') ||
      lower.includes('lokasi kegiatan') ||
      lower.includes('lokasi event') ||
      lower.includes('place event') ||
      lower.includes('tempat') ||
      lower.includes('lokasi') ||
      lower.includes('venue') ||
      lower.includes('pukul') ||
      lower.includes('jam') ||
      lower.includes('date event') ||
      lower.includes('tanggal kegiatan') ||
      lower.includes('nama pic') ||
      lower.includes('nomor pic') ||
      lower.includes('no pic') ||
      lower.includes('nomor wa') ||
      lower.includes('no wa') ||
      lower.includes('nomor hp') ||
      lower.includes('no hp') ||
      lower.includes('nomor telp') ||
      lower.includes('no telp') ||
      lower.includes('nomor telepon') ||
      lower.includes('no telepon') ||
      lower.includes('telepon pic') ||
      lower.includes('hp pic') ||
      lower.includes('wa pic') ||
      lower.includes('kontak pic') ||
      lower.includes('whatsapp') ||
      lower.includes('handphone') ||
      lower.includes('phone') ||
      lower.includes('cp') ||
      lower.includes('narahubung') ||
      lower.includes('kontak') ||
      lower.includes('pic')
    );
  }

  /**
   * Parsing teks template berformat key: value yang dikirim kembali oleh pengguna
   */
  public parseSuratTemplate(text: string): {
    kategori?: string;
    tipeSurat?: string;
    nomorSurat?: string;
    tanggalSurat?: string;
    asalSurat?: string;
    subject?: string;
    perihal?: string;
    event?: string;
    dateEvent?: string;
    timeEvent?: string;
    placeEvent?: string;
    picPengirim?: string;
    picName?: string;
    picPhoneNumber?: string;
  } {
    const result: {
      kategori?: string;
      tipeSurat?: string;
      nomorSurat?: string;
      tanggalSurat?: string;
      asalSurat?: string;
      subject?: string;
      perihal?: string;
      event?: string;
      dateEvent?: string;
      timeEvent?: string;
      placeEvent?: string;
      picPengirim?: string;
      picName?: string;
      picPhoneNumber?: string;
    } = {};

    let lastField: string | null = null;
    const normalizedText = normalizeUnicodeText(text);
    const lines = normalizedText.split('\n');
    for (const rawLine of lines) {
      let line = rawLine.trim();
      if (!line) continue;

      // Normalisasi titik dua unicode (full-width colon ： \uFF1A menjadi :)
      line = line.replace(/\uFF1A/g, ':');

      // Abaikan baris pembungkus markdown atau instruksi dalam kurung
      if (/^_\s*\(.*?\)\s*_$/.test(line) || /^\(.*?\)$/.test(line)) continue;

      // Bersihkan dekorator awal baris, emoji, bullet, underscore, tanda bintang
      const lowerClean = line
        .toLowerCase()
        .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji}\u200B-\u200D\uFE0F.*_•\-#()\[\]]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (
        lowerClean.startsWith('format ') ||
        lowerClean.startsWith('pilihan ') ||
        lowerClean.startsWith('panduan ') ||
        lowerClean.startsWith('catatan') ||
        lowerClean.startsWith('petunjuk ') ||
        lowerClean.startsWith('contoh ') ||
        lowerClean.startsWith('keterangan ') ||
        lowerClean.startsWith('silakan ') ||
        lowerClean.startsWith('cukup salin') ||
        lowerClean.startsWith('template ') ||
        lowerClean.startsWith('ketik ') ||
        lowerClean.startsWith('atau ketik ')
      ) {
        continue;
      }

      // Baris field harus memiliki tanda titik dua ':'
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) {
        // Dukung kelanjutan multiline jika baris sebelumnya adalah field teks panjang (perihal, asalSurat, subject, placeEvent)
        if (lastField && (result as any)[lastField]) {
          const curVal = (result as any)[lastField];
          if (typeof curVal === 'string' && !curVal.startsWith('http')) {
            const cleanAppend = line.replace(/^[\*\_'"“‘`]+|[\*\_'"”’`]+$/g, '').trim();
            if (cleanAppend && !cleanAppend.toLowerCase().startsWith('ketik')) {
              (result as any)[lastField] = `${curVal} ${cleanAppend}`.replace(/\s+/g, ' ').trim();
            }
          }
        }
        continue;
      }

      // Bersihkan emoji, piktograf, bullet, bintang, tanda pagar, tanda kurung, dll. dari nama field (key)
      const rawKey = normalizeUnicodeText(line.slice(0, colonIdx))
        .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji}\u200B-\u200D\uFE0F.*_•\-#()\[\]]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

      // Bersihkan dekorator markdown (*, _, `, ', ", kurung sudut) dari nilai (value)
      const rawVal = normalizeUnicodeText(line.slice(colonIdx + 1))
        .replace(/^[\*\_'"“‘`]+|[\*\_'"”’`]+$/g, '')
        .trim();

      if (!rawVal) continue;

      // Abaikan jika key diawali kata panduan
      if (
        rawKey.startsWith('format ') ||
        rawKey.startsWith('pilihan ') ||
        rawKey.startsWith('panduan ') ||
        rawKey.startsWith('catatan') ||
        rawKey.startsWith('petunjuk ') ||
        rawKey.startsWith('contoh ') ||
        rawKey.startsWith('keterangan ') ||
        rawKey.startsWith('nb')
      ) {
        continue;
      }

      // Abaikan jika value berisi teks petunjuk bawaan template
      const lowerVal = rawVal.toLowerCase();
      if (
        lowerVal.includes('nama individu/pejabat') ||
        lowerVal.includes('penandatangan di paling bawah') ||
        lowerVal.includes('penandatangan di bagian bawah') ||
        lowerVal.includes('isi jika surat memuat') ||
        lowerVal.includes('cukup salin teks') ||
        lowerVal.includes('ketik batal')
      ) {
        continue;
      }

      // 1. Kategori / Jenis Surat
      if (
        rawKey === 'kategori' ||
        rawKey === 'kategori surat' ||
        rawKey === 'jenis' ||
        rawKey === 'jenis surat' ||
        rawKey === 'kategori/jenis surat'
      ) {
        // Jika nilai berupa daftar opsi berkoma atau '-', abaikan
        if (rawVal === '-' || rawVal.includes(',')) continue;

        const valUpper = rawVal.toUpperCase();
        const validCodes = ['UND', 'PH', 'UNR', 'AU', 'WR', 'TAP', 'LP'];
        if (validCodes.includes(valUpper)) {
          result.kategori = valUpper;
        } else if (valUpper === 'NIKAH' || valUpper.includes('PERNIKAHAN')) {
          result.kategori = 'UNR';
        } else if (
          valUpper.includes('SAMBUTAN') ||
          valUpper.includes('NARASUMBER') ||
          valUpper.includes('PERMOHONAN HADIR')
        ) {
          result.kategori = 'PH';
        } else if (valUpper.includes('AUDIENSI')) {
          result.kategori = 'AU';
        } else if (valUpper.includes('WAWANCARA') || valUpper.includes('LIPUTAN')) {
          result.kategori = 'WR';
        } else if (valUpper.includes('UCAPAN') || valUpper.includes('VIDEO')) {
          result.kategori = 'TAP';
        } else if (valUpper.includes('UNDANGAN') || valUpper.includes('RAPAT')) {
          result.kategori = 'UND';
        } else if (valUpper.includes('LAPORAN')) {
          result.kategori = 'LP';
        }
        lastField = 'kategori';
      }
      // 1b. Tipe Klasifikasi Surat
      else if (
        rawKey === 'tipe' ||
        rawKey === 'tipe surat' ||
        rawKey === 'klasifikasi' ||
        rawKey === 'tipe klasifikasi' ||
        rawKey === 'tingkat klasifikasi' ||
        rawKey === 'sifat' ||
        rawKey === 'sifat surat'
      ) {
        if (rawVal !== '-') {
          let cleanTipe = rawVal.trim();
          if (/biasa/i.test(cleanTipe)) cleanTipe = 'Biasa';
          else if (/rahasia/i.test(cleanTipe)) cleanTipe = 'Rahasia';
          else if (/penting/i.test(cleanTipe)) cleanTipe = 'Penting';
          else if (/tembusan/i.test(cleanTipe)) cleanTipe = 'Tembusan';
          result.tipeSurat = cleanTipe;
          lastField = 'tipeSurat';
        }
      }
      // 2. Nomor Surat
      else if (
        rawKey === 'nomor surat' ||
        rawKey === 'no surat' ||
        rawKey === 'nomor' ||
        rawKey === 'no'
      ) {
        if (rawVal !== '-') {
          result.nomorSurat = rawVal;
          lastField = 'nomorSurat';
        }
      }
      // 3. Tanggal Surat
      else if (
        rawKey === 'tanggal surat' ||
        rawKey === 'tgl surat' ||
        rawKey === 'tanggal' ||
        rawKey === 'tgl'
      ) {
        if (rawVal !== '-') {
          result.tanggalSurat = rawVal;
          lastField = 'tanggalSurat';
        }
      }
      // 4. Asal Surat
      else if (
        rawKey === 'asal surat' ||
        rawKey === 'asal' ||
        rawKey === 'pengirim' ||
        rawKey === 'penandatangan' ||
        rawKey === 'asal instansi' ||
        rawKey === 'instansi'
      ) {
        if (rawVal !== '-') {
          result.asalSurat = formatAsalSurat(rawVal);
          lastField = 'asalSurat';
        }
      }
      // 5. Subject
      else if (
        rawKey === 'subject' ||
        rawKey === 'subjek' ||
        rawKey === 'judul' ||
        rawKey === 'ringkasan' ||
        rawKey === 'subject surat' ||
        rawKey === 'subjek surat' ||
        rawKey === 'judul surat'
      ) {
        if (rawVal !== '-') {
          result.subject = rawVal.slice(0, 200);
          lastField = 'subject';
        }
      }
      // 6. Perihal
      else if (
        rawKey === 'perihal' ||
        rawKey === 'hal' ||
        rawKey === 'perihal resmi' ||
        rawKey === 'perihal surat' ||
        rawKey === 'hal surat' ||
        rawKey === 'isi perihal' ||
        rawKey === 'perihal/hal' ||
        rawKey.includes('perihal') ||
        rawKey.includes('hal surat')
      ) {
        if (rawVal !== '-') {
          result.perihal = rawVal;
          lastField = 'perihal';
        }
      }
      // 7. Tanggal Acara (dateEvent)
      else if (
        rawKey === 'tanggal acara' ||
        rawKey === 'tgl acara' ||
        rawKey === 'tanggal kegiatan' ||
        rawKey === 'tgl kegiatan' ||
        rawKey === 'date event' ||
        rawKey === 'tanggal event' ||
        rawKey === 'tgl event' ||
        rawKey === 'waktu / tgl acara' ||
        rawKey === 'waktu/tgl acara'
      ) {
        result.dateEvent = rawVal;
        lastField = 'dateEvent';
      }
      // 7b. Jam Acara (timeEvent)
      else if (
        rawKey === 'jam acara' ||
        rawKey === 'jam kegiatan' ||
        rawKey === 'jam event' ||
        rawKey === 'time event' ||
        rawKey === 'jam pelaksanaan' ||
        rawKey === 'waktu pelaksanaan' ||
        rawKey === 'pukul' ||
        rawKey === 'jam'
      ) {
        result.timeEvent = rawVal;
        lastField = 'timeEvent';
        // Jika ada format tanggal di dalam rawVal, pisahkan juga ke dateEvent bila belum terisi
        const rangeCheck = parseIndonesianDateEventRange(rawVal);
        if (rangeCheck.startDate && !result.dateEvent) {
          result.dateEvent = cleanDateStringFromTime(rawVal);
        }
      }
      // 7c. Waktu Acara / Waktu Kegiatan / Jadwal (bisa tanggal atau jam tergantung format nilai)
      else if (
        rawKey === 'waktu acara' ||
        rawKey === 'waktu kegiatan' ||
        rawKey === 'waktu' ||
        rawKey === 'jadwal acara' ||
        rawKey === 'jadwal kegiatan' ||
        rawKey === 'jadwal'
      ) {
        lastField = 'timeEvent';
        const hasTime = /\b(?:pukul|\d{1,2}[:.]\d{2}|wib|wita|wit)\b/i.test(rawVal);
        const dateCheck = parseIndonesianDateEventRange(rawVal);

        if (hasTime && dateCheck.startDate) {
          // Mengandung tanggal DAN jam sekaligus (misal: "15 Oktober 2026, 09.00 WIB")
          if (!result.dateEvent) {
            result.dateEvent = cleanDateStringFromTime(rawVal);
          }
          if (!result.timeEvent) {
            const timeMatch = rawVal.match(/\b(?:\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:-|s\.?d\.?|sampai)\s*\d{1,2}[:.]\d{2})?\s*(?:WIB|WITA|WIT)?|pukul\s*\d{1,2}[:.]\d{2}|jam\s*\d{1,2}[:.]\d{2})\b/i);
            result.timeEvent = timeMatch ? timeMatch[0].trim() : rawVal;
          }
        } else if (hasTime) {
          result.timeEvent = rawVal;
        } else {
          result.dateEvent = rawVal;
          lastField = 'dateEvent';
        }
      }
      // 7d. Tempat Acara / Lokasi (placeEvent)
      else if (
        rawKey === 'tempat acara' ||
        rawKey === 'tempat kegiatan' ||
        rawKey === 'tempat event' ||
        rawKey === 'lokasi acara' ||
        rawKey === 'lokasi kegiatan' ||
        rawKey === 'lokasi event' ||
        rawKey === 'place event' ||
        rawKey === 'tempat' ||
        rawKey === 'lokasi' ||
        rawKey === 'venue' ||
        rawKey === 'ruang' ||
        rawKey === 'ruangan'
      ) {
        result.placeEvent = rawVal;
        lastField = 'placeEvent';
      }
      // 8. Event / Nama Acara
      else if (
        rawKey === 'event' ||
        rawKey === 'acara' ||
        rawKey === 'kegiatan' ||
        rawKey === 'nama acara' ||
        rawKey === 'nama kegiatan'
      ) {
        if (rawVal !== '-') {
          result.event = rawVal;
          lastField = 'event';
        }
      }
      // 9. Nama PIC
      else if (
        rawKey === 'nama pic' ||
        rawKey === 'pic name' ||
        rawKey === 'nama kontak' ||
        rawKey === 'nama narahubung' ||
        rawKey === 'nama cp' ||
        rawKey === 'nama contact person' ||
        rawKey === 'nama pic / narahubung' ||
        rawKey === 'nama pic/narahubung' ||
        rawKey === 'pic / narahubung' ||
        rawKey === 'pic/narahubung' ||
        rawKey === 'nama kontak person' ||
        rawKey === 'nama kontak pic' ||
        (rawKey.includes('nama') && (rawKey.includes('pic') || rawKey.includes('kontak') || rawKey.includes('narahubung') || rawKey.includes('cp')))
      ) {
        // Bersihkan awalan strip, colon, atau bullet jika ada
        const cleanVal = rawVal.replace(/^[\s\-:–—•*#|]+/, '').trim();
        if (cleanVal && cleanVal !== '-' && !/^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(cleanVal)) {
          const splitted = splitPicNameAndPhone(cleanVal);
          if (splitted.phone !== '-' && !result.picPhoneNumber) {
            result.picPhoneNumber = cleanPhoneNumber(splitted.phone);
            result.picName = splitted.name !== '-' ? splitted.name : cleanVal;
          } else {
            result.picName = cleanVal;
          }
        }
      }
      // 10. Nomor PIC / Nomor Telepon / WhatsApp / HP / Kontak
      else if (
        rawKey === 'nomor pic' ||
        rawKey === 'no pic' ||
        rawKey === 'nomor telepon pic' ||
        rawKey === 'no telepon pic' ||
        rawKey === 'telepon pic' ||
        rawKey === 'nomor telp pic' ||
        rawKey === 'no telp pic' ||
        rawKey === 'telp pic' ||
        rawKey === 'nomor hp pic' ||
        rawKey === 'no hp pic' ||
        rawKey === 'hp pic' ||
        rawKey === 'nomor wa pic' ||
        rawKey === 'no wa pic' ||
        rawKey === 'wa pic' ||
        rawKey === 'whatsapp pic' ||
        rawKey === 'nomor whatsapp pic' ||
        rawKey === 'no whatsapp pic' ||
        rawKey === 'nomor kontak pic' ||
        rawKey === 'no kontak pic' ||
        rawKey === 'kontak pic' ||
        rawKey === 'pic phone' ||
        rawKey === 'pic phone number' ||
        rawKey === 'pic number' ||
        rawKey === 'phone pic' ||
        rawKey === 'pic kontak' ||
        rawKey === 'kontak' ||
        rawKey === 'nomor kontak' ||
        rawKey === 'no kontak' ||
        rawKey === 'nomor hp' ||
        rawKey === 'no hp' ||
        rawKey === 'hp' ||
        rawKey === 'nomor wa' ||
        rawKey === 'no wa' ||
        rawKey === 'wa' ||
        rawKey === 'whatsapp' ||
        rawKey === 'nomor whatsapp' ||
        rawKey === 'no whatsapp' ||
        rawKey === 'nomor telp' ||
        rawKey === 'no telp' ||
        rawKey === 'telp' ||
        rawKey === 'nomor telepon' ||
        rawKey === 'no telepon' ||
        rawKey === 'telepon' ||
        rawKey === 'phone' ||
        rawKey === 'handphone' ||
        rawKey === 'no handphone' ||
        rawKey === 'nomor handphone' ||
        rawKey === 'nomor narahubung' ||
        rawKey === 'no narahubung' ||
        rawKey === 'kontak narahubung' ||
        rawKey === 'hp narahubung' ||
        rawKey === 'wa narahubung' ||
        rawKey === 'telepon narahubung' ||
        rawKey === 'nomor cp' ||
        rawKey === 'no cp' ||
        rawKey === 'cp phone' ||
        rawKey.includes('nomor pic') ||
        rawKey.includes('no pic') ||
        rawKey.includes('wa pic') ||
        rawKey.includes('hp pic') ||
        rawKey.includes('telepon pic') ||
        rawKey.includes('kontak pic') ||
        rawKey.includes('no hp') ||
        rawKey.includes('nomor hp') ||
        rawKey.includes('no wa') ||
        rawKey.includes('nomor wa') ||
        rawKey.includes('no telp') ||
        rawKey.includes('nomor telp') ||
        rawKey.includes('no telepon') ||
        rawKey.includes('nomor telepon') ||
        rawKey.includes('whatsapp') ||
        rawKey.includes('handphone') ||
        (rawKey.includes('kontak') && !rawKey.includes('nama'))
      ) {
        // Bersihkan sisa strip atau colon bawaan template (misal "- 081234567890" atau ": 081234567890")
        const cleanVal = rawVal.replace(/^[\s\-:–—•*#|]+/, '').trim();
        if (cleanVal && cleanVal !== '-' && !/^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(cleanVal)) {
          const splitted = splitPicNameAndPhone(cleanVal);
          if (splitted.phone !== '-') {
            result.picPhoneNumber = cleanPhoneNumber(splitted.phone);
            if (splitted.name !== '-' && !result.picName) {
              result.picName = splitted.name;
            }
          } else {
            const cleaned = cleanPhoneNumber(cleanVal);
            result.picPhoneNumber = cleaned !== '-' ? cleaned : cleanVal;
          }
        }
      }
      // 11. PIC gabungan / Kontak
      else if (
        rawKey === 'pic' ||
        rawKey === 'kontak' ||
        rawKey === 'narahubung' ||
        rawKey === 'cp' ||
        rawKey === 'contact person' ||
        rawKey === 'pic pengirim' ||
        rawKey === 'pic & kontak' ||
        rawKey === 'pic kontak' ||
        rawKey === 'pic / kontak' ||
        rawKey.includes('pic') ||
        rawKey.includes('narahubung')
      ) {
        const cleanVal = rawVal.replace(/^[\s\-:–—•*#|]+/, '').trim();
        if (cleanVal && cleanVal !== '-' && !/^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(cleanVal)) {
          result.picPengirim = cleanVal;
          const splitted = splitPicNameAndPhone(cleanVal);
          if (splitted.name && splitted.name !== '-' && !result.picName) result.picName = splitted.name;
          if (splitted.phone && splitted.phone !== '-' && !result.picPhoneNumber) {
            result.picPhoneNumber = cleanPhoneNumber(splitted.phone);
          }
        }
      }
    }

    return result;
  }

  /**
   * Menangani pemilihan field yang ingin dikoreksi
   */
  public async handlePilihFieldKoreksi(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim();
    const lower = clean.toLowerCase();

    if (
      nlu?.entities?.fieldToEdit === 'LANJUT' ||
      clean === '0' ||
      lower.includes('selesai') ||
      lower.includes('lanjut') ||
      lower.includes('batal')
    ) {
      sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);
      return this.renderExtractedDataReview(session);
    }

    const fieldMap: Record<string, { key: string; label: string }> = {
      '1': { key: 'tanggalSurat', label: 'Tanggal Surat' },
      '2': { key: 'nomorSurat', label: 'Nomor Surat' },
      '3': { key: 'subject', label: 'Subject (Ringkasan)' },
      '4': { key: 'perihal', label: 'Perihal Resmi' },
      '5': { key: 'asalSurat', label: 'Asal Surat (Nama Pengirim - Jabatan Singkatan Instansi)' },
      '6': { key: 'dateEvent', label: 'Tanggal Acara' },
      '7': { key: 'timeEvent', label: 'Jam Acara' },
      '8': { key: 'placeEvent', label: 'Tempat Acara' },
      '9': { key: 'picName', label: 'Nama PIC' },
      '10': { key: 'picPhoneNumber', label: 'Nomor Kontak PIC' },
      '11': { key: 'jenisSurat', label: 'Kategori / Jenis Surat' },
      '12': { key: 'tipeSurat', label: 'Tipe / Klasifikasi' },
    };

    let target: { key: string; label: string } | undefined = fieldMap[clean];

    if (!target) {
      if (lower.includes('tanggal surat') || lower.includes('tgl surat') || (lower.includes('tanggal') && !lower.includes('acara') && !lower.includes('kegiatan') && !lower.includes('event'))) target = fieldMap['1'];
      else if (lower.includes('nomor surat') || lower.includes('no surat') || (lower.includes('nomor') && !lower.includes('pic'))) target = fieldMap['2'];
      else if (lower.includes('subject') || lower.includes('subjek') || lower.includes('judul')) target = fieldMap['3'];
      else if (lower.includes('perihal') || lower.includes('hal')) target = fieldMap['4'];
      else if (lower.includes('asal') || lower.includes('pengirim') || lower.includes('penandatangan') || lower.includes('ttd') || lower.includes('instansi')) target = fieldMap['5'];
      else if (lower.includes('tanggal acara') || lower.includes('tgl acara') || lower.includes('date event') || lower.includes('tanggal kegiatan') || lower.includes('tgl kegiatan')) target = fieldMap['6'];
      else if (
        lower.includes('jam acara') ||
        lower.includes('jam event') ||
        lower.includes('jam kegiatan') ||
        lower.includes('time event') ||
        lower.includes('pukul') ||
        lower.includes('jam') ||
        lower.includes('waktu acara') ||
        lower.includes('waktu kegiatan') ||
        lower.includes('waktu pelaksanaan') ||
        lower.includes('jam pelaksanaan') ||
        lower.includes('waktu') ||
        lower.includes('jadwal')
      ) target = fieldMap['7'];
      else if (lower.includes('tempat acara') || lower.includes('lokasi acara') || lower.includes('tempat') || lower.includes('lokasi') || lower.includes('venue') || lower.includes('place event')) target = fieldMap['8'];
      else if (lower.includes('nama pic') || lower === 'nama') target = fieldMap['9'];
      else if (lower.includes('nomor pic') || lower.includes('no pic') || lower.includes('hp pic') || lower.includes('wa pic') || lower.includes('telepon pic') || lower.includes('kontak pic') || lower.includes('telepon') || lower.includes('nomor hp') || lower.includes('no hp')) target = fieldMap['10'];
      else if (lower.includes('pic') || lower.includes('kontak')) target = fieldMap['9'];
      else if (lower.includes('kategori') || lower.includes('jenis')) target = fieldMap['11'];
      else if (lower.includes('tipe') || lower.includes('klasifikasi')) target = fieldMap['12'];
    }

    if (!target) {
      return {
        text: `⚠️ Data yang ingin diubah belum dikenali.\n\nSilakan ketik nomor (1-12) atau nama data yang ingin diubah (contoh: *Subject*, *Perihal*, *Asal Surat*, *Tanggal Acara*, *Jam Acara*, *Tempat Acara*, *Nama PIC*, *Nomor PIC*, *Kategori*):`,
      };
    }

    sessionService.updateDraft(session.whatsappNumber, { fieldBeingEdited: target.key });
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_INPUT_NILAI_KOREKSI);

    let currentValue = '-';
    if (target.key === 'jenisSurat') {
      currentValue = session.draftSurat?.jenisSurat || 'UND';
    } else if (target.key === 'tipeSurat') {
      currentValue = session.draftSurat?.tipeSurat || 'Biasa';
    } else if (target.key === 'subject') {
      currentValue = session.draftSurat?.finalSubject || session.draftSurat?.extractedData?.subject || '-';
    } else if (target.key === 'perihal') {
      currentValue = session.draftSurat?.finalPerihal || session.draftSurat?.extractedData?.perihal || '-';
    } else if (target.key === 'dateEvent') {
      currentValue = session.draftSurat?.extractedData?.dateEvent || '-';
    } else if (target.key === 'timeEvent') {
      currentValue = session.draftSurat?.extractedData?.timeEvent || '-';
    } else if (target.key === 'placeEvent') {
      currentValue = session.draftSurat?.extractedData?.placeEvent || '-';
    } else if (target.key === 'picName') {
      currentValue = session.draftSurat?.extractedData?.picName || (session.draftSurat?.extractedData?.picPengirim ? splitPicNameAndPhone(session.draftSurat.extractedData.picPengirim).name : '') || '-';
    } else if (target.key === 'picPhoneNumber') {
      currentValue = session.draftSurat?.extractedData?.picPhoneNumber || (session.draftSurat?.extractedData?.picPengirim ? splitPicNameAndPhone(session.draftSurat.extractedData.picPengirim).phone : '') || '-';
    } else if (session.draftSurat?.extractedData) {
      currentValue = (session.draftSurat.extractedData as any)[target.key] || '-';
    }

    let hint = '';
    if (target.key === 'asalSurat') {
      hint = `\n_(Gunakan format: Nama Pengirim - Jabatan Singkatan Instansi, contoh: Dr. Ir. Rudy Salahuddin, MEM - Deputi Bidang Koordinasi Ekonomi Digital Kemenko Perekonomian. Jika ada beberapa orang, pilih salah satu penandatangan)_\n`;
    } else if (target.key === 'dateEvent') {
      hint = `\n_(Ketik tanggal pelaksanaan acara, atau ketik "-" jika tidak ada acara)_\n`;
    } else if (target.key === 'timeEvent') {
      hint = `\n_(Ketik jam/waktu pelaksanaan acara, contoh: 09.00 WIB atau 09.00 - 12.00 WIB, atau ketik "-" jika tidak ada jam acara)_\n`;
    } else if (target.key === 'placeEvent') {
      hint = `\n_(Ketik tempat/lokasi pelaksanaan acara, contoh: Hotel Bidakara Jakarta atau Ruang Rapat Lt. 2, atau ketik "-" jika tidak ada tempat acara)_\n`;
    }

    return {
      text:
        `📝 *Koreksi ${target.label}*\n` +
        `Nilai saat ini: _${currentValue}_\n${hint}\n` +
        `Silakan ketikkan nilai baru yang benar:`,
    };
  }

  /**
   * Menangani input nilai baru hasil koreksi
   */
  public async handleInputNilaiKoreksi(session: UserSession, input: string): Promise<BotResponse> {
    const field = session.draftSurat?.fieldBeingEdited;
    if (!field || !session.draftSurat) {
      sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);
      return this.renderExtractedDataReview(session);
    }

    const val = input.trim();
    if (field === 'jenisSurat') {
      const cleanJenis = val.toUpperCase();
      const validJenis = ['UND', 'UNR', 'PH', 'AU', 'WR', 'LP', 'TAP'];
      let chosen = 'UND';
      if (validJenis.includes(cleanJenis)) {
        chosen = cleanJenis;
      } else if (cleanJenis.includes('NIKAH') || cleanJenis.includes('RESEPSI') || cleanJenis.includes('WALIMAH') || cleanJenis.includes('UNR')) {
        chosen = 'UNR';
      } else if (cleanJenis.includes('SAMBUTAN') || cleanJenis.includes('NARASUMBER') || cleanJenis.includes('PERMOHONAN HADIR') || cleanJenis.includes('PH')) {
        chosen = 'PH';
      } else if (cleanJenis.includes('AUDIENSI') || cleanJenis.includes('AU')) {
        chosen = 'AU';
      } else if (cleanJenis.includes('WAWANCARA') || cleanJenis.includes('WR')) {
        chosen = 'WR';
      } else if (cleanJenis.includes('UCAPAN') || cleanJenis.includes('VIDEO') || cleanJenis.includes('TAP')) {
        chosen = 'TAP';
      }
      const generatedAgenda = await suratService.generateNomorAgenda(chosen, session.scope);
      session.draftSurat.jenisSurat = chosen;
      session.draftSurat.nomorAgenda = generatedAgenda;
      if (session.draftSurat.extractedData) {
        session.draftSurat.extractedData.kategoriSurat = chosen as any;
        const autoPerihal = formatPerihalByTemplate(session.draftSurat.extractedData);
        session.draftSurat.finalPerihal = autoPerihal;
        session.draftSurat.extractedData.perihal = autoPerihal;
        session.draftSurat.extractedData.event = autoPerihal;
        const autoSubject = generateSubjectSummary(autoPerihal, session.draftSurat.extractedData);
        session.draftSurat.finalSubject = autoSubject;
        session.draftSurat.extractedData.subject = autoSubject;
      }
    } else if (field === 'tipeSurat') {
      session.draftSurat.tipeSurat = val;
    } else if (session.draftSurat.extractedData) {
      if (field === 'subject') {
        const cleanSubj = val.slice(0, 200);
        session.draftSurat.finalSubject = cleanSubj;
        session.draftSurat.extractedData.subject = cleanSubj;
      } else if (field === 'perihal' || field === 'event') {
        session.draftSurat.finalPerihal = val;
        session.draftSurat.extractedData.perihal = val;
        session.draftSurat.extractedData.event = val;
        const autoSubject = generateSubjectSummary(val, session.draftSurat.extractedData);
        session.draftSurat.finalSubject = autoSubject;
        session.draftSurat.extractedData.subject = autoSubject;
      } else if (field === 'asalSurat') {
        session.draftSurat.extractedData.asalSurat = formatAsalSurat(val);
      } else if (field === 'dateEvent') {
        if (val === '-' || /^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(val)) {
          session.draftSurat.extractedData.dateEvent = undefined;
        } else {
          session.draftSurat.extractedData.dateEvent = val.slice(0, 100);

          // Jika user menginput format waktu di field Tanggal Acara (misal: "15 Oktober 2026 pukul 09.00 WIB"),
          // otomatis ekstrak jamnya ke timeEvent jika timeEvent masih kosong atau "-"
          const timeExtracted = parseIndonesianTimeToDates(val);
          if (timeExtracted.startTime && (!session.draftSurat.extractedData.timeEvent || session.draftSurat.extractedData.timeEvent === '-')) {
            const timeMatch = val.match(/\b(?:\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:-|s\.?d\.?|sampai)\s*\d{1,2}[:.]\d{2})?\s*(?:WIB|WITA|WIT)?|pukul\s*\d{1,2}[:.]\d{2}|jam\s*\d{1,2}[:.]\d{2})\b/i);
            if (timeMatch) {
              session.draftSurat.extractedData.timeEvent = timeMatch[0].trim();
            }
          }
        }
      } else if (field === 'timeEvent') {
        if (val === '-' || /^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(val)) {
          session.draftSurat.extractedData.timeEvent = undefined;
        } else {
          session.draftSurat.extractedData.timeEvent = val.slice(0, 100);

          // Jika user menginput tanggal di field Jam Acara (misal: "15 Oktober 2026, 09.00 WIB"),
          // otomatis update dateEvent juga jika dateEvent masih kosong atau "-"
          const rangeCheck = parseIndonesianDateEventRange(val);
          if (rangeCheck.startDate && (!session.draftSurat.extractedData.dateEvent || session.draftSurat.extractedData.dateEvent === '-')) {
            session.draftSurat.extractedData.dateEvent = cleanDateStringFromTime(val);
          }
        }
      } else if (field === 'placeEvent') {
        const sanitizedPlace = sanitizePlaceEvent(
          val,
          session.draftSurat.finalPerihal || session.draftSurat.extractedData.perihal,
          session.draftSurat.extractedData.namaAcara
        );
        if (!sanitizedPlace || sanitizedPlace === '-' || /^(?:tidak\s+ada|belum\s+ada|kosong|-)$/i.test(sanitizedPlace)) {
          session.draftSurat.extractedData.placeEvent = undefined;
        } else {
          session.draftSurat.extractedData.placeEvent = sanitizedPlace.slice(0, 220);
        }
      } else if (field === 'picName') {
        const splitted = splitPicNameAndPhone(val);
        if (splitted.phone !== '-' && (!session.draftSurat.extractedData.picPhoneNumber || session.draftSurat.extractedData.picPhoneNumber === '-')) {
          session.draftSurat.extractedData.picName = splitted.name.slice(0, 100);
          const cleanPhone = cleanPhoneNumber(splitted.phone);
          session.draftSurat.extractedData.picPhoneNumber = (cleanPhone !== '-' ? cleanPhone : splitted.phone).slice(0, 50);
          session.draftSurat.extractedData.picPengirim = formatCombinedPic(splitted.name, session.draftSurat.extractedData.picPhoneNumber);
        } else {
          const cleanPicName = normalizeUnicodeText(val).slice(0, 100);
          session.draftSurat.extractedData.picName = cleanPicName;
          const curPhone = session.draftSurat.extractedData.picPhoneNumber || '';
          session.draftSurat.extractedData.picPengirim = formatCombinedPic(cleanPicName, curPhone);
        }
      } else if (field === 'picPhoneNumber') {
        const splitted = splitPicNameAndPhone(val);
        const candidatePhone = splitted.phone !== '-' ? splitted.phone : val;
        const cleanPhone = cleanPhoneNumber(candidatePhone);
        const finalPhone = (cleanPhone !== '-' ? cleanPhone : val).trim().slice(0, 50);
        session.draftSurat.extractedData.picPhoneNumber = finalPhone;
        if (splitted.name !== '-' && (!session.draftSurat.extractedData.picName || session.draftSurat.extractedData.picName === '-')) {
          session.draftSurat.extractedData.picName = splitted.name.slice(0, 100);
        }
        const curName = session.draftSurat.extractedData.picName || '';
        session.draftSurat.extractedData.picPengirim = formatCombinedPic(curName, finalPhone);
      } else if (field === 'picPengirim') {
        const splitted = splitPicNameAndPhone(val);
        session.draftSurat.extractedData.picName = splitted.name.slice(0, 100);
        const cleanPhone = cleanPhoneNumber(splitted.phone);
        session.draftSurat.extractedData.picPhoneNumber = (cleanPhone !== '-' ? cleanPhone : splitted.phone).slice(0, 50);
        session.draftSurat.extractedData.picPengirim = formatCombinedPic(splitted.name, session.draftSurat.extractedData.picPhoneNumber);
      } else if (field === 'nomorSurat') {
        const candidateNomor = val.trim().slice(0, 100);
        if (candidateNomor && candidateNomor !== '-' && candidateNomor.length >= 3) {
          const duplicate = await suratService.findExistingLetterByNomorSurat(candidateNomor, session.scope);
          if (duplicate) {
            console.warn(`[SuratMasukHandler] Menolak koreksi nomor surat: Nomor surat "${candidateNomor}" sudah terdaftar di database.`);
            if (session.draftSurat?.tempPdfPath) {
              try {
                pdfService.deleteTempPdf(session.draftSurat.tempPdfPath);
              } catch {}
            }
            sessionService.resetSession(session.whatsappNumber);
            return this.formatDuplicateNomorSuratResponse(candidateNomor, duplicate, session);
          }
        }
        session.draftSurat.extractedData.nomorSurat = candidateNomor;
      } else {
        (session.draftSurat.extractedData as any)[field] = val;
      }
    }

    session.draftSurat.fieldBeingEdited = undefined;
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_DATA);

    return this.renderExtractedDataReview(session);
  }

  /**
   * Menampilkan pilihan Asal Instansi
   */
  private showPilihAsalInstansi(session: UserSession): BotResponse {
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_PILIH_ASAL_INSTANSI);
    return {
      text:
        `🏛️ *Kategori Asal Instansi Pengirim*\n\n` +
        `Surat ini berasal dari instansi kategori apa ya?\n\n` +
        `• *Pemerintah* — Kementerian, Lembaga, Pemda, Kedinasan\n` +
        `• *Serikat Kerja* — Serikat Pekerja, Buruh, Federasi\n` +
        `• *Perusahaan* — BUMN, BUMD, Swasta, Korporasi\n` +
        `• *Lainnya* — Organisasi Masyarakat, Individu, dll\n\n` +
        `Silakan sebutkan kategorinya (misalnya: _Pemerintah_ atau _Perusahaan_).`,
    };
  }

  /**
   * Menangani pilihan Asal Instansi dan menghasilkan rekomendasi Perihal AI
   */
  public async handlePilihAsalInstansi(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim();
    const lower = clean.toLowerCase();
    const mapInstansi: Record<string, string> = {
      '1': 'Pemerintah',
      '2': 'Serikat Kerja',
      '3': 'Perusahaan',
      '4': 'Lainnya',
    };

    let instansi: string | undefined = nlu?.entities?.instansiKategori || mapInstansi[clean];
    if (!instansi) {
      if (lower.includes('pemerintah') || lower.includes('kementerian') || lower.includes('dinas') || lower.includes('pemda')) {
        instansi = 'Pemerintah';
      } else if (lower.includes('serikat') || lower.includes('buruh') || lower.includes('pekerja')) {
        instansi = 'Serikat Kerja';
      } else if (lower.includes('perusahaan') || lower.includes('pt') || lower.includes('cv') || lower.includes('swasta') || lower.includes('bumn')) {
        instansi = 'Perusahaan';
      } else if (lower.includes('lain')) {
        instansi = 'Lainnya';
      }
    }

    if (!instansi) {
      return this.showPilihAsalInstansi(session);
    }

    sessionService.updateDraft(session.whatsappNumber, { asalInstansi: instansi });

    // AI Generate Perihal
    const extracted = session.draftSurat?.extractedData;
    const aiPerihal = await aiService.generatePerihalRecommendation({
      subject: extracted?.subject || 'Surat Dinas',
      asalSurat: extracted?.asalSurat || 'Instansi Terkait',
      event: extracted?.event,
    });

    sessionService.updateDraft(session.whatsappNumber, { aiRecommendedPerihal: aiPerihal });
    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_REVIEW_PERIHAL_AI);

    return {
      text:
        `🤖 *REKOMENDASI PERIHAL RESMI (AI)*\n\n` +
        `👉 *"${aiPerihal}"*\n\n` +
        `Apakah rumusan perihal di atas sudah sesuai? Silakan sentuh tombol di bawah atau ketik pilihan Anda:`,
      buttons: [
        { id: '1', text: '✅ Setujui Rumusan' },
        { id: '2', text: '✍️ Ketik Sendiri' },
      ],
    };
  }

  /**
   * Menangani review Perihal AI
   */
  public async handleReviewPerihalAi(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim().toLowerCase();

    if (
      nlu?.entities?.perihalAction === 'CONFIRM' ||
      clean === '1' ||
      clean === 'ya' ||
      clean === 'y' ||
      clean.includes('sesuai') ||
      clean.includes('benar') ||
      clean.includes('oke') ||
      clean.includes('lanjut') ||
      clean.includes('gunakan') ||
      clean.includes('ai')
    ) {
      sessionService.updateDraft(session.whatsappNumber, {
        finalPerihal: session.draftSurat?.aiRecommendedPerihal,
      });
      return this.showFinalConfirmation(session);
    } else if (
      nlu?.entities?.perihalAction === 'MANUAL' ||
      clean === '2' ||
      clean === 'tidak' ||
      clean === 't' ||
      clean.includes('manual') ||
      clean.includes('ubah') ||
      clean.includes('ganti') ||
      clean.includes('sendiri')
    ) {
      sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_INPUT_PERIHAL_MANUAL);
      return (
        `✏️ *Input Perihal Manual*\n` +
        `Silakan ketikkan rumusan perihal surat resmi yang diinginkan:`
      );
    } else {
      return {
        text: `Apakah perihal rekomendasi AI sudah sesuai? Silakan ketik _"sudah sesuai"_ atau _"input manual"_:`,
      };
    }
  }

  /**
   * Menangani input perihal manual
   */
  public async handleInputPerihalManual(session: UserSession, input: string): Promise<BotResponse> {
    const perihal = input.trim();
    if (!perihal) {
      return `⚠️ Perihal tidak boleh kosong. Silakan ketikkan perihal surat:`;
    }

    sessionService.updateDraft(session.whatsappNumber, { finalPerihal: perihal });
    return this.showFinalConfirmation(session);
  }

  /**
   * Menampilkan konfirmasi final sebelum transaksi database
   */
  public showFinalConfirmation(session: UserSession): BotResponse {
    const draft = session.draftSurat;
    const ext = draft?.extractedData;

    let picName = ext?.picName || '';
    let picPhone = ext?.picPhoneNumber || '';
    if ((!picName || picName === '-' || !picPhone || picPhone === '-') && ext?.picPengirim && ext.picPengirim !== '-') {
      const splitted = splitPicNameAndPhone(ext.picPengirim);
      if (!picName || picName === '-') picName = splitted.name;
      if (!picPhone || picPhone === '-') picPhone = splitted.phone;
    }
    if (!picName) picName = '-';
    if (!picPhone) picPhone = '-';

    // Pastikan data sesi terisi nilai PIC definitif agar saat disimpan ke tabel letters & events tidak hilang
    const targetExt = draft?.extractedData;
    if (targetExt) {
      if ((!targetExt.picName || targetExt.picName === '-') && picName !== '-') {
        targetExt.picName = picName;
      }
      if ((!targetExt.picPhoneNumber || targetExt.picPhoneNumber === '-') && picPhone !== '-') {
        targetExt.picPhoneNumber = picPhone;
      }
    }

    sessionService.setState(session.whatsappNumber, BotState.SURAT_MASUK_FINAL_CONFIRM);

    const confirmPolicy = evaluateSuratAutoEventPolicy({
      kategori: draft?.jenisSurat,
      nomorAgenda: draft?.nomorAgenda,
      dateEvent: ext?.dateEvent,
    });
    const confirmJadwalPreviewLine = confirmPolicy.isLpCategory
      ? `• *Jadwal Acara*   : ⚪ Tidak Masuk Kalender Kegiatan (Kategori LP / Laporan)\n`
      : confirmPolicy.isTapCategory
      ? `• *Jadwal Acara*   : ⚪ Tidak Masuk Kalender Kegiatan (Kategori TAP / Video Ucapan)\n`
      : confirmPolicy.isWrCategory
      ? `• *Jadwal Acara*   : ⚪ Tidak Masuk Kalender Kegiatan (Kategori WR / Wawancara)\n`
      : confirmPolicy.isAuWithoutDate
      ? `• *Jadwal Acara*   : ⚪ Belum Masuk Kalender Kegiatan (Kategori AU Tanpa Tanggal Acara)\n`
      : '';

    const text =
      `📋 *KONFIRMASI FINAL REGISTRASI SURAT*\n\n` +
      `Berikut ringkasan data registrasi yang siap disimpan:\n\n` +
      `• *Nomor Agenda*  : ${draft?.nomorAgenda}\n` +
      `• *Jenis / Tipe*   : ${draft?.jenisSurat} / ${draft?.tipeSurat}\n` +
      `• *Asal Instansi*  : ${draft?.asalInstansi}\n` +
      `• *Pengirim*       : ${ext?.asalSurat}\n` +
      `• *Tanggal Surat*  : ${ext?.tanggalSurat}\n` +
      `• *Event/Agenda*   : ${ext?.event}\n` +
      (ext?.dateEvent && ext.dateEvent !== '-' ? `• *Tanggal Acara*   : ${ext.dateEvent}\n` : '') +
      (ext?.timeEvent && ext.timeEvent !== '-' ? `• *Jam Acara*       : ${ext.timeEvent}\n` : '') +
      (ext?.placeEvent && ext.placeEvent !== '-' ? `• *Tempat Acara*    : ${ext.placeEvent}\n` : '') +
      confirmJadwalPreviewLine +
      `• *Nama PIC*       : ${picName}\n` +
      `• *Nomor PIC*      : ${picPhone}\n` +
      `• *Perihal Final*  : ${draft?.finalPerihal}\n` +
      `• *Berkas Dokumen* : ${draft?.finalFileName || draft?.tempPdfName} (${((draft?.fileSize || 0) / 1024).toFixed(1)} KB)\n\n` +
      `Simpan surat masuk ini ke dalam database? Sentuh tombol di bawah atau ketik *Simpan* / *Batal*:`;

    return {
      text,
      buttons: [
        { id: '1', text: '✅ Simpan Surat' },
        { id: '2', text: '❌ Batalkan' },
      ],
    };
  }

  /**
   * Menangani simpan final atau pembatalan
   */
  public async handleFinalConfirm(session: UserSession, input: string, nlu?: NluResult): Promise<BotResponse> {
    const clean = input.trim().toLowerCase();

    if (
      nlu?.entities?.finalAction === 'SAVE' ||
      clean === '1' ||
      clean === 'ya' ||
      clean === 'simpan' ||
      clean.includes('simpan') ||
      clean.includes('terbit') ||
      clean.includes('benar') ||
      clean.includes('oke') ||
      clean.includes('selesai')
    ) {
      const result = await suratService.saveSuratDraft(session.draftSurat!, session.userId, session.userName, session.scope);

      if (result.success) {
        sessionService.resetSession(session.whatsappNumber);
        const fileUrl = getLetterFileUrl(result.fileName, session.scope);
        const fileLine = fileUrl ? `• 📎 *Link Berkas*     : ${fileUrl}\n` : '';
        const userPenginput = result.createdBy || session.userName || 'Petugas Protokol';
        const waktuInputStr = formatWaktuInputIndo(result.createdAt || new Date());

        let conflictNote = '';
        if (result.hasTimeConflict && result.conflictingEvents && result.conflictingEvents.length > 0) {
          const firstConflict = result.conflictingEvents[0];
          const cleanConflictTitle = cleanHtml(firstConflict.title) || firstConflict.title;
          const conflictCount = result.conflictingEvents.length;
          const otherText = conflictCount > 1 ? ` dan ${conflictCount - 1} agenda lainnya` : '';
          conflictNote =
            `\n⚠️ *Perhatian (Jadwal Bersamaan/Bentrok):*\n` +
            `Terdapat agenda kegiatan lain pada waktu yang sama: *${cleanConflictTitle}*${otherText}.\n` +
            `_Jadwal tetap berhasil didaftarkan ke sistem dengan jam yang sama persis sesuai surat masuk._\n`;
        }

        const { jadwalLine, noteFooter } = this.buildJadwalRegistrationNotice({
          result,
          jenisCode: session.draftSurat?.jenisSurat?.toUpperCase(),
          dateEvent: session.draftSurat?.extractedData?.dateEvent,
          timeEvent: session.draftSurat?.extractedData?.timeEvent,
          placeEvent: session.draftSurat?.extractedData?.placeEvent,
          isConcise: true,
        });

        return {
          text:
            `✅ *REGISTRASI SURAT BERHASIL!*\n\n` +
            `Surat telah resmi tercatat di sistem:\n` +
            `• 📌 *Nomor Agenda*   : ${result.nomorAgenda}\n` +
            fileLine +
            jadwalLine +
            `• 📂 *Status Disposisi*: 🟡 Belum Ada Disposisi\n` +
            `• 👤 *Diinput Oleh*    : ${userPenginput}\n` +
            `• ⏰ *Waktu Input*     : ${waktuInputStr}\n` +
            conflictNote +
            noteFooter,
          list: menuHandler.getMainMenuInteractiveList(session.scope, isGufronation(session)),
        };
      } else {
        if (result.isDuplicateNomorSurat && result.duplicateLetter) {
          sessionService.resetSession(session.whatsappNumber);
          return this.formatDuplicateNomorSuratResponse(
            session.draftSurat?.extractedData?.nomorSurat || '-',
            result.duplicateLetter,
            session
          );
        }
        return {
          text: `❌ Gagal menyimpan surat: ${result.message}\n\nKetik _"simpan"_ untuk coba lagi atau _"batal"_.`,
        };
      }
    } else if (
      nlu?.entities?.finalAction === 'CANCEL' ||
      nlu?.intent === 'BATAL' ||
      clean === '2' ||
      clean === 'batal' ||
      clean === 'tidak' ||
      clean.includes('gajadi') ||
      clean.includes('cancel')
    ) {
      await suratService.cancelDraft(session.draftSurat, session.userId, session.scope);
      sessionService.resetSession(session.whatsappNumber);
      return menuHandler.getMainGreeting(
        session,
        `🚫 *REGISTRASI DIBATALKAN*\n\nDraft registrasi surat telah dibatalkan dan berkas sementara telah dibersihkan.`
      );
    } else {
      return this.showFinalConfirmation(session);
    }
  }
}

export const suratMasukHandler = new SuratMasukHandler();
