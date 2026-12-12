#!/usr/bin/env bash
# Đóng gói: dist/video-download-<phiên bản>.zip (Chrome/Edge/Kiwi) và dist/video-download-<phiên bản>-firefox.xpi (Firefox, CHƯA KÝ: phải nộp lên Firefox Add-ons để được ký trước khi người dùng cài).
# Dùng: bash scripts/build.sh   (cần zip, python3)
set -euo pipefail
cd "$(dirname "$0")/.."
VER=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
FVER=$(python3 -c "import json;print(json.load(open('manifest.firefox.json'))['version'])")
[ "$VER" = "$FVER" ] || { echo "Lỗi: version khác nhau giữa manifest.json ($VER) và manifest.firefox.json ($FVER)"; exit 1; }
cmp -s content/i18n.js content/tg/i18n-main.js || { echo "Lỗi: content/tg/i18n-main.js phải giống hệt content/i18n.js (cp content/i18n.js content/tg/i18n-main.js)"; exit 1; }
rm -rf dist; mkdir -p dist
FILES=(background content ui)
zip -qr "dist/video-download-$VER.zip" manifest.json assets/icon*.png "${FILES[@]}" -x '*.bak'
T=$(mktemp -d); cp -r "${FILES[@]}" "$T/"; mkdir "$T/assets"; cp assets/icon*.png "$T/assets/"; cp manifest.firefox.json "$T/manifest.json"
(cd "$T" && zip -qr - . -x '*.bak') > "dist/video-download-$VER-firefox.xpi"; rm -rf "$T"
ls -la dist
