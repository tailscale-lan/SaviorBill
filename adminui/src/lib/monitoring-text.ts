import type { TFunction } from "i18next"

// Older servers and cached summaries only provide the original reason string.
export function roiReason(reason: string, tr: TFunction) {
  return /^нет данных о стоимости привлечения \(CAC\) в модели — добавить источник расходов на маркетинг, чтобы включить расчёт$/.test(reason)
    ? tr("dashboard:roiMissingCost")
    : reason
}

// Match the system messages stored in Valkey. Never translate arbitrary operator notes.
export function securityText(text: string | undefined, tr: TFunction, actions?: Record<string, { label: string }>): string {
  if (!text) return ""
  const limit = text.match(/^Превышен (лимит|IP-страж:|всплеск \(burst\):) (\d+) за (\d+)с \((.+)\)$/)
  if (limit) {
    const [, type, count, window, scope] = limit
    const values = { count: Number(count), window, scope }
    if (type.startsWith("IP-")) return tr("system:ipLimitReason", values)
    if (type.includes("(burst)")) return tr("system:burstReason", values)
    return tr("system:limitReason", values)
  }
  const ban = text.match(/^Превышен порог нарушений: (\d+) за (\d+)с \(Auto-Ban\)$/)
  if (ban) return tr("system:autoBanReason", { count: Number(ban[1]), window: ban[2] })
  const scan = text.match(/^Аномальное сканирование API: (\d+)\+ ошибок 404 за (\d+)с \(DirBuster\/Bot scan\)$/)
  if (scan) return tr("system:apiScanReason", { count: Number(scan[1]), window: scan[2] })
  const duration = text.match(/^IP заблокирован на (\d+) сек\.$/)
  if (duration) return tr("system:blockedDuration", { seconds: duration[1] })
  const retry = text.match(/^Retry-After: (\d+)s$/)
  if (retry) return tr("system:retryAfterSeconds", { seconds: retry[1] })
  if (/^(Ручная блокировка администратором|Ручная блокировка оператором|Manual admin block|Manual block by an operator|管理员手动封禁)$/.test(text)) {
    return tr("system:manualBlockByAnOperator")
  }
  if (/^(Ручная блокировка|Manual block|手动封禁)$/.test(text)) return tr("system:manualBlock")
  const event = text.match(/^(?:Блокировка по событию |Block on event )([a-z_]+)$|^根据事件 ([a-z_]+) 封禁$/)
  if (event && actions) {
    const action = event[1] || event[2]
    if (Object.hasOwn(actions, action)) return tr("system:blockOnEvent", { arg0: actions[action].label })
  }
  if (text === "Unbanned by admin") return tr("system:adminUnblock")
  if (text === "Suspicious activity") return tr("system:suspiciousActivity")
  return text
}

export function guardReason(reason: string, tr: TFunction): string {
  switch (reason) {
    case "captcha required": return tr("system:captchaRequired")
    case "captcha failed, please try again": return tr("system:captchaFailed")
    case "security check is temporarily unavailable": return tr("system:guardUnavailable")
    case "too many registrations from this network, try again later": return tr("system:networkRegistrationsLimit")
    case "this email is already registered": return tr("system:registeredEmail")
    case "this promo code was already used on this device": return tr("system:promoAlreadyUsed")
    case "referrer and buyer look like the same person": return tr("system:selfReferral")
    default: return reason
  }
}
