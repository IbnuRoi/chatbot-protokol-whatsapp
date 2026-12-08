import pino, { Logger } from 'pino';

const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === 'test');

export const rootLogger: Logger = pino({
  level: process.env.LOG_LEVEL || (isTestEnv ? 'silent' : 'info'),
  base: { service: 'chatbot-protokol-wa' },
  redact: {
    paths: [
      'token',
      'password',
      'authorization',
      'apiKey',
      'secret',
      'META_WA_TOKEN',
      'META_APP_SECRET',
      '*.token',
      '*.password',
      '*.authorization',
      '*.apiKey',
      '*.secret',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

/**
 * Membuat child logger terstruktur per modul (mis. 'meta-webhook', 'meta-client', 'auth', 'session')
 */
export function createLogger(moduleName: string): Logger {
  return rootLogger.child({ module: moduleName });
}

/**
 * Menambahkan traceId (mis. WhatsApp message ID / wamid) untuk melacak satu alur pesan end-to-end
 */
export function withTrace(logger: Logger, traceId: string, extra?: Record<string, unknown>): Logger {
  return logger.child({ traceId, ...(extra || {}) });
}
