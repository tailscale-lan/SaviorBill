-- 易支付（彩虹易支付及兼容站）：单一 action-driven 支付脚本，V1（MD5）与 V2（RSA）。
--
-- 动作（ctx.action）：
--   create   — 页面跳转（submit.php / api/pay/submit，经本站中转页 POST 提交）
--              或统一下单（mapi.php / api/pay/create）；
--   callback — 异步通知：验签 + 商户号 + 状态 + （默认）回查订单与金额；
--   check    — 主动查单（billing-loop / 手动重查）；
--   refund   — 原路退款（V2 带固定商户退款单号，重试不会重复退款）。
--
-- 密钥（provider_data.secrets）：
--   merchant_key         — V1 商户密钥（MD5）；
--   private_key          — V2 商户私钥；
--   platform_public_key  — V2 平台公钥。
-- 参数（provider_data.extra）：
--   gateway     — 网关根地址，如 https://pay.example.com（必须 https）；
--   version     — "v1" | "v2"；
--   pid         — 商户号；
--   type        — 彩虹易支付的全部支付方式：alipay（支付宝）、wxpay（微信支付）、qqpay（QQ 钱包）、
--                 bank（银行卡 / 云闪付）、jdpay（京东支付）、douyinpay（抖音支付）、paypal、usdt；
--                 以网关商户后台实际开通的通道为准；
--   mode        — "jump"（默认，页面跳转）| "api"（统一下单，网关给二维码时直接在页面上显示）；
--   notify_url  — 异步通知地址，留空时用 <site.public_url>/api/v1/callback/payment/<渠道 slug>；
--                 只在站点经反代换了对外地址等特殊情况下才需要填写；
--   go_url      — 中转页地址模板，默认 "{site}/api/v1/plugin/epay/go/{id}?t={token}"；
--   subject     — 提交给网关的商品名称，默认 "在线服务"；不要填写真实商品名；
--   device      — 统一下单的设备类型；留空时按买家设备（ctx.payment.device）选 pc / mobile，
--                 手机用户因此拿到 H5 跳转而不是扫不了的二维码；
--   confirm_by_query — 通知到达后是否回查订单（默认 true）。
--
-- 踩坑记录（参考 dujiao-next 与彩虹易支付源码）：
--   * 签名串：去掉 sign/sign_type 与空值，按键名升序 k=v&...；回调可能新增字段，
--     必须对收到的全部字段验签，不能只取固定字段；
--   * V2 的 RSA 签名含 + / =，直接拼进 GET 链接会被部分站点的伪静态改写破坏，
--     所以页面跳转一律走中转页 POST 表单；
--   * 通知中的 money 是 PHP float（"1" 而不是 "1.00"），按数值比较；
--   * 部分站点把整个 JSON 再包成字符串返回，需要二次解码；
--   * JSON 数字解码为浮点，验签前要还原成 PHP 的字符串形式；
--   * V2 双向校验 timestamp：网关拒绝相差超过 300 秒的请求，网关的响应和通知也按同样的
--     窗口校验，防止旧通知被重放；
--   * V1 退款成功返回 code=1（与 V1 查单、下单一致），V2 接口成功都是 code=0；
--   * 回调必须核对 pid，防止同一网关其他商户的签名通知被重放到本站；
--   * 同一 out_trade_no 在网关保留 10 天，订单号带随机后缀，重新部署后不会撞号；
--   * 退款超时重试可能已成功：失败时回查订单状态 2（已退款）视为成功。

local M = {}

local UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
local TYPES = {
  alipay = true, wxpay = true, qqpay = true, bank = true,
  jdpay = true, douyinpay = true, paypal = true, usdt = true,
}

local function trim(v)
  if v == nil then
    return ""
  end
  return (tostring(v):gsub("^%s+", ""):gsub("%s+$", ""))
end

local function fail(msg)
  error("易支付: " .. msg, 0)
end

-- JSON 值 -> PHP 字符串形式（签名串按服务端 PHP 的值计算）。
local function php_str(v)
  local t = type(v)
  if t == "string" then
    return v
  elseif t == "number" then
    if math.type(v) == "integer" then
      return tostring(v)
    end
    if v == math.floor(v) and v > -1e15 and v < 1e15 then
      return string.format("%d", math.tointeger(v))
    end
    return string.format("%.14g", v)
  elseif t == "boolean" then
    return v and "1" or ""
  end
  return nil
end

local function sign_content(params)
  local keys = {}
  for k, v in pairs(params) do
    local s = php_str(v)
    if k ~= "sign" and k ~= "sign_type" and s ~= nil and trim(s) ~= "" then
      keys[#keys + 1] = k
    end
  end
  table.sort(keys)
  local parts = {}
  for _, k in ipairs(keys) do
    parts[#parts + 1] = k .. "=" .. php_str(params[k])
  end
  return table.concat(parts, "&")
end

local function money_str(v)
  local n = tonumber(trim(v))
  if not n or n ~= n or n <= 0 then
    return nil
  end
  return string.format("%.2f", n)
end

local function same_money(a, b)
  local x, y = tonumber(trim(a)), tonumber(trim(b))
  return x ~= nil and y ~= nil and math.abs(x - y) < 0.005
end

local function config(ctx)
  local pd = (ctx.payment or {}).provider_data or {}
  local s = pd.secrets or {}
  local ex = pd.extra or {}
  local c = {
    gateway = trim(ex.gateway):gsub("/+$", ""),
    version = trim(ex.version ~= nil and ex.version or "v1"):lower(),
    pid = trim(ex.pid),
    type = trim(ex.type):lower(),
    mode = trim(ex.mode ~= nil and ex.mode or "jump"):lower(),
    notify_url = trim(ex.notify_url),
    go_url = trim(ex.go_url),
    subject = trim(ex.subject),
    device = trim(ex.device),
    confirm_by_query = ex.confirm_by_query ~= false and ex.confirm_by_query ~= "false",
    key = trim(s.merchant_key),
    private_key = trim(s.private_key),
    public_key = trim(s.platform_public_key),
  }
  if c.notify_url == "" then
    local site = trim((ctx.site or {}).public_url):gsub("/+$", "")
    local slug = trim(pd.slug)
    if site ~= "" and slug ~= "" then
      c.notify_url = site .. "/api/v1/callback/payment/" .. slug
    end
  end
  if not c.gateway:match("^https://[%w%.%-]+") then
    fail("网关地址必须以 https:// 开头")
  end
  if c.version ~= "v1" and c.version ~= "v2" then
    fail("接口版本只能是 v1 或 v2")
  end
  if not c.pid:match("^%d+$") then
    fail("商户号必须是数字")
  end
  if not TYPES[c.type] then
    fail("不支持的支付方式：" .. tostring(c.type))
  end
  if c.mode ~= "jump" and c.mode ~= "api" then
    fail("下单方式只能是 jump 或 api")
  end
  if c.version == "v1" and c.key == "" then
    fail("V1 需要商户密钥")
  end
  if c.version == "v2" and (c.private_key == "" or c.public_key == "") then
    fail("V2 需要商户私钥和平台公钥")
  end
  if c.subject == "" then
    c.subject = "在线服务"
  end
  return c
end

local function sign(c, params)
  local content = sign_content(params)
  if c.version == "v2" then
    params.sign = crypto.rsa_sign_sha256(c.private_key, content)
    params.sign_type = "RSA"
  else
    params.sign = crypto.md5(content .. c.key)
    params.sign_type = "MD5"
  end
  return params
end

local function verify(c, params)
  local got = trim(params.sign)
  if got == "" then
    return false
  end
  local content = sign_content(params)
  local st = trim(params.sign_type):upper()
  if c.version == "v2" then
    local ts = tonumber(trim(php_str(params.timestamp)))
    if not ts or math.abs(os.time() - ts) > 300 then
      return false
    end
    return st == "RSA" and crypto.rsa_verify_sha256(c.public_key, content, got)
  end
  if st ~= "" and st ~= "MD5" then
    return false
  end
  return crypto.equals(crypto.md5(content .. c.key), got:lower())
end

local function decode(body)
  local ok, data = pcall(json.decode, body or "")
  if ok and type(data) == "string" then
    ok, data = pcall(json.decode, data)
  end
  if not ok or type(data) ~= "table" then
    return nil
  end
  return data
end

local function call(c, method, path, params)
  local url = c.gateway .. path
  local req = {
    method = method,
    timeout = 15,
    headers = {
      ["User-Agent"] = UA,
      ["Accept"] = "application/json, text/plain, */*",
      ["Accept-Language"] = "zh-CN,zh;q=0.9",
    },
  }
  if method == "GET" then
    req.url = url .. (url:find("?", 1, true) and "&" or "?") .. http.urlencode(params)
  else
    req.url = url
    req.headers["Content-Type"] = "application/x-www-form-urlencoded"
    req.body = http.urlencode(params)
  end
  local resp = http(req)
  if not resp or not resp.ok or tonumber(resp.status) ~= 200 then
    return nil, "网关请求失败（HTTP " .. tostring(resp and (resp.status or resp.error)) .. "）"
  end
  local data = decode(resp.body)
  if not data then
    return nil, "网关返回的不是 JSON"
  end
  return data
end

local function now()
  return tostring(os.time())
end

local function owns(c, data, out_trade_no)
  local pid = trim(php_str(data.pid))
  if pid ~= "" and pid ~= c.pid then
    return false
  end
  local got = trim(php_str(data.out_trade_no))
  return got == "" or got == out_trade_no
end

-- 查单：返回 { status = 0|1|2|3|4, money, trade_no } 或 nil, 错误。
local function query(c, out_trade_no)
  local data, err
  if c.version == "v2" then
    data, err = call(c, "POST", "/api/pay/query", sign(c, {
      pid = c.pid, out_trade_no = out_trade_no, timestamp = now(),
    }))
    if not data then
      return nil, err
    end
    if tonumber(php_str(data.code)) ~= 0 then
      return nil, "查单失败：" .. trim(php_str(data.msg))
    end
    if not verify(c, data) then
      return nil, "查单响应验签失败"
    end
  else
    data, err = call(c, "GET", "/api.php", {
      act = "order", pid = c.pid, key = c.key, out_trade_no = out_trade_no,
    })
    if not data then
      return nil, err
    end
    if tonumber(php_str(data.code)) ~= 1 then
      return nil, "查单失败：" .. trim(php_str(data.msg))
    end
  end
  if not owns(c, data, out_trade_no) then
    return nil, "查单响应不属于本商户或本订单"
  end
  local status = tonumber(php_str(data.status))
  if not status then
    return nil, "查单响应缺少状态"
  end
  return { status = status, money = php_str(data.money), trade_no = trim(php_str(data.trade_no)) }
end

local function site_of(url)
  return url:match("^(https?://[^/]+)")
end

local function go_link(c, pay, token)
  local tpl = c.go_url ~= "" and c.go_url or "{site}/api/v1/plugin/epay/go/{id}?t={token}"
  local site = site_of(c.notify_url)
  if not site then
    fail("异步通知地址无效")
  end
  return (tpl:gsub("{site}", site):gsub("{id}", php_str(pay.id)):gsub("{token}", token))
end

local function base_fields(c, pay, out_trade_no, money)
  local site = site_of(c.notify_url)
  local fields = {
    pid = c.pid,
    type = c.type,
    out_trade_no = out_trade_no,
    notify_url = c.notify_url,
    return_url = trim(pay.return_url) ~= "" and trim(pay.return_url) or (site .. "/"),
    name = c.subject,
    money = money,
  }
  if c.version == "v2" then
    fields.timestamp = now()
  end
  return fields
end

local function jump(c, pay, out_trade_no, money)
  local fields = sign(c, base_fields(c, pay, out_trade_no, money))
  local action = c.gateway .. (c.version == "v2" and "/api/pay/submit" or "/submit.php")
  local token = crypto.random_hex(16)
  return {
    public = { pay_url = go_link(c, pay, token) },
    private = {
      external_id = out_trade_no,
      mode = "jump",
      go_token = token,
      submit = { action = action, fields = fields },
    },
  }
end

local function do_create(ctx)
  local c = config(ctx)
  local pay = ctx.payment or {}
  if trim(pay.currency):upper() ~= "CNY" then
    fail("只支持人民币（CNY）收款")
  end
  local money = money_str(pay.amount)
  if not money then
    fail("金额无效")
  end
  if c.notify_url == "" then
    fail("未配置异步通知地址")
  end
  local out_trade_no = "P" .. php_str(pay.id) .. "R" .. crypto.random_hex(4)

  if c.mode == "jump" then
    return jump(c, pay, out_trade_no, money)
  end

  local ip = trim(pay.client_ip)
  if ip == "" then
    fail("统一下单需要用户 IP")
  end
  local fields = base_fields(c, pay, out_trade_no, money)
  fields.clientip = ip
  fields.device = c.device ~= "" and c.device or (pay.device == "mobile" and "mobile" or "pc")
  -- 统一下单的结果：跳转地址或二维码内容（可能是 weixin:// 或 data:image/ 图片）。
  -- 只给了小程序唤起地址（urlscheme）时电脑上打不开，同一订单号改走收银台页面。
  local function api_result(kind, info, trade_no)
    info = trim(php_str(info))
    local priv = { external_id = out_trade_no, mode = "api", trade_no = trim(php_str(trade_no)) }
    if kind == "jump" and info:match("^https?://") then
      return { public = { pay_url = info }, private = priv }
    end
    if kind == "qrcode" and info ~= "" then
      -- qr_app 告诉页面该用哪个应用扫码。
      return { public = { qr_code = info, qr_app = c.type }, private = priv }
    end
    return jump(c, pay, out_trade_no, money)
  end

  if c.version == "v2" then
    fields.method = "web"
    local data, err = call(c, "POST", "/api/pay/create", sign(c, fields))
    if not data then
      fail(err)
    end
    if tonumber(php_str(data.code)) ~= 0 then
      fail("下单失败：" .. trim(php_str(data.msg)))
    end
    if trim(data.sign) ~= "" and not verify(c, data) then
      fail("下单响应验签失败")
    end
    return api_result(trim(php_str(data.pay_type)), data.pay_info, data.trade_no)
  end

  local data, err = call(c, "POST", "/mapi.php", sign(c, fields))
  if not data then
    fail(err)
  end
  if tonumber(php_str(data.code)) ~= 1 then
    fail("下单失败：" .. trim(php_str(data.msg)))
  end
  -- V1 的 payurl、qrcode、urlscheme 只会返回其中一个。
  if trim(php_str(data.payurl)) ~= "" then
    return api_result("jump", data.payurl, data.trade_no)
  end
  return api_result("qrcode", data.qrcode, data.trade_no)
end

local function notify_params(ctx)
  local req = ctx.request or {}
  local params = {}
  for _, src in ipairs({ req.query or {}, type(req.body) == "table" and req.body or {} }) do
    for k, v in pairs(src) do
      if type(k) == "string" and (type(v) == "string" or type(v) == "number") then
        params[k] = tostring(v)
      end
    end
  end
  return params
end

-- 易支付只在收到纯文本 success 后停止重发通知，核心按 private.ack 回复。
local ACK = "success"

local function do_callback(ctx)
  local c = config(ctx)
  local p = notify_params(ctx)
  if not verify(c, p) then
    log.warn("易支付通知验签失败")
    return { public = {}, private = { ok = false, reason = "bad_signature" } }
  end
  if trim(p.pid) ~= c.pid then
    log.warn("易支付通知商户号不符")
    return { public = {}, private = { ok = false, reason = "pid_mismatch" } }
  end
  local out_trade_no = trim(p.out_trade_no)
  if out_trade_no == "" then
    return { public = {}, private = { ok = false, reason = "no_out_trade_no" } }
  end
  if trim(p.trade_status) ~= "TRADE_SUCCESS" then
    return { public = {}, private = { ok = true, paid = false, external_id = out_trade_no, ack = ACK } }
  end
  local money = money_str(p.money)
  if not money then
    return { public = {}, private = { ok = false, reason = "bad_money" } }
  end
  if c.confirm_by_query then
    local q, err = query(c, out_trade_no)
    if not q then
      log.warn("易支付通知回查失败: " .. tostring(err))
      return { public = {}, private = { ok = false, reason = "query_failed" } }
    end
    if q.status ~= 1 or not same_money(q.money, money) then
      log.warn("易支付通知与查单结果不一致")
      return { public = {}, private = { ok = false, reason = "query_mismatch" } }
    end
  end
  return {
    public = {},
    private = {
      ok = true,
      paid = true,
      paid_amount = money,
      paid_currency = "CNY",
      external_id = out_trade_no,
      trade_no = trim(p.trade_no),
      pay_type = trim(p.type),
      ack = ACK,
    },
  }
end

local function do_check(ctx)
  local c = config(ctx)
  local ext = trim((ctx.payment or {}).external_id)
  if ext == "" then
    return { public = {}, private = { ok = false } }
  end
  local q, err = query(c, ext)
  if not q then
    log.warn("易支付查单失败: " .. tostring(err))
    return { public = {}, private = { ok = false } }
  end
  if q.status == 1 then
    return {
      public = {},
      private = {
        ok = true, paid = true, paid_amount = money_str(q.money), paid_currency = "CNY",
        external_id = ext, trade_no = q.trade_no,
      },
    }
  end
  return { public = {}, private = { ok = true, paid = false, external_id = ext, gateway_status = q.status } }
end

local function do_refund(ctx)
  local c = config(ctx)
  local pay = ctx.payment or {}
  local ext = trim(pay.external_id)
  local money = money_str(pay.amount)
  if ext == "" or not money then
    fail("退款缺少订单号或金额")
  end
  local refund_no = "R" .. ext
  local data, err
  if c.version == "v2" then
    data, err = call(c, "POST", "/api/pay/refund", sign(c, {
      pid = c.pid, out_trade_no = ext, money = money, out_refund_no = refund_no, timestamp = now(),
    }))
  else
    data, err = call(c, "POST", "/api.php?act=refund", {
      pid = c.pid, key = c.key, out_trade_no = ext, money = money,
    })
  end
  local ok = data ~= nil and tonumber(php_str(data.code)) == (c.version == "v2" and 0 or 1)
  if ok and c.version == "v2" and trim(data.sign) ~= "" and not verify(c, data) then
    ok = false
    err = "退款响应验签失败"
  end
  if not ok then
    local msg = err or ("退款失败：" .. trim(php_str(data and data.msg)))
    local q = query(c, ext)
    if q and q.status == 2 then
      return { public = {}, private = { ok = true, refunded = true, external_id = ext, refund_no = refund_no } }
    end
    return { public = {}, private = { ok = false, refunded = false, external_id = ext, error = msg } }
  end
  return {
    public = {},
    private = {
      ok = true, refunded = true, external_id = ext,
      refund_no = trim(php_str(data.refund_no)) ~= "" and trim(php_str(data.refund_no)) or refund_no,
    },
  }
end

local ACTIONS = { create = do_create, callback = do_callback, check = do_check, refund = do_refund }

function M.handle(ctx)
  local fn = ACTIONS[ctx.action]
  if not fn then
    fail("不支持的动作 " .. tostring(ctx.action))
  end
  return fn(ctx)
end

-- 供测试使用的纯函数。
M._sign_content = sign_content
M._php_str = php_str

return M
