#!/bin/zsh
set -eu
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}"
if ! command -v node >/dev/null; then
  echo 'Node.js 22.13 이상을 설치해 주세요.'
  exit 1
fi
if [[ -L .local || -L .local/LunariaOverlay || -L .local/Hotkeys ]]; then
  echo '연결된 파일 대신 이 폴더의 투명 창 파일이 필요합니다.'
  exit 1
fi
if [[ ! -x .local/LunariaOverlay || desktop/Overlay.swift -nt .local/LunariaOverlay ]]; then
  mkdir -p .local
  work="$(mktemp -d .local/obs-build.XXXXXXXX)"
  trap 'rm -rf -- "$work"' EXIT
  swiftc -O desktop/Overlay.swift -o "$work/LunariaOverlay"
  mv "$work/LunariaOverlay" .local/LunariaOverlay
  rmdir "$work"
  trap - EXIT
fi
if [[ ! -x .local/Hotkeys || desktop/Hotkeys.swift -nt .local/Hotkeys ]]; then
  work="$(mktemp -d .local/keys-build.XXXXXXXX)"
  trap 'rm -rf -- "$work"' EXIT
  swiftc -O desktop/Hotkeys.swift -o "$work/Hotkeys"
  mv "$work/Hotkeys" .local/Hotkeys
  rmdir "$work"
  trap - EXIT
fi
exec node desktop/obs-setup.mjs
