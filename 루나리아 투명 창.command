#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}"
if ! node_path="$(command -v node)"; then
  echo 'Node.js 22.13 이상을 설치해 주세요.'
  exit 1
fi
app="$PWD/.local/Lunaria Standby.app"
info="$app/Contents/Info.plist"
binary="$app/Contents/MacOS/LunariaStandby"
if [[ ! -x "$binary" || ! -x .local/LunariaOverlay || desktop/Overlay.swift -nt "$binary" || "$0" -nt "$binary" ||
      "$(/usr/bin/plutil -extract LunariaNode raw "$info" 2>/dev/null || true)" != "$node_path" ]]; then
  mkdir -p .local
  work="$(mktemp -d "$PWD/.local/build.XXXXXXXX")"
  trap 'rm -rf -- "$work"' EXIT
  bundle="$work/Lunaria Standby.app"
  mkdir -p "$bundle/Contents/MacOS"
  swiftc -O desktop/Overlay.swift -o "$work/LunariaOverlay" || {
    echo '투명 창을 만들지 못했어요. Mac의 Swift 개발 도구를 확인하세요.'
    exit 1
  }
  cp "$work/LunariaOverlay" "$bundle/Contents/MacOS/LunariaStandby"
  plist="$bundle/Contents/Info.plist"
  /usr/bin/plutil -create xml1 "$plist"
  /usr/bin/plutil -insert CFBundleIdentifier -string studio.lunaria.avatar.standby "$plist"
  /usr/bin/plutil -insert CFBundleName -string 'Lunaria Standby' "$plist"
  /usr/bin/plutil -insert CFBundleDisplayName -string '루나리아 투명 출력' "$plist"
  /usr/bin/plutil -insert CFBundleExecutable -string LunariaStandby "$plist"
  /usr/bin/plutil -insert CFBundleVersion -string 1 "$plist"
  /usr/bin/plutil -insert CFBundleShortVersionString -string 1.0 "$plist"
  /usr/bin/plutil -insert CFBundlePackageType -string APPL "$plist"
  /usr/bin/plutil -insert LSUIElement -bool YES "$plist"
  /usr/bin/plutil -insert LunariaNode -string "$node_path" "$plist"
  /usr/bin/codesign --force --sign - "$bundle"
  /usr/bin/codesign --verify --strict "$bundle"
  mv -f "$work/LunariaOverlay" .local/LunariaOverlay
  if [[ -e "$app" ]]; then mv "$app" "$work/previous.app"; fi
  mv "$bundle" "$app" || { if [[ -e "$work/previous.app" ]]; then mv "$work/previous.app" "$app"; fi; exit 1; }
fi
if [[ "${1:-}" != --build-only ]]; then
  /usr/bin/open "$app"
fi
