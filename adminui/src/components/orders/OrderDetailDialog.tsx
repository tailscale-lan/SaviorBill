import { useState } from "react"
import { FileText, PackageCheck, Puzzle, UserRound } from "lucide-react"

import { useProfileDialog } from "@/hooks/use-profile-dialog"
import { useInstanceCurrency } from "@/lib/currency"
import { TabbedDialog } from "@/components/common/TabbedDialog"
import { DataPropertySheet } from "@/components/common/DataPropertySheet"
import { Badge } from "@/components/shadsnui/badge"
import { PluginOrderTabPanel, usePluginOrderTabs } from "@/components/orders/PluginOrderTabs"

interface OrderConfigItem {
  tier?: { title?: string; duration_days?: number }
  group?: { title?: string }
  components?: Record<string, { value?: unknown; unit?: string; label?: string }>
  form?: Record<string, unknown>
}

export interface Order {
  id: number
  service_id: number
  account_id: number
  payment_id: number | null
  status: string
  price: string
  discount: string
  product_key: string | null
  expires_at: string | null
  created_at: string
  delivered_at: string | null
  error: string | null
  order_config?: Record<string, unknown>
  public_data: Record<string, unknown>
  private_data: Record<string, unknown>
}

export const ORDER_STATUS_VARIANT: Record<string, "default" | "outline" | "destructive" | "secondary"> = {
  pending: "secondary",
  active: "default",
  frozen: "outline",
  stopped: "destructive",
  expired: "outline",
  failed: "destructive",
  cancelled: "destructive",
}

export function OrderDetailDialog({ order, onOpenChange }: { order: Order; onOpenChange: (v: boolean) => void }) {
  const [activeTab, setActiveTab] = useState<string>("info")
  const { openUserProfile } = useProfileDialog()
  const { formatMoney } = useInstanceCurrency()
  const pluginTabs = usePluginOrderTabs(order)
  const activePluginTab = pluginTabs.find((t) => t.id === activeTab)

  const tabs = [
    { id: "info", title: "Детали заказа", icon: FileText },
    {
      id: "delivery",
      title: "Данные выдачи",
      icon: PackageCheck,
      badge: Object.keys(order.public_data || {}).length > 0 ? "данные" : undefined,
    },
    ...pluginTabs.map((t) => ({ id: t.id, title: t.title, icon: Puzzle })),
  ]

  return (
    <TabbedDialog
      open
      onOpenChange={onOpenChange}
      title={`Заказ #${order.id}`}
      description={`Услуга #${order.service_id} · ${order.created_at ? new Date(order.created_at).toLocaleString() : "—"}`}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      maxWidth="w-full max-w-3xl sm:max-w-3xl"
      height="h-[640px] max-h-[90vh]"
    >
      {activeTab === "info" && (
        <div className="space-y-6 text-sm">
          <div className="grid grid-cols-2 gap-4 rounded-xl border border-border/80 bg-card/60 p-4">
            <div>
              <p className="text-xs text-muted-foreground">Пользователь</p>
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false)
                  openUserProfile(order.account_id)
                }}
                className="font-mono text-sm font-medium text-primary hover:underline cursor-pointer flex items-center gap-1.5 mt-0.5"
                title="Открыть профиль пользователя"
              >
                <UserRound className="size-3.5" />
                <span>#{order.account_id}</span>
              </button>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Услуга</p>
              <p className="font-mono text-sm font-medium mt-0.5">#{order.service_id}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Цена</p>
              <p className="text-sm font-semibold mt-0.5">
                {formatMoney(order.price)} {Number(order.discount) > 0 && <span className="text-xs text-muted-foreground font-normal">(скидка {formatMoney(order.discount)})</span>}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Статус</p>
              <div className="mt-0.5">
                <Badge variant={ORDER_STATUS_VARIANT[order.status] ?? "outline"}>{order.status}</Badge>
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Дата создания</p>
              <p className="text-xs mt-0.5">{new Date(order.created_at).toLocaleString()}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Срок действия</p>
              <p className="text-xs mt-0.5">
                {order.expires_at ? new Date(order.expires_at).toLocaleString() : "бессрочно"}
              </p>
            </div>
          </div>

          {order.order_config && Object.keys(order.order_config).length > 0 && (() => {
            const cfg = order.order_config as OrderConfigItem
            return (
              <div className="rounded-xl border border-border/80 bg-card/60 p-4 space-y-3">
                <span className="text-xs text-muted-foreground font-medium block">
                  Конфигурация услуги (Service Engine 2.0)
                </span>
                <div className="space-y-2">
                  {cfg.tier && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Тариф:</span>
                      <Badge variant="outline" className="font-mono text-xs">
                        {cfg.group?.title || ""} {cfg.tier.title || ""}
                      </Badge>
                      {cfg.tier.duration_days && (
                        <span className="text-[11px] text-muted-foreground font-mono">
                          ({cfg.tier.duration_days} дн.)
                        </span>
                      )}
                    </div>
                  )}

                  {cfg.components && (
                    <div className="space-y-1 text-xs">
                      <span className="text-muted-foreground block">Ресурсы:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(cfg.components).map(([code, comp]) => (
                          <Badge key={code} variant="secondary" className="text-xs font-mono">
                            {code}: {String(comp.value)} {comp.unit || ""} {comp.label ? `(${comp.label})` : ""}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {cfg.form && (
                    <div className="space-y-1 text-xs">
                      <span className="text-muted-foreground block">Данные клиента:</span>
                      <div className="rounded-lg bg-muted/40 p-2.5 font-mono text-xs space-y-1">
                        {Object.entries(cfg.form).map(([k, v]) => (
                          <div key={k} className="flex justify-between">
                            <span className="text-muted-foreground">{k}:</span>
                            <span className="font-semibold select-all">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )
          })()}

          {order.product_key && (
            <div className="rounded-xl border border-border/80 bg-card/60 p-4 space-y-1.5">
              <span className="text-xs text-muted-foreground font-medium">Выданный лицензионный ключ</span>
              <div className="flex items-center justify-between rounded-lg bg-muted/50 p-2 font-mono text-xs">
                <span className="select-all font-semibold">{order.product_key}</span>
              </div>
            </div>
          )}

          {order.error && (
            <div className="rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-xs text-destructive">
              <span className="font-semibold">Ошибка выдачи:</span> {order.error}
            </div>
          )}
        </div>
      )}

      {activeTab === "delivery" && (
        <div className="space-y-4">
          <DataPropertySheet
            title="Публичные данные выдачи (public_data)"
            data={order.public_data}
            emptyText="Скрипт не передал публичных данных"
          />

          <DataPropertySheet
            title="Приватные данные выдачи (private_data, только админы)"
            data={order.private_data}
            emptyText="Приватных данных нет"
          />
        </div>
      )}

      {activePluginTab && <PluginOrderTabPanel key={activePluginTab.id} tab={activePluginTab} />}
    </TabbedDialog>
  )
}
