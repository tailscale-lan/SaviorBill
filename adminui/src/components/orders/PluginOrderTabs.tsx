import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { formatDateTime, getLocale } from "@/i18n"
import { api } from "@/api/api"
import { pluginEntryUrl, pluginUi, usePlugins, type PluginMeta } from "@/lib/plugin-ui"

/**
 * 插件在订单详情里的标签页。
 *
 * 插件在 manifest 的 ``admin_ui.order_tab`` 设为 true，后台模块导出
 * ``orderTab(order, ctx)``：订单不归它管（或没有权限）时返回 null，否则返回
 * ``{ title, mount(container) }``，``mount`` 返回卸载函数。``ctx`` 里有 ``api``、
 * ``formatDateTime`` 和 ``ui``（后台按钮、徽章的类名，见 ``pluginUi``）。
 */
export interface PluginOrderTab {
  id: string
  title: string
  mount: (container: HTMLElement) => (() => void) | void
}

interface OrderTabModule {
  orderTab?: (
    order: { id: number; service_id: number; account_id: number },
    ctx: { locale: string; api: typeof api; formatDateTime: typeof formatDateTime; ui: typeof pluginUi },
  ) => Promise<Omit<PluginOrderTab, "id"> | null>
}

async function loadTab(plugin: PluginMeta, order: { id: number; service_id: number; account_id: number }) {
  try {
    const module: OrderTabModule = await import(/* @vite-ignore */ pluginEntryUrl(plugin))
    const tab = await module.orderTab?.(order, { api, formatDateTime, ui: pluginUi, locale: getLocale() })
    return tab ? { ...tab, id: `plugin:${plugin.slug}` } : null
  } catch (err) {
    // 一个插件出错不影响订单详情和其他插件。
    console.error(`plugin order tab ${plugin.slug}`, err)
    return null
  }
}

export function usePluginOrderTabs(order: { id: number; service_id: number; account_id: number }) {
  useTranslation()
  const { data: plugins = [] } = usePlugins()
  const sources = plugins.filter((p) => p.status === "active" && p.admin_ui?.entry && p.admin_ui.order_tab)
  const { data = [] } = useQuery({
    queryKey: ["admin", "plugin-order-tabs", order.id, getLocale(), sources.map((p) => `${p.slug}@${p.ui_rev}`)],
    queryFn: async () =>
      (await Promise.all(sources.map((p) => loadTab(p, order)))).filter((t): t is PluginOrderTab => t !== null),
    enabled: sources.length > 0,
    staleTime: 60_000,
  })
  return data
}

export function PluginOrderTabPanel({ tab }: { tab: PluginOrderTab }) {
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!ref.current) return
    let unmount: (() => void) | void
    try {
      unmount = tab.mount(ref.current)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    return () => {
      if (typeof unmount === "function") unmount()
    }
  }, [tab])

  return (
    <div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div ref={ref} />
    </div>
  )
}
