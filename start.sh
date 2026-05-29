#!/bin/bash
set -e

# ── HemaFinal startup script ────────────────────────────────────────────────────
# Starts MongoDB, Redis, then Next.js dev server on port 3001.
# Usage: bash start.sh

# Resolve project root (the directory this script lives in)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_NAME="HemaFinal"
DB_PATH="$SCRIPT_DIR/.mongodb-data"
PORT=3001

echo "──────────────────────────────────────────"
echo "  $PROJECT_NAME — dev startup"
echo "──────────────────────────────────────────"

# ── MongoDB ───────────────────────────────────────────────────────────────────
if ! command -v mongod &>/dev/null; then
  echo "[ERROR] mongod not found. Install MongoDB and retry."
  exit 1
fi

mkdir -p "$DB_PATH"

if ! pgrep mongod > /dev/null; then
  echo "[mongo] Starting MongoDB..."
  mongod --dbpath "$DB_PATH" \
         --logpath /tmp/mongod.log \
         --fork \
         --port 27017 \
         --bind_ip 127.0.0.1
  sleep 2
  echo "[mongo] MongoDB started  ✓"
else
  echo "[mongo] Already running  ✓"
fi

# ── Redis ─────────────────────────────────────────────────────────────────────
if ! command -v redis-server &>/dev/null; then
  echo "[WARN] redis-server not found — skipping Redis startup."
  echo "       Set REDIS_URL='' in .env.local to disable Redis in dev."
else
  if ! pgrep redis-server > /dev/null; then
    echo "[redis] Starting Redis..."
    redis-server --daemonize yes \
                 --logfile /tmp/redis.log \
                 --port 6379 \
                 --bind 127.0.0.1
    sleep 1
    echo "[redis] Redis started  ✓"
  else
    echo "[redis] Already running  ✓"
  fi
fi

# ── .env.local guard ─────────────────────────────────────────────────────────
if [ ! -f "$SCRIPT_DIR/.env.local" ]; then
  echo ""
  echo "[WARN] .env.local not found."
  echo "       Copy .env.example → .env.local and fill in the secrets before running."
  echo ""
fi

# ── Next.js ───────────────────────────────────────────────────────────────────
echo "[next] Starting Next.js on http://localhost:$PORT ..."
cd "$SCRIPT_DIR"
export PORT=$PORT
npm run dev -- -p $PORT
