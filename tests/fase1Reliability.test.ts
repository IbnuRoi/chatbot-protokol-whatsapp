import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyMetaWebhookSignature } from '../src/bot/providers/metaWebhookServer';
import { authHandler } from '../src/bot/handlers/authHandler';
import { dbManager } from '../src/database/dbManager';
import { BotState, SessionService } from '../src/services/sessionService';

describe('Fase 1 — Keandalan Webhook, Auth Cache, dan Persistensi Sesi', () => {
  afterEach(() => {
    authHandler.clearCache();
    vi.restoreAllMocks();
  });

  describe('verifyMetaWebhookSignature (X-Hub-Signature-256)', () => {
    const secret = 'test_meta_app_secret_1234567890';
    const rawBody = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }), 'utf8');

    it('meloloskan request jika appSecret kosong (mode opsional nonaktif)', () => {
      expect(verifyMetaWebhookSignature(rawBody, undefined, '')).toBe(true);
    });

    it('menerima signature HMAC-SHA256 yang valid', () => {
      const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      expect(verifyMetaWebhookSignature(rawBody, `sha256=${digest}`, secret)).toBe(true);
    });

    it('menolak signature yang salah, termodifikasi, atau tidak ada header', () => {
      const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      const tampered = Buffer.from(JSON.stringify({ object: 'tampered' }), 'utf8');

      expect(verifyMetaWebhookSignature(tampered, `sha256=${digest}`, secret)).toBe(false);
      expect(verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', secret)).toBe(false);
      expect(verifyMetaWebhookSignature(rawBody, undefined, secret)).toBe(false);
      expect(verifyMetaWebhookSignature(rawBody, `sha1=${digest}`, secret)).toBe(false);
    });
  });

  describe('AuthHandler — TTL Cache 60s & Cache-Miss Bypass', () => {
    it('menggunakan cache pada autentikasi berulang tanpa query DB tambahan', async () => {
      const menakerFindMany = vi.fn().mockResolvedValue([
        { id: 1, name: 'Staf Protokol', phone_number: '081234567890', role: 'PROTOKOL', device_id: null },
      ]);
      const wamenFindMany = vi.fn().mockResolvedValue([]);

      vi.spyOn(dbManager, 'getClient').mockImplementation((scope) => {
        const findMany = scope === 'WAMEN' ? wamenFindMany : menakerFindMany;
        return { users: { findMany } } as unknown as ReturnType<typeof dbManager.getClient>;
      });

      const first = await authHandler.authenticate('6281234567890');
      const second = await authHandler.authenticate('6281234567890');

      expect(first.isAuthenticated).toBe(true);
      expect(second.isAuthenticated).toBe(true);
      expect(menakerFindMany).toHaveBeenCalledTimes(1);
      expect(wamenFindMany).toHaveBeenCalledTimes(1);
    });

    it('melakukan cache-miss bypass agar user yang baru didaftarkan langsung lolos tanpa menunggu TTL 60s', async () => {
      let dbUsers = [
        { id: 1, name: 'Staf Lama', phone_number: '081234567890', role: 'PROTOKOL', device_id: null },
      ];
      const menakerFindMany = vi.fn().mockImplementation(async () => dbUsers);
      const wamenFindMany = vi.fn().mockResolvedValue([]);

      vi.spyOn(dbManager, 'getClient').mockImplementation((scope) => {
        const findMany = scope === 'WAMEN' ? wamenFindMany : menakerFindMany;
        return { users: { findMany } } as unknown as ReturnType<typeof dbManager.getClient>;
      });

      // Isi cache dengan user lama
      expect((await authHandler.authenticate('6281234567890')).isAuthenticated).toBe(true);
      expect(menakerFindMany).toHaveBeenCalledTimes(1);

      // User baru ditambahkan ke DB
      dbUsers = [
        ...dbUsers,
        { id: 2, name: 'Staf Baru', phone_number: '089988776655', role: 'PROTOKOL', device_id: null },
      ];

      // Autentikasi user baru harus bypass cache & langsung berhasil
      const resNew = await authHandler.authenticate('6289988776655');
      expect(resNew.isAuthenticated).toBe(true);
      expect(resNew.user?.nama).toBe('Staf Baru');
      expect(menakerFindMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('SessionService — Persistensi Snapshot Aman pm2 reload', () => {
    it('menyimpan draft aktif ke disk dan memulihkannya pada instance baru (mengabaikan sesi kedaluwarsa)', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sess-test-'));
      const snapFile = path.join(tmpDir, '.sessions.json');

      try {
        const writer = new SessionService(snapFile);
        writer.createSession('628111111111', 10, 'Ibnu', 'ADMIN', BotState.SURAT_MASUK_REVIEW_DATA, 'MENAKER', [
          'MENAKER',
          'WAMEN',
        ]);
        writer.updateDraft('628111111111', {
          jenisSurat: 'AU',
          nomorAgenda: '015/M/AU/XII/2026',
        });

        // Buat sesi kedua lalu paksa kedaluwarsa (40 menit lalu)
        const expiredSess = writer.createSession('628222222222', 11, 'Expired', 'PROTOKOL', BotState.MAIN_MENU);
        expiredSess.lastActive = new Date(Date.now() - 40 * 60 * 1000);

        writer.saveSnapshotNow();

        // Simulasikan restart/reload proses baru
        const reader = new SessionService(snapFile);
        const restoredActive = reader.getSession('628111111111');
        const restoredExpired = reader.getSession('628222222222');

        expect(restoredActive).toBeDefined();
        expect(restoredActive?.state).toBe(BotState.SURAT_MASUK_REVIEW_DATA);
        expect(restoredActive?.draftSurat?.nomorAgenda).toBe('015/M/AU/XII/2026');
        expect(restoredExpired).toBeUndefined();
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
