import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/api"

export interface DeliveryKind {
  kind: string
  title: string
}

// 扩展注册的交付方式（不含内置的 key/lua）。
export function useExtraDeliveryKinds(): DeliveryKind[] {
  const { data } = useQuery({
    queryKey: ["admin-delivery-kinds"],
    queryFn: async () => (await api.get<DeliveryKind[]>("/v1/admin/services/delivery-kinds")).data,
    staleTime: 5 * 60 * 1000,
  })
  return (data ?? []).filter((d) => d.kind !== "key" && d.kind !== "lua")
}
