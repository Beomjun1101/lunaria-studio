#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}"
if ! command -v node >/dev/null; then
  echo 'Node.js 22.13 이상을 설치해 주세요.'
  exit 1
fi
if [[ "$(uname -s)" == "Darwin" && ( ! -x .local/LunariaOverlay || desktop/Overlay.swift -nt .local/LunariaOverlay ) ]]; then
  mkdir -p .local
  swiftc -O desktop/Overlay.swift -o .local/LunariaOverlay || echo '투명 창 컴파일을 확인하세요. OBS 출력은 계속 사용할 수 있습니다.'
fi
if [[ "${1:-}" == "--no-open" ]]; then
  exec node server.mjs
fi
exec node server.mjs --open
