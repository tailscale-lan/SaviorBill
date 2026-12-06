import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/api"

export interface PluginMeta {
  slug: string
  name: string
  status?: string
  version?: string
  ui_rev?: string
  admin_ui?: { entry: string; order_tab?: boolean }
}

/** 已安装插件的列表；与导航栏共用缓存。 */
export function usePlugins() {
  return useQuery<PluginMeta[]>({
    queryKey: ["admin", "plugins"],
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
