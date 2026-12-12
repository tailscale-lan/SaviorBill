# 易支付插件（epay）

彩虹易支付及兼容站的接入，分两部分：

| 部分 | 位置 | 作用 |
| --- | --- | --- |
| 支付脚本 | `examples/lua/payments/epay_payment.lua` | 下单（页面跳转 / 统一下单）、验签、查单、退款，V1（MD5）与 V2（RSA） |
| 插件 | `examples/plugins/epay/` | 跳转中转页、买家投诉检查 |

异步通知直接用核心的回调地址 `GET|POST /api/v1/callback/payment/<渠道标识>`，也就是后台渠道页“复制 Webhook URL”
得到的地址：脚本验签通过后返回 `private.ack = "success"`，核心按易支付的要求回复纯文本 `success`。

插件路由挂在 `/api/v1/plugin/epay/`：`GET /go/<支付编号>?t=…` 是跳转支付的中转页，用 POST 表单把签名字段提交到网关。

## 安装

官方 billing 镜像已自带本插件、`epay` 脚本和停用状态的 `alipay`、`wxpay`、`bank` 三个渠道（`examples/bundle.json`），
启动时自动安装，在渠道里填上网关、商户号和密钥后启用即可。

1. 把本目录复制到 `data/plugins/epay`，重启 billing。
2. 后台“Lua 脚本”中新建支付脚本：标识 `epay`，类型 payment，动作 `create`、`callback`、`check`、`refund`，
   内容为 `examples/lua/payments/epay_payment.lua`。
3. 后台“支付渠道”中为每种付款方式建一个渠道（例如 `alipay` 支付宝、`wxpay` 微信支付），脚本选 `epay`。

## 渠道参数

密钥（加密保存）：

| 键 | 说明 |
| --- | --- |
| `merchant_key` | V1 商户密钥（MD5） |
| `private_key` | V2 商户私钥 |
| `platform_public_key` | V2 平台公钥 |

参数（extra）：

| 键 | 说明 |
| --- | --- |
| `gateway` | 网关根地址，必须 https |
| `version` | `v1` 或 `v2` |
| `pid` | 商户号 |
| `type` | `alipay`（支付宝）、`wxpay`（微信）、`qqpay`（QQ 钱包）、`bank`（银行卡 / 云闪付）、`jdpay`（京东支付）、`douyinpay`（抖音支付）、`paypal` 或 `usdt`，以网关商户后台开通的通道为准 |
| `mode` | `jump`（页面跳转，默认）或 `api`（统一下单；网关返回二维码时直接在页面上显示二维码，只给小程序唤起地址时改走收银台页面） |
| `device` | 统一下单的设备类型；留空时按买家设备自动选 `pc` / `mobile` |
| `notify_url` | 选填。留空时自动使用 `<PUBLIC_URL>/api/v1/callback/payment/<渠道 slug>`；只有站点经反代换了对外地址等特殊情况才需要填写 |
| `subject` | 提交给网关的商品名，默认“在线服务”；不要写真实商品名 |
| `confirm_by_query` | 通知到达后是否再向网关查单核对，默认 `true` |

## 安全措施

* 对通知的全部字段验签，V2 不接受 MD5 降级，时间戳与本机相差超过 300 秒的通知按验签失败处理；核对商户号，只认 `TRADE_SUCCESS`；
* 默认再向网关查单核对状态和金额，金额不足由核心转人工审核，按订单幂等入账；
* 退款使用固定的商户退款单号，超时重试不会重复退款；部分兼容站（如 CowPay）的 V2 没有退款接口，需要在网关商户后台手动退款；
* 验签失败或找不到订单的通知会记入错误日志。

## 投诉检查

只对使用 V2 接口的渠道生效。默认每 24 小时检查一次，间隔在插件设置 `complaint_check_hours` 中修改（0 表示不检查）。
网关没有投诉接口时（如 CowPay）只记一条说明并跳过，不算故障。
新投诉保存在插件表 `plugin_epay.complaints` 中并记入日志，任务可以在“设置 → 插件 → 易支付”的“后台任务”里手动运行（任务名 `epay.complaints`）。

## 测试

```sh
LW_SRC=luaworker/src lua5.4 tests/lua/epay_payment_test.lua
PYTHONPATH=src pytest -c deploy/test/pytest.ini --rootdir=. -m unit tests/unit/test_epay_protocol.py tests/unit/test_epay_routes.py
```

端到端测试 `tests/integration/test_epay_subscription_flow.py` 在 `deploy/test` 的测试栈中运行，网关由
`tests/mocks/mock_epay.py` 模拟。
