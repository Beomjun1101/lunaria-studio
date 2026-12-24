#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}"
if ! node_path="$(command -v node)"; then
  echo 'Node.js 22.13 이상을 설치해 주세요.'
  exit 1
fi
if [[ ! -x .local/LunariaOverlay || desktop/Overlay.swift -nt .local/LunariaOverlay ]]; then
  mkdir -p .local
  swiftc -O desktop/Overlay.swift -o .local/LunariaOverlay || {
    echo '투명 창을 만들지 못했어요. Mac의 Swift 개발 도구를 확인하세요.'
    exit 1
  }
fi
exec .local/LunariaOverlay --standby "$node_path"
