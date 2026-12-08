import { z } from 'zod';

const VALID_NLU_INTENTS = [
  'GREETING',
  'SURAT_MASUK',
  'INPUT_DISPOSISI',
  'INPUT_JADWAL_ARAHAN',
  'JADWAL_HARI_INI',
  'JADWAL_BESOK',
  'JADWAL_BERIKUTNYA',
  'JADWAL_MENDATANG',
  'JADWAL_RENTANG',
  'JADWAL_CARI',
  'DISPOSISI',
  'RIWAYAT',
  'CARI_SURAT',
  'CARI_UMUM',
  'BANTUAN',
  'BATAL',
  'SELESAI',
  'CHITCHAT',
  'SUBMIT_STEP',
  'UNKNOWN',
] as const;

const optionalNonEmptyString = z
  .union([z.string(), z.number(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined) return undefined;
    const str = String(val).trim();
    return str.length > 0 ? str : undefined;
  });

const optionalPositiveInt = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined) return undefined;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  });

export const nluLlmResponseSchema = z.object({
  intent: z.enum(VALID_NLU_INTENTS).catch('UNKNOWN'),
  conversationalReply: optionalNonEmptyString,
  entities: z
    .object({
      keyword: optionalNonEmptyString,
      tanggal: optionalNonEmptyString,
      rentangHari: optionalPositiveInt,
      rentangLabel: optionalNonEmptyString,
      location: optionalNonEmptyString,
      sender: optionalNonEmptyString,
      categoryFilter: optionalNonEmptyString,
      nomorSurat: optionalNonEmptyString,
      jenisSurat: z.enum(['UND', 'UNR', 'PH', 'AU', 'WR', 'LP', 'TAP']).optional().catch(undefined),
      agendaAction: z.enum(['CONFIRM', 'MANUAL']).optional().catch(undefined),
      customAgenda: optionalNonEmptyString,
      tipeSurat: z.enum(['Biasa', 'Rahasia', 'Penting', 'Tembusan']).optional().catch(undefined),
      reviewAction: z.enum(['CONFIRM', 'KOREKSI']).optional().catch(undefined),
      fieldToEdit: z
        .enum(['tanggalSurat', 'nomorSurat', 'subject', 'asalSurat', 'event', 'picPengirim', 'perihal', 'LANJUT'])
        .optional()
        .catch(undefined),
      instansiKategori: z
        .enum(['Pemerintah', 'Serikat Kerja', 'Perusahaan', 'Lainnya'])
        .optional()
        .catch(undefined),
      perihalAction: z.enum(['CONFIRM', 'MANUAL']).optional().catch(undefined),
      finalAction: z.enum(['SAVE', 'CANCEL']).optional().catch(undefined),
    })
    .partial()
    .catch({})
    .default({}),
});

export type ValidatedNluLlmResponse = z.infer<typeof nluLlmResponseSchema>;

export const aiSuratExtractionSchema = z.object({
  kategoriSurat: z.enum(['UND', 'PH', 'UNR', 'WR', 'AU', 'TAP', 'LP']).optional().catch(undefined),
  alasanKategori: optionalNonEmptyString,
  tanggalSurat: optionalNonEmptyString,
  nomorSurat: optionalNonEmptyString,
  subject: optionalNonEmptyString,
  asalSurat: optionalNonEmptyString,
  event: optionalNonEmptyString,
  namaAcara: optionalNonEmptyString,
  temaAcara: optionalNonEmptyString,
  penyelenggara: optionalNonEmptyString,
  sesiAcara: optionalNonEmptyString,
  mempelai1: optionalNonEmptyString,
  mempelai2: optionalNonEmptyString,
  pokokBahasan: optionalNonEmptyString,
  rangkaUcapan: optionalNonEmptyString,
  picPengirim: optionalNonEmptyString,
  picName: optionalNonEmptyString,
  picPhoneNumber: optionalNonEmptyString,
  dateEvent: optionalNonEmptyString,
  timeEvent: optionalNonEmptyString,
  placeEvent: optionalNonEmptyString,
  perihal: optionalNonEmptyString,
});

const stringArrayCoerced = z
  .union([z.array(z.union([z.string(), z.number()])), z.string(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (!val) return [] as string[];
    if (Array.isArray(val)) {
      return val.map((v) => String(v).trim()).filter(Boolean);
    }
    return val
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  });

export const aiDisposisiExtractionSchema = z.object({
  nomorAgenda: optionalNonEmptyString,
  nomorSurat: optionalNonEmptyString,
  tanggalSurat: optionalNonEmptyString,
  sifat: optionalNonEmptyString,
  asalSurat: optionalNonEmptyString,
  perihal: optionalNonEmptyString,
  tanggalAcara: optionalNonEmptyString,
  waktuAcara: optionalNonEmptyString,
  tempatAcara: optionalNonEmptyString,
  tanggalDisposisi: optionalNonEmptyString,
  pemberiDisposisi: optionalNonEmptyString,
  namaPemberiDisposisi: optionalNonEmptyString,
  diteruskanKepada: stringArrayCoerced,
  arahanDisposisi: stringArrayCoerced,
  catatan: optionalNonEmptyString,
});
