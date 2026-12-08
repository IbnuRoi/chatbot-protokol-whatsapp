import { describe, expect, it } from 'vitest';
import {
  formatAsalSurat,
  shortenInstitutionName,
  cleanNomorSurat,
} from '../src/services/ai/institutionHelper';
import {
  formatPerihalByTemplate,
  generateSubjectSummary,
  generateEventTitleFromSurat,
} from '../src/services/ai/perihalFormatter';
import {
  buildJadwalRegistrationNotice,
  buildConflictNote,
} from '../src/bot/handlers/suratMasuk/registrationPresenter';

describe('Fase 3 — Modul AI & Presenter Surat Masuk (Facade Compatibility)', () => {
  it('institutionHelper memformat & menyingkat nama instansi secara konsisten', () => {
    expect(shortenInstitutionName('Kementerian Ketenagakerjaan Republik Indonesia')).toBeTruthy();
    expect(formatAsalSurat('Direktur Utama PT Pertamina (Persero)')).toContain('Direktur Utama');
    expect(cleanNomorSurat('No. 123/UND/XII/2026')).toContain('123/UND/XII/2026');
  });

  it('perihalFormatter membentuk perihal resmi, subject, dan judul kegiatan sesuai kategori', () => {
    const perihal = formatPerihalByTemplate({
      kategoriSurat: 'WR',
      asalSurat: 'Kompas TV',
      pokokBahasan: 'Program Magang Nasional 2026',
    });
    expect(perihal.toLowerCase()).toContain('wawancara');
    expect(perihal).toContain('Program Magang Nasional 2026');

    const subject = generateSubjectSummary(perihal, { kategoriSurat: 'WR' });
    expect(subject.length).toBeGreaterThan(5);

    const title = generateEventTitleFromSurat(
      {
        kategoriSurat: 'UND',
        namaAcara: 'Rapat Koordinasi Ketenagakerjaan Nasional',
        penyelenggara: 'Kemenko Perekonomian',
      },
      'Undangan Menghadiri Rapat Koordinasi Ketenagakerjaan Nasional'
    );
    expect(title.length).toBeGreaterThan(5);
  });

  it('registrationPresenter menghasilkan notifikasi jadwal yang akurat untuk WR, TAP, AU, dan UND', () => {
    const wr = buildJadwalRegistrationNotice({
      result: { success: true, message: 'ok', nomorAgenda: '001/M/WR/XII/2026', isWrCategory: true },
      jenisCode: 'WR',
    });
    expect(wr.jadwalLine).toContain('Kategori WR / Wawancara');

    const tap = buildJadwalRegistrationNotice({
      result: { success: true, message: 'ok', nomorAgenda: '001/M/TAP/XII/2026', isTapCategory: true },
      jenisCode: 'TAP',
      dateEvent: '20 Desember 2026',
    });
    expect(tap.jadwalLine).toContain('Kategori TAP / Video Ucapan');

    const auNoDate = buildJadwalRegistrationNotice({
      result: { success: true, message: 'ok', nomorAgenda: '001/M/AU/XII/2026', isAuWithoutDate: true },
      jenisCode: 'AU',
      dateEvent: '-',
    });
    expect(auNoDate.jadwalLine).toContain('Kategori AU Tanpa Tanggal Acara');

    const conflict = buildConflictNote({
      success: true,
      message: 'ok',
      hasTimeConflict: true,
      conflictingEvents: [{ id: 1, title: '<p>Rakor Nasional</p>' }],
    });
    expect(conflict).toContain('Rakor Nasional');
  });
});
