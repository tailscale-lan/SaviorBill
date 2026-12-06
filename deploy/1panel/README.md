# 1Panel 部署

本目录是完整栈的 1Panel 部署包：`docker-compose.yml`（编排）、`Caddyfile`（容器内路由）、
`.env.example`（变量模板）和 `init-env.sh`（生成随机密钥）。镜像由 `release.yml`
在发布 GitHub Release 时构建，地址是 `ghcr.io/<仓库>/<服务>:<版本>`。

易支付和订阅不在镜像里，是两个插件（`examples/plugins/epay`、`examples/plugins/subscription`），
部署后手动放进 `data/plugins/`，见第四节。

## 一、准备

1. 服务器已安装 1Panel，并在“应用商店”装好 OpenResty。
2. 两个域名解析到服务器：用户前台（例：`shop.example.com`）和管理后台（例：`admin.example.com`）。
3. 在 GitHub 仓库的 Releases 页面查到要部署的版本号，例如 `1.4.0`（billing 仓库和前台仓库各自一个版本）。
   如果镜像是私有的，先在 1Panel“容器 → 仓库”里添加 `ghcr.io` 并登录。

## 二、创建编排

1. 在 1Panel 终端执行：

   ```sh
   git clone https://github.com/<owner>/saviorbill.git /opt/saviorbill-src
   mkdir -p /opt/saviorbill && cp /opt/saviorbill-src/deploy/1panel/* /opt/saviorbill-src/deploy/1panel/.env.example /opt/saviorbill/
   cd /opt/saviorbill && ./init-env.sh
   ```

   `init-env.sh` 会生成 `.env`，并为数据库密码和内部签名密钥填入随机值。
2. 编辑 `/opt/saviorbill/.env`（1Panel 文件管理器即可），填写：
   - `IMAGE_PREFIX`、`CLIENT_IMAGE`：镜像地址，例如 `ghcr.io/<owner>/saviorbill`、`ghcr.io/<owner>/sbpersonalaccountclient`；
   - `TAG`、`CLIENT_TAG`：上一步查到的版本号；
   - `PUBLIC_URL`：用户前台的 https 地址；
   - `OWNER_LOGIN`、`OWNER_PASS`：第一个管理员账号，只用于首次启动；
   - `ALERT_EMAILS` 和 `SMTP_*`（可选）：告警邮件收件人和发信设置，留空收件人时发给所有 owner。

   语言、货币和时区已按 `zh-CN`、`CNY`、`Asia/Shanghai` 预填，可按需修改。
3. 1Panel → 容器 → 编排 → 创建编排，选择“路径”方式，指向 `/opt/saviorbill/docker-compose.yml`，启动。

## 三、网站与 HTTPS

在 1Panel → 网站 → 创建网站 → 反向代理：

| 域名 | 代理地址 |
| --- | --- |
| `shop.example.com` | `http://127.0.0.1:18080` |
| `admin.example.com` | `http://127.0.0.1:18081` |

再在每个网站的“HTTPS”里申请证书并开启强制 HTTPS。端口可在 `.env` 的 `SHOP_PORT`、
`ADMIN_PORT` 中修改。

## 四、安装插件并配置

1. 复制插件，然后在 1Panel 编排列表中重启 `billing`：

   ```sh
   cp -r /opt/saviorbill-src/examples/plugins/epay /opt/saviorbill-src/examples/plugins/subscription \
       /opt/saviorbill/data/plugins/
   ```

2. 用 `OWNER_LOGIN` 登录管理后台，立即修改密码并开启两步验证，然后把 `.env` 里的
   `OWNER_PASS` 删掉。
3. 后台“Lua 脚本”中新建支付脚本，标识填 `epay`，内容粘贴
   `examples/lua/payments/epay_payment.lua`。
4. 后台“支付渠道”中新建“支付宝”（标识 `alipay`）和“微信支付”（标识 `wxpay`），货币 CNY，
   脚本选 `epay`，参数和密钥见 [examples/plugins/epay/README.md](../../examples/plugins/epay/README.md)。
   异步通知地址填 `<PUBLIC_URL>/api/v1/plugin/epay/notify/<渠道标识>`。
5. 后台“插件 → 订阅服务”中填写面板地址和 API 令牌，点“测试连接”；需要时开启自定义路由。
6. 后台“服务”中新建套餐，例如“100G 月付”：价格 39.90 CNY，期限 30 天，交付方式“订阅面板”，
   设置见 [examples/plugins/subscription/README.md](../../examples/plugins/subscription/README.md)。
7. 后台“设置 → 品牌”中填写站点名称和 Logo。
8. 打开后台“系统 → 状态和告警”，确认支付通知、面板同步、投诉检查等各项状态正常。
9. **备份主密钥**：`/opt/saviorbill/data-private/secret.key`。支付渠道密钥、面板令牌、用户的
   两步验证和自定义路由出口都用它加密。主密钥丢失或不匹配时服务会拒绝启动并给出说明，
   不会自动生成新密钥。

## 五、发布与回滚

- 发布：把 `.env` 中的 `TAG`（以及需要时的 `CLIENT_TAG`）改成新版本号，在 1Panel
  编排列表中点“重建”。数据库迁移随镜像一起执行。插件更新时，把新版本的
  `examples/plugins/<插件>` 复制到 `data/plugins/` 覆盖后重启 `billing`。
- 回滚：改回原来的版本号，再点“重建”。

建议每次发布前在 1Panel 中备份数据库，并保留 `data/`、`data-private/` 两个目录的备份。

## 六、主密钥轮换

在 `/opt/saviorbill` 目录下执行：

```sh
docker compose exec billing python /app/src/keyctl.py check
docker compose exec billing python /app/src/keyctl.py rotate --yes
docker compose restart billing
# 重启后确认登录、支付、订阅都正常，再删除旧密钥：
docker compose exec billing python /app/src/keyctl.py drop-old --yes
```

`rotate` 生成新主密钥并用它重新加密所有加密数据（系统设置、支付渠道、面板令牌、
两步验证、OAuth、卡密、插件数据），旧密钥暂时保留用于读取；`drop-old` 再检查一遍，
确认所有数据只用新密钥就能解开后才删除旧密钥。轮换前后都请备份 `data-private/`。

## 七、排查

- 后台“系统 → 状态和告警”页面列出各项最近状态和告警；每条告警都带 Trace ID，在同一页面输入
  Trace ID 可以看到该请求的完整日志（保留 3 天）。
- 容器日志：1Panel → 容器 → 选择名称含 `billing` 的容器 → 日志。
