-- remnawave_vpn.lua 测试：在与 LuaWorker 相同的沙箱 API 上运行，面板由内存模拟。
-- 运行（仓库根目录）：LW_SRC=luaworker/src lua5.4 tests/lua/remnawave_vpn_test.lua

local lw = os.getenv("LW_SRC") or "luaworker/src"
local here = (arg and arg[0] or ""):match("^(.*)/[^/]+$") or "."
package.path = lw .. "/?.lua;" .. package.path

local sbox = require("sbox")
local cjson = require("cjson")

-- 面板模型 --------------------------------------------------------------------
local SQUAD = "11111111-1111-1111-1111-111111111111"
local SQUAD_B = "33333333-3333-3333-3333-333333333333"
local TEMPLATE = "44444444-4444-4444-4444-444444444444"
local panel = {
  users = {}, by_name = {}, next_id = 100, calls = {}, down = false, devices = {}, online = {},
  squads = { { uuid = SQUAD, name = "A" }, { uuid = SQUAD_B, name = "B" } },
  external_squads = { { uuid = TEMPLATE, name = "Template" } },
}

local function reply(status, tbl)
  return { ok = status < 400, status = status, headers = {}, body = tbl and cjson.encode(tbl) or "" }
end

local function view(u)
  return {
    response = {
      id = u.id, username = u.username, shortUuid = u.shortUuid, status = u.status,
      subscriptionUrl = "https://sub.example.com/" .. u.shortUuid,
      trafficLimitBytes = u.trafficLimitBytes, trafficLimitStrategy = u.trafficLimitStrategy,
      expireAt = u.expireAt, hwidDeviceLimit = u.hwidDeviceLimit, externalSquadUuid = u.externalSquadUuid,
    },
  }
end

local function apply(u, body)
  for _, k in ipairs({ "status", "expireAt", "trafficLimitBytes", "trafficLimitStrategy", "hwidDeviceLimit",
    "activeInternalSquads", "description" }) do
    if body[k] ~= nil then
      u[k] = body[k]
    end
  end
  if body.externalSquadUuid == cjson.null then
    u.externalSquadUuid = nil
  elseif body.externalSquadUuid ~= nil then
    u.externalSquadUuid = body.externalSquadUuid
  end
end

local function fake_http(req)
  panel.calls[#panel.calls + 1] = req
  if panel.down then
    return { ok = false, status = 0, headers = {}, body = "", error = "connection refused" }
  end
  assert(req.headers.authorization == "Bearer tok", "缺少令牌")
  local path = req.url:match("^https://panel%.example%.com(.*)$")
  assert(path, "意外的地址 " .. req.url)
  local body = req.body and req.body ~= "" and cjson.decode(req.body) or {}
  if req.method == "GET" and path == "/api/internal-squads" then
    return reply(200, { response = { total = #panel.squads, internalSquads = panel.squads } })
  end
  if req.method == "GET" and path == "/api/external-squads" then
    return reply(200, { response = { total = #panel.external_squads, externalSquads = panel.external_squads } })
  end
  local name = path:match("^/api/users/by%-username/(.+)$")
  if req.method == "GET" and name then
    local u = panel.by_name[name]
    return u and reply(200, view(u)) or reply(404, { message = "User not found", errorCode = "A063" })
  end
  if req.method == "POST" and path == "/api/users" then
    assert(not panel.by_name[body.username], "重复开号")
    panel.next_id = panel.next_id + 1
    local u = { id = panel.next_id, username = body.username, shortUuid = "s" .. panel.next_id }
    apply(u, body)
    panel.users[u.id], panel.by_name[u.username] = u, u
    return reply(201, view(u))
  end
  if req.method == "PATCH" and path == "/api/users" then
    local u = panel.users[body.id]
    if not u then
      return reply(404, { message = "User not found", errorCode = "A063" })
    end
    apply(u, body)
    return reply(200, view(u))
  end
  local id, action = path:match("^/api/users/(%d+)/actions/([%w-]+)$")
  if req.method == "POST" and id then
    local u = panel.users[tonumber(id)]
    if action == "disable" then
      if u.status == "DISABLED" then
        return reply(400, { message = "User already disabled", errorCode = "A029" })
      end
      u.status = "DISABLED"
    elseif action == "enable" then
      u.status = "ACTIVE"
    elseif action == "revoke" then
      assert(body.revokeOnlyPasswords == false)
      u.shortUuid = u.shortUuid .. "r"
    end
    return reply(200, view(u))
  end
  if req.method == "POST" and path == "/api/hwid/devices/delete-all" then
    panel.devices[body.userId] = {}
    return reply(200, { response = { total = 0, devices = {} } })
  end
  if req.method == "POST" and path == "/api/connections/drop" then
    assert(body.dropBy.by == "userIds" and body.targetNodes.target == "allNodes")
    for _, uid in ipairs(body.dropBy.userIds) do
      panel.online[uid] = nil
    end
    return reply(200, { response = { eventSent = true } })
  end
  id = path:match("^/api/users/(%d+)$")
  if req.method == "DELETE" and id then
    local u = panel.users[tonumber(id)]
    if not u then
      return reply(404, { message = "User not found" })
    end
    panel.users[u.id], panel.by_name[u.username] = nil, nil
    return reply(200, { response = { isDeleted = true } })
  end
  error("没有该路由 " .. req.method .. " " .. path)
end

-- 与 handlers.run_script 相同的沙箱 -------------------------------------------
local function load_script()
  local f = assert(io.open(here .. "/../../examples/lua/services/remnawave_vpn.lua", "r"))
  local code = f:read("*a")
  f:close()
  local env = {
    json = cjson,
    http = setmetatable({ urlencode = sbox.urlencode }, { __call = function(_, r) return fake_http(r) end }),
    crypto = sbox.make_crypto(),
    log = sbox.make_logger(),
    tostring = tostring, tonumber = tonumber, pairs = pairs, ipairs = ipairs, type = type,
    error = error, assert = assert, pcall = sbox.safe_pcall, xpcall = sbox.safe_xpcall,
    string = sbox.limited_string(), table = table, math = math,
    os = { time = os.time, date = os.date },
  }
  local chunk = assert(load(code, "@remnawave_vpn.lua", "t", env))
  return sbox.with_limits(chunk)
end

local script = load_script()

local function run(ctx)
  return sbox.with_limits(script.handle, ctx)
end

local function ctx(action, over)
  over = over or {}
  local usvc = over.usvc or { id = 42, duration = 2592000, private_data = over.private or {} }
  return {
    action = action,
    idempotency_key = action == "create" and ("usvc:" .. math.tointeger(usvc.id) .. ":create") or nil,
    lua = { settings = over.lua or { panel_url = "https://panel.example.com/", panel_token = "tok" } },
    user = {
      id = 7, login = "alice",
      service = usvc,
    },
    service = {
      id = 3, duration = 2592000,
      settings = over.settings or {
        traffic_gb = 100, reset_strategy = "MONTH_ROLLING", device_limit = 3, internal_squads = { SQUAD },
      },
    },
  }
end

local function expect_error(fn, pattern)
  local ok, err = pcall(fn)
  assert(not ok, "应当报错：" .. pattern)
  assert(tostring(err):find(pattern, 1, true), "错误信息不符：" .. tostring(err))
end

local tests = {}

function tests.create_is_idempotent()
  local before = os.time()
  -- 计费系统传来的 JSON 数字在 Lua 里是浮点数，用户名里不能出现 42.0。
  local r = run(ctx("create", { usvc = { id = 42.0, duration = 2592000.0, private_data = {} } }))
  assert(r.state == "active")
  assert(r.private.id == 101 and r.private.username == "S42" and r.private.short_uuid == "s101")
  assert(r.public.subscription_url == "https://sub.example.com/s101")
  assert(r.public.traffic_limit_gb == 100 and r.public.device_limit == 3)
  assert(r.expires_at >= before + 2592000 and r.expires_at <= os.time() + 2592000)
  local u = panel.users[101]
  assert(u.trafficLimitBytes == 100 * 1024 * 1024 * 1024 and u.trafficLimitStrategy == "MONTH_ROLLING")
  assert(u.hwidDeviceLimit == 3 and u.activeInternalSquads[1] == SQUAD and u.status == "ACTIVE")
  assert(panel.calls[#panel.calls].url:sub(1, 29) == "https://panel.example.com/api", "去掉末尾斜杠")

  -- 异步发放重试：同一个订单的幂等键不变，用户已存在时更新，不会再开一个
  local retry = ctx("create")
  assert(retry.idempotency_key == "usvc:42:create")
  local again = run(retry)
  assert(again.private.id == 101 and panel.next_id == 101)
end

function tests.renew_extends_running_order_and_enables()
  panel.users[101].status = "DISABLED"
  local exp = os.time() + 86400 * 60
  local r = run(ctx("renew", { usvc = { id = 42, status = "active", duration = 2592000, expires_at = exp, private_data = { id = 101.0 } } }))
  assert(r.state == "active" and r.expires_at == exp + 2592000)
  assert(panel.users[101].status == "ACTIVE")
  assert(panel.users[101].expireAt == os.date("!%Y-%m-%dT%H:%M:%S.000Z", exp + 2592000))
end

function tests.renew_expired_order_counts_from_now()
  local before = os.time()
  local r = run(ctx("renew", { usvc = { id = 42, status = "expired", duration = 2592000, expires_at = before - 60, private_data = { id = 101 } } }))
  assert(r.expires_at >= before + 2592000 and r.expires_at <= os.time() + 2592000)
end

function tests.upgrade_changes_plan_and_clears_external_squad()
  panel.users[101].externalSquadUuid = "22222222-2222-2222-2222-222222222222"
  local r = run(ctx("upgrade", {
    private = { id = 101 },
    settings = { traffic_gb = 0, reset_strategy = "NO_RESET", internal_squads = { SQUAD } },
  }))
  assert(r.state == nil and r.public.traffic_limit_gb == 0)
  assert(panel.users[101].trafficLimitBytes == 0 and panel.users[101].trafficLimitStrategy == "NO_RESET")
  assert(panel.users[101].externalSquadUuid == nil)
end

function tests.empty_squads_use_all_panel_squads()
  run(ctx("upgrade", { private = { id = 101 }, settings = { traffic_gb = 0, reset_strategy = "NO_RESET" } }))
  local got = panel.users[101].activeInternalSquads
  assert(#got == 2 and got[1] == SQUAD and got[2] == SQUAD_B)
end

function tests.squads_by_name()
  run(ctx("upgrade", {
    private = { id = 101 },
    settings = { traffic_gb = 0, reset_strategy = "NO_RESET", internal_squads = { "B" }, external_squad = "Template" },
  }))
  local u = panel.users[101]
  assert(#u.activeInternalSquads == 1 and u.activeInternalSquads[1] == SQUAD_B)
  assert(u.externalSquadUuid == TEMPLATE)
  -- 写 UUID 时不查面板分组
  local before = #panel.calls
  run(ctx("upgrade", { private = { id = 101 }, settings = { traffic_gb = 0, reset_strategy = "NO_RESET", internal_squads = { SQUAD_B }, external_squad = TEMPLATE } }))
  for i = before + 1, #panel.calls do
    assert(not panel.calls[i].url:find("squads", 1, true), "不应查询分组")
  end
  expect_error(function()
    run(ctx("upgrade", { private = { id = 101 }, settings = { traffic_gb = 0, reset_strategy = "NO_RESET", internal_squads = { "C" } } }))
  end, "没有内部分组 C")
  expect_error(function()
    run(ctx("upgrade", { private = { id = 101 }, settings = { traffic_gb = 0, reset_strategy = "NO_RESET", external_squad = "X" } }))
  end, "没有外部分组 X")
end

function tests.stop_and_start_toggle_user()
  assert(run(ctx("stop", { private = { id = 101 } })).state == "stopped")
  assert(panel.users[101].status == "DISABLED")
  -- 已经禁用时再停用不报错
  assert(run(ctx("freeze", { private = { id = 101 } })).state == "frozen")
  assert(run(ctx("start", { private = { id = 101 } })).state == "active")
  assert(panel.users[101].status == "ACTIVE")
end

function tests.reset_subscription_returns_new_link()
  panel.devices[101] = { { hwid = "h1" }, { hwid = "h2" } }
  panel.online[101] = { "203.0.113.7" }
  local r = run(ctx("custom.reset_subscription", { private = { id = 101 } }))
  assert(r.public.subscription_url == "https://sub.example.com/s101r")
  assert(r.private.short_uuid == "s101r" and r.state == nil)
  assert(#panel.devices[101] == 0 and panel.online[101] == nil, "重置后应清空设备并断开连接")
end

function tests.delete_removes_user_and_tolerates_missing()
  local r = run(ctx("delete", { private = { id = 101, username = "S42" } }))
  assert(r.state == "stopped" and panel.users[101] == nil)
  assert(run(ctx("delete", { private = { id = 101 } })).state == "stopped")
  assert(run(ctx("delete")).state == "stopped")
end

function tests.missing_settings_fail()
  expect_error(function() run(ctx("create", { lua = { panel_url = "https://panel.example.com" } })) end, "panel_token")
  expect_error(function() run(ctx("create", { lua = { panel_url = "panel.example.com", panel_token = "tok" } })) end,
    "panel_url")
  local squads = panel.squads
  panel.squads = {}
  expect_error(function()
    run(ctx("create", { settings = { traffic_gb = 1, reset_strategy = "MONTH", internal_squads = {} } }))
  end, "没有内部分组")
  panel.squads = squads
  expect_error(function()
    run(ctx("create", { settings = { traffic_gb = 1, reset_strategy = "MONTH", internal_squads = SQUAD } }))
  end, "internal_squads")
  expect_error(function()
    run(ctx("create", { settings = { traffic_gb = 1, reset_strategy = "YEAR", internal_squads = { SQUAD } } }))
  end, "reset_strategy")
  expect_error(function()
    run(ctx("create", { settings = { reset_strategy = "MONTH", internal_squads = { SQUAD } } }))
  end, "traffic_gb")
  expect_error(function() run(ctx("renew")) end, "没有对应的面板用户")
  expect_error(function() run(ctx("custom.unknown", { private = { id = 1 } })) end, "不支持的动作")
end

function tests.username_prefix_setting()
  local settings = { panel_url = "https://panel.example.com", panel_token = "tok", username_prefix = "unvi_" }
  local r = run(ctx("create", { lua = settings, usvc = { id = 77, duration = 2592000, private_data = {} } }))
  assert(r.private.username == "unvi_77")
  settings.username_prefix = "a b"
  expect_error(function() run(ctx("create", { lua = settings })) end, "username_prefix")
end

function tests.panel_errors_are_reported()
  panel.down = true
  expect_error(function() run(ctx("create")) end, "无法连接面板")
  panel.down = false
  expect_error(function() run(ctx("renew", { usvc = { id = 9, expires_at = os.time() + 60, private_data = { id = 999 } } })) end,
    "HTTP 404")
end

local order = {
  "create_is_idempotent", "renew_extends_running_order_and_enables", "renew_expired_order_counts_from_now", "upgrade_changes_plan_and_clears_external_squad",
  "empty_squads_use_all_panel_squads", "squads_by_name", "stop_and_start_toggle_user", "reset_subscription_returns_new_link", "delete_removes_user_and_tolerates_missing",
  "missing_settings_fail", "username_prefix_setting", "panel_errors_are_reported",
}
local failed = 0
for _, name in ipairs(order) do
  local ok, err = pcall(tests[name])
  print((ok and "ok   " or "FAIL ") .. name .. (ok and "" or (": " .. tostring(err))))
  if not ok then
    failed = failed + 1
  end
end
if failed > 0 then
  os.exit(1)
end
