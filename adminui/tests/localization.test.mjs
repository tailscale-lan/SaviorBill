import assert from "node:assert/strict"
import { after, test } from "node:test"
import { createServer } from "vite"

const server = await createServer({
  configFile: false,
  resolve: { alias: { "@": import.meta.dirname + "/../src", "@unvislate/sbui-sdk": import.meta.dirname + "/../../vendor/sbuiSDK/src" } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => server.close())
const load = (file) => server.ssrLoadModule("/src/" + file + ".ts")
const { i18n, initI18n, setLocale, setTimeZone } = await load("i18n/index")
const { roiReason, securityText, guardReason } = await load("lib/monitoring-text")
const { formatTaskTime, formatTaskDateTime, formatDurationMs, taskStatus } = await load("lib/task-display")
const { hasScriptManifest } = await load("lib/script-manifest")
const { scriptName, scriptKind, scriptAction } = await load("lib/script-labels")
globalThis.document = { documentElement: {}, cookie: "" }
await initI18n()

for (const locale of ["zh-CN", "en", "ru"]) {
  test(`admin display text in ${locale}`, async () => {
    await setLocale(locale)
    const tr = i18n.getFixedT(locale)
    const reason = "нет данных о стоимости привлечения (CAC) в модели — добавить источник расходов на маркетинг, чтобы включить расчёт"
    assert.equal(roiReason(reason, tr), tr("dashboard:roiMissingCost"))
    assert.equal(roiReason("custom", tr), "custom")
    assert.equal(securityText("Превышен IP-страж: 15 за 60с (login)", tr),
      tr("system:ipLimitReason", { count: 15, window: "60", scope: "login" }))
    assert.equal(securityText("Retry-After: 8s", tr), tr("system:retryAfterSeconds", { seconds: "8" }))
    assert.equal(securityText("IP заблокирован на 900 сек.", tr), tr("system:blockedDuration", { seconds: "900" }))
    assert.equal(securityText("Превышен порог нарушений: 5 за 90с (Auto-Ban)", tr),
      tr("system:autoBanReason", { count: 5, window: "90" }))
    assert.equal(securityText("Превышен лимит (operator note)", tr), "Превышен лимит (operator note)")
    assert.equal(scriptName({ slug: "epay", name: "易支付" }), tr("lua:epayName"))
    assert.equal(guardReason("captcha required", tr), tr("system:captchaRequired"))
    assert.equal(guardReason("custom policy", tr), "custom policy")
    assert.equal(scriptName({ slug: "epay", name: "Store" }), "Store")
    assert.equal(scriptKind("service"), tr("lua:kindService"))
    assert.equal(scriptAction("start", "auth"), tr("lua:actionAuthorize"))
    assert.equal(scriptAction("custom", "service"), "custom")
    assert.equal(hasScriptManifest({ extra_form: [{ id: "notify_url", label: "通知地址" }] }), true)
    setTimeZone("Asia/Shanghai")
    const iso = "2025-12-31T16:00:00.123Z"
    assert.equal(formatTaskDateTime(iso), formatTaskDateTime(Date.parse(iso) / 1000))
    assert.match(formatTaskDateTime(iso), /2026/)
    assert.match(formatTaskTime(iso), /[.,]123/)
    assert.equal(taskStatus("success"), tr("system:success"))
    assert.equal(taskStatus("custom"), "custom")
    assert.match(formatDurationMs(61023), /00:01:01[.,]023/)
    setTimeZone("UTC")
    assert.match(formatTaskDateTime(iso), /2025/)
    assert.notEqual(formatTaskTime(0), "—")
    assert.equal(formatTaskDateTime(null), "—")
  })
}
