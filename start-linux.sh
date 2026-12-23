#!/usr/bin/env bash
set -eu
cd -- "$(dirname -- "$0")"
command -v node >/dev/null || { echo 'Node.js 22.13+ is required.'; exit 1; }
if [[ ! -x desktop/node_modules/electron/dist/electron ]]; then
  npm ci --prefix desktop --ignore-scripts --no-fund && node desktop/node_modules/electron/install.js || echo 'Desktop window unavailable. OBS output remains available.'
fi
exec node server.mjs --open
