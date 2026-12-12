-- 易支付脚本测试：在与 LuaWorker 相同的沙箱 API 上运行，网关由内存模拟。
-- 运行（仓库根目录）：LW_SRC=luaworker/src lua5.4 tests/lua/epay_payment_test.lua

local lw = os.getenv("LW_SRC") or "luaworker/src"
local here = (arg and arg[0] or ""):match("^(.*)/[^/]+$") or "."
package.path = lw .. "/?.lua;" .. package.path

local sbox = require("sbox")
local cjson = require("cjson")
local pkey = require("openssl.pkey")

local function pem_pair()
  local k = pkey.new({ type = "RSA", bits = 2048 })
  return k:toPEM("private"), k:toPEM("public")
end

local MERCHANT_PRIV, MERCHANT_PUB = pem_pair()
local PLATFORM_PRIV, PLATFORM_PUB = pem_pair()
local OTHER_PRIV = pem_pair()
local V1_KEY = "89unJUB8HZ54Hj7x4nUj56HN4nUzUJ8i"
local crypto = sbox.make_crypto()

-- 网关模型 --------------------------------------------------------------------
local gw = { orders = {}, calls = {}, double_encode = false, refund_fail = false }

local function content(p)
  local keys = {}
  for k, v in pairs(p) do
    if k ~= "sign" and k ~= "sign_type" and tostring(v):match("%S") then
      keys[#keys + 1] = k
    end
  end
  table.sort(keys)
  local out = {}
  for _, k in ipairs(keys) do
    out[#out + 1] = k .. "=" .. tostring(p[k])
  end
  return table.concat(out, "&")
end

local function platform_sign(p)
  p.timestamp = tostring(os.time())
  p.sign_type = "RSA"
  p.sign = crypto.rsa_sign_sha256(PLATFORM_PRIV, content(p))
  return p
end

local function respond(tbl)
  local body = cjson.encode(tbl)
  if gw.double_encode then
    body = cjson.encode(body)
  end
  return { ok = true, status = 200, headers = {}, body = body }
end

local function check_v2_request(p)
  assert(p.sign_type == "RSA", "V2 请求必须用 RSA 签名")
  assert(crypto.rsa_verify_sha256(MERCHANT_PUB, content(p), p.sign), "V2 请求签名错误")
  assert(math.abs(os.time() - tonumber(p.timestamp)) <= 300, "timestamp")
end

local function check_v1_request(p)
  assert(p.sign_type == "MD5")
  assert(crypto.md5(content(p) .. V1_KEY) == p.sign, "V1 请求签名错误")
end

local function fake_http(req)
  gw.calls[#gw.calls + 1] = req
  local path, qs = req.url:match("^https://pay%.example%.com([^?]*)%??(.*)$")
  assert(path, "意外的地址 " .. req.url)
  local p = sbox.parse_form(req.body or "")
  for k, v in pairs(sbox.parse_form(qs)) do
    p[k] = v
  end
  if path == "/api/pay/query" then
    check_v2_request(p)
    local o = gw.orders[p.out_trade_no]
    if not o then
      return respond({ code = -1, msg = "订单不存在" })
    end
    return respond(platform_sign({
      code = 0, pid = o.pid, trade_no = o.trade_no, out_trade_no = p.out_trade_no,
      status = o.status, money = o.money, type = "alipay",
    }))
  elseif path == "/api.php" and p.act == "order" then
    assert(p.key == V1_KEY)
    local o = gw.orders[p.out_trade_no]
    if not o then
      return respond({ code = -1, msg = "订单不存在" })
    end
    return respond({
      code = 1, pid = tonumber(o.pid), trade_no = o.trade_no, out_trade_no = p.out_trade_no,
      status = o.status, money = o.money,
    })
  elseif path == "/api/pay/create" then
    check_v2_request(p)
    assert(p.method == "web" and p.clientip == "203.0.113.7")
    gw.orders[p.out_trade_no] = { pid = p.pid, trade_no = "T" .. p.out_trade_no, status = 0, money = p.money }
    if p.type == "wxpay" then
      return respond(platform_sign({
        code = 0, trade_no = "T" .. p.out_trade_no, pay_type = "qrcode", pay_info = "weixin://wxpay/bizpayurl?pr=y",
      }))
    end
    if p.device == "mobile" then
      return respond(platform_sign({
        code = 0, trade_no = "T" .. p.out_trade_no, pay_type = "urlscheme", pay_info = "weixin://dl/business/?t=z",
      }))
    end
    return respond(platform_sign({
      code = 0, trade_no = "T" .. p.out_trade_no, pay_type = "jump",
      pay_info = "https://pay.example.com/pay/" .. p.out_trade_no,
    }))
  elseif path == "/mapi.php" then
    check_v1_request(p)
    gw.orders[p.out_trade_no] = { pid = p.pid, trade_no = "T" .. p.out_trade_no, status = 0, money = p.money }
    if p.type == "wxpay" then
      return respond({ code = 1, trade_no = "T" .. p.out_trade_no, qrcode = "weixin://wxpay/bizpayurl?pr=x" })
    end
    return respond({ code = 1, trade_no = "T" .. p.out_trade_no, payurl = "https://pay.example.com/pay/x" })
  elseif path == "/api/pay/refund" then
    check_v2_request(p)
    assert(p.out_refund_no == "R" .. p.out_trade_no, "退款单号必须固定")
    local o = gw.orders[p.out_trade_no]
    if gw.refund_fail then
      o.status = 2
      return { ok = false, status = 0, error = "timeout" }
    end
    o.status = 2
    return respond(platform_sign({ code = 0, refund_no = "RF1", out_refund_no = p.out_refund_no, money = p.money }))
  elseif path == "/api.php" and p.act == "refund" then
    assert(p.key == V1_KEY)
    gw.orders[p.out_trade_no].status = 2
    return respond({ code = 1, msg = "退款成功" })
  end
  error("没有该路由 " .. path)
end

-- 与 handlers.run_script 相同的沙箱 -------------------------------------------
local function load_script()
  local f = assert(io.open(here .. "/../../examples/lua/payments/epay_payment.lua", "r"))
  local code = f:read("*a")
  f:close()
  local logger = sbox.make_logger()
  local env = {
    json = cjson,
    http = setmetatable({ urlencode = sbox.urlencode, urldecode = sbox.urldecode, parse_form = sbox.parse_form },
      { __call = function(_, r) return fake_http(r) end }),
    crypto = crypto,
    log = logger,
    tostring = tostring, tonumber = tonumber, pairs = pairs, ipairs = ipairs, type = type,
    error = error, assert = assert, pcall = sbox.safe_pcall, xpcall = sbox.safe_xpcall,
    string = sbox.limited_string(), table = table, math = math,
    os = { time = os.time, date = os.date },
    setmetatable = nil,
  }
  local chunk = assert(load(code, "@epay.lua", "t", env))
  return sbox.with_limits(chunk)
end

local epay = load_script()

local function run(ctx)
  return sbox.with_limits(epay.handle, ctx)
end

local function provider(version, over)
  local p = {
    slug = "alipay",
    secrets = {},
    extra = {
      gateway = "https://pay.example.com/",
      version = version,
      pid = "1001",
      type = "alipay",
      notify_url = "https://shop.example.com/api/v1/callback/payment/alipay",
    },
  }
  if version == "v2" then
    p.secrets.private_key = MERCHANT_PRIV
    p.secrets.platform_public_key = PLATFORM_PUB
  else
    p.secrets.merchant_key = V1_KEY
  end
  for k, v in pairs(over or {}) do
    p.extra[k] = v
  end
  return p
end

local function payment(prov, over)
  -- id 是浮点数：cjson 把 JSON 数字解成 float。
  local pay = { id = 42.0, amount = "39.90", currency = "CNY", return_url = "https://shop.example.com/orders/42",
    client_ip = "203.0.113.7", provider_data = prov }
  for k, v in pairs(over or {}) do
    pay[k] = v
  end
  return pay
end

local function case(name, fn)
  gw.orders, gw.calls, gw.double_encode, gw.refund_fail = {}, {}, false, false
  fn()
  print("ok: " .. name)
end

local function notify_v1(fields)
  fields.sign = crypto.md5(content(fields) .. V1_KEY)
  fields.sign_type = "MD5"
  return fields
end

local function notify_v2(fields, priv)
  fields.timestamp = tostring(os.time())
  fields.sign = crypto.rsa_sign_sha256(priv or PLATFORM_PRIV, content(fields))
  fields.sign_type = "RSA"
  return fields
end

-- 测试 ----------------------------------------------------------------------

case("签名串：去空值、去 sign、升序、PHP 数字形式", function()
  local s = epay._sign_content({ b = "2", a = 1.0, c = "", sign = "x", sign_type = "MD5", d = 1.5, e = " " })
  assert(s == "a=1&b=2&d=1.5", s)
end)

for _, ver in ipairs({ "v1", "v2" }) do
  case(ver .. " 页面跳转：中转页 + POST 表单字段已签名", function()
    local res = run({ action = "create", payment = payment(provider(ver)) })
    local priv = res.private
    assert(res.public.pay_url:match("^https://shop%.example%.com/api/v1/plugin/epay/go/42%?t=%x+$"), res.public.pay_url)
    assert(priv.go_token and #priv.go_token == 32)
    assert(priv.external_id:match("^P42R%x+$"))
    local f = priv.submit.fields
    assert(f.money == "39.90" and f.pid == "1001" and f.name == "在线服务" and f.type == "alipay")
    assert(f.return_url == "https://shop.example.com/orders/42")
    if ver == "v2" then
      assert(priv.submit.action == "https://pay.example.com/api/pay/submit")
      check_v2_request(f)
    else
      assert(priv.submit.action == "https://pay.example.com/submit.php")
      check_v1_request(f)
    end
    assert(#gw.calls == 0, "页面跳转不应请求网关")
  end)
end

case("v2 统一下单：method=web，带用户 IP，返回跳转地址", function()
  local res = run({ action = "create", payment = payment(provider("v2", { mode = "api" })) })
  assert(res.public.pay_url:match("^https://pay%.example%.com/pay/P42R"))
  assert(res.private.trade_no:match("^TP42R"))
end)

case("v2 统一下单：pay_type=qrcode 时返回二维码内容", function()
  local res = run({ action = "create", payment = payment(provider("v2", { mode = "api", type = "wxpay" })) })
  assert(res.public.qr_code == "weixin://wxpay/bizpayurl?pr=y" and res.public.pay_url == nil)
  assert(res.public.qr_app == "wxpay")
  assert(res.private.mode == "api" and res.private.trade_no:match("^TP42R"))
end)

case("v2 统一下单：只给小程序唤起地址时回退到收银台页面", function()
  local res = run({ action = "create", payment = payment(provider("v2", { mode = "api", device = "mobile" })) })
  assert(res.private.mode == "jump" and res.private.submit.fields.type == "alipay")
end)

case("统一下单：未配置 device 时按买家设备选择，配置值优先", function()
  local function sent_device(prov, pay_over)
    run({ action = "create", payment = payment(prov, pay_over) })
    return sbox.parse_form(gw.calls[#gw.calls].body).device
  end
  assert(sent_device(provider("v2", { mode = "api" })) == "pc")
  assert(sent_device(provider("v2", { mode = "api" }), { device = "mobile" }) == "mobile")
  assert(sent_device(provider("v1", { mode = "api" }), { device = "mobile" }) == "mobile")
  assert(sent_device(provider("v2", { mode = "api", device = "wechat" }), { device = "mobile" }) == "wechat")
end)

case("v1 统一下单：返回 qrcode 时直接给二维码内容", function()
  local res = run({ action = "create", payment = payment(provider("v1", { mode = "api", type = "wxpay" })) })
  assert(res.public.qr_code == "weixin://wxpay/bizpayurl?pr=x" and res.public.pay_url == nil)
  assert(res.private.mode == "api")
end)

case("v1 统一下单：双重编码 JSON 也能解析", function()
  gw.double_encode = true
  local res = run({ action = "create", payment = payment(provider("v1", { mode = "api" })) })
  assert(res.public.pay_url == "https://pay.example.com/pay/x")
end)

case("异步通知地址留空时按站点地址和渠道 slug 生成", function()
  local prov = provider("v1", { notify_url = "" })
  local res = run({ action = "create", site = { public_url = "https://shop.example.com/" }, payment = payment(prov) })
  assert(res.private.submit.fields.notify_url == "https://shop.example.com/api/v1/callback/payment/alipay")
  assert(res.public.pay_url:match("^https://shop%.example%.com/api/v1/plugin/epay/go/42"))
  -- 手填的地址优先。
  res = run({ action = "create", site = { public_url = "https://other.example.com" }, payment = payment(provider("v1")) })
  assert(res.private.submit.fields.notify_url == "https://shop.example.com/api/v1/callback/payment/alipay")
  assert(not pcall(run, { action = "create", payment = payment(provider("v1", { notify_url = "" })) }))
end)

case("彩虹易支付的全部支付方式都能下单，未知方式报错", function()
  for _, t in ipairs({ "alipay", "wxpay", "qqpay", "bank", "jdpay", "douyinpay", "paypal", "usdt" }) do
    local res = run({ action = "create", payment = payment(provider("v1", { type = t })) })
    assert(res.private.submit.fields.type == t)
  end
  local ok, err = pcall(run, { action = "create", payment = payment(provider("v1", { type = "unionpay" })) })
  assert(not ok and tostring(err):find("不支持的支付方式：unionpay", 1, true))
end)

case("拒绝非人民币、http 网关、缺少密钥", function()
  assert(not pcall(run, { action = "create", payment = payment(provider("v1"), { currency = "USD" }) }))
  assert(not pcall(run, { action = "create", payment = payment(provider("v1", { gateway = "http://pay.example.com" })) }))
  local p = provider("v2")
  p.secrets.platform_public_key = nil
  assert(not pcall(run, { action = "create", payment = payment(p) }))
end)

local function paid_order(out, money)
  gw.orders[out] = { pid = "1001", trade_no = "T1", status = 1, money = money or "39.90" }
end

case("v1 通知：验签通过、回查一致 -> 已支付，金额按数值比较", function()
  paid_order("P42Rabcd")
  local q = notify_v1({ pid = "1001", trade_no = "T1", out_trade_no = "P42Rabcd", type = "alipay",
    name = "在线服务", money = "39.9", trade_status = "TRADE_SUCCESS", extra_new_field = "x" })
  local res = run({ action = "callback", payment = payment(provider("v1")), request = { method = "GET", query = q } })
  local p = res.private
  assert(p.ok and p.paid and p.paid_amount == "39.90" and p.paid_currency == "CNY" and p.external_id == "P42Rabcd")
end)

case("v1 通知：签名错误 / sign_type 被换成 RSA / 商户号不符 -> 拒绝", function()
  paid_order("P42Rabcd")
  local base = { pid = "1001", trade_no = "T1", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" }
  local q = notify_v1(base)
  q.money = "0.01"
  local res = run({ action = "callback", payment = payment(provider("v1")), request = { query = q } })
  assert(res.private.ok == false)

  local q2 = notify_v1({ pid = "1001", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" })
  q2.sign_type = "RSA"
  assert(run({ action = "callback", payment = payment(provider("v1")), request = { query = q2 } }).private.ok == false)

  local q3 = notify_v1({ pid = "1002", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" })
  assert(run({ action = "callback", payment = payment(provider("v1")), request = { query = q3 } }).private.ok == false)
end)

case("v2 通知：平台签名通过；伪造私钥签名、MD5 降级被拒绝", function()
  paid_order("P42Rabcd")
  local f = { pid = "1001", trade_no = "T1", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" }
  local ok = run({ action = "callback", payment = payment(provider("v2")), request = { query = notify_v2(f) } })
  assert(ok.private.ok and ok.private.paid)
  assert(ok.private.ack == "success", "易支付要求纯文本 success 应答")

  local forged = notify_v2({ pid = "1001", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" }, OTHER_PRIV)
  assert(run({ action = "callback", payment = payment(provider("v2")), request = { query = forged } }).private.ok == false)

  local md5 = notify_v1({ pid = "1001", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" })
  assert(run({ action = "callback", payment = payment(provider("v2")), request = { query = md5 } }).private.ok == false)
end)

case("v2 通知：签名正确但时间戳超出 300 秒 -> 拒绝（防重放）", function()
  paid_order("P42Rabcd")
  local f = { pid = "1001", trade_no = "T1", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" }
  f.timestamp = tostring(os.time() - 301)
  f.sign = crypto.rsa_sign_sha256(PLATFORM_PRIV, content(f))
  f.sign_type = "RSA"
  local p = run({ action = "callback", payment = payment(provider("v2")), request = { query = f } }).private
  assert(p.ok == false and p.reason == "bad_signature")
end)

case("通知：签名正确但网关查单未支付或金额不同 -> 拒绝", function()
  gw.orders["P42Rabcd"] = { pid = "1001", trade_no = "T1", status = 0, money = "39.90" }
  local q = notify_v1({ pid = "1001", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "TRADE_SUCCESS" })
  assert(run({ action = "callback", payment = payment(provider("v1")), request = { query = q } }).private.ok == false)
  paid_order("P42Rabcd", "0.01")
  assert(run({ action = "callback", payment = payment(provider("v1")), request = { query = q } }).private.ok == false)
end)

case("通知：非 TRADE_SUCCESS 只确认收到，不入账", function()
  local q = notify_v1({ pid = "1001", out_trade_no = "P42Rabcd", money = "39.90", trade_status = "WAIT_BUYER_PAY" })
  local p = run({ action = "callback", payment = payment(provider("v1")), request = { query = q } }).private
  assert(p.ok == true and not p.paid)
end)

for _, ver in ipairs({ "v1", "v2" }) do
  case(ver .. " 查单：已支付 / 未支付", function()
    paid_order("P42Rabcd")
    local p = run({ action = "check", payment = payment(provider(ver), { external_id = "P42Rabcd" }) }).private
    assert(p.ok and p.paid and p.paid_amount == "39.90")
    gw.orders["P42Rabcd"].status = 0
    p = run({ action = "check", payment = payment(provider(ver), { external_id = "P42Rabcd" }) }).private
    assert(p.ok and not p.paid)
  end)

  case(ver .. " 退款", function()
    paid_order("P42Rabcd")
    local p = run({ action = "refund", payment = payment(provider(ver), { external_id = "P42Rabcd" }) }).private
    assert(p.ok and p.refunded, tostring(p.error))
  end)
end

case("v2 退款超时但网关已退：回查状态 2 视为成功", function()
  paid_order("P42Rabcd")
  gw.refund_fail = true
  local p = run({ action = "refund", payment = payment(provider("v2"), { external_id = "P42Rabcd" }) }).private
  assert(p.ok and p.refunded)
end)

case("v2 查单响应被篡改 -> 失败", function()
  paid_order("P42Rabcd")
  local orig = fake_http
  fake_http = function(req)
    local r = orig(req)
    r.body = r.body:gsub('"money":"39.90"', '"money":"0.01"')
    return r
  end
  local p = run({ action = "check", payment = payment(provider("v2"), { external_id = "P42Rabcd" }) }).private
  fake_http = orig
  assert(p.ok == false)
end)

print("ALL EPAY TESTS PASSED")
