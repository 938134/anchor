#!/bin/sh
# =============================================================================
# rebind.sh — Anchor (锚定) 核心脚本
# 产出"国内可用"的 DNS rebind 规则(<IPv4> <FQDN>)
#
# 背景:GitHub 等主域 DNS 多 A 记录轮询,池里混着可达/不可达 IP;GFW 在 SNI 层概率性拦截。
#
# 关键设计 —— "境内出口探测 + 国内段优先"
#   脚本必须在境内出口网络(软路由/PVE/任意境内 Linux)上跑:哪个 IP 国内可用只有境内判得出。
#   境外(CI)到 GitHub 全通但拿不到国内可达性,只会回落境外段(实测 140.82.x 国内 SNI 全拦)。
#   故本项目不在境外 CI 跑,hosts 一律由境内出口生成,入库无意义。
#   选 IP 时优先命中 CN_PREFIXES 里"本地实测过、国内稳定可达"的段;无命中才退全局最佳。
#
# 默认逻辑(脚本内置,界面不暴露):
#   优先国内段 / 写入 hosts 文件 / 无可达 IP 时沿用上次结果 / scores=3 / timeout=8s
#   输出默认 /usr/share/anchor/hosts(包自带目录,与 AdGuard Home 无关)
#
# 双模式:
#   UCI 模式 —— iStoreOS/OpenWrt 装包后读 /etc/config/anchor(仅 domains + 可选 output);
#   文件模式 —— 无 UCI 时读同目录 domains.txt,参数走 $1 / $SCORES / $TM 环境变量。
#
# 实时日志模式(LuCI 页面用):
#   每测完一个域名追加一行到 /tmp/anchor.log,状态写 /tmp/anchor.status;
#   可用 ANCHOR_LOG / ANCHOR_STATUS 覆盖路径。
#
# 零依赖:仅需 POSIX sh + curl  (busybox 兼容;iStoreOS 部署: apk add curl)
# 用法:  sh rebind.sh [输出文件]
# =============================================================================

BASE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-/usr/share/anchor/hosts}"
SCORES="${SCORES:-3}"        # 每个候选 IP 连测次数(选稳定性,非单次最快)
TM="${TM:-8}"                # 单次 HTTPS 握手超时(秒)
PARALLEL="${PARALLEL:-8}"    # 同时探测的域名数(纯 IO 等待,并发不增加稳定性风险)
MAXIPS="${MAXIPS:-6}"        # 单域名最多实测的候选 IP 数(CN 池优先,防尾部域名拖垮整轮)
LOG="${ANCHOR_LOG:-/tmp/anchor.log}"
STATUS="${ANCHOR_STATUS:-/tmp/anchor.status}"

# ---------- UCI 模式(iStoreOS/OpenWrt 装包后):读 /etc/config/anchor ----------
# 页面只暴露 domains 与 schedule;output/scores/timeout 保留为高级覆盖项(默认内置)
DOMAINS=""
if [ -r /etc/config/anchor ] && command -v uci >/dev/null 2>&1; then
    # 25.12 的 uci 一次返回空格分隔的完整列表;逐个 [i] 索引在新版返回空
    DOMAINS=$(uci -q get anchor.main.domains 2>/dev/null)
    if [ -z "$DOMAINS" ]; then
        _i=0
        while :; do
            _d=$(uci -q get "anchor.main.domains[$_i]" 2>/dev/null)
            [ -z "$_d" ] && break
            DOMAINS="$DOMAINS$_d "
            _i=$((_i + 1))
        done
    fi
    _o=$(uci -q get anchor.main.output 2>/dev/null); [ -n "$_o" ] && OUT="$_o"
    _s=$(uci -q get anchor.main.scores  2>/dev/null); [ -n "$_s" ] && SCORES="$_s"
    _t=$(uci -q get anchor.main.timeout 2>/dev/null); [ -n "$_t" ] && TM="$_t"
fi

# ---------- 国内已验证稳定段(本地实测确认,国内可稳定直连) ----------
# 境内选 IP 时优先命中这些段,这是"产出国内可用"的关键。
# 维护:在本机/路由跑一次实测,把新确认可达的段加进来;确认失效的段及时移除。
# 注意:185.199.x(raw.githubusercontent.com 所在段)国内 SNI 全拦,刻意不纳入。
# 140.82.112/113/114.x 实测国内 SNI 全拦,移除;20.6.7.x / 57.155.223.x 仅时段性可达,不纳入确证段。
# 确证国内稳定可达:20.205.243.x(github.com/api/codeload 多次实测 200);20.247.166.x(端到端下载成功,时段性)。
CN_PREFIXES="20.205.243. 20.247.166."

# ---------- 域名清单:UCI 未提供则读同目录 domains.txt,再无则内置 GitHub 族兜底 ----------
if [ -z "$DOMAINS" ]; then
    if [ -f "$BASE/domains.txt" ]; then
        DOMAINS=$(grep -vE '^[[:space:]]*#|^[[:space:]]*$' "$BASE/domains.txt" | tr -d '\r' | tr '\n' ' ')
    else
        DOMAINS="github.com api.github.com codeload.github.com raw.githubusercontent.com objects.githubusercontent.com gist.githubusercontent.com release-assets.githubusercontent.com avatars.githubusercontent.com camo.githubusercontent.com"
    fi
fi

set -- $DOMAINS
TOTAL=$#

# DoH 端点(拿完整候选 IP 池,绕开被污染的本地 DNS)
DOH_LIST="https://223.5.5.5/resolve https://doh.pub/dns-query https://dns.alidns.com/resolve"

# ---------- 临时文件(busybox 无 -t,统一用 ${TMPDIR:-/tmp} 前缀,兼容 OpenWrt 与 Debian) ----------
TMPF=$(mktemp "${TMPDIR:-/tmp}/ghreb.XXXXXX") || exit 1
KEEP=$(mktemp "${TMPDIR:-/tmp}/ghreb.XXXXXX") || exit 1
WORK="${TMPDIR:-/tmp}/anchor.w.$$"
mkdir -p "$WORK" || exit 1
: > "$TMPF"

# ---------- 初始化实时日志 ----------
: > "$LOG"
printf 'running 0 %s\n' "$TOTAL" > "$STATUS"

log_line() {
    printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$1" | tee -a "$LOG"
}

# ---------- 读取上一轮结果(回退用) ----------
[ -f "$OUT" ] && grep -v '^#' "$OUT" 2>/dev/null | grep -v '^[[:space:]]*$' > "$KEEP"

# ---------- 已知国内段(GitHub 中国节点段,整段候选池) ----------
# 境外 DoH 返回的池里不含国内段,故对确证域名直接补测国内段,保证"国内段优先"有候选。
# 关键:20.205.243.x 是整段共享的 CN edge 池,GFW 按 IP 窗口性阻断——实测同一时刻
# .166 被黑洞(HTTP 000)而 .165/.167 TLS 握手成功(HTTP 400/403)。因此必须给整段候选,
# 交给 probe+pick 选"当前实际可达"的那个;写死单一 IP 会在窗口切换时彻底失效。
CN_POOL="20.205.243.164 20.205.243.165 20.205.243.166 20.205.243.167
20.205.243.168 20.205.243.169 20.205.243.170 20.205.243.171"
cn_for_domain() {
    case "$1" in
        github.com|api.github.com|codeload.github.com) printf '%s' "$CN_POOL" ;;
        *)                 printf '%s' "" ;;
    esac
}

# ---------- 解析域名 A 记录 ----------
resolve_ips() {
    _d="$1"; _found=""
    for _ep in $DOH_LIST; do
        _json=$(curl -4 -s --max-time 10 "$_ep?name=$_d&type=A" 2>/dev/null)
        [ -z "$_json" ] && continue
        _ips=$(printf '%s' "$_json" \
            | grep -oE '[0-9]{1,3}(\.[0-9]{1,3}){3}' \
            | sort -u | tr '\n' ' ')
        [ -n "$_ips" ] && { _found="$_ips"; break; }
    done
    printf '%s' "$_found"
}

# ---------- 实测 HTTPS(SNI)握手,连测 SCORES 次 ----------
# 输出 "成功次数 总耗时";全失败输出 "0 0"
probe() {
    _d="$1"; _i="$2"; _ok=0; _sum=0; _n=0
    while [ "$_n" -lt "$SCORES" ]; do
        _r=$(curl -4 -s -o /dev/null --max-time "$TM" \
            --resolve "$_d:443:$_i" \
            -w '%{http_code} %{time_total}' "https://$_d" 2>/dev/null)
        _code=${_r%% *}
        _t=${_r##* }
        # 只认 2xx/3xx 为可用:GitHub 共享 CN egress 常返回 403(rate limit/WAF),
        # 握手成功但内容不可用,不能当作"可达";000=GFW 拦截,4xx/5xx=服务端拒绝
        if [ -n "$_code" ] && [ "$_code" -ge 200 ] && [ "$_code" -lt 400 ]; then
            _ok=$((_ok + 1))
            _sum=$(awk -v a="$_sum" -v b="$_t" 'BEGIN { print a + b }')
        elif [ "$_ok" -eq 0 ] && [ "$_n" -ge 1 ]; then
            break           # 连续两次非可用响应,该 IP 判定不可用,不再耗第三次
        fi
        _n=$((_n + 1))
    done
    printf '%s %s' "$_ok" "$_sum"
}

# ---------- 选 IP:国内段优先 ----------
# 输入行格式: ok sum ip ;输出: ip ok sum 来源(CN=国内段命中 / GLOBAL=全局最佳)
pick() {
    awk -v PFX="$CN_PREFIXES" '
    BEGIN { n = split(PFX, arr, " ") }
    {
        ok = $1 + 0; sum = $2 + 0; ip = $3
        if (ok <= 0) next
        iscn = 0
        for (i = 1; i <= n; i++) if (index(ip, arr[i]) == 1) { iscn = 1; break }
        if (iscn && (ok > c_ok || (ok == c_ok && sum < c_sum))) { c_ok = ok; c_sum = sum; c_ip = ip }
        if (ok > g_ok || (ok == g_ok && sum < g_sum)) { g_ok = ok; g_sum = sum; g_ip = ip }
    }
    END {
        if (c_ok > 0)     print c_ip " " c_ok " " c_sum " CN"
        else if (g_ok > 0) print g_ip " " g_ok " " g_sum " GLOBAL"
    }' "$1"
}

# ---------- 单域名探测(后台子进程,结果写独立文件,避免共享文件竞态) ----------
# $WORK/d.<idx> 两行: 第 1 行日志,第 2 行 hosts 规则(可空)
probe_domain() {
    _pd_d="$1"; _pd_idx="$2"
    _pd_probe="$WORK/p.$_pd_idx"
    _pd_line=""; _pd_host=""
    : > "$_pd_probe"
    _pd_cand=$(resolve_ips "$_pd_d")
    _pd_cn=$(cn_for_domain "$_pd_d")
    [ -n "$_pd_cn" ] && _pd_cand="$_pd_cn $_pd_cand"
    _pd_cand=$(printf '%s\n' $_pd_cand | awk -v m="$MAXIPS" 'NF && NR <= m { printf "%s ", $1 }')
    [ -z "$_pd_cand" ] && _pd_line="DNSFAIL $_pd_d (DoH 未取到 A 记录)"
    for _pd_ip in $_pd_cand; do
        set -- $(probe "$_pd_d" "$_pd_ip")
        printf '%s %s %s\n' "$1" "$2" "$_pd_ip" >> "$_pd_probe"
    done
    if [ -z "$_pd_line" ]; then
        _pd_res=$(pick "$_pd_probe")
        if [ -n "$_pd_res" ]; then
            set -- $_pd_res
            _pd_host=$(printf '%-20s %s\n' "$1" "$_pd_d")
            _pd_line="OK   $_pd_d -> $1 ($4, $2/$SCORES, ${3}s)"
        else
            _pd_old=$(awk -v dd="$_pd_d" '$2 == dd { print $1; exit }' "$KEEP" 2>/dev/null)
            if [ -n "$_pd_old" ]; then
                _pd_host=$(printf '%-20s %s\n' "$_pd_old" "$_pd_d")
                _pd_line="KEEP $_pd_d -> $_pd_old (本轮无可达 IP,沿用上次)"
            else
                _pd_line="MISS $_pd_d (无可达 IP,且无历史结果)"
            fi
        fi
    fi
    printf '%s\n%s\n' "$_pd_line" "$_pd_host" > "$WORK/d.$_pd_idx"
    touch "$WORK/done.$_pd_idx"
}

# ---------- 汇总已完成的子任务(每完成一个即刷一行日志,保持实时进度) ----------
collect_done() {
    _cd_n=0
    _cd_j=1
    while [ "$_cd_j" -le "$_idx" ]; do
        if [ -f "$WORK/done.$_cd_j" ] && [ ! -f "$WORK/out.$_cd_j" ]; then
            _cd_d=$(sed -n "${_cd_j}p" "$WORK/domains")
            _cd_line=$(sed -n '1p' "$WORK/d.$_cd_j" 2>/dev/null)
            _cd_host=$(sed -n '2p' "$WORK/d.$_cd_j" 2>/dev/null)
            [ -n "$_cd_line" ] || _cd_line="MISS $_cd_d (本轮中断)"
            log_line "$_cd_line"
            case "$_cd_line" in
                "OK "*) _ok=$((_ok + 1)) ;;
            esac
            [ -n "$_cd_host" ] && printf '%s\n' "$_cd_host" >> "$TMPF"
            _done=$((_done + 1))
            printf 'running %s %s\n' "$_done" "$TOTAL" > "$STATUS"
            touch "$WORK/out.$_cd_j"
            _cd_n=$((_cd_n + 1))
        fi
        _cd_j=$((_cd_j + 1))
    done
}

wait_batch() {
    _wb_target=$1
    _wb_got=0
    _wb_t=0
    while [ "$_wb_got" -lt "$_wb_target" ] && [ "$_wb_t" -lt 300 ]; do
        collect_done
        _wb_got=$((_wb_got + _cd_n))
        [ "$_wb_got" -ge "$_wb_target" ] && break
        sleep 1
        _wb_t=$((_wb_t + 1))
    done
}

# ---------- 主循环:并发上限 PARALLEL,完成一个汇总一个 ----------
printf '%s\n' $DOMAINS > "$WORK/domains"
log_line "开始探测 (输出: $OUT, 共 $TOTAL 个域名, 并发 $PARALLEL, 每 IP 连测 $SCORES 次, 国内段优先)"
_idx=0
_batch=0
_done=0
_ok=0
for d in $DOMAINS; do
    _idx=$((_idx + 1))
    probe_domain "$d" "$_idx" &
    _batch=$((_batch + 1))
    if [ "$_batch" -ge "$PARALLEL" ]; then
        wait_batch "$_batch"
        _batch=0
    fi
done
[ "$_batch" -gt 0 ] && wait_batch "$_batch"

# ---------- 写出 ----------
mkdir -p "$(dirname "$OUT")" 2>/dev/null
if [ -s "$TMPF" ]; then
    {
        echo "# Generated by anchor at $(date '+%Y-%m-%dT%H:%M:%S')"
        echo "# Format: <IPv4> <FQDN>  -- IPv4 only; 已按国内已验证段优先选择"
        cat "$TMPF"
    } > "$OUT"
    log_line "完成 $_ok/$TOTAL 可达 · 已写入 $OUT"
else
    log_line "完成 0/$TOTAL 可达 · 未写出(无有效规则)"
fi

# 若上游 dnsmasq 已通过 addnhosts 引入本文件,发 HUP 让其热重载
_pid=$(pidof dnsmasq 2>/dev/null)
[ -n "$_pid" ] && kill -HUP $_pid 2>/dev/null || true

printf 'done %s %s\n' "$_ok" "$TOTAL" > "$STATUS"
rm -rf "$WORK" "$TMPF" "$KEEP"
exit 0
