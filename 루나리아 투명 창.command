#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "${0:A:h}"
if ! node_path="$(command -v node)"; then
  echo 'Node.js 22.13 이상을 설치해 주세요.'
  exit 1
fi
# Keep the signed app outside synced Desktop/Documents folders, which
# may attach Finder metadata that invalidates the bundle signature.
apps="$HOME/Applications"
app="$apps/Lunaria Standby.app"
info="$app/Contents/Info.plist"
binary="$app/Contents/MacOS/LunariaStandby"
assets=(desktop/bridge.mjs desktop/runtime.mjs desktop/portrait.mjs desktop/receiver.{js,css,html})
if [[ -L "$app" ]] || { [[ -e "$app" ]] && [[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw "$info" 2>/dev/null || true)" != studio.lunaria.avatar.standby ]]; }; then
  echo '응용 프로그램 폴더에 같은 이름의 다른 앱이 있어 변경하지 않았어요.'
  exit 1
fi
rebuild=0
for file in "$0" desktop/Overlay.swift "${assets[@]}"; do
  if [[ ! -x "$binary" || "$file" -nt "$binary" ]]; then rebuild=1; fi
done
if [[ $rebuild = 1 || ! -x "$app/Contents/Helpers/LunariaOverlay" ||
      "$(/usr/bin/plutil -extract LunariaNode raw "$info" 2>/dev/null || true)" != "$node_path" ]] ||
      ! /usr/bin/codesign --verify --strict "$app" 2>/dev/null; then
  mkdir -p "$apps"
  work="$(mktemp -d "$apps/.lunaria-build.XXXXXXXX")"
  trap 'rm -rf -- "$work"' EXIT
  bundle="$work/Lunaria Standby.app"
  mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Helpers" "$bundle/Contents/Resources/desktop"
  cp "${assets[@]}" "$bundle/Contents/Resources/desktop/"
  swiftc -O desktop/Overlay.swift -o "$work/LunariaOverlay" || {
    echo '투명 창을 만들지 못했어요. Mac의 Swift 개발 도구를 확인하세요.'
    exit 1
  }
  cp "$work/LunariaOverlay" "$bundle/Contents/MacOS/LunariaStandby"
  mv "$work/LunariaOverlay" "$bundle/Contents/Helpers/LunariaOverlay"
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
  if [[ -e "$app" ]]; then mv "$app" "$work/previous.app"; fi
  if ! mv "$bundle" "$app"; then
    trap - EXIT
    if [[ -e "$work/previous.app" ]]; then mv "$work/previous.app" "$app"; fi
    exit 1
  fi
fi
if [[ "${1:-}" != --build-only ]]; then
  /usr/bin/open "$app"
fi
