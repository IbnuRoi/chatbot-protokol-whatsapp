import { whatsappClient } from './bot/whatsappClient';
import { runInteractiveSimulator } from './bot/simulator';
import { initDatabaseConnection } from './database/connection';
import { metaWebhookServer } from './bot/providers/metaWebhookServer';
import { ENV, validateEnvConfig } from './config/env';
import { sessionService } from './services/sessionService';
import { pdfService } from './services/pdfService';

async function main() {
  const args = process.argv.slice(2);
  const isSimulator = args.includes('--simulate') || args.includes('-s');
  const isMeta = args.includes('--meta') || ENV.WHATSAPP_PROVIDER === 'meta';

  console.log('======================================================');
  console.log('🏛️  SISTEM CHATBOT WHATSAPP ADMINISTRASI PROTOKOL');
  console.log('    Kementerian Ketenagakerjaan Republik Indonesia');
  console.log('======================================================');

  // Validasi konfigurasi environment saat boot (non-blocking agar mode simulator tetap jalan)
  const envReport = validateEnvConfig();
  if (envReport.errors.length > 0) {
    for (const errMsg of envReport.errors) {
      console.error(`❌ [ENV Validation] ${errMsg}`);
    }
  }
  if (envReport.warnings.length > 0) {
    for (const warnMsg of envReport.warnings) {
      console.warn(`⚠️ [ENV Validation] ${warnMsg}`);
    }
  }

  // Inisialisasi koneksi database & SSH Tunnel jika diaktifkan
  try {
    await initDatabaseConnection();
  } catch (dbErr: any) {
    console.warn(`⚠️ [Database] Peringatan: Inisialisasi awal database gagal (${dbErr?.message || dbErr}).`);
    console.warn('   Sistem tetap melanjutkan startup agar Webhook/Simulator tetap aktif.');
    console.warn('   Koneksi database akan dicoba ulang secara otomatis saat query diperlukan.\n');
  }

  // Bersihkan file temp yatim (> 1 jam) saat boot agar disk VPS tetap lega
  const cleanedTemp = pdfService.cleanupStaleTempFiles();
  if (cleanedTemp > 0) {
    console.log(`🧹 [Startup] Membersihkan ${cleanedTemp} berkas temp lama di storage/temp.`);
  }

  const flushOnShutdown = () => {
    sessionService.saveSnapshotNow();
  };
  process.once('SIGINT', flushOnShutdown);
  process.once('SIGTERM', flushOnShutdown);

  if (isSimulator) {
    console.log('Mode: SIMULATOR TERMINAL (Testing Lokal)\n');
    await runInteractiveSimulator();
  } else if (isMeta) {
    console.log('Mode: META WHATSAPP CLOUD API (Webhook Server)\n');
    await metaWebhookServer.start();
  } else {
    console.log('Mode: WHATSAPP CLIENT (Baileys Multi-Device QR)\n');
    console.log('💡 Tip: Untuk menjalankan simulator interaktif di terminal tanpa scan QR:');
    console.log('   npm run simulate\n');
    console.log('💡 Tip: Untuk menjalankan mode Meta WhatsApp Cloud API Webhook:');
    console.log('   npm run meta:webhook\n');
    await whatsappClient.start();
  }
}

main().catch((err) => {
  console.error('Fatal error in application:', err);
  process.exit(1);
});
