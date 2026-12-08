#!/usr/bin/env bash
set -eo pipefail

# Pastikan binary Node.js, npm, dan pm2 tersedia di non-interactive SSH shell
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.nvm/nvm.sh"
fi
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
set -u

APP_DIR="${APP_DIR:-/home/gatsu51/app/chatbot-protokol-whatsapp}"
PM2_NAME="${PM2_NAME:-chatbot-protokol-wa}"
BRANCH="${BRANCH:-main}"

echo "==> [1/7] Masuk ke direktori aplikasi: $APP_DIR"
if [ ! -d "$APP_DIR" ]; then
  echo "ERROR: Direktori $APP_DIR tidak ditemukan di server."
  exit 1
fi
cd "$APP_DIR"

if [ ! -f ".env" ]; then
  echo "WARNING: File .env tidak ditemukan di $APP_DIR. Pastikan konfigurasi env tersedia."
fi

PREV_SHA="$(git rev-parse HEAD 2>/dev/null || echo "")"
echo "    Commit sebelumnya: ${PREV_SHA:-none}"

echo "==> [2/7] Sinkronisasi kode terbaru dari origin/$BRANCH"
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"
NEW_SHA="$(git rev-parse HEAD)"
echo "    Commit target    : $NEW_SHA"

echo "==> [3/7] Install dependencies (npm ci)"
npm ci

echo "==> [4/7] Generate Prisma Client"
npx prisma generate

echo "==> [5/7] Build TypeScript (dist/)"
rm -rf dist
npm run build

echo "==> [6/7] Restart / Reload PM2 ($PM2_NAME)"
if pm2 describe "$PM2_NAME" >/dev/null 2>&1; then
  pm2 reload "$PM2_NAME" --update-env || pm2 restart "$PM2_NAME" --update-env
else
  echo "ERROR: Proses PM2 '$PM2_NAME' belum terdaftar di server."
  exit 1
fi

echo "==> [7/7] Verifikasi Healthcheck pasca-deploy"
HEALTH_PORT="3000"
if [ -f ".env" ]; then
  PARSED_PORT="$(grep -E '^(META_WEBHOOK_PORT|PORT)=' .env | head -n 1 | cut -d'=' -f2- | tr -d '"\r\n ' || true)"
  if [ -n "$PARSED_PORT" ]; then
    HEALTH_PORT="$PARSED_PORT"
  fi
fi

HEALTH_OK="false"
for attempt in 1 2 3 4 5; do
  sleep 2
  if curl -fsS --max-time 6 "http://127.0.0.1:${HEALTH_PORT}/health" >/dev/null 2>&1; then
    HEALTH_OK="true"
    echo "✅ Healthcheck http://127.0.0.1:${HEALTH_PORT}/health SUKSES (percobaan ke-${attempt})."
    break
  fi
  echo "⏳ Menunggu server siap (percobaan ke-${attempt}/5)..."
done

if [ "$HEALTH_OK" != "true" ]; then
  echo "❌ ERROR: Healthcheck gagal setelah deploy commit $NEW_SHA!"
  if [ -n "$PREV_SHA" ] && [ "$PREV_SHA" != "$NEW_SHA" ]; then
    echo "↩️  Melakukan AUTO-ROLLBACK ke commit sebelumnya: $PREV_SHA ..."
    git reset --hard "$PREV_SHA"
    npm ci
    npx prisma generate
    rm -rf dist
    npm run build
    pm2 reload "$PM2_NAME" --update-env || pm2 restart "$PM2_NAME" --update-env
    pm2 save
    echo "↩️  Auto-rollback selesai ke $PREV_SHA."
  fi
  exit 1
fi

pm2 save
pm2 status "$PM2_NAME"
echo "==> Deploy selesai dengan sukses dan terverifikasi sehat."
