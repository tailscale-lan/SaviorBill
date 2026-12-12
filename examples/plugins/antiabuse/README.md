# 防薅羊毛插件（antiabuse）

挂在核心的前置检查点上（`BasePlugin.add_guard`，见 `src/dependencies/guards.py`），在注册、登录、
下单真正执行之前做检查：

| 检查 | 默认 | 说明 |
| --- | --- | --- |
| 注册时人机验证 | 开 | |
| 登录时人机验证 | 输错 3 次后 | 按同一账号加同一 IP 计算，也可设为每次都要或不要求 |
| 下单时人机验证 | 只对免登录下单 | 也可设为所有新订单或不要求；续费、升级、充值不检查 |
| 同一 IP 注册数 | 24 小时内 3 个 | 只统计通过人机验证的注册；0 表示不限 |

## 关联账号

注册和下单时记录账号的 IP、设备指纹（浏览器特征的 SHA-256，由表单小组件计算）和归一化邮箱
（不区分大小写、去掉 `+` 标签、忽略 Gmail 的点），存在 `plugin_antiabuse.signals`。
同一个信号出现在多个账号上，就认为这些账号关联。在这些规则里使用：

| 规则 | 检查点 | 默认 | 说明 |
| --- | --- | --- | --- |
| 同一邮箱 | 注册 | 拒绝 | 归一化后与已有账号的邮箱相同 |
| 同设备邀请 | 发返利 | 只记录 | 邀请人和被邀请人用过同一台设备，拒绝时不发返利 |
| 同 IP 邀请 | 发返利 | 只记录 | 同一 Wi-Fi、手机网络共用 IP，误伤多，建议一直只记录 |
| 同设备优惠码 | 下单 | 只记录 | 同设备的其他账号用过这个码，或用满了同一目录的“每人次数” |

每条规则可选不检查、只记录、拒绝。上线先用“只记录”，在后台“防薅羊毛”页面看命中记录和误伤情况，
再改成拒绝。优惠码规则只管下单时用的折扣码，充值类的兑换码不经过下单，不受影响。

信号默认保留 180 天，命中记录保留 90 天，每天清理一次。

后台页面“防薅羊毛”（权限 `plugins.antiabuse.view`）：按账号 ID 查它的信号和关联账号，
以及规则命中记录。封禁请用核心的用户封禁和 IP 封禁。

人机验证有两种方式，在设置“验证方式”里选：

* **浏览器计算题（默认）**：工作量证明，协议与 [ALTCHA](https://altcha.org/) 兼容。服务端出题并签名，
  浏览器找到答案后随表单交回，不依赖任何第三方服务。签名密钥由主密钥派生，不单独保存；每道题只能用一次，
  10 分钟内有效。
* **Cloudflare Turnstile**：在 Cloudflare 后台 Turnstile 里创建小组件，域名列表里填个人中心的域名，
  把 Site Key 和 Secret Key 填进设置。Secret Key 加密保存，后台表单不回显，留空表示不修改。
  服务端调 `https://challenges.cloudflare.com/turnstile/v0/siteverify` 校验令牌，并核对令牌的 action
  （`register`、`login`、`checkout`）与表单一致。billing 要能访问 `challenges.cloudflare.com`，
  浏览器要能加载 `https://challenges.cloudflare.com/turnstile/v0/api.js`（有 CSP 的话放行它的 script 和 frame）。
  选了 Turnstile 但没填密钥、或者访问 Cloudflare 失败时，按插件故障处理，由核心设置
  `plugins.guards.fail_closed` 决定放行还是拒绝。

## 安装

官方 billing 镜像已自带本插件（`examples/bundle.json`），启动时自动安装。手动安装时把本目录复制到
`data/plugins/antiabuse`，重启 billing。设置在后台“插件 → antiabuse”。

真实 IP：同一 IP 的注册数依赖客户端 IP，部署在反向代理后面时要配好 `TRUSTED_PROXIES`。

## 接口

挂在 `/api/v1/plugin/antiabuse/`，都是公开的：

* `GET /config`：哪些表单要显示人机验证、是否收集设备指纹；
* `GET /challenge`：出一道题（只用于浏览器计算题）。

后台接口在 `/api/v1/plugin/antiabuse/admin/`：`GET /hits`（命中记录）、`GET /accounts/<账号 ID>`（信号和关联账号）。

## 个人中心

`client/client.js` 是表单小组件 `<sb-antiabuse>`（manifest 的 `client_embed.slots` 声明了
`register`、`login`、`checkout`）。插入表单后自动在后台解题（或显示 Turnstile 小组件），完成后通过 `sb-plugin-fields` 事件把
`{ altcha, fp }` 或 `{ turnstile, fp }` 交给表单，表单放进请求体的 `plugin_fields.antiabuse`。只收集指纹、不需要人机验证的
表单里，小组件不显示。服务端因为本插件拒绝请求时，响应头
`X-Guard-Plugin: antiabuse`，个人中心据此在表单里显示该小组件（例如登录输错几次之后）。
