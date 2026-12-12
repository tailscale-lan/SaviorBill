import { translate } from "@/i18n"
/**
 * Реестр меток маршрутов для хлебных крошек — включает не только
 * верхнеуровневые разделы сайдбара, но и под-страницы составных секций
 * (`/system/*`, `/settings/*`, `/providers/*`), которых раньше не было видно в крошках
 * вообще (см. PLAN.md Ф5 — "хлебные крошки не видят подстраницы").
 *
 * `Breadcrumbs.tsx` строит цепочку из ВСЕХ записей, чей `path` — префикс
 * текущего `pathname` (по целым сегментам), от самой короткой к самой
 * длинной — не просто одну "текущую" метку.
 */
export interface RouteMeta {
  path: string
  title: string
}

export const routeMeta: RouteMeta[] = [
  { path: "/", get title() { return translate("common:dashboard") } },
  { path: "/users", get title() { return translate("common:users") } },
  { path: "/audit", get title() { return translate("common:audit") } },
  { path: "/lua", get title() { return translate("common:scripts") } },
  { path: "/triggers", get title() { return translate("common:triggers") } },
  { path: "/emailtemplate", get title() { return translate("common:emailTemplates") } },
  { path: "/email-templates", get title() { return translate("common:emailTemplates") } },
  { path: "/catalog", get title() { return translate("common:catalogs") } },
  { path: "/services", get title() { return translate("common:services") } },
  { path: "/services/new", get title() { return translate("common:newService") } },
  { path: "/service-keys", get title() { return translate("common:serviceKeys") } },
  { path: "/media", get title() { return translate("common:mediaLibrary") } },
  { path: "/orders", get title() { return translate("common:orders") } },
  { path: "/purchases", get title() { return translate("common:payments") } },
  { path: "/promo", get title() { return translate("common:promoCodes") } },
  { path: "/operations", get title() { return translate("operations:queue") } },
  { path: "/operations/jobs", get title() { return translate("common:asyncOperations") } },

  { path: "/providers", get title() { return translate("common:providers") } },
  { path: "/providers/payment", get title() { return translate("common:paymentProviders") } },
  { path: "/providers/oauth", title: "OAuth" },
  { path: "/oauth", title: "OAuth" },

  { path: "/system", get title() { return translate("common:system") } },
  { path: "/system/overview", get title() { return translate("common:overview") } },
  { path: "/system/instances", get title() { return translate("common:instances") } },
  { path: "/system/tasks", get title() { return translate("common:tasks") } },
  { path: "/system/tasks/archive", get title() { return translate("common:taskArchive") } },
  { path: "/system/dlq", title: "DLQ" },
  { path: "/system/audit", get title() { return translate("common:audit") } },

  { path: "/settings", get title() { return translate("common:settings") } },
  { path: "/settings/general", get title() { return translate("common:general") } },
  { path: "/settings/media", get title() { return translate("common:media") } },
  { path: "/settings/smtp", get title() { return translate("common:mailSMTP") } },
  { path: "/settings/currency", get title() { return translate("common:currencyAndRates") } },
  { path: "/settings/branding", get title() { return translate("common:branding") } },
  { path: "/settings/ratelimits", get title() { return translate("settings:rateLimiting") } },
  { path: "/settings/domains", get title() { return translate("common:blockedDomains") } },
  { path: "/settings/raw", get title() { return translate("settings:rawSettings") } },
  { path: "/settings/roles", get title() { return translate("common:roles") } },
  { path: "/settings/about", get title() { return translate("common:about") } },
  { path: "/about", get title() { return translate("common:about") } },
]

/**
 * Построить цепочку крошек для `pathname`: все записи реестра, чей `path`
 * совпадает целым сегментом с началом `pathname`, отсортированные от
 * короткого к длинному (корень → раздел → подраздел).
 *
 * Сравнение по целым сегментам (не просто `startsWith`) — иначе `/settings`
 * ошибочно совпал бы с `/settingsx`.
 */
export function matchRouteChain(pathname: string): RouteMeta[] {
  const segments = pathname.split("/").filter(Boolean)
  const chain: RouteMeta[] = []
  for (const meta of routeMeta) {
    if (meta.path === "/") {
      if (pathname === "/") chain.push(meta)
      continue
    }
    const metaSegments = meta.path.split("/").filter(Boolean)
    const matches = metaSegments.every((seg, i) => segments[i] === seg)
    if (matches) chain.push(meta)
  }
  return chain.sort((a, b) => a.path.length - b.path.length)
}
