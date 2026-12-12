# Remnawave 插件（remnawave）

配合服务脚本 `examples/lua/services/remnawave_vpn.lua` 使用，面板为 Remnawave 3.4 及以上。

| 部分 | 位置 | 作用 |
| --- | --- | --- |
| 服务脚本 | `examples/lua/services/remnawave_vpn.lua` | 开通、续费、升级、停止 / 冻结 / 恢复、删除，以及“重置订阅”（换掉凭据，同时清空登记设备、断开在线连接） |
| 插件 | `examples/plugins/remnawave/` | 用户的“规则”和“设备”、面板检查与告警、封禁账户的订阅禁用 |

每个订单对应面板上的一个用户，用户名为 `S<订单号>`（前缀可在脚本设置 `username_prefix` 里改，只影响之后新开通的用户）。订阅链接由面板生成，写在订单的
`public_data.subscription_url`。脚本清单参照官方 Marzban 脚本：`view_layout` 是一张交付卡片（带 UNVI 标志的
二维码和可复制的订阅链接），个人中心点卡片上的「订阅」按钮（`view_trigger_label`）打开，后台商品页可以预览；
有交付卡片时卡片上不再单独显示订阅链接。新建服务时清单随脚本一起复制到服务的 `settings.manifest`，已有的预置服务
升级时自动补上。

## 安装

官方 billing 镜像已自带本插件、脚本和个人版、家庭版两个月付套餐（`examples/bundle.json`），
启动时自动安装，只需在后台“Lua 脚本 → remnawave_vpn”的脚本设置里填 `panel_url`、`panel_token`
（或在部署的 `.env` 里填 `REMNAWAVE_PANEL_URL`、`REMNAWAVE_PANEL_TOKEN`），启用预置套餐，再做第 3 步。
脚本清单的 `required_settings` 声明了这两项：没填时脚本显示“待配置”，绑定它的服务不能启用，插件的定时任务跳过。自己部署代码时按下面全部步骤操作。

1. 后台“Lua 脚本”中新建服务脚本：标识 `remnawave_vpn`，类型 service，
   动作 `create`、`renew`、`upgrade`、`reconfigure`、`stop`、`start`、`freeze`、`unfreeze`、`delete`，
   内容为 `examples/lua/services/remnawave_vpn.lua`。脚本设置：

   ```json
   {
     "panel_url": "https://panel.example.com",
     "panel_token": "<面板 → API Tokens 生成的令牌>",
     "manifest": {
       "custom_actions": [
         {
           "i18n": {
             "label": {"en": "Reset subscription"},
             "confirm_text": {"en": "The old subscription link will stop working immediately, registered devices will be removed and online devices disconnected. Import the new link on each device."}
           },
           "key": "custom.reset_subscription",
           "label": "重置订阅",
           "variant": "danger",
           "allowed_statuses": ["active"],
           "confirm_text": "旧订阅链接将立即失效，登记的设备会被清空、在线设备会被断开，需要在每台设备上重新导入新链接。",
           "verify": "none"
         }
       ]
     }
   }
   ```

   `manifest.custom_actions` 在新建服务时复制到服务设置里，前台“管理服务”菜单里出现“重置订阅”
   （`label`、`confirm_text` 是默认文字，`i18n` 里放其他语言的译文，个人中心按用户语言显示）。令牌以明文保存在脚本设置里，后台只有有权限的管理员能看到。
2. 把本目录复制到 `data/plugins/remnawave`，重启 billing。
3. 面板里准备两个片段（Snippets），并在配置模板（Config Profiles）里引用：

   * `outbounds` 里、默认出站之后加入 `{"snippet": "Out Users"}`；
   * `routing.rules` 里、通用规则之前加入 `{"snippet": "Routing Users"}`。

   片段不存在时插件第一次写入会自动创建（面板不接受空片段，没有用户规则时放一个只匹配
   不存在用户的占位条目）。片段名在套餐设置里（`out_snippet`、`routing_snippet`），
   用不同配置模板的套餐可以各用一组片段。
4. 后台“服务”中新建套餐：交付方式 Lua，脚本选 `remnawave_vpn`，价格类型选按套餐（tiered），
   每个套餐填订阅时长。

## 套餐设置（service.settings）

| 键 | 说明 |
| --- | --- |
| `traffic_gb` | 流量上限（GB），0 表示不限 |
| `reset_strategy` | 流量重置周期：`NO_RESET`、`DAY`、`WEEK`、`MONTH`、`MONTH_ROLLING` |
| `internal_squads` | 内部分组名称列表（面板 → Internal Squads 里的名称），决定可用的节点；留空用面板上的全部内部分组 |
| `device_limit` | （可选）设备上限，不填用面板默认值 |
| `external_squad` | （可选）外部分组名称（面板 → External Squads），决定订阅模板和响应头 |
| `out_snippet` | （可选）路由配置写入的出站片段名，默认 `Out Users` |
| `routing_snippet` | （可选）路由配置写入的规则片段名，默认 `Routing Users` |
| `allow_auto_renew`、`allow_early_renew` | 核心的续费选项 |

例如镜像预置的家庭版：月付 39.90 CNY（30 天），
`{"traffic_gb": 200, "reset_strategy": "MONTH_ROLLING", "device_limit": 6, "internal_squads": [], "external_squad": "", "out_snippet": "Out Users", "routing_snippet": "Routing Users"}`。

分组也可以写 UUID，写 UUID 时直接使用、不查面板。写名称时，开通、续费和变更套餐都会按名称到面板上查分组，
找不到就报错，不会开到别的分组；面板上改了分组名称，这里要跟着改，否则续费会失败。

到期时核心调用 `stop`，面板用户被禁用；续费后调用 `renew` 重新启用并更新到期时间。

## 个人中心

插件在 `client/client.js` 里提供小组件，个人中心加载已启用插件的小组件（`GET /api/v1/public/plugins/embeds`）。
小组件和后台页面的地址带 `?v=<manifest 版本>-<文件摘要>`，浏览器会缓存一年；改了 `client/` 或 `admin/`
里的文件，摘要随之改变，用户会拿到新文件。小组件提供：

* “管理服务”菜单里和“重置订阅”并列的两项：
  * **规则**：左右两栏，左边“匹配条件”（多行输入框，一行一个，命中的流量走我的代理），右边“我的代理”
    （SOCKS5 / Shadowsocks / WireGuard 三个 tab，每个 tab 各存一份代理，空着时显示所选协议的格式示例，只能是公网地址；
    保存时选中的 tab 生效（标绿点），其它 tab 的代理只保存、不写入面板，之后切过去再保存就改用它；
    协议由服务端按内容识别，粘贴其它协议的配置会自动挪到对应 tab）。窄屏改为上下排列。打开时回填已保存的代理原文（只返回给订单主人），
    预置规则在“匹配条件”旁的下拉菜单里多选加入或移除，联想列表显示在光标所在行旁；点保存时先在本地校验，无效的条件和代理在框下标出、不发请求；有未保存的修改时关闭会先确认。
    每个订阅最多 100 个条件；
  * **设备**：登记过的设备（已登记 / 上限，可以逐个或全部移除）和
    在线 IP（节点、最近活动，对话框开着时每 15 秒刷新，可以断开全部连接）。面板不提供设备和 IP 的对应关系，
    所以两者分开显示。
    移除设备只删掉面板上的 HWID 登记、释放名额：节点按用户凭据认证，不看 HWID，所以这台设备已导入的配置
    照常能用，下次更新订阅时会重新登记。要让设备彻底不能用，用“重置订阅”换掉凭据。

### 匹配条件

| 写法 | 说明 |
| --- | --- |
| `example.com`、`domain:example.com` | 域名及其子域名 |
| `full:api.example.com` | 完整域名 |
| `keyword:openai` | 域名包含关键字 |
| `geosite:netflix`、`geosite:google@ads` | geosite 代码，可带属性（多个属性要同时具备；Xray 不支持 `@!属性`） |
| `ext:<文件>:<代码>` | 配置模板 `geodata.assets` 里的外部域名文件 |
| `8.8.8.8`、`8.8.8.0/24`、`2001:4860::/32` | 公网 IP 或网段；不能是内网地址，网段最宽 /8（IPv6 /16） |
| `0.0.0.0/0`、`::/0` | 全部 IPv4 / IPv6 |

不支持 `geoip:`；需要按 IP 分流时直接写网段。

保存时在服务端校验：geosite 代码和属性从 `.dat` 文件里解析（插件设置里的 geosite
地址，默认与 Xray 发行包同源，即节点上用的文件；外部文件取自面板配置模板的 `geodata.assets`），缓存 24 小时；不存在的代码、内网地址、过宽的网段
都不能保存。输入框按同一份数据联想当前行。管理员可以在后台维护“预置规则”，用户在下拉菜单里加入或移除；首次部署时预置 10 条常用规则（AI Services、ChatGPT、Claude、Gemini、Netflix、Disney+、Spotify、TikTok、Amazon、PayPal），之后增删改都不会被还原。

### 写入面板

* 出站标签为 `sb_<订单号>`（只在节点配置里，客户看不到），规则用 `ruleTag` `sb_<订单号>_d` / `_i`，
  按面板用户 id（节点上客户端的 email）匹配；格式按 Xray 最新版（扁平的 socks / shadowsocks 设置、
  WireGuard 用 `noKernelTun`；配置里的 `DNS` 转成 `remoteDNS`（只取 IP），`PersistentKeepalive`
  转成 `keepAlive`）。
* 每个订阅写进它所在套餐设置的那组片段；写入时只替换 `sb_` 开头的条目，片段里手写的条目保持原样并始终排在插件条目前面；
  套餐改了片段名后，旧片段里的插件条目会被撤下。写完调用片段同步，让节点重新加载。
* 设置“规则写入间隔”为 0 时保存后立即写入，否则按间隔批量写入（每次写入都会重启节点上的 Xray）。
* 写入后通过账户实时事件（`plugin.event`，`plugin` 为 `remnawave`、`type` 为 `routes`）通知订单所属账户，
  用户开着的“规则”对话框立即显示新状态；实时连接断开时对话框每 10 秒查询一次兜底。
* 规则要生效，配置模板还需要：入站开启 `sniffing`（`destOverride` 含 `http`、`tls`、`quic`），
  域名条件才能匹配客户端直接发 IP 的连接；`routing.domainStrategy` 设为 `IPIfNonMatch`，
  网段条件才能匹配按域名发起的连接。
* 面板不校验片段内容，所以每次写入前把所有记录重新校验一遍；不再有效的记录（例如 geo 数据变了）
  标为错误、不写入，用户在“规则”里看到原因，其他用户照常生效。

## 后台

“插件 → Remnawave”页面：

* 异常提示：面板 API、节点或 geo 数据检查失败时才显示，可以重试；
* 规则写入：出口总数和路由总数（点 `{ }` 查看面板片段里插件写入的 JSON）、上次写入时间和结果、下次写入时间和等待写入的数量，未通过校验的订阅（点订单号打开订单详情）；
  可以立即写入；
* 最近告警，默认收起；
* 预置规则，在弹窗里添加和编辑。

订单详情（“订单”页，或用户资料“商品”里点订单号）里有“Remnawave”标签页：用量、
规则状态（可以清除）、出口和路由规则（各一张卡片，显示摘要和写入时间，点 `{ }` 查看面板片段里实际写入的 JSON）、
设备（可以移除）和当前连接（可以断开）。标签页只出现在本插件管理的订单上，
需要插件的查看权限。

插件设置（“插件 → 设置”）：脚本标识、规则写入间隔、geosite
地址、面板检查间隔、告警邮箱（留空发给所有者）。

## 后台任务

| 任务 | 说明 |
| --- | --- |
| `remnawave.routes` | 把规则写进片段；立即生效时每分钟检查一次 |
| `remnawave.health` | 检查面板 API 和令牌、离线节点、geo 数据，异常时告警 |
| `remnawave.geodata` | 每天一次：重新下载 geosite.dat 和面板配置模板里的外部文件；改了 geo 文件后可以在任务列表里立即运行 |
| `remnawave.ban` | 每 2 分钟一次：被封禁账户的有效订阅在面板上禁用，解封后恢复（记录在 `plugin_remnawave.banned`） |

告警写在 `plugin_remnawave.alerts`，同一问题一小时内只记一条、发一封邮件。任务的上次运行结果、下次运行时间和运行日志在后台“设置 → 插件 → Remnawave”的“后台任务”里，也可以在那里手动运行。

## 测试

```sh
PYTHONPATH=src pytest -c deploy/test/pytest.ini --rootdir=. -m unit tests/unit/test_remnawave_rules.py tests/unit/test_remnawave_panel.py
LW_SRC=luaworker/src lua5.4 tests/lua/remnawave_vpn_test.lua
```

端到端测试 `tests/integration/test_epay_remnawave_flow.py` 在 `deploy/test` 的测试栈中运行，面板由
`tests/mocks/mock_panel.py` 模拟。
