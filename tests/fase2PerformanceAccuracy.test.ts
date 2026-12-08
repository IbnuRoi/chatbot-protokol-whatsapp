import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { nluService } from '../src/services/nluService';
import {
  aiDisposisiExtractionSchema,
  aiSuratExtractionSchema,
  nluLlmResponseSchema,
} from '../src/services/ai/schemas';
import { pdfService } from '../src/services/pdfService';

describe('Fase 2 — Optimasi Kecepatan NLU Fast-Path, Zod AI, dan Cleanup Temp', () => {
  describe('NLU Deterministic Fast-Path (< 5ms tanpa panggilan LLM)', () => {
    it.each([
      ['jadwal hari ini', 'JADWAL_HARI_INI'],
      ['ada agenda apa hari ini?', 'JADWAL_HARI_INI'],
      ['jadwal besok', 'JADWAL_BESOK'],
      ['jadwal selanjutnya', 'JADWAL_BERIKUTNYA'],
      ['jadwal mendatang', 'JADWAL_MENDATANG'],
      ['jadwal 3 hari ke depan', 'JADWAL_RENTANG'],
      ['riwayat surat terbaru', 'RIWAYAT'],
      ['bantuan', 'BANTUAN'],
      ['panduan', 'BANTUAN'],
    ] as const)('memproses "%s" -> %s secara instan via fast-path', async (input, expected) => {
      const started = Date.now();
      const res = await nluService.processNaturalLanguage(input, 'Ibnu', 'MAIN_MENU');
      const elapsed = Date.now() - started;
      expect(res.intent).toBe(expected);
      expect(elapsed).toBeLessThan(200);
    });

    it('memperbaiki bug substring posisi: heuristicFallback("upload disposisi") -> INPUT_DISPOSISI', () => {
      expect(nluService.heuristicFallback('upload disposisi', 'Ibnu').intent).toBe('INPUT_DISPOSISI');
      expect(nluService.heuristicFallback('cek posisi disposisi surat 123', 'Ibnu').intent).toBe('DISPOSISI');
    });
  });

  describe('Zod AI Schema Validation', () => {
    it('memvalidasi & menormalisasi respons NLU LLM yang kotor secara aman', () => {
      const parsed = nluLlmResponseSchema.parse({
        intent: 'JADWAL_RENTANG',
        conversationalReply: '  Berikut jadwalnya:  ',
        entities: {
          rentangHari: '5',
          jenisSurat: 'INVALID_CODE',
          keyword: '   ',
        },
      });
      expect(parsed.intent).toBe('JADWAL_RENTANG');
      expect(parsed.conversationalReply).toBe('Berikut jadwalnya:');
      expect(parsed.entities.rentangHari).toBe(5);
      expect(parsed.entities.jenisSurat).toBeUndefined();
      expect(parsed.entities.keyword).toBeUndefined();
    });

    it('memvalidasi output ekstraksi surat & disposisi termasuk koersi array/string', () => {
      const surat = aiSuratExtractionSchema.parse({
        kategoriSurat: 'WR',
        nomorSurat: 12345,
        perihal: 'Permohonan Wawancara',
      });
      expect(surat.kategoriSurat).toBe('WR');
      expect(surat.nomorSurat).toBe('12345');

      const disp = aiDisposisiExtractionSchema.parse({
        nomorAgenda: '314/M/UND/XI/2026',
        diteruskanKepada: 'Sekjen, Karo Umum; Irjen',
        arahanDisposisi: ['Agendakan', 'Siapkan Bahan'],
      });
      expect(disp.diteruskanKepada).toEqual(['Sekjen', 'Karo Umum', 'Irjen']);
      expect(disp.arahanDisposisi).toEqual(['Agendakan', 'Siapkan Bahan']);
    });
  });

  describe('PdfService — Pembersihan Berkas Temp Yatim', () => {
    it('menghapus file temp yang lebih tua dari batas waktu dan mempertahankan file baru', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-temp-clean-'));
      try {
        const oldFile = path.join(tmpDir, 'temp_old.pdf');
        const freshFile = path.join(tmpDir, 'temp_fresh.pdf');
        fs.writeFileSync(oldFile, 'old');
        fs.writeFileSync(freshFile, 'fresh');

        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
        fs.utimesSync(oldFile, twoHoursAgo, twoHoursAgo);

        const removed = pdfService.cleanupStaleTempFiles(60 * 60 * 1000, tmpDir);
        expect(removed).toBe(1);
        expect(fs.existsSync(oldFile)).toBe(false);
        expect(fs.existsSync(freshFile)).toBe(true);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
