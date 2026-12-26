#!/bin/sh
# 用 makeself 将 Anchor 打包为单文件自解压安装器 anchor-<ver>.run
# 用法: sh tools/make_run.sh [版本] [输出文件]
#   NEEDROOT=0 可在非 root 环境本地试打包(CI 默认需要 root)
set -e

VER="${1:-0.1.0}"
OUT="${2:-dist/anchor-$VER.run}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
MAKESELF="${MAKESELF_BIN:-}"

if [ -z "$MAKESELF" ]; then
	if command -v makeself.sh >/dev/null 2>&1; then
		MAKESELF=makeself.sh
	elif [ -f /tmp/makeself/makeself.sh ]; then
		MAKESELF=/tmp/makeself/makeself.sh
	else
		git clone --depth 1 https://github.com/megastep/makeself.git /tmp/makeself
		MAKESELF=/tmp/makeself/makeself.sh
	fi
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT HUP INT TERM

cp -r "$HERE/files" "$HERE/install.sh" "$HERE/MANIFEST" "$STAGE/"
# 单一逻辑源:包内执行命令始终与仓库根 anchor.sh 同步
cp "$HERE/anchor.sh" "$STAGE/files/usr/bin/anchor"
chmod +x "$STAGE/install.sh" "$STAGE/files/usr/bin/anchor" \
	"$STAGE/files/etc/init.d/anchor" "$STAGE/files/www/cgi-bin/anchor"

mkdir -p "$(dirname "$OUT")"
FLAGS="--gzip --nox11"
[ "${NEEDROOT:-1}" = "1" ] && FLAGS="$FLAGS --needroot"

# shellcheck disable=SC2086
"$MAKESELF" $FLAGS "$STAGE" "$OUT" "Anchor $VER (锚定)" ./install.sh
if command -v sha256sum >/dev/null 2>&1; then
	(cd "$(dirname "$OUT")" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256")
fi
printf 'built: %s\n' "$OUT"
