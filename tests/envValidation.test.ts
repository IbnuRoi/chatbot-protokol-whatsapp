import { describe, expect, it } from 'vitest';
import { validateEnvConfig } from '../src/config/env';

describe('validateEnvConfig — validasi runtime .env berbasis Zod', () => {
  it('lolos validasi pada konfigurasi Meta yang lengkap', () => {
    const report = validateEnvConfig({
      WHATSAPP_PROVIDER: 'meta',
      META_WEBHOOK_PORT: '3000',
      META_WA_TOKEN: 'EAATestValidToken123',
      META_PHONE_NUMBER_ID: '1469644339555521',
      META_VERIFY_TOKEN: 'verify_secret',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'appproto_db',
      CHAT_API_KEY: 'sk-or-v1-test',
    });
    expect(report.valid).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.metaSignatureVerificationEnabled).toBe(false);
  });

  it('mengaktifkan flag signature verification hanya jika META_APP_SECRET diisi', () => {
    const report = validateEnvConfig({
      WHATSAPP_PROVIDER: 'meta',
      META_WA_TOKEN: 'EAATestValidToken123',
      META_PHONE_NUMBER_ID: '1469644339555521',
      META_VERIFY_TOKEN: 'verify_secret',
      META_APP_SECRET: 'app_secret_sample',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'appproto_db',
      CHAT_API_KEY: 'sk-or-v1-test',
    });
    expect(report.valid).toBe(true);
    expect(report.metaSignatureVerificationEnabled).toBe(true);
  });

  it('mendeteksi error jika provider meta tidak memiliki META_WA_TOKEN atau META_PHONE_NUMBER_ID', () => {
    const report = validateEnvConfig({
      WHATSAPP_PROVIDER: 'meta',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'appproto_db',
    });
    expect(report.valid).toBe(false);
    expect(report.errors.some((e) => e.includes('META_WA_TOKEN'))).toBe(true);
    expect(report.errors.some((e) => e.includes('META_PHONE_NUMBER_ID'))).toBe(true);
  });

  it('memberikan peringatan jika META_WA_TOKEN tertempel ganda', () => {
    const report = validateEnvConfig({
      WHATSAPP_PROVIDER: 'meta',
      META_WA_TOKEN: 'EAAFirstTokenZDZDEAAsecondToken',
      META_PHONE_NUMBER_ID: '1469644339555521',
      META_VERIFY_TOKEN: 'verify_secret',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'appproto_db',
      CHAT_API_KEY: 'sk-or-v1-test',
    });
    expect(report.valid).toBe(true);
    expect(report.warnings.some((w) => w.includes('tertempel ganda'))).toBe(true);
  });

  it('mendeteksi port tidak valid melalui skema Zod', () => {
    const report = validateEnvConfig({
      WHATSAPP_PROVIDER: 'baileys',
      META_WEBHOOK_PORT: '99999',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'appproto_db',
    });
    expect(report.valid).toBe(false);
    expect(report.errors.some((e) => e.includes('META_WEBHOOK_PORT'))).toBe(true);
  });
});
