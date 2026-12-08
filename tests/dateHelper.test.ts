import { describe, expect, it } from 'vitest';
import {
  cleanDateStringFromTime,
  extractDateFromText,
  extractDateRangeFromText,
  formatTanggalIndo,
  parseIndonesianDateEventRange,
  parseIndonesianDateToDate,
  parseIndonesianTimeToDates,
  parseLetterEventDates,
} from '../src/utils/dateHelper';

describe('dateHelper — parsing dan formatting tanggal/jam Indonesia', () => {
  it('memformat tanggal ISO ke bahasa Indonesia dengan nama hari', () => {
    expect(formatTanggalIndo('2026-12-08', true)).toBe('Selasa, 8 Desember 2026');
    expect(formatTanggalIndo('2026-12-08', false)).toBe('8 Desember 2026');
  });

  it('mem-parsing berbagai format tanggal Indonesia ke Date UTC', () => {
    const d1 = parseIndonesianDateToDate('Senin, 15 Desember 2026');
    expect(d1?.toISOString().slice(0, 10)).toBe('2026-12-15');

    const d2 = parseIndonesianDateToDate('08/12/2026');
    expect(d2?.toISOString().slice(0, 10)).toBe('2026-12-08');

    const d3 = parseIndonesianDateToDate('2026-12-20');
    expect(d3?.toISOString().slice(0, 10)).toBe('2026-12-20');
  });

  it('menolak teks non-tanggal atau angka tahun saja pada parseIndonesianDateToDate', () => {
    expect(parseIndonesianDateToDate('-')).toBeNull();
    expect(parseIndonesianDateToDate('Menyesuaikan')).toBeNull();
    expect(parseIndonesianDateToDate('2026')).toBeNull();
  });

  it('mem-parsing rentang tanggal bulan sama dan beda bulan', () => {
    const sameMonth = parseIndonesianDateEventRange('25 - 27 November 2026');
    expect(sameMonth.startDate?.toISOString().slice(0, 10)).toBe('2026-11-25');
    expect(sameMonth.endDate?.toISOString().slice(0, 10)).toBe('2026-11-27');

    const diffMonth = parseIndonesianDateEventRange('28 Oktober - 2 November 2026');
    expect(diffMonth.startDate?.toISOString().slice(0, 10)).toBe('2026-10-28');
    expect(diffMonth.endDate?.toISOString().slice(0, 10)).toBe('2026-11-02');
  });

  it('parseLetterEventDates mengenali tanggal valid dan menolak placeholder', () => {
    for (const invalid of ['', '-', 'tidak ada', 'belum ada', 'Belum ditentukan', 'Menyesuaikan', 'Tentatif', '2026']) {
      const res = parseLetterEventDates(invalid);
      expect(res.hasValidStartDate, `harus false untuk "${invalid}"`).toBe(false);
      expect(res.startDate).toBeNull();
    }

    for (const valid of ['Senin, 15 Desember 2026', '15 - 17 Desember 2026', '2026-12-20', 'December 20, 2026']) {
      const res = parseLetterEventDates(valid);
      expect(res.hasValidStartDate, `harus true untuk "${valid}"`).toBe(true);
      expect(res.startDate).not.toBeNull();
    }
  });

  it('mem-parsing jam mulai, jam selesai, dan zona waktu', () => {
    const single = parseIndonesianTimeToDates('09.30 WIB');
    expect(single.startTime?.getUTCHours()).toBe(9);
    expect(single.startTime?.getUTCMinutes()).toBe(30);
    expect(single.finishTime).toBeNull();
    expect(single.timeZone).toBe('WIB');

    const range = parseIndonesianTimeToDates('08.30 - 12.15 WITA');
    expect(range.startTime?.getUTCHours()).toBe(8);
    expect(range.startTime?.getUTCMinutes()).toBe(30);
    expect(range.finishTime?.getUTCHours()).toBe(12);
    expect(range.finishTime?.getUTCMinutes()).toBe(15);
    expect(range.timeZone).toBe('WITA');
  });

  it('mengekstrak tanggal relatif dan tanggal eksplisit dari kalimat chat', () => {
    const ref = new Date('2026-12-08T03:00:00Z'); // 2026-12-08 10:00 WIB
    expect(extractDateFromText('jadwal hari ini', ref)?.dateStr).toBe('2026-12-08');
    expect(extractDateFromText('jadwal besok', ref)?.dateStr).toBe('2026-12-09');
    expect(extractDateFromText('jadwal lusa', ref)?.dateStr).toBe('2026-12-10');
    expect(extractDateFromText('jadwal 18 september 2026', ref)?.dateStr).toBe('2026-09-18');
  });

  it('mengekstrak rentang hari dari kalimat chat', () => {
    const ref = new Date('2026-12-08T03:00:00Z');
    const r3 = extractDateRangeFromText('jadwal 3 hari ke depan', ref);
    expect(r3?.daysCount).toBe(3);
    expect(r3?.startDateStr).toBe('2026-12-08');
    expect(r3?.endDateStr).toBe('2026-12-11');
  });

  it('membersihkan teks jam dari string tanggal', () => {
    expect(cleanDateStringFromTime('20 Oktober 2026, pukul 13.30 s.d. selesai WIB')).toBe('20 Oktober 2026');
  });
});
