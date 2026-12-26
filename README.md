# Anchor / 锚定

境内出口实测 SNI 可达 IP，按国内段优先写入 `/usr/share/anchor/hosts`，经 dnsmasq `addnhosts` 生效。与 AdGuard Home 无关。

## 安装

下载 [anchor-0.1.0.run](https://github.com/938134/anchor/releases/latest/download/anchor-0.1.0.run)。

**软件内（iStore）**：iStore → 离线安装 → 上传 `.run`。

**其它（SSH）**：

```bash
wget -O /tmp/anchor.run https://github.com/938134/anchor/releases/latest/download/anchor-0.1.0.run
sh /tmp/anchor.run
```

仅需 `curl`（25.12：`apk -U add curl`）。装完打开 `http://<路由器IP>` → 服务 ▸ Anchor · 锚定。

卸载：`sh /tmp/anchor.run -- --uninstall`（`--purge` 连配置与 hosts 一起删）。

## 页面

一行一个 URL · 运行周期 · 立即运行 + 实时日志。默认国内段优先、写 hosts、无可达沿用上次；配置在 `/etc/config/anchor`。

## 说明

CI 只打包，不生成 hosts——可达性必须由境内出口实测。域名清单 `domains.txt`，日志 `/tmp/anchor.log` / `/tmp/anchor.status`。

## License

MIT.
