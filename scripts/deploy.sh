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

echo "==> [1/6] Masuk ke direktori aplikasi: $APP_DIR"
if [ ! -d "$APP_DIR" ]; then
  echo "ERROR: Direktori $APP_DIR tidak ditemukan di server."
  exit 1
fi
cd "$APP_DIR"

if [ ! -f ".env" ]; then
  echo "WARNING: File .env tidak ditemukan di $APP_DIR. Pastikan konfigurasi env tersedia."
fi

echo "==> [2/6] Sinkronisasi kode terbaru dari origin/$BRANCH"
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"

echo "==> [3/6] Install dependencies (npm ci)"
npm ci

echo "==> [4/6] Generate Prisma Client"
npx prisma generate

echo "==> [5/6] Build TypeScript (dist/)"
rm -rf dist
npm run build

echo "==> [6/6] Restart / Reload PM2 ($PM2_NAME)"
if pm2 describe "$PM2_NAME" >/dev/null 2>&1; then
  pm2 reload "$PM2_NAME" --update-env || pm2 restart "$PM2_NAME" --update-env
else
  echo "ERROR: Proses PM2 '$PM2_NAME' belum terdaftar di server."
  exit 1
fi

pm2 save
pm2 status "$PM2_NAME"
echo "==> Deploy selesai dengan sukses."
