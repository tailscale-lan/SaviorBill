-- 订阅服务脚本：在 Remnawave 面板（3.4+）上为每个订单开通一个用户。
--
-- 一个 handle(ctx) 按 ctx.action 处理整个生命周期：
--   create              开通：面板用户名取 <前缀><订单号>，和计费系统给 create 的
--                       ctx.idempotency_key（usvc:<订单号>:create）一一对应；
--                       异步发放重试或重新投递时先按用户名查找，已存在就更新，不会重复开号
--   renew               续费：按计费系统的规则算出新到期时间（未到期顺延，已到期从现在起算），
--                       写进面板并返回给计费系统，然后启用
--   upgrade/reconfigure 套餐变更：更新流量、重置周期、设备数和分组
--   stop/freeze         到期、停用、冻结：禁用面板用户
--   start/unfreeze      恢复：启用面板用户
--   delete              删除面板用户
--   custom.reset_subscription
--                       重置订阅：生成新的订阅链接和协议密码，旧链接立即失效，
--                       并清空登记的设备、断开在线连接
--
-- 脚本设置（ctx.lua.settings，所有套餐共用）：
--   panel_url    面板地址，例如 https://panel.example.com（必须能从 LuaWorker 访问）
--   panel_token  面板 API 令牌（面板 → API Tokens）
--   username_prefix  （可选）面板用户名前缀，默认 S；改了只影响之后新开通的用户
--   manifest     前台按钮“重置订阅”的声明，见 examples/plugins/remnawave/README.md
--
-- 商品设置（ctx.service.settings，每个套餐各自设置）：
--   traffic_gb       流量上限（GB），0 表示不限
--   reset_strategy   流量重置周期：NO_RESET / DAY / WEEK / MONTH / MONTH_ROLLING
--   internal_squads  内部分组名称列表，决定可用的节点；不填用面板上的全部内部分组
--   device_limit     （可选）设备上限，不填用面板默认值
--   external_squad   （可选）外部分组名称，决定订阅模板和响应头
--   分组也可以直接写 UUID（不查面板）；写名称时面板上改了名，这里要跟着改
--   out_snippet、routing_snippet  路由配置写入的面板片段名，由 remnawave 插件使用
--
-- 返回：public 给前台（订阅链接和套餐参数），private 只给系统（面板用户 id、
-- shortUuid、用户名，插件靠 id 匹配节点上的用户）。

local M = {}

local RESET_STRATEGIES = {
  NO_RESET = true, DAY = true, WEEK = true, MONTH = true, MONTH_ROLLING = true,
}
-- 没有期限的套餐也必须给面板一个到期时间。
local NO_EXPIRY = "2099-12-31T00:00:00.000Z"
local GB = 1024 * 1024 * 1024

-- 设置 ------------------------------------------------------------------------

local function required(tbl, key, where)
  local v = tbl[key]
  if v == nil or v == "" then
    error("remnawave: 缺少" .. where .. " " .. key)
  end
  return v
end

local function panel(ctx)
  local s = (ctx.lua or {}).settings or {}
  local url = tostring(required(s, "panel_url", "脚本设置"))
  if not url:match("^https?://") then
    error("remnawave: panel_url 必须以 http:// 或 https:// 开头")
  end
  return { url = (url:gsub("/+$", "")), token = tostring(required(s, "panel_token", "脚本设置")) }
end

-- 写 UUID 的分组直接用，不查面板：续费时少一次请求，面板上改名也不影响。
local function is_uuid(v)
  return type(v) == "string" and v:lower():match("^%x%x%x%x%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%x%x%x%x%x%x%x%x$") ~= nil
end

-- 下面在请求函数之后定义。
local list_squads, squad_uuid

local function plan(ctx, p)
  local s = (ctx.service or {}).settings or {}
  local traffic = tonumber(required(s, "traffic_gb", "商品设置"))
  if traffic == nil or traffic < 0 then
    error("remnawave: traffic_gb 必须是不小于 0 的数字")
  end
  local reset = tostring(required(s, "reset_strategy", "商品设置"))
  if not RESET_STRATEGIES[reset] then
    error("remnawave: reset_strategy 无效：" .. reset)
  end
  local wanted = s.internal_squads
  local squads = {}
  if wanted == nil or wanted == "" or (type(wanted) == "table" and #wanted == 0) then
    -- 不填表示面板上的全部内部分组。
    for _, sq in ipairs(list_squads(p, "internal")) do
      squads[#squads + 1] = sq.uuid
    end
    if #squads == 0 then
      error("remnawave: 面板上没有内部分组")
    end
  elseif type(wanted) ~= "table" then
    error("remnawave: internal_squads 必须是分组名称列表")
  else
    local known
    for _, ref in ipairs(wanted) do
      if is_uuid(ref) then
        squads[#squads + 1] = ref
      else
        known = known or list_squads(p, "internal")
        squads[#squads + 1] = squad_uuid(known, ref, "内部分组")
      end
    end
  end
  local devices = s.device_limit
  if devices ~= nil and devices ~= "" then
    devices = tonumber(devices)
    if devices == nil or devices < 0 or devices ~= math.floor(devices) then
      error("remnawave: device_limit 必须是非负整数")
    end
  else
    devices = nil
  end
  local external = s.external_squad
  if external == "" then
    external = nil
  elseif external ~= nil and not is_uuid(external) then
    external = squad_uuid(list_squads(p, "external"), external, "外部分组")
  end
  return {
    traffic_bytes = math.floor(traffic * GB),
    traffic_gb = traffic,
    reset = reset,
    squads = squads,
    devices = devices,
    external = external,
  }
end

-- 面板请求 ----------------------------------------------------------------------

local function call(p, method, path, body)
  local resp = http({
    url = p.url .. path,
    method = method,
    headers = {
      ["authorization"] = "Bearer " .. p.token,
      ["content-type"] = "application/json",
      -- 面板不在反向代理后面时，只接受带这两个头的请求。
      ["x-forwarded-proto"] = "https",
      ["x-forwarded-for"] = "127.0.0.1",
    },
    body = body and json.encode(body) or nil,
  })
  if resp.status == 0 then
    error("remnawave: 无法连接面板：" .. tostring(resp.error))
  end
  local data = nil
  if resp.body and resp.body ~= "" then
    local ok, decoded = pcall(json.decode, resp.body)
    if ok then
      data = decoded
    end
  end
  return resp.status, data
end

local function fail(what, status, data)
  local msg = type(data) == "table" and (data.message or data.errorCode) or nil
  error("remnawave: " .. what .. "失败（HTTP " .. tostring(status) .. "）" .. (msg and ("：" .. tostring(msg)) or ""))
end

local function response(what, ok_statuses, status, data)
  for _, s in ipairs(ok_statuses) do
    if status == s then
      if type(data) ~= "table" or type(data.response) ~= "table" then
        fail(what .. "（响应格式不对）", status, data)
      end
      return data.response
    end
  end
  fail(what, status, data)
end

-- 工具 --------------------------------------------------------------------------

local SQUAD_KINDS = {
  internal = { what = "查询内部分组", path = "/api/internal-squads", field = "internalSquads" },
  external = { what = "查询外部分组", path = "/api/external-squads", field = "externalSquads" },
}

list_squads = function(p, kind)
  local k = SQUAD_KINDS[kind]
  local data = response(k.what, { 200 }, call(p, "GET", k.path))
  return data[k.field] or {}
end

-- 按名称找分组；找不到就报错，不能静默开通到别的分组。
squad_uuid = function(known, ref, what)
  ref = tostring(ref)
  for _, sq in ipairs(known) do
    if sq.name == ref then
      return sq.uuid
    end
  end
  error("remnawave: 面板上没有" .. what .. " " .. ref)
end

local function iso(ts)
  return os.date("!%Y-%m-%dT%H:%M:%S.000Z", ts)
end

-- JSON 里的数字在 Lua 里可能是浮点数（15.0），拼进用户名和路径前转成整数。
local function int(v)
  local n = math.tointeger(tonumber(v))
  return n
end

-- 面板用户名只能含字母、数字、下划线和横线，长度 3–36。
local function username(ctx)
  local usvc = (ctx.user or {}).service or {}
  local prefix = tostring(((ctx.lua or {}).settings or {}).username_prefix or "S")
  if not prefix:match("^[%w_-]*$") then
    error("remnawave: username_prefix 只能包含字母、数字、下划线和横线")
  end
  local name = prefix .. assert(int(usvc.id), "remnawave: 缺少订单号")
  if #name < 3 or #name > 36 then
    error("remnawave: 面板用户名长度必须在 3–36 之间：" .. name)
  end
  return name
end

local function saved_id(ctx)
  local priv = (((ctx.user or {}).service or {}).private_data) or {}
  local id = int(priv.id)
  if id == nil then
    error("remnawave: 订单还没有对应的面板用户")
  end
  return id
end

local function duration(ctx)
  local usvc = (ctx.user or {}).service or {}
  return tonumber(usvc.duration) or tonumber((ctx.service or {}).duration) or 0
end

local function result(user, pl, state, expires_at)
  return {
    public = {
      subscription_url = user.subscriptionUrl,
      traffic_limit_gb = pl and pl.traffic_gb or nil,
      reset_strategy = pl and pl.reset or nil,
      device_limit = pl and pl.devices or nil,
    },
    private = { id = user.id, short_uuid = user.shortUuid, username = user.username },
    state = state,
    expires_at = expires_at,
  }
end

local function plan_fields(body, pl)
  body.trafficLimitBytes = pl.traffic_bytes
  body.trafficLimitStrategy = pl.reset
  body.activeInternalSquads = pl.squads
  body.hwidDeviceLimit = pl.devices
  -- 新建时只在设置了外部分组时才传；更新时由调用方传 null 清掉旧的分组。
  body.externalSquadUuid = pl.external
  return body
end

-- 动作 --------------------------------------------------------------------------

local function do_create(ctx)
  local p = panel(ctx)
  local pl = plan(ctx, p)
  local name = username(ctx)
  local ttl = duration(ctx)
  local exp = ttl > 0 and (os.time() + ttl) or nil
  local body = plan_fields({
    status = "ACTIVE",
    expireAt = exp and iso(exp) or NO_EXPIRY,
    description = "SaviorBill " .. name,
  }, pl)

  local status, data = call(p, "GET", "/api/users/by-username/" .. name)
  local user
  if status == 200 then
    local existing = response("查询用户", { 200 }, status, data)
    body.id = existing.id
    body.externalSquadUuid = pl.external or json.null
    user = response("更新用户", { 200 }, call(p, "PATCH", "/api/users", body))
    log.info("remnawave user reused", name)
  elseif status == 404 then
    body.username = name
    user = response("创建用户", { 200, 201 }, call(p, "POST", "/api/users", body))
    log.info("remnawave user created", name)
  else
    fail("查询用户", status, data)
  end
  return result(user, pl, "active", exp)
end

-- 续费前计费系统还没改到期时间，ctx 里是旧值。按计费系统的规则算新到期时间并返回，
-- 面板和订单用同一个值：还没到期就从旧到期时间往后延，已到期从现在起算。
local function renewed_expiry(ctx)
  local usvc = (ctx.user or {}).service or {}
  local ttl = duration(ctx)
  if ttl <= 0 then
    return nil
  end
  local now = os.time()
  local exp = tonumber(usvc.expires_at)
  local running = usvc.status == "active" or usvc.status == "stopped"
  if running and exp ~= nil and exp > now then
    return exp + ttl
  end
  return now + ttl
end

local function do_renew(ctx)
  local p = panel(ctx)
  local pl = plan(ctx, p)
  local exp = renewed_expiry(ctx)
  local body = plan_fields({ id = saved_id(ctx), status = "ACTIVE", expireAt = exp and iso(exp) or NO_EXPIRY }, pl)
  body.externalSquadUuid = pl.external or json.null
  local user = response("续费", { 200 }, call(p, "PATCH", "/api/users", body))
  return result(user, pl, "active", exp)
end

local function do_reconfigure(ctx)
  local p = panel(ctx)
  local pl = plan(ctx, p)
  local body = plan_fields({ id = saved_id(ctx) }, pl)
  body.externalSquadUuid = pl.external or json.null
  local user = response("变更套餐", { 200 }, call(p, "PATCH", "/api/users", body))
  return result(user, pl, nil, nil)
end

local function toggle(ctx, action, state)
  local p = panel(ctx)
  local status, data = call(p, "POST", "/api/users/" .. saved_id(ctx) .. "/actions/" .. action, {})
  -- A029 / A030：用户已经是禁用 / 启用状态。
  local code = type(data) == "table" and data.errorCode or nil
  if status ~= 200 and status ~= 201 and code ~= "A029" and code ~= "A030" then
    fail(action == "disable" and "禁用用户" or "启用用户", status, data)
  end
  return { public = {}, private = {}, state = state }
end

local function do_delete(ctx)
  local p = panel(ctx)
  local priv = (((ctx.user or {}).service or {}).private_data) or {}
  if tonumber(priv.id) == nil then
    return { public = {}, private = {}, state = "stopped" }
  end
  local status, data = call(p, "DELETE", "/api/users/" .. int(priv.id))
  if status ~= 200 and status ~= 404 then
    fail("删除用户", status, data)
  end
  log.info("remnawave user deleted", priv.username)
  return { public = { subscription_url = json.null }, private = {}, state = "stopped" }
end

local function do_reset_subscription(ctx)
  local p = panel(ctx)
  local id = saved_id(ctx)
  local user = response(
    "重置订阅",
    { 200, 201 },
    call(p, "POST", "/api/users/" .. id .. "/actions/revoke", { revokeOnlyPasswords = false })
  )
  -- 先换凭据再清设备：登记的 HWID 释放名额，在线连接立即断开，旧设备只能用新链接重新导入。
  response("清空登记设备", { 200, 201 }, call(p, "POST", "/api/hwid/devices/delete-all", { userId = id }))
  local status, data = call(p, "POST", "/api/connections/drop", {
    dropBy = { by = "userIds", userIds = { id } },
    targetNodes = { target = "allNodes" },
  })
  if status ~= 200 and status ~= 201 then
    fail("断开在线设备", status, data)
  end
  log.info("remnawave subscription revoked", user.username)
  return result(user, nil, nil, nil)
end

local DISPATCH = {
  create = do_create,
  renew = do_renew,
  upgrade = do_reconfigure,
  reconfigure = do_reconfigure,
  stop = function(ctx) return toggle(ctx, "disable", "stopped") end,
  freeze = function(ctx) return toggle(ctx, "disable", "frozen") end,
  start = function(ctx) return toggle(ctx, "enable", "active") end,
  unfreeze = function(ctx) return toggle(ctx, "enable", "active") end,
  delete = do_delete,
  ["custom.reset_subscription"] = do_reset_subscription,
}

function M.handle(ctx)
  local fn = DISPATCH[ctx.action]
  if fn == nil then
    error("remnawave: 不支持的动作 " .. tostring(ctx.action))
  end
  return fn(ctx)
end

return M
