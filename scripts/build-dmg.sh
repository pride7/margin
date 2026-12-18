#!/usr/bin/env bash
# 打包 Margin.app，并制作 dmg 安装包（打开后把 Margin 拖到「应用程序」即可安装）。
#
# 用 macOS 自带的 diskutil / hdiutil 制作，不用 Tauri 内置的 dmg 脚本：后者会用 AppleScript 控制 Finder 排版窗口，
# 可能弹出「允许控制 Finder」的授权请求。
#
# 用法：scripts/build-dmg.sh        产物：src-tauri/target/release/bundle/dmg/Margin_<版本>_<架构>.dmg
set -euo pipefail
cd "$(dirname "$0")/.."

npm run tauri build -- --bundles app

VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
ARCH=$(uname -m)
[ "$ARCH" = "arm64" ] && ARCH=aarch64
APP=src-tauri/target/release/bundle/macos/Margin.app
OUT=src-tauri/target/release/bundle/dmg
DMG="$OUT/Margin_${VERSION}_${ARCH}.dmg"

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/Margin.app"
ln -s /Applications "$STAGE/Applications"

mkdir -p "$OUT"
rm -f "$DMG"
# 新系统用 diskutil image（hdiutil create 已标为过时），老系统没有这个子命令时退回 hdiutil
if diskutil image create from --help >/dev/null 2>&1; then
  diskutil image create from --format UDZO --volumeName "Margin" "$STAGE" "$DMG" >/dev/null
else
  hdiutil create -volname "Margin" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$DMG" >/dev/null
fi

echo "已生成：$DMG"
shasum -a 256 "$DMG"
