# 1Panel 部署

本目录是完整栈的 1Panel 部署包：`docker-compose.yml`（编排）和 `.env.example`（变量模板）。
镜像由 `release.yml` 在发布 GitHub Release 时构建，地址是 `ghcr.io/<仓库>/<服务>:<版本>`，
同时更新 `latest`。容器内路由（`Caddyfile`）打包在 `gateway` 镜像里。

易支付和 Remnawave 订阅的插件、Lua 脚本都在 billing 镜像里（清单见 `examples/bundle.json`），
每次启动自动安装到 `data/`，升级镜像时一起更新。后台里改过代码的脚本不会被覆盖。
第一次启动时还会预置支付宝、微信支付两个渠道和个人版、家庭版两个月付套餐，之后由管理员维护，
删掉也不会再建。已部署的实例升级镜像时不会新增套餐。

## 一、准备

1. 服务器已安装 1Panel，并在“应用商店”装好 OpenResty。
2. 两个域名解析到服务器：用户前台（例：`shop.example.com`）和管理后台（例：`admin.example.com`）。
3. 如果镜像是私有的，先在 1Panel“容器 → 仓库”里添加 `ghcr.io` 并登录。

## 二、创建编排

1Panel → 容器 → 编排 → 创建编排，选“编辑”方式：

1. 名称填 `saviorbill`，编排内容粘贴本目录 `docker-compose.yml` 的全文。
2. “环境变量”粘贴 `.env.example` 的全文，然后填写：
   - `PUBLIC_URL`：用户前台的 https 地址；
   - `CORS_ORIGINS`：管理后台的 https 地址。漏填时后台的保存、创建等操作会被拒绝，
     提示 `cross-origin request rejected`；
   - `DB_PASS`、`BUS_SIGNING_KEY`：各填一串 32 位以上的随机字母数字（可以在 1Panel 终端里用
     `openssl rand -hex 32` 生成），部署后不要再改；
   - `OWNER_LOGIN`、`OWNER_PASS`：第一个管理员账号，只用于首次启动；
   - `SMTP_*`：发信设置。注册改为邮箱后，验证码和找回密码都靠它，建议填写；
   - `AUTH_*`、`REFERRAL_REQUIRE_VERIFIED`：已预填为只用邮箱注册、限定常用邮箱后缀、
     邀请人在对方验证邮箱后才拿返利。只在首次启动时写入，之后在后台「设置」里改。

   版本留空即跟随 `latest`；语言、货币和时区已按 `zh-CN`、`CNY`、`Asia/Shanghai` 预填。
3. 确认后 1Panel 拉取镜像并启动。数据在编排目录的 `data/`、`data-private/` 和数据库卷里，
   编排目录可以在编排列表里看到（默认 `/opt/1panel/docker/compose/saviorbill`）。

## 三、网站与 HTTPS

在 1Panel → 网站 → 创建网站 → 反向代理：

| 域名 | 代理地址 |
| --- | --- |
| `shop.example.com` | `http://127.0.0.1:18080` |
| `admin.example.com` | `http://127.0.0.1:18081` |

再在每个网站的“HTTPS”里申请证书并开启强制 HTTPS。端口可在环境变量的 `SHOP_PORT`、
`ADMIN_PORT` 中修改。

域名开了 Cloudflare 代理时，在环境变量 `TRUSTED_PROXIES` 里加上 Cloudflare 的 IP 段（`.env.example`
里有现成的一行），否则后台记录的用户 IP、登录保护和传给易支付的 IP 都会是 Cloudflare 的。

## 四、后台配置

1. 用 `OWNER_LOGIN` 登录管理后台，立即修改密码并开启两步验证，然后在编排的环境变量里把
   `OWNER_PASS` 删掉。
2. 如果 `.env` 里没填 `REMNAWAVE_PANEL_URL`、`REMNAWAVE_PANEL_TOKEN`，在后台“Lua 脚本”中打开
   `remnawave_vpn`，在脚本设置里填 `panel_url` 和 `panel_token`（面板 → API Tokens）。
   在面板的配置模板里引用 `Out Users`、`Routing Users` 两个片段。
3. 后台“支付渠道”里已预置“支付宝”（`alipay`）、“微信支付”（`wxpay`）和“银行卡”（`bank`），处于停用状态：
   填上网关地址 `gateway`、商户号 `pid` 和商户密钥 `merchant_key` 后启用，
   其他参数见 [examples/plugins/epay/README.md](../../examples/plugins/epay/README.md)。
4. 后台“服务”里已预置两个月付套餐（都用面板上的全部内部分组），按需改价格、分组和片段名：
   个人版 100G 2 设备 19.90 CNY，家庭版 200G 6 设备 39.90 CNY。
   首次启动时面板还没配置的话，套餐是停用状态，配好面板后在这里启用。
   设置见 [examples/plugins/remnawave/README.md](../../examples/plugins/remnawave/README.md)。
5. 后台“设置 → 品牌”中填写站点名称和 Logo。
6. 打开后台“插件 → Remnawave”，面板还没配置时页面顶部显示“待配置”；配置后没有红色提示即说明面板 API、
   节点和 geo 数据都正常；
   “设置 → 插件”里选中插件，可以在“后台任务”里看到各任务的上次和下次运行时间。
7. **备份主密钥**：编排目录下的 `data-private/secret.key`。支付渠道密钥、用户的两步验证
   和“我的节点”都用它加密。主密钥丢失或不匹配时服务会拒绝启动并给出说明，
   不会自动生成新密钥。

## 五、升级与回滚

- 升级：编排列表里对 `saviorbill` 点“重建”，勾选“强制拉取镜像”。数据库迁移、插件和脚本
  随新镜像一起更新。
- 固定版本或回滚：在编排的环境变量里把 `TAG`（以及需要时的 `CLIENT_TAG`）改成 Release 的
  版本号，再重建。改回空值即恢复跟随 `latest`。

建议每次升级前在 1Panel 中备份数据库，并保留 `data/`、`data-private/` 两个目录的备份。

## 六、主密钥轮换

在 1Panel 终端里进入编排目录后执行：

```sh
docker compose exec billing python /app/src/keyctl.py check
docker compose exec billing python /app/src/keyctl.py rotate --yes
docker compose restart billing
# 重启后确认登录、支付、订阅都正常，再删除旧密钥：
docker compose exec billing python /app/src/keyctl.py drop-old --yes
```

`rotate` 生成新主密钥并用它重新加密所有加密数据（系统设置、支付渠道、
两步验证、OAuth、卡密、插件数据），旧密钥暂时保留用于读取；`drop-old` 再检查一遍，
确认所有数据只用新密钥就能解开后才删除旧密钥。轮换前后都请备份 `data-private/`。

## 七、排查

- 后台“插件 → Remnawave”列出面板、节点、规则写入、geo 数据的最近状态和告警；易支付的验签失败、
  投诉等写在日志里。
- 后台“设置 → 插件”的“后台任务”里可以手动运行插件任务、查看每次运行的日志；“系统 → 错误日志”和“系统 → 安全”里可以查看对应请求的完整日志（保留 3 天）。
- 容器日志：1Panel → 容器 → 选择名称含 `billing` 的容器 → 日志。
