import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { api } from "@/api/api.ts"
import { useAuth } from "@/hooks/use-auth"
import { useInstanceCurrency } from "@/lib/currency"
import { Badge } from "@/components/shadsnui/badge"
import { Skeleton } from "@/components/shadsnui/skeleton"
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@/components/shadsnui/empty"
import { OrderDetailDialog, type Order as OrderDetail } from "@/components/orders/OrderDetailDialog"
import { PackageOpen, ShieldOff } from "lucide-react"

interface Order {
  id: number
  service_id: number
  payment_id: number | null
  status: string
  price: string
}

interface Page<T> {
  items: T[]
  total: number
}

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  active: "default",
  pending: "secondary",
  expired: "outline",
  cancelled: "destructive",
  error: "destructive",
}

export function ProfileServicesSection({
  mode,
  userId,
}: {
  mode: "own" | "view"
  userId?: number
}) {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const { formatMoney } = useInstanceCurrency()
  const allowed = mode === "own" || can("orders.read")
  const [openId, setOpenId] = useState<number | null>(null)
  const { data: detail } = useQuery({
    queryKey: ["admin-order-direct", String(openId)],
    queryFn: async () => (await api.get<OrderDetail>(`/v1/admin/orders/${openId}`)).data,
    enabled: openId !== null,
  })
  const { data, isLoading } = useQuery({
    queryKey: mode === "own" ? ["user-services"] : ["admin-user-services", userId],
    queryFn: async () =>
      (
        await api.get<Page<Order>>(
          mode === "own" ? "/v1/user/services" : `/v1/admin/users/${userId}/services`,
          { params: { limit: 50 } },
        )
      ).data,
    enabled: allowed,
  })

  if (!allowed) {
    return (
      <Empty>
        <EmptyMedia>
          <ShieldOff className="size-8 text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle>{tr("profile:insufficientPermissions")}</EmptyTitle>
        <EmptyDescription>{tr("profile:requiresTheOrdersReadPermissionToViewOther")}</EmptyDescription>
      </Empty>
    )
  }

  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }

  if (!data || data.items.length === 0) {
    return (
      <Empty>
        <EmptyMedia>
          <PackageOpen className="size-8 text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle>{tr("profile:noProductsYet")}</EmptyTitle>
        <EmptyDescription>{tr("profile:issuedServicesWillAppearHereAfterPurchase")}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-2">
      {data.items.map((o) => (
        <div
          key={o.id}
          className="flex items-center justify-between rounded-lg border p-3 text-sm"
        >
          <div>
            <p className="font-medium">{tr("profile:service")}{o.service_id}</p>
            {can("orders.read") ? (
              <button
                type="button"
                onClick={() => setOpenId(o.id)}
                className="font-mono text-xs text-primary hover:underline cursor-pointer"
              >{tr("common:order")}{o.id}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">{tr("common:order")}{o.id}</p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="tabular-nums">{formatMoney(o.price)}</span>
            <Badge variant={STATUS_VARIANT[o.status] ?? "outline"}>{o.status}</Badge>
          </div>
        </div>
      ))}
      {detail && openId === detail.id && <OrderDetailDialog order={detail} onOpenChange={(v) => !v && setOpenId(null)} />}
    </div>
  )
}
