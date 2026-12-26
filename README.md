# Anchor / 锚定

**境内出口 SNI 实测 + 国内段优先，把可达 IP 锚定进 hosts**——在境内出口网络（iStoreOS / OpenWrt 软路由、PVE、任意境内 Linux）上，对 SNI 层被拦的域名（GitHub 域名族、TMDB、Telegram、微信、豆瓣等）做 DoH 取池 + 真实 HTTPS 握手，按国内实测稳定段优先选 IP，产出纯 IPv4 的 hosts 规则（`<IPv4> <FQDN>`）。

**与 AdGuard Home 完全无关**：默认落盘 `/usr/share/anchor/hosts`，之后怎么用由外部决定。

## 安装（单文件 `.run`，无需 opkg / apk）

从 [Releases](https://github.com/938134/anchor/releases) 下载 `anchor-<ver>.run`，二选一：

**方式一：iStore 商店网页离线安装（推荐）**
iStore → 手动安装 / 离线安装 → 上传 `.run` 文件。

**方式二：路由器 SSH / Web 终端**

```bash
# 先装唯一依赖 curl（25.12: apk -U add curl；24.10: opkg update && opkg install curl）
apk -U add curl
wget -O /tmp/anchor.run https://github.com/938134/anchor/releases/latest/download/anchor-0.1.0.run
sh /tmp/anchor.run -- --check-env  # 只检查环境,不改任何文件
sh /tmp/anchor.run                 # 安装 / 覆盖升级(保留配置与 hosts)
```

装完浏览器打开 `http://<路由器IP>` → **服务 ▸ Anchor · 锚定**。

| 命令 | 说明 |
|---|---|
| `sh anchor.run -- --check-env` | 只检查环境（uci / curl / 旧包冲突），不改文件 |
| `sh anchor.run` | 安装或覆盖升级，保留 `/etc/config/anchor` 与 `/usr/share/anchor/hosts` |
| `sh anchor.run -- --uninstall` | 按 `MANIFEST` 卸载，清 cron 与开机链接，**保留配置与 hosts** |
| `sh anchor.run -- --purge` | 卸载并删除配置与 hosts |

> `--` 是 makeself 的参数分隔符：其后的参数才传给内嵌 `install.sh`（`--check` 本身是 makeself 内置的归档校验参数）。

`.run` 是 makeself 自解压包，不依赖包管理器，**一份文件通吃 24.10（opkg）/ 25.12（apk）与全架构**；解包查看内容：`sh anchor.run --target /tmp/anchor-inspect --noexec`。

> ⚠️ 不要与旧 apk/ipk 包（`anchor` / `luci-app-anchor` / `check-hosts` / `luci-app-check-hosts`）并存：文件重叠会导致卸载错乱，安装器 `--check-env` 会检测并报错提示先卸载。

## 页面功能

- **域名列表**：一行一个 URL，默认取自 `domains.txt`
- **运行周期**：每 6 小时 / 每 12 小时 / 每天 06:00 / 每周 / 仅手动
- **立即运行 + 逐行实时日志**：rpcd/uhttpd CGI 后端异步启动，每秒轮询增量

内置默认逻辑（界面不暴露勾选）：优先国内段、写 hosts、无可达 IP 沿用上次、`scores=3`、`timeout=8s`、输出 `/usr/share/anchor/hosts`。UCI 配置在 `/etc/config/anchor`，只暴露 `domains` 与 `schedule`。

## 为什么必须"境内跑"，不能靠境外 CI

境外（GitHub Actions）到 GitHub 全通、能拿到完整候选池；但**哪个 IP 国内可用，境外判不出来**——同一个 IP 境外通、国内可能被 SNI 拦。境外 CI 只会回落境外段，实测产出过 `github.com→140.82.121.3`、`raw.githubusercontent.com→185.199.110.133`，这些段国内不可用。

所以本仓库的 CI **只负责把源码打包成 `.run`，从不生成 hosts**；hosts 一律由境内出口生成，不入库。

## 工作原理

1. 用 **DoH**（阿里 `223.5.5.5` / `doh.pub` / `alidns`）取域名完整 A 记录候选池，绕开被污染的本地 DNS
2. 对每个候选 IP 用 `curl --resolve` 连测 `SCORES` 次真实 **HTTPS（443 + SNI）握手**
3. 选 IP：**国内段（`CN_PREFIXES`）优先**，同段内成功率最高、同成功率总耗时最少；无命中才退全局最佳
4. 某域名本轮无可达 IP 时**沿用上次结果**，避免规则被清空
5. 输出**纯 IPv4**（GitHub 的 IPv6 段国内不可达，刻意屏蔽 AAAA）

零依赖：仅需 POSIX sh + `curl`（busybox 兼容）。

**维护国内段**：白名单在 `anchor.sh` 顶部 `CN_PREFIXES`。本地出口实测确认新段可达就加、失效就移除。`185.199.x`（raw 域所在段）国内 SNI 全拦，刻意不纳入。另有 `cn_for_domain()` 对已知域名直接补测固定国内段（如 `github.com→20.205.243.166`）。

## 本地/裸机运行

```bash
sh anchor.sh [输出文件]   # 默认输出 /usr/share/anchor/hosts
```

域名清单读同目录 `domains.txt`（每行一个，`#` 注释）；缺失时回退内置 GitHub 族。环境变量：`SCORES`（默认 3）、`TM`（默认 8s）、`ANCHOR_LOG` / `ANCHOR_STATUS`（默认 `/tmp/anchor.log`、`/tmp/anchor.status`）。

实时日志逐行写 `/tmp/anchor.log`，状态写 `/tmp/anchor.status`（`running <done> <total>` / `done <ok> <total>`）。

## 可选：喂给 AdGuard Home（包本身不碰 ADG）

```bash
cp /usr/share/anchor/hosts /etc/AdGuardHome/dns_rebind_hosts.txt
/etc/init.d/adguardhome restart
```

> ⚠️ 不要用 ADG 的「外部 rebind 列表 URL」指向 `raw.githubusercontent.com`——该域 SNI 全被拦，ADG 自己也拉不到。本地生成 + 本地文件落地才是闭环。

## 已知边界

- 国内段优先能消掉「命中被拦 IP」这半壁问题，成功率明显提升；
- GFW 拦截存在**时间窗口**，全拦时段即便国内段也连不通。需要接近 100% 稳定时，把 GitHub 域名族走**代理分流**（Clash / OpenClash / PassWall）。

## 从旧项目 `check_hosts` 迁移

旧库已归档，全新形态为单文件 `.run`。若设备上装过旧 apk/ipk 包：

```bash
cp /etc/config/anchor /etc/config/anchor.bak 2>/dev/null || true   # 或 /etc/config/check_hosts
mkdir -p /usr/share/anchor
[ -f /usr/share/check-hosts/hosts ] && cp /usr/share/check-hosts/hosts /usr/share/anchor/hosts
apk del anchor luci-app-anchor check-hosts luci-app-check-hosts 2>/dev/null || true
sh /tmp/anchor.run
```

## License

MIT. See [LICENSE](LICENSE).
