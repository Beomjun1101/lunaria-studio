#!/bin/bash
# Build a small Mac .app, using system WebKit and the installed Node runtime.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root="$(pwd -P)"
dest="${1:-$HOME/Applications/Lunaria Studio.app}"
[[ "$dest" == /*.app ]] || { echo 'Choose an absolute .app destination.' >&2; exit 2; }
if [[ -e "$dest" || -L "$dest" ]]; then
  echo "Destination already exists: $dest" >&2
  exit 2
fi
mkdir -p "$(dirname "$dest")"
work="$(mktemp -d "$(dirname "$dest")/.lunaria-build.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
app="$work/Lunaria Studio.app"
c="$app/Contents"
mkdir -p "$c/MacOS" "$c/Resources/desktop" "$c/Helpers"
swiftc -O -parse-as-library -swift-version 5 desktop/Studio.swift -o "$c/MacOS/LunariaStudio"
for pair in 'LunariaOverlay:Overlay' 'Hotkeys:Hotkeys'; do
  name="${pair%:*}"
  source="desktop/${pair#*:}.swift"
  swiftc -O "$source" -o "$c/Helpers/$name"
  codesign --force --sign - "$c/Helpers/$name"
done
for f in studio-relay.mjs bridge.mjs portrait.mjs hotkeys.mjs runtime.mjs obs-preview.mjs obs-player.js receiver.css receiver.js receiver.html; do
  cp "desktop/$f" "$c/Resources/desktop/"
done
cat > "$c/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>LunariaStudio</string>
<key>CFBundleName</key><string>Lunaria Studio</string>
<key>CFBundleDisplayName</key><string>Lunaria Studio</string>
<key>CFBundleIdentifier</key><string>studio.lunaria.avatar.mac</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSCameraUsageDescription</key><string>말티즈와 루나리아의 표정과 동작을 이 Mac에서 인식합니다.</string>
<key>NSMicrophoneUsageDescription</key><string>마이크를 연결하면 말소리에 맞춰 입을 움직입니다.</string>
<key>NSLocalNetworkUsageDescription</key><string>이 Mac의 OBS로 아바타 전용 화면을 전달합니다.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
plutil -insert LunariaKeyLocation -string "$root/.local/obs.key" "$c/Info.plist"
plutil -lint "$c/Info.plist"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
mv "$app" "$dest"
echo "$dest"
