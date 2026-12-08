import { describe, expect, it } from 'vitest';
import {
  ActionCandidate,
  PositionCandidate,
  matchActionsList,
  matchPositionsList,
  matchSinglePosition,
  normalizeRoleText,
} from '../src/utils/dispositionMatcher';

const SAMPLE_POSITIONS: PositionCandidate[] = [
  { id: 1n, name: 'Sekretaris Jenderal', alias: 'Sekjen' },
  { id: 2n, name: 'Inspektur Jenderal', alias: 'Irjen' },
  { id: 3n, name: 'Dirjen Pembinaan Penempatan Tenaga Kerja dan Perluasan Kesempatan Kerja', alias: 'Dirjen Binapenta dan PKK' },
  { id: 4n, name: 'Kepala Biro Umum', alias: 'Karo Umum' },
  { id: 5n, name: 'Kepala Bagian Tata Usaha Pimpinan dan Protokol', alias: 'Kabag TU Pimpinan' },
];

const SAMPLE_ACTIONS: ActionCandidate[] = [
  { id: 1n, name: 'Agendakan / Acarakan' },
  { id: 2n, name: 'Wakili' },
  { id: 3n, name: 'Koordinasikan' },
  { id: 4n, name: 'Tindak Lanjuti' },
  { id: 5n, name: 'Siapkan Bahan' },
  { id: 6n, name: 'Untuk Diketahui' },
];

describe('dispositionMatcher — pencocokan jabatan dan arahan disposisi', () => {
  it('memperluas akronim birokrasi Kemnaker secara akurat', () => {
    expect(normalizeRoleText('Sekjen')).toContain('sekretaris jenderal');
    expect(normalizeRoleText('Kabag TU')).toContain('kepala bagian tata usaha');
    expect(normalizeRoleText('Karo Umum')).toContain('kepala biro umum');
  });

  it('mencocokkan satu jabatan melalui nama resmi maupun akronim/alias', () => {
    expect(matchSinglePosition('Sekjen', SAMPLE_POSITIONS)?.candidate.id).toBe(1n);
    expect(matchSinglePosition('Irjen', SAMPLE_POSITIONS)?.candidate.id).toBe(2n);
    expect(matchSinglePosition('Dirjen Binapenta & PKK', SAMPLE_POSITIONS)?.candidate.id).toBe(3n);
    expect(matchSinglePosition('Karo Umum', SAMPLE_POSITIONS)?.candidate.id).toBe(4n);
  });

  it('memecah daftar jabatan gabungan dan menghapus duplikasi', () => {
    const matched = matchPositionsList(
      ['1. Sekjen, Karo Umum', '2. Sekretaris Jenderal', 'Irjen'],
      SAMPLE_POSITIONS
    );
    const ids = matched.map((m) => m.id);
    expect(ids).toContain(1n);
    expect(ids).toContain(2n);
    expect(ids).toContain(4n);
    expect(ids.length).toBe(3);
  });

  it('mencocokkan daftar arahan disposisi secara langsung maupun via sinonim', () => {
    const matched = matchActionsList(
      ['Agendakan', 'Mewakili', 'Koordinasi', 'Siapkan sambutan'],
      SAMPLE_ACTIONS
    );
    const ids = matched.map((a) => a.id);
    expect(ids).toContain(1n);
    expect(ids).toContain(2n);
    expect(ids).toContain(3n);
    expect(ids).toContain(5n);
  });
});
