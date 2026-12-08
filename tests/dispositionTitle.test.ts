import { describe, expect, it } from 'vitest';
import {
  extractEventTitleDetails,
  formatEventTitleFromDisposition,
} from '../src/utils/textHelper';

describe('formatEventTitleFromDisposition — teks Disposisi Diwakilkan mewakili Menteri/Wakil Menteri', () => {
  it('menambahkan "Diwakilkan [pejabat] mewakili Menteri" pada Disposisi Menaker', () => {
    const html = formatEventTitleFromDisposition(
      '<p>Menghadiri Rapat Koordinasi Nasional<br />\r\n<strong>(Belum ada disposisi)</strong></p>',
      'diwakilkan',
      'Sekretaris Jenderal',
      'Menteri Ketenagakerjaan RI'
    );
    expect(html).toBe(
      '<p>Menghadiri Rapat Koordinasi Nasional<br />\r\n<strong>(Disposisi Menaker: Diwakilkan Sekretaris Jenderal mewakili Menteri)</strong></p>'
    );
  });

  it('mendukung lebih dari satu pejabat yang ditunjuk pada Disposisi Menaker', () => {
    const html = formatEventTitleFromDisposition(
      'Menghadiri Pembukaan Pelatihan Vokasi',
      'diwakilkan',
      ['Dirjen Binalavotas', 'Karo Umum'],
      'Menteri Ketenagakerjaan RI'
    );
    expect(html).toContain(
      '<strong>(Disposisi Menaker: Diwakilkan Dirjen Binalavotas & Karo Umum mewakili Menteri)</strong>'
    );
  });

  it('tidak menggandakan kata "Diwakilkan" atau "mewakili Menteri" jika sudah ada', () => {
    const html = formatEventTitleFromDisposition(
      'Menghadiri Acara X',
      'diwakilkan',
      'Diwakilkan Sekretaris Jenderal mewakili Menteri',
      'Menteri Ketenagakerjaan RI'
    );
    expect(html).toContain(
      '<strong>(Disposisi Menaker: Diwakilkan Sekretaris Jenderal mewakili Menteri)</strong>'
    );
  });

  it('menggunakan "Disposisi Wamen: Diwakilkan ... mewakili Wakil Menteri" untuk disposisi Wamen', () => {
    const html = formatEventTitleFromDisposition(
      'Menghadiri Forum Ketenagakerjaan',
      'diwakilkan',
      'Staf Khusus Wamen',
      'Wakil Menteri Ketenagakerjaan RI'
    );
    expect(html).toContain(
      '<strong>(Disposisi Wamen: Diwakilkan Staf Khusus Wamen mewakili Wakil Menteri)</strong>'
    );
  });

  it('bersifat idempoten saat disposisi diperbarui ulang & tetap terbaca bersih oleh extractEventTitleDetails', () => {
    const first = formatEventTitleFromDisposition(
      'Menghadiri Rakor',
      'diwakilkan',
      'Sekretaris Jenderal',
      'Menteri Ketenagakerjaan RI'
    );
    const updated = formatEventTitleFromDisposition(
      first,
      'diwakilkan',
      'Inspektur Jenderal',
      'Menteri Ketenagakerjaan RI'
    );
    expect(updated).toBe(
      '<p>Menghadiri Rakor<br />\r\n<strong>(Disposisi Menaker: Diwakilkan Inspektur Jenderal mewakili Menteri)</strong></p>'
    );

    const parsed = extractEventTitleDetails(updated);
    expect(parsed.cleanTitle).toBe('Menghadiri Rakor');
    expect(parsed.arahan).toBe('Diwakilkan Inspektur Jenderal mewakili Menteri');
  });

  it('tetap mempertahankan format Agendakan dan Tidak Ada Disposisi', () => {
    const ag = formatEventTitleFromDisposition('Menghadiri Rakor', 'agendakan', undefined, 'Menaker');
    expect(ag).toContain('<strong>(Disposisi Menaker: Agendakan)</strong>');

    const na = formatEventTitleFromDisposition('Menghadiri Rakor', 'tidak_ada_disposisi', undefined, 'Menaker', 'Pamitkan');
    expect(na).toContain('<strong>(Disposisi Menaker: Pamitkan)</strong>');
  });
});
