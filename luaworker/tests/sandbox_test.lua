-- Юнит-тесты ограничений песочницы (sbox.with_limits / sbox.limited_string).
-- Гоняются при сборке образа: падение теста роняет сборку (см. Dockerfile).

package.path = "/app/?.lua;" .. package.path
local sbox = require("sbox")

local function case(name, fn)
  fn()
  print("ok: " .. name)
end

case("бесконечный цикл прерывается по лимиту инструкций", function()
  local ok, err = pcall(sbox.with_limits, function()
    while true do end
  end)
  assert(not ok, "цикл должен был прерваться")
  assert(tostring(err):find("инструкц"), "неожиданная ошибка: " .. tostring(err))
end)

case("обычный код выполняется и возвращает значения", function()
  local a, b = sbox.with_limits(function(x)
    return x + 1, "y"
  end, 41)
  assert(a == 42 and b == "y", "возврат значений сломан")
end)

case("ошибка внутри кода пробрасывается как есть", function()
  local ok, err = pcall(sbox.with_limits, function()
    error("boom")
  end)
  assert(not ok and tostring(err):find("boom"), "ошибка потерялась")
end)

case("бесконечный цикл не обходит лимит через pcall/xpcall", function()
  local ok, err = pcall(sbox.with_limits, function()
    sbox.safe_pcall(function()
      while true do end
    end)
  end)
  assert(not ok, "pcall не должен гасить лимит инструкций")
  assert(tostring(err):find("инструкц"), "неожиданная ошибка: " .. tostring(err))
  assert(debug.gethook() == nil, "хук должен быть снят после перехвата")

  local ok2, err2 = pcall(sbox.with_limits, function()
    sbox.safe_xpcall(function()
      while true do end
    end, function(e) return "caught:" .. tostring(e) end)
  end)
  assert(not ok2, "xpcall не должен гасить лимит инструкций")
  assert(tostring(err2):find("инструкц"), "неожиданная ошибка xpcall: " .. tostring(err2))
  assert(debug.gethook() == nil, "хук должен быть снят после xpcall")
end)

case("хук снимается после выполнения", function()
  assert(debug.gethook() == nil, "хук остался установленным")
end)

case("string.rep ограничен по объёму результата", function()
  local s = sbox.limited_string()
  assert(s.rep("ab", 3) == "ababab", "короткий rep должен работать")
  assert(not pcall(s.rep, "A", 2 ^ 30), "огромный rep должен падать")
  assert(s.upper("x") == "X", "остальные функции string должны быть доступны")
end)

case("crypto: RSA SHA256 подпись и проверка, ключи в разных записях", function()
  local pkey = require("openssl.pkey")
  local key = pkey.new({ type = "RSA", bits = 2048 })
  local priv_pem = key:toPEM("private")
  local pub_pem = key:toPEM("public")
  local c = sbox.make_crypto()
  local msg = "money=1.00&name=测试&out_trade_no=SB1&pid=1001"

  local sig = c.rsa_sign_sha256(priv_pem, msg)
  assert(c.rsa_verify_sha256(pub_pem, msg, sig), "подпись должна проверяться")
  assert(not c.rsa_verify_sha256(pub_pem, msg .. "x", sig), "изменённые данные не проходят")
  assert(not c.rsa_verify_sha256(pub_pem, msg, ""), "пустая подпись не проходит")
  assert(not c.rsa_verify_sha256(pub_pem, msg, "AAAA"), "мусорная подпись не проходит")

  local function body(pem)
    return (pem:gsub("%-%-%-%-%-[^-]+%-%-%-%-%-", ""):gsub("%s", ""))
  end
  local bare_priv = body(priv_pem)
  local bare_pub = body(pub_pem)
  local sig2 = c.rsa_sign_sha256(bare_priv, msg)
  assert(c.rsa_verify_sha256(bare_pub, msg, sig2), "голое base64-тело ключа должно приниматься")
  local escaped = pub_pem:gsub("\n", "\\n")
  assert(c.rsa_verify_sha256(escaped, msg, sig2), "PEM с литеральными \\n должен приниматься")
  assert(not pcall(c.rsa_sign_sha256, "not a key", msg), "битый ключ — ошибка")
end)

case("crypto: equals и random_hex", function()
  local c = sbox.make_crypto()
  assert(c.equals("abc", "abc"))
  assert(not c.equals("abc", "abd"))
  assert(not c.equals("abc", "ab"))
  assert(not c.equals("abc", nil))
  local r1, r2 = c.random_hex(16), c.random_hex(16)
  assert(#r1 == 32 and r1:match("^%x+$"), "ожидались 32 hex-символа")
  assert(r1 ~= r2, "значения должны различаться")
  assert(not pcall(c.random_hex, 0) and not pcall(c.random_hex, 65), "границы длины")
end)

print("ALL LUA SANDBOX TESTS PASSED")
