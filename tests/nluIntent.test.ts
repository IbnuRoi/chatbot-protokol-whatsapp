import { describe, expect, it } from 'vitest';
import { nluService } from '../src/services/nluService';

describe('nluService — Golden Regression Intent Classification (offline deterministik)', () => {
  it.each(['halo', 'hai', 'selamat pagi', 'assalamualaikum', 'menu'])(
    'mengenali sapaan murni "%s" secara deterministik tanpa LLM',
    async (greet) => {
      const res = await nluService.processNaturalLanguage(greet, 'Ibnu', 'MAIN_MENU');
      expect(res.intent).toBe('GREETING');
      expect(res.confidence).toBeGreaterThanOrEqual(0.9);
    }
  );

  it.each([
    ['1', 'SURAT_MASUK'],
    ['2', 'JADWAL_HARI_INI'],
    ['3', 'DISPOSISI'],
    ['4', 'RIWAYAT'],
    ['5', 'CARI_SURAT'],
    ['6', 'BANTUAN'],
  ] as const)('mengenali shortcut menu "%s" -> %s', async (shortcut, expectedIntent) => {
    const res = await nluService.processNaturalLanguage(shortcut, 'Ibnu', 'MAIN_MENU');
    expect(res.intent).toBe(expectedIntent);
  });

  it.each(['upload disposisi', 'input disposisi', 'lembar disposisi'])(
    'fast-path processNaturalLanguage mengenali "%s" -> INPUT_DISPOSISI tanpa LLM',
    async (phrase) => {
      const res = await nluService.processNaturalLanguage(phrase, 'Ibnu', 'MAIN_MENU');
      expect(res.intent).toBe('INPUT_DISPOSISI');
    }
  );

  it.each([
    ['jadwal hari ini', 'JADWAL_HARI_INI'],
    ['ada agenda apa hari ini?', 'JADWAL_HARI_INI'],
    ['jadwal besok', 'JADWAL_BESOK'],
    ['cek jadwl bsk', 'JADWAL_BESOK'],
    ['jadwal selanjutnya', 'JADWAL_BERIKUTNYA'],
    ['jadwal mendatang', 'JADWAL_MENDATANG'],
    ['input surat masuk baru', 'SURAT_MASUK'],
    ['input jadwal arahan langsung', 'INPUT_JADWAL_ARAHAN'],
    ['cek disposisi surat nomor 145', 'DISPOSISI'],
    ['lihat riwayat surat terbaru', 'RIWAYAT'],
    ['carikan surat undangan rakor', 'CARI_SURAT'],
    ['panduan cara pakai bot', 'BANTUAN'],
    ['batalin dong', 'BATAL'],
    ['makasih sudah cukup', 'SELESAI'],
  ] as const)('heuristicFallback mengklasifikasikan "%s" -> %s', (text, expectedIntent) => {
    expect(nluService.heuristicFallback(text, 'Ibnu').intent).toBe(expectedIntent);
  });

  it('heuristicFallback mengekstrak entitas rentang hari pada jadwal rentang', () => {
    const rangeRes = nluService.heuristicFallback('jadwal 3 hari ke depan', 'Ibnu');
    expect(rangeRes.intent).toBe('JADWAL_RENTANG');
    expect(rangeRes.entities.rentangHari).toBe(3);
  });

  it('heuristicFallback mengekstrak entitas tanggal spesifik pada jadwal cari', () => {
    const specificDate = nluService.heuristicFallback('jadwal tanggal 20 desember 2026', 'Ibnu');
    expect(specificDate.intent).toBe('JADWAL_CARI');
    expect(specificDate.entities.tanggal).toBe('2026-12-20');
  });
});
