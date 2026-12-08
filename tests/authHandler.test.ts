import { describe, expect, it } from 'vitest';
import { authHandler } from '../src/bot/handlers/authHandler';

describe('authHandler — normalisasi nomor HP WhatsApp', () => {
  it('menormalisasi berbagai format nomor Indonesia ke awalan 628...', () => {
    expect(authHandler.normalizePhoneNumber('0812-3456-7890')).toBe('6281234567890');
    expect(authHandler.normalizePhoneNumber('+62 812 3456 7890')).toBe('6281234567890');
    expect(authHandler.normalizePhoneNumber('62081234567890')).toBe('6281234567890');
    expect(authHandler.normalizePhoneNumber('006281234567890')).toBe('6281234567890');
    expect(authHandler.normalizePhoneNumber('81234567890')).toBe('6281234567890');
  });

  it('membersihkan domain JID dan device suffix Baileys', () => {
    expect(authHandler.normalizePhoneNumber('6281564899515:12@s.whatsapp.net')).toBe('6281564899515');
    expect(authHandler.normalizePhoneNumber('249981772661234@lid')).toBe('249981772661234');
  });

  it('mengembalikan string kosong untuk input kosong', () => {
    expect(authHandler.normalizePhoneNumber('')).toBe('');
  });
});
