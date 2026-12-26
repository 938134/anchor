#!/bin/sh
# Anchor (锚定) .run 自解压安装器 (uhttpd/LuCI 服务 + 探测脚本)
# 用法(makeself 用 -- 分隔透传参数给本脚本):
#   sh anchor.run                    # 安装 / 覆盖升级(保留 /etc/config/anchor 与 hosts)
#   sh anchor.run -- --check-env     # 只检查环境,不改任何文件
#   sh anchor.run -- --uninstall     # 卸载(保留配置与 hosts)
#   sh anchor.run -- --purge         # 卸载并删除配置与 hosts
# 与 AdGuard Home 完全无关;不依赖 opkg/apk 包管理器
set -u

PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export PATH

RUN_DIR="$(cd "$(dirname "$0")" && pwd)"
MANIFEST="$RUN_DIR/MANIFEST"
FILES="$RUN_DIR/files"
CONF=/etc/config/anchor
DATA_DIR=/usr/share/anchor
HOSTS="$DATA_DIR/hosts"
CRON=/etc/crontabs/root
MODE="${1:-install}"

info() { printf '[Anchor] %s\n' "$1"; }
err()  { printf '[Anchor] ERROR %s\n' "$1" >&2; }

# 检测是否与旧 apk/ipk 包并存(两者文件重叠,必须互斥)
check_old_pkg() {
	_found=""
	if command -v apk >/dev/null 2>&1; then
		for _p in anchor luci-app-anchor check-hosts luci-app-check-hosts; do
			apk info -e "$_p" >/dev/null 2>&1 && _found="$_found $_p"
		done
	fi
	if command -v opkg >/dev/null 2>&1; then
		for _p in anchor luci-app-anchor check-hosts luci-app-check-hosts; do
			opkg list-installed 2>/dev/null | grep -q "^$_p " && _found="$_found $_p"
		done
	fi
	[ -n "$_found" ] && printf '%s' "$_found"
}

check_env() {
	_ok=1
	command -v uci >/dev/null 2>&1 || { err '未检测到 uci(需 OpenWrt / iStoreOS)'; _ok=0; }
	command -v curl >/dev/null 2>&1 || { err '缺少 curl: 请先执行 apk -U add curl 或 opkg update && opkg install curl'; _ok=0; }
	[ -f "$MANIFEST" ] || { err 'MANIFEST 缺失,安装包不完整'; _ok=0; }
	[ "$_ok" -eq 1 ] || return 1
	_old=$(check_old_pkg)
	if [ -n "$_old" ]; then
		err "检测到旧包并存:$_old —— 请先卸载: apk del$_old 或 opkg remove$_old"
		return 1
	fi
	return 0
}

restart_services() {
	/etc/init.d/rpcd restart >/dev/null 2>&1 || true
	/etc/init.d/uhttpd restart >/dev/null 2>&1 || true
}

# 让上游 dnsmasq 读取 $HOSTS(不碰 ADG 配置);anchor 写完 hosts 后会 HUP 热重载
wire_dnsmasq() {
	command -v uci >/dev/null 2>&1 || return 0
	[ -f /etc/config/dhcp ] || return 0
	case " $(uci -q get dhcp.@dnsmasq[0].addnhosts 2>/dev/null) " in
		*" $HOSTS "*) return 0 ;;
	esac
	uci -q add_list "dhcp.@dnsmasq[0].addnhosts=$HOSTS" 2>/dev/null || return 0
	uci -q commit dhcp 2>/dev/null || true
	/etc/init.d/dnsmasq restart >/dev/null 2>&1 || true
}

unwire_dnsmasq() {
	command -v uci >/dev/null 2>&1 || return 0
	[ -f /etc/config/dhcp ] || return 0
	uci -q del_list "dhcp.@dnsmasq[0].addnhosts=$HOSTS" 2>/dev/null || return 0
	uci -q commit dhcp 2>/dev/null || true
	/etc/init.d/dnsmasq restart >/dev/null 2>&1 || true
}

do_install() {
	check_env || exit 1
	info "安装 Anchor (目标: OpenWrt / iStoreOS, 无包管理器依赖)"

	while read -r dst mode src; do
		case "$dst" in ''|'#'*) continue ;; esac
		mkdir -p "$(dirname "$dst")" 2>/dev/null || { err "无法创建目录 $(dirname "$dst")"; exit 1; }
		if [ "$dst" = "$CONF" ] && [ -f "$CONF" ]; then
			info "保留已有 UCI 配置 $CONF"
			continue
		fi
		cp "$FILES/$src" "$dst" 2>/dev/null || { err "复制失败 $src -> $dst"; exit 1; }
		chmod "$mode" "$dst" 2>/dev/null || true
	done < "$MANIFEST"

	mkdir -p "$DATA_DIR" 2>/dev/null || true
	wire_dnsmasq
	/etc/init.d/anchor enable >/dev/null 2>&1 || true
	/etc/init.d/anchor start >/dev/null 2>&1 || true
	restart_services
	info "已落盘并注册定时周期;后台启动首次探测..."
	if command -v setsid >/dev/null 2>&1; then
		setsid /etc/init.d/anchor run </dev/null >/dev/null 2>&1 &
	else
		( /etc/init.d/anchor run </dev/null >/dev/null 2>&1 ) &
	fi
	info "完成: 浏览器打开 http://<路由器IP> → 服务 ▸ Anchor · 锚定"
}

do_uninstall() {
	_purge=0
	[ "$1" = "--purge" ] && _purge=1

	if [ -f "$CRON" ]; then
		sed -i '/anchor run/d' "$CRON" 2>/dev/null || true
		/etc/init.d/cron restart >/dev/null 2>&1 || true
	fi
	/etc/init.d/anchor disable >/dev/null 2>&1 || true
	rm -f /etc/rc.d/S95anchor /tmp/anchor.log /tmp/anchor.status /tmp/anchor.domains.* 2>/dev/null || true

	if [ -f "$MANIFEST" ]; then
		while read -r dst mode src; do
			case "$dst" in ''|'#'*) continue ;; esac
			rm -f "$dst" 2>/dev/null || true
		done < "$MANIFEST"
	fi
	unwire_dnsmasq
	if [ "$_purge" -eq 1 ]; then
		rm -f "$CONF" "$HOSTS"
		rmdir "$DATA_DIR" 2>/dev/null || true
		info "已卸载并清除配置与 hosts"
	else
		info "已卸载(保留 $CONF 与 $HOSTS;用 --purge 可一并删除)"
	fi
	restart_services
}

case "$MODE" in
	--check-env)
		if check_env; then
			info "环境检查通过(未改动任何文件)"
			info "当前 UCI: $([ -f "$CONF" ] && echo "存在 $CONF" || echo '未安装')"
		else
			exit 1
		fi
		;;
	--uninstall|--purge)
		do_uninstall "$MODE"
		;;
	install)
		do_install
		;;
	*)
		err "未知参数: $MODE (支持 --check-env / --uninstall / --purge)"
		exit 1
		;;
esac
