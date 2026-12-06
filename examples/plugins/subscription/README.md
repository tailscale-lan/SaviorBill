# 订阅插件（subscription）

在订阅面板（Remnawave 3.4.3 及以上）上为每个订单开通一个用户，并把订阅以本站域名提供给用户。

* 交付方式 `panel`（后台显示为“订阅面板”）：开通、续费、升级、冻结、删除都同步到面板；
* 订阅链接 `<sub_base_url>/api/v1/plugin/subscription/sub/<令牌>` 由本站代理，面板地址和面板相关的响应头不会暴露给用户；
* 后台任务 `subscription.sync` 把面板里的流量、设备数和状态同步回来，同时检查 API 令牌的有效期；
* 用户可以在订阅卡片上为自己的订阅设置出口和分流规则，任务 `subscription.routing` 把它们合并进面板的配置档。

## 安装

1. 把本目录复制到 `data/plugins/subscription`，重启 billing。
2. 后台“插件 → 订阅服务”：
   * 面板地址、API 令牌（加密保存）、订阅链接的域名（默认 `PUBLIC_URL`）；
   * 面板用户名前缀（默认 `sb`，用户名为 `<前缀>_<订单号>`）、默认内部分组（squads）、同步间隔（分钟，默认 5）；
   * 点“测试连接”确认面板可用。
3. 后台“服务”中新建套餐，交付方式选“订阅面板”，期限填订阅时长。

## 套餐设置（service.settings）

| 键 | 说明 |
| --- | --- |
| `traffic_gb` | 流量上限（GB），0 表示不限 |
| `traffic_reset` | 流量重置方式：`NO_RESET`、`DAY`、`WEEK`、`MONTH`、`MONTH_ROLLING`（默认，按购买日每月重置） |
| `device_limit` | 同时在线的设备数，留空表示用面板默认值 |
| `squads` | 内部分组列表，留空时使用插件设置里的默认分组 |
| `allow_auto_renew`、`allow_early_renew` | 核心的续费选项 |

例如“100G 月付”：价格 39.90 CNY，期限 30 天，`{"traffic_gb": 100, "traffic_reset": "MONTH_ROLLING", "device_limit": 3, "allow_auto_renew": true, "allow_early_renew": true}`。

## 自定义路由

用户可以设置一个出口（SOCKS5、`ss://` 链接或 WireGuard / WARP 配置）和最多 30 条规则
（域名、IP 或网段、`geosite:<名称>`、`geoip:<代码>`）。出口加密保存在 `plugin_subscription.routes`，
只允许公网地址。

后台“插件 → 订阅服务 → 自定义路由”：

* 开关：关闭后用户不能修改路由，已有路由保持；
* 生效间隔（分钟）：0 表示保存后立即合并，否则按间隔批量合并；
* 配置档：要合并用户路由的面板配置档，可从面板读取列表；
* 可用的 geosite / geoip 列表：只填节点上确实存在的名称。

合并时只改动本插件写入的出站和规则（标签 `sb_u<订单号>`），手工添加的条目保持不变。
面板拒绝新配置时，插件逐条排查，跳过出错的路由并在卡片上显示原因，其余路由照常生效。

## 告警

开通失败、令牌即将过期或失效、同步失败、面板中缺少用户、路由下发失败都会产生告警，
见后台“系统 → 状态和告警”；任务可以在同一页面手动运行。

## 测试

```sh
PYTHONPATH=src pytest -c deploy/test/pytest.ini --rootdir=. -m unit tests/unit/test_subscription_panel.py tests/unit/test_subscription_routing.py
```

端到端测试 `tests/integration/test_epay_subscription_flow.py` 在 `deploy/test` 的测试栈中运行，面板由
`tests/mocks/mock_panel.py` 模拟。
