import { useTranslation } from "react-i18next"
import { getLocale } from "@/i18n"
import { useQuery, keepPreviousData } from "@tanstack/react-query"
import { api } from "@/api/api"
import { badgeVariants } from "@/components/shadsnui/badge"
import { buttonVariants } from "@/components/shadsnui/button"

type ButtonOptions = NonNullable<Parameters<typeof buttonVariants>[0]>
type BadgeOptions = NonNullable<Parameters<typeof badgeVariants>[0]>

/** 给插件模块用的后台按钮、徽章样式类名，插件不用 React 也能和后台界面保持一致。 */
export const pluginUi = {
  button: (variant: ButtonOptions["variant"] = "outline", size: ButtonOptions["size"] = "sm") =>
    buttonVariants({ variant, size }),
  badge: (variant: BadgeOptions["variant"] = "outline") => badgeVariants({ variant }),
}

export interface PluginMeta {
  slug: string
  name: string
  version: string
  ui_rev?: string
  description: string
  icon: string
  author: string
  status: "active" | "disabled" | "error" | "orphaned"
  error: string | null
  permissions: Array<{ key: string; name: string; description?: string }>
  has_settings: boolean
  admin_ui?: {
    entry: string
    order_tab?: boolean
    nav?: {
      title: string
      icon: string
      category: string
      order: number
      required_perm?: string
    }
  }
  client_embed?: {
    widget_script: string
    custom_element: string
  }
  db_size: {
    bytes: number
    pretty: string
  }
}

/** 已安装插件的列表；与导航栏共用缓存。 */
export function usePlugins() {
  useTranslation()
  return useQuery<PluginMeta[]>({
    queryKey: ["admin", "plugins", getLocale()],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get("/v1/admin/plugins")).data,
    staleTime: 60_000,
  })
}

/** 插件后台模块（admin_ui.entry）的地址，带前端文件版本，文件变了浏览器缓存随之失效。 */
export function pluginEntryUrl(plugin: PluginMeta): string {
  const entry = (plugin.admin_ui?.entry ?? "").replace(/^\/+/, "")
  const rev = plugin.ui_rev || plugin.version
  return `/api/media/plugins/${plugin.slug}/ui/${entry}${rev ? `?v=${rev}` : ""}`
}
