import { describe, expect, it } from 'vitest';
import { evaluateSuratAutoEventPolicy } from '../src/services/suratService';

describe('suratAutoEventPolicy — aturan masuk jadwal otomatis per kategori surat', () => {
  it.each([
    ['WR tanpa tanggal', 'WR', '001/M/WR/XII/2026', '-'],
    ['WR dengan tanggal valid', 'WR', '002/M/WR/XII/2026', 'Senin, 15 Desember 2026'],
    ['WR dari nomor agenda saja', '', '003/M/WR/XII/2026', '2026-12-20'],
  ])('kategori %s TIDAK masuk jadwal', (_label, kategori, nomorAgenda, dateEvent) => {
    const policy = evaluateSuratAutoEventPolicy({ kategori, nomorAgenda, dateEvent });
    expect(policy.isWrCategory).toBe(true);
    expect(policy.shouldCreateEvent).toBe(false);
  });

  it.each([
    ['TAP tanpa tanggal', 'TAP', '001/M/TAP/XII/2026', '-'],
    ['TAP dengan tanggal valid', 'TAP', '002/M/TAP/XII/2026', '20 Desember 2026'],
  ])('kategori %s TIDAK masuk jadwal', (_label, kategori, nomorAgenda, dateEvent) => {
    const policy = evaluateSuratAutoEventPolicy({ kategori, nomorAgenda, dateEvent });
    expect(policy.isTapCategory).toBe(true);
    expect(policy.shouldCreateEvent).toBe(false);
  });

  it.each(['-', '', undefined, 'Menyesuaikan', 'Belum ditentukan', 'Tentatif', '2026'])(
    'kategori AU tanpa tanggal / placeholder ("%s") TIDAK masuk jadwal',
    (dateEvent) => {
      const policy = evaluateSuratAutoEventPolicy({
        kategori: 'AU',
        nomorAgenda: '010/M/AU/XII/2026',
        dateEvent,
      });
      expect(policy.isAuCategory).toBe(true);
      expect(policy.isAuWithoutDate).toBe(true);
      expect(policy.shouldCreateEvent).toBe(false);
    }
  );

  it.each(['Senin, 15 Desember 2026', '15 - 17 Desember 2026', '2026-12-20'])(
    'kategori AU dengan tanggal valid ("%s") LANGSUNG masuk jadwal',
    (dateEvent) => {
      const policy = evaluateSuratAutoEventPolicy({
        kategori: 'AU',
        nomorAgenda: '011/M/AU/XII/2026',
        dateEvent,
      });
      expect(policy.isAuCategory).toBe(true);
      expect(policy.isAuWithoutDate).toBe(false);
      expect(policy.hasValidEventDate).toBe(true);
      expect(policy.shouldCreateEvent).toBe(true);
    }
  );

  it('kategori LP tidak pernah langsung masuk jadwal', () => {
    const policy = evaluateSuratAutoEventPolicy({
      kategori: 'LP',
      nomorAgenda: '001/M/LP/XII/2026',
      dateEvent: '15 Desember 2026',
    });
    expect(policy.isLpCategory).toBe(true);
    expect(policy.shouldCreateEvent).toBe(false);
  });

  it.each(['UND', 'UNR', 'PH'])('kategori %s tetap langsung masuk jadwal', (kategori) => {
    const policy = evaluateSuratAutoEventPolicy({
      kategori,
      nomorAgenda: `001/M/${kategori}/XII/2026`,
      dateEvent: '15 Desember 2026',
    });
    expect(policy.shouldCreateEvent).toBe(true);
  });
});
