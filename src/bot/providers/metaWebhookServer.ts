import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import { URL } from 'url';
import path from 'path';
import { ENV } from '../../config/env';
import { messageRouter, IncomingMessagePayload } from '../messageRouter';
import { authHandler } from '../handlers/authHandler';
import { metaClient } from './metaClient';
import { pdfService } from '../../services/pdfService';
import { imageService } from '../../services/imageService';
import { cloudflaredTunnel } from './cloudflaredTunnel';
import { dbManager, ProtocolScope } from '../../database/dbManager';
import { getLetterFileUrl } from '../../utils/textHelper';
import { createLogger, withTrace } from '../../utils/logger';

const log = createLogger('meta-webhook');

/**
 * Memverifikasi header X-Hub-Signature-256 (HMAC-SHA256) dari Meta secara timing-safe.
 * Hanya dipanggil bila META_APP_SECRET diatur di .env.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  const cleanSecret = (appSecret || '').trim();
  if (!cleanSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const providedHex = signatureHeader.slice('sha256='.length).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(providedHex)) {
    return false;
  }

  const expectedHex = crypto.createHmac('sha256', cleanSecret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export class MetaWebhookServer {
  private server: http.Server | null = null;
  private port: number = ENV.META_WEBHOOK_PORT || 3000;
  private processedMessageIds = new Set<string>();
  private userQueues = new Map<string, Promise<void>>();

  /**
   * Menjalankan pemrosesan pesan secara berurutan per nomor pengirim (menghindari race condition sesi),
   * sementara pesan dari pengirim yang berbeda tetap berjalan paralel (non-blocking).
   */
  private enqueueForUser(userKey: string, task: () => Promise<void>): void {
    const previous = this.userQueues.get(userKey) || Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(task)
      .finally(() => {
        if (this.userQueues.get(userKey) === next) {
          this.userQueues.delete(userKey);
        }
      });
    this.userQueues.set(userKey, next);
  }

  private detectServeMimeType(filePathOrName: string): string {
    const ext = path.extname(filePathOrName).toLowerCase();
    if (ext === '.pdf') return 'application/pdf';
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.png') return 'image/png';
    if (ext === '.webp') return 'image/webp';
    return 'application/octet-stream';
  }

  private renderShortLinkErrorHtml(title: string, message: string): string {
    return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>Berkas Dokumen Protokol</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 80vh; margin: 0; background: #f8fafc; color: #1e293b; text-align: center; }
    .card { background: white; padding: 36px; border-radius: 12px; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1); max-width: 420px; margin: 16px; border: 1px solid #e2e8f0; }
    h2 { margin-top: 0; color: #e11d48; font-size: 1.25rem; }
    p { color: #64748b; font-size: 0.95rem; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h2>${title}</h2>
    <p>${message}</p>
  </div>
</body>
</html>`;
  }

  /**
   * Mencari nama berkas surat di satu atau lebih scope database berdasarkan ID, nomor agenda, atau potongan nama file
   */
  private async resolveShortLinkFile(
    letterIdParam: string,
    scopes: ProtocolScope[]
  ): Promise<{ fileName: string; scope: ProtocolScope } | null> {
    const isNumericId = /^\d+$/.test(letterIdParam);

    for (const scope of scopes) {
      if (scope === 'WAMEN' && !ENV.DB_NAME_WAMEN && !ENV.DATABASE_URL_WAMEN) {
        continue;
      }

      try {
        const client = dbManager.getClient(scope);
        const letter = isNumericId
          ? await client.letters.findFirst({
              where: { id: BigInt(letterIdParam), deleted_at: null },
              select: { id: true, file: true },
            })
          : await client.letters.findFirst({
              where: {
                deleted_at: null,
                OR: [
                  { agenda_number: letterIdParam },
                  { file: { contains: letterIdParam } },
                ],
              },
              select: { id: true, file: true },
            });

        if (letter && letter.file) {
          return { fileName: letter.file, scope };
        }
      } catch (dbErr: any) {
        console.warn(`⚠️ [Short Link ${scope}] Gagal mencari surat "${letterIdParam}": ${dbErr.message}`);
      }
    }

    return null;
  }

  /**
   * Menjalankan server HTTP Webhook untuk menerima verifikasi dan pesan dari Meta WhatsApp Cloud API
   */
  public start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
          const pathname = reqUrl.pathname;
          const method = req.method?.toUpperCase();
          const isGetOrHead = method === 'GET' || method === 'HEAD';
          const cleanPath = pathname.replace(/\/+$/, '') || '/';
          const hasMetaVerificationParams = Boolean(reqUrl.searchParams.get('hub.mode'));

          // 1. Health check endpoint (GET /health, /webhook-chatbot/health, /, /status) jika bukan verifikasi Meta
          const isDetailedHealthPath = cleanPath === '/health' || cleanPath === '/webhook-chatbot/health';
          if (
            isGetOrHead &&
            !hasMetaVerificationParams &&
            (cleanPath === '/' || cleanPath === '/status' || isDetailedHealthPath)
          ) {
            if (isDetailedHealthPath) {
              const pingDb = async (scope: ProtocolScope): Promise<'up' | 'down'> => {
                try {
                  const client = dbManager.getClient(scope);
                  await Promise.race([
                    client.$queryRaw`SELECT 1`,
                    new Promise((_, reject) => setTimeout(() => reject(new Error('DB ping timeout')), 2500)),
                  ]);
                  return 'up';
                } catch {
                  return 'down';
                }
              };

              const hasWamenDb = Boolean(ENV.DB_NAME_WAMEN || ENV.DATABASE_URL_WAMEN);
              const [menakerStatus, wamenStatus] = await Promise.all([
                pingDb('MENAKER'),
                hasWamenDb ? pingDb('WAMEN') : Promise.resolve<'disabled'>('disabled'),
              ]);

              const isHealthy = menakerStatus === 'up';
              res.writeHead(isHealthy ? 200 : 503, { 'Content-Type': 'application/json' });
              res.end(
                method === 'HEAD'
                  ? ''
                  : JSON.stringify({
                      status: isHealthy ? 'ok' : 'degraded',
                      service: 'Chatbot WhatsApp Protokol Kemnaker (Meta Cloud API Webhook)',
                      provider: ENV.WHATSAPP_PROVIDER,
                      uptimeSeconds: Math.floor(process.uptime()),
                      webhookSignatureVerification: Boolean(ENV.META_APP_SECRET),
                      database: {
                        menaker: menakerStatus,
                        wamen: wamenStatus,
                      },
                      timestamp: new Date().toISOString(),
                    })
              );
              return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              method === 'HEAD'
                ? ''
                : JSON.stringify({
                    status: 'online',
                    service: 'Chatbot WhatsApp Protokol Kemnaker (Meta Cloud API Webhook)',
                    timestamp: new Date().toISOString(),
                  })
            );
            return;
          }

          // 2. Short URL Document Redirect:
          // Mendukung /s/:id, /s/m/:id, /s/w/:id (serta prefix /webhook-chatbot/s/...)
          const redirectMatch = cleanPath.match(
            /^(?:\/webhook-chatbot)?\/(?:s|d|surat)\/(?:(m|w|menaker|wamen)\/)?([a-zA-Z0-9_.-]+)$/i
          );
          if (isGetOrHead && redirectMatch) {
            const scopeSeg = (redirectMatch[1] || '').toLowerCase();
            const letterIdParam = redirectMatch[2].trim();
            const hasWamenDb = Boolean(ENV.DB_NAME_WAMEN || ENV.DATABASE_URL_WAMEN);
            const scopesToTry: ProtocolScope[] =
              scopeSeg === 'w' || scopeSeg === 'wamen'
                ? ['WAMEN']
                : scopeSeg === 'm' || scopeSeg === 'menaker'
                  ? ['MENAKER']
                  : hasWamenDb
                    ? ['MENAKER', 'WAMEN']
                    : ['MENAKER'];

            console.log(
              `\n🔗 [Short Link File] Menerima akses tautan berkas: ${pathname} (Scope: ${scopeSeg || 'auto'}, ID/Ref: ${letterIdParam})`
            );

            let resolved = await this.resolveShortLinkFile(letterIdParam, scopesToTry);

            // Jika tetap belum ditemukan tapi parameter berakhiran .pdf, hanya cocokkan jika ada file valid di disk
            if (!resolved && letterIdParam.toLowerCase().endsWith('.pdf')) {
              const safeDirectName = path.basename(letterIdParam);
              for (const candidateScope of scopesToTry) {
                if (pdfService.resolveLocalLetterFilePath(safeDirectName, candidateScope)) {
                  resolved = { fileName: safeDirectName, scope: candidateScope };
                  break;
                }
              }
            }

            if (resolved) {
              const safeDownloadName = path.basename(resolved.fileName).replace(/["\r\n]/g, '_') || 'dokumen.pdf';
              const localFilePath = pdfService.resolveLocalLetterFilePath(resolved.fileName, resolved.scope);

              // 2a. Utamakan stream langsung dari disk lokal server (bebas login website & bebas ketergantungan SSL web)
              if (localFilePath && fs.existsSync(localFilePath)) {
                const fileSize = fs.statSync(localFilePath).size;
                const mimeType = this.detectServeMimeType(localFilePath);
                console.log(`📄 [Short Link Direct ${resolved.scope}] Mengirim berkas lokal: ${localFilePath} (${fileSize} bytes)`);
                res.writeHead(200, {
                  'Content-Type': mimeType,
                  'Content-Length': String(fileSize),
                  'Content-Disposition': `inline; filename="${safeDownloadName}"`,
                  'Accept-Ranges': 'bytes',
                  'Cache-Control': 'private, max-age=3600',
                  'X-Content-Type-Options': 'nosniff',
                });
                if (method === 'HEAD') {
                  res.end();
                  return;
                }
                const stream = fs.createReadStream(localFilePath);
                stream.on('error', (streamErr) => {
                  console.warn(`⚠️ [Short Link Direct ${resolved.scope}] Gagal membaca stream berkas:`, streamErr);
                  if (!res.headersSent) {
                    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
                  }
                  res.end('Gagal membaca berkas dokumen.');
                });
                stream.pipe(res);
                return;
              }

              // 2b. Fallback: proxy fetch dari server upstream agar user tetap tidak diarahkan ke halaman login / CORS
              const fullFileUrl = getLetterFileUrl(resolved.fileName, resolved.scope);
              if (fullFileUrl) {
                try {
                  const upstream = await fetch(fullFileUrl, {
                    method: method === 'HEAD' ? 'HEAD' : 'GET',
                    signal: AbortSignal.timeout(12000),
                  });
                  const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();

                  if (upstream.ok && !upstreamType.includes('text/html')) {
                    const mimeType = upstreamType.split(';')[0] || this.detectServeMimeType(resolved.fileName);
                    if (method === 'HEAD') {
                      const contentLength = upstream.headers.get('content-length');
                      res.writeHead(200, {
                        'Content-Type': mimeType,
                        ...(contentLength ? { 'Content-Length': contentLength } : {}),
                        'Content-Disposition': `inline; filename="${safeDownloadName}"`,
                        'Cache-Control': 'private, max-age=3600',
                        'X-Content-Type-Options': 'nosniff',
                      });
                      res.end();
                      return;
                    }

                    const fileBuf = Buffer.from(await upstream.arrayBuffer());
                    console.log(`🌐 [Short Link Proxy ${resolved.scope}] Berhasil mengunduh & mengirim berkas (${fileBuf.length} bytes)`);
                    res.writeHead(200, {
                      'Content-Type': mimeType,
                      'Content-Length': String(fileBuf.length),
                      'Content-Disposition': `inline; filename="${safeDownloadName}"`,
                      'Cache-Control': 'private, max-age=3600',
                      'X-Content-Type-Options': 'nosniff',
                    });
                    res.end(fileBuf);
                    return;
                  }

                  console.warn(
                    `⚠️ [Short Link Proxy ${resolved.scope}] Upstream tidak valid (${upstream.status}, type: ${upstreamType || 'unknown'}) untuk ${fullFileUrl}`
                  );
                } catch (proxyErr: any) {
                  console.warn(`⚠️ [Short Link Proxy ${resolved.scope}] Gagal mengambil berkas dari ${fullFileUrl}:`, proxyErr?.message || proxyErr);
                }
              }

              res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end(
                this.renderShortLinkErrorHtml(
                  'Berkas Belum Tersedia',
                  'Berkas surat ditemukan di database, namun file fisiknya tidak ditemukan di penyimpanan lokal dan server arsip web sedang tidak dapat diakses.'
                )
              );
              return;
            }

            // Fallback tampilan 404 jika berkas tidak ditemukan
            res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              this.renderShortLinkErrorHtml(
                'Dokumen Tidak Ditemukan',
                'Berkas surat yang Anda tuju belum dilampirkan atau telah diarsipkan dari sistem database protokol.'
              )
            );
            return;
          }

          const isWebhookPath =
            cleanPath === '/webhook' ||
            cleanPath === '/webhook-chatbot' ||
            cleanPath.startsWith('/webhook') ||
            hasMetaVerificationParams;

          // 3. Verifikasi Webhook Meta (GET/HEAD /webhook, /webhook-chatbot, atau dengan parameter hub.mode)
          if (isGetOrHead && isWebhookPath) {
            const mode = reqUrl.searchParams.get('hub.mode');
            const token = reqUrl.searchParams.get('hub.verify_token');
            const challenge = reqUrl.searchParams.get('hub.challenge');

            console.log(`\n🔔 [Meta Webhook] Menerima permintaan verifikasi webhook dari Meta...`);
            console.log(`   • Method : ${method}`);
            console.log(`   • Path   : ${pathname}`);
            console.log(`   • Mode   : ${mode}`);
            console.log(`   • Token  : ${token}`);

            if (mode === 'subscribe' && token === ENV.META_VERIFY_TOKEN) {
              console.log(`✅ [Meta Webhook] Verifikasi webhook BERHASIL! Challenge dikembalikan ke Meta.`);
              res.writeHead(200, { 'Content-Type': 'text/plain' });
              res.end(method === 'HEAD' ? '' : (challenge || ''));
            } else {
              console.warn(`❌ [Meta Webhook] Verifikasi GAGAL: Token tidak cocok atau diakses tanpa token.`);
              res.writeHead(403, { 'Content-Type': 'text/plain' });
              res.end(method === 'HEAD' ? '' : 'Forbidden');
            }
            return;
          }

          // 3. Penerima Event Pesan Masuk Meta (POST /webhook, /webhook-chatbot, atau root jika di-proxy Nginx)
          if (method === 'POST' && (isWebhookPath || cleanPath === '/')) {
            const bodyChunks: Buffer[] = [];
            req.on('data', (chunk) => {
              bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            });

            req.on('end', async () => {
              const rawBuffer = Buffer.concat(bodyChunks);

              // Validasi opsional X-Hub-Signature-256 (aktif otomatis jika META_APP_SECRET diisi di .env)
              if (ENV.META_APP_SECRET) {
                const rawSig = req.headers['x-hub-signature-256'];
                const sigHeader = Array.isArray(rawSig) ? rawSig[0] : rawSig;
                if (!verifyMetaWebhookSignature(rawBuffer, sigHeader, ENV.META_APP_SECRET)) {
                  log.warn({ pathname }, 'Signature X-Hub-Signature-256 tidak valid — request ditolak (401)');
                  console.warn(`⛔ [Meta Webhook] Signature X-Hub-Signature-256 tidak valid pada ${pathname}.`);
                  res.writeHead(401, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ error: 'INVALID_SIGNATURE' }));
                  return;
                }
              }

              // Segera kembalikan respons HTTP 200 OK ke Meta dalam < 3 detik
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ status: 'EVENT_RECEIVED' }));

              const rawBody = rawBuffer.toString('utf8');
              log.info({ bytes: rawBuffer.length, pathname }, 'Menerima event POST dari Meta');
              console.log(`\n📥 [Meta Webhook] Menerima event POST dari Meta (${rawBuffer.length} bytes)...`);

              try {
                if (rawBody.trim()) {
                  const payload = JSON.parse(rawBody);
                  await this.handleIncomingWebhookPayload(payload);
                }
              } catch (parseErr) {
                log.error({ err: parseErr }, 'Gagal mem-parse JSON payload dari Meta');
                console.error('[Meta Webhook] Gagal mem-parse JSON payload dari Meta:', parseErr);
              }
            });
            return;
          }

          // Endpoint lainnya tidak ditemukan (404)
          console.warn(`[Meta Webhook] 404 Not Found: ${method} "${pathname}" (cleanPath: "${cleanPath}")`);
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not Found');
        } catch (serverErr: any) {
          console.error('[Meta Webhook] Internal server error:', serverErr);
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('Internal Server Error');
          }
        }
      });

      this.server.listen(this.port, async () => {
        console.log(`\n======================================================`);
        console.log(`🌐 META WHATSAPP WEBHOOK SERVER AKTIF!`);
        console.log(`   • Port Lokal    : ${this.port}`);
        console.log(`   • Endpoint Path : /webhook & /webhook-chatbot`);
        console.log(`   • Verify Token  : "${ENV.META_VERIFY_TOKEN}"`);
        if (ENV.PUBLIC_BASE_URL) {
          console.log(`   • Public Domain : ${ENV.PUBLIC_BASE_URL}`);
          console.log(`   • Callback URL  : ${ENV.PUBLIC_BASE_URL}/webhook`);
        }
        console.log(`======================================================\n`);

        if (ENV.META_AUTO_TUNNEL && !ENV.PUBLIC_BASE_URL) {
          await cloudflaredTunnel.start(this.port);
        } else if (ENV.PUBLIC_BASE_URL) {
          console.log(`ℹ️ [Webhook] Menggunakan domain publik langsung: ${ENV.PUBLIC_BASE_URL}/webhook (Cloudflare Tunnel nonaktif).`);
        }

        resolve();
      });
    });
  }

  /**
   * Menghentikan server webhook
   */
  public stop(): Promise<void> {
    return new Promise((resolve) => {
      cloudflaredTunnel.stop();
      if (this.server) {
        this.server.close(() => {
          console.log('[Meta Webhook] Server dihentikan.');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  /**
   * Mengurai payload pesan masuk dari Meta Cloud API dan meneruskannya ke MessageRouter
   */
  private async handleIncomingWebhookPayload(payload: any): Promise<void> {
    if (payload.object !== 'whatsapp_business_account') {
      console.warn(`[Meta Webhook] Mengabaikan event payload bukan whatsapp_business_account (object: "${payload?.object}")`);
      return;
    }

    const entries = payload.entry || [];
    for (const entry of entries) {
      const changes = entry.changes || [];
      for (const change of changes) {
        if (change.field !== 'messages') {
          console.log(`[Meta Webhook] Event change field: "${change.field}"`);
          continue;
        }

        const value = change.value;
        const metadata = value?.metadata; // Berisi phone_number_id & display_phone_number
        const contacts = value?.contacts || [];
        const messages = value?.messages || [];
        const statuses = value?.statuses || [];

        if (statuses.length > 0 && messages.length === 0) {
          const st = statuses[0];
          console.log(`ℹ️ [Meta Webhook] Status update: pesan ${st?.id} status: "${st?.status}"`);
          continue;
        }

        // Abaikan notifikasi status yang tidak memuat messages
        if (!messages || messages.length === 0) continue;

        const pushNameMap = new Map<string, string>();
        for (const c of contacts) {
          if (c.wa_id && c.profile?.name) {
            pushNameMap.set(c.wa_id, c.profile.name);
          }
        }

        for (const msg of messages) {
          const msgId = msg.id;
          if (msgId && this.processedMessageIds.has(msgId)) {
            continue; // Mencegah pesan duplikat diproses ulang
          }
          if (msgId) {
            this.processedMessageIds.add(msgId);
            if (this.processedMessageIds.size > 2000) {
              this.processedMessageIds.clear();
            }
          }

          const senderNumber = msg.from;
          const pushName = pushNameMap.get(senderNumber) || '';
          const userQueueKey = senderNumber || msgId || 'unknown';

          this.enqueueForUser(userQueueKey, () =>
            this.processSingleIncomingMessage(msg, senderNumber, pushName, metadata)
          );
        }
      }
    }
  }

  /**
   * Memproses satu pesan masuk Meta dengan traceId, read-receipt, ack instan upload, dan anti silent-failure
   */
  private async processSingleIncomingMessage(
    msg: any,
    senderNumber: string,
    pushName: string,
    metadata: any
  ): Promise<void> {
    const msgId: string = msg.id || `no-id-${Date.now()}`;
    const msgType: string = msg.type || 'unknown';
    const traceLog = withTrace(log, msgId, { senderNumber, msgType });

    // Deteksi scope & phone_number_id target untuk balasan
    let detectedScope: ProtocolScope | undefined;
    if (ENV.META_PHONE_NUMBER_ID_WAMEN && metadata?.phone_number_id === ENV.META_PHONE_NUMBER_ID_WAMEN) {
      detectedScope = 'WAMEN';
    } else if (ENV.META_PHONE_NUMBER_ID && metadata?.phone_number_id === ENV.META_PHONE_NUMBER_ID) {
      detectedScope = 'MENAKER';
    }

    const isMetaMockTest = senderNumber === '16315551181' || metadata?.phone_number_id === '123456123';
    const targetPhoneId =
      metadata?.phone_number_id && metadata.phone_number_id !== '123456123'
        ? metadata.phone_number_id
        : detectedScope === 'WAMEN' && ENV.META_PHONE_NUMBER_ID_WAMEN
          ? ENV.META_PHONE_NUMBER_ID_WAMEN
          : ENV.META_PHONE_NUMBER_ID;

    traceLog.info({ pushName, detectedScope }, 'Memproses pesan masuk Meta');
    console.log(`\n📩 [Meta Inbound] Pesan baru dari ${senderNumber} ("${pushName}") | Tipe: ${msgType}`);

    if (isMetaMockTest) {
      traceLog.info('Simulasi pesan uji coba Meta Developer Dashboard berhasil diterima');
      console.log(
        `✅ [Meta Webhook] Simulasi pesan uji coba (Test Event) dari Meta Developer Dashboard BERHASIL diterima dan diproses!`
      );
      return;
    }

    // Kirim tanda dibaca (centang biru) secara non-blocking
    if (msg.id) {
      void metaClient.markMessageAsRead(msg.id, targetPhoneId);
    }

    try {
      let routerPayload: IncomingMessagePayload | null = null;

      // 1. Pesan Teks Biasa
      if (msgType === 'text') {
        const textContent = msg.text?.body || '';
        routerPayload = {
          senderNumber,
          pushName,
          text: textContent,
        };
      }
      // 2. Interaksi Tombol / Quick Reply / List
      else if (msgType === 'interactive') {
        const interactive = msg.interactive;
        const interactiveType = interactive?.type;
        let selectedText = '';
        let btnId: string | undefined;
        let rowId: string | undefined;

        if (interactiveType === 'button_reply') {
          btnId = interactive.button_reply?.id;
          selectedText = btnId || interactive.button_reply?.title || '';
        } else if (interactiveType === 'list_reply') {
          rowId = interactive.list_reply?.id;
          selectedText = rowId || interactive.list_reply?.title || '';
        }

        routerPayload = {
          senderNumber,
          pushName,
          text: selectedText,
          buttonId: btnId,
          listRowId: rowId,
        };
      }
      // 3. Tombol Template (Legacy button)
      else if (msgType === 'button') {
        const buttonText = msg.button?.payload || msg.button?.text || '';
        routerPayload = {
          senderNumber,
          pushName,
          text: buttonText,
        };
      }
      // 4. Pesan Gambar / Foto
      else if (msgType === 'image') {
        const imageInfo = msg.image;
        if (imageInfo?.id) {
          // Kirim ack instan hanya untuk pengguna yang terotorisasi (cepat < 1ms berkat Auth Cache)
          const preAuth = await authHandler.authenticate(senderNumber, pushName, detectedScope);
          if (preAuth.isAuthenticated) {
            await metaClient.sendMessage(
              senderNumber,
              '⏳ Berkas foto diterima, sedang membaca isi dokumen Anda...',
              targetPhoneId
            );
          }

          console.log(`📷 [Meta Inbound] Mengunduh foto surat dari Meta CDN (Media ID: ${imageInfo.id})...`);
          const downloaded = await metaClient.downloadMedia(imageInfo.id);
          if (!downloaded) {
            traceLog.warn({ mediaId: imageInfo.id }, 'Gagal mengunduh foto dari Meta CDN');
            await metaClient.sendMessage(
              senderNumber,
              '⚠️ Maaf, foto gagal diunduh dari server WhatsApp. Silakan kirim ulang foto dokumen tersebut ya.',
              targetPhoneId
            );
            return;
          }

          const tempPath = imageService.saveTempImage(downloaded.buffer, downloaded.fileName);
          routerPayload = {
            senderNumber,
            pushName,
            text: imageInfo.caption || undefined,
            media: {
              filePath: tempPath,
              fileName: downloaded.fileName,
              mimeType: downloaded.mimeType,
              isImage: true,
            },
          };
        }
      }
      // 5. Pesan Dokumen (PDF atau Dokumen Gambar)
      else if (msgType === 'document') {
        const docInfo = msg.document;
        if (docInfo?.id) {
          const originalName = docInfo.filename || 'dokumen.pdf';
          const preAuth = await authHandler.authenticate(senderNumber, pushName, detectedScope);
          if (preAuth.isAuthenticated) {
            await metaClient.sendMessage(
              senderNumber,
              `⏳ Berkas *${originalName}* diterima, sedang membaca isi dokumen Anda...`,
              targetPhoneId
            );
          }

          console.log(`📄 [Meta Inbound] Mengunduh dokumen surat dari Meta CDN (${originalName})...`);
          const downloaded = await metaClient.downloadMedia(docInfo.id);
          if (!downloaded) {
            traceLog.warn({ mediaId: docInfo.id, originalName }, 'Gagal mengunduh dokumen dari Meta CDN');
            await metaClient.sendMessage(
              senderNumber,
              `⚠️ Maaf, berkas *${originalName}* gagal diunduh dari server WhatsApp. Silakan kirim ulang berkas tersebut ya.`,
              targetPhoneId
            );
            return;
          }

          const ext = path.extname(originalName).toLowerCase();
          const isImageDoc =
            ['.jpg', '.jpeg', '.png', '.webp', '.bmp'].includes(ext) ||
            Boolean(downloaded.mimeType && downloaded.mimeType.startsWith('image/'));

          let tempPath: string;
          if (isImageDoc) {
            tempPath = imageService.saveTempImage(downloaded.buffer, originalName);
          } else {
            tempPath = pdfService.saveTempPdf(downloaded.buffer, originalName);
          }

          routerPayload = {
            senderNumber,
            pushName,
            text: docInfo.caption || undefined,
            media: {
              filePath: tempPath,
              fileName: originalName,
              mimeType: downloaded.mimeType,
              isImage: isImageDoc,
            },
          };
        }
      }
      // 6. Tipe pesan lain yang tidak diproses (abaikan reaction/system, beri panduan untuk media tak didukung)
      else if (!['reaction', 'system', 'ephemeral', 'request_welcome'].includes(msgType)) {
        traceLog.info({ msgType }, 'Menerima tipe pesan yang belum didukung');
        await metaClient.sendMessage(
          senderNumber,
          'ℹ️ Maaf, saat ini chatbot baru dapat memproses pesan *teks*, *tombol menu*, *foto/gambar surat*, atau *dokumen PDF*. Silakan ketik *menu* untuk melihat layanan yang tersedia.',
          targetPhoneId
        );
        return;
      }

      if (routerPayload) {
        routerPayload.phoneNumberId = metadata?.phone_number_id;
        routerPayload.scope = detectedScope;

        const startedAt = Date.now();
        const botReply = await messageRouter.processMessage(routerPayload);
        await metaClient.sendMessage(senderNumber, botReply, targetPhoneId);
        traceLog.info({ durationMs: Date.now() - startedAt }, 'Selesai memproses & membalas pesan');
      }
    } catch (err) {
      traceLog.error({ err }, 'Error tak tertangani saat memproses pesan masuk');
      console.error(`❌ [Meta Webhook] Error saat memproses pesan dari ${senderNumber}:`, err);
      // Anti silent-failure: selalu kirim balasan error ramah agar user tidak melihat bot diam
      await metaClient.sendMessage(
        senderNumber,
        '⚠️ Maaf, terjadi kendala sementara saat memproses permintaan Anda. Silakan coba kirim ulang beberapa saat lagi atau ketik *menu*.',
        targetPhoneId
      );
    }
  }
}

export const metaWebhookServer = new MetaWebhookServer();
