#!/usr/bin/env bash
set -euo pipefail

cd /app

# The named node_modules volume is populated from the image on first run.
# This is a safety net for people who clone without building the image.
if [ ! -x node_modules/.bin/vitest ]; then
  echo "Installing dependencies (first run)..."
  npm ci
fi

# Keep the CLI available even when /app is bind-mounted.
if [ ! -e /usr/local/bin/mc ]; then
  ln -sf /app/bin/mc.mjs /usr/local/bin/mc
fi

exec "$@"
