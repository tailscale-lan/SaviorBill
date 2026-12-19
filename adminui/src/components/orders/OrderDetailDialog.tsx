import { formatLocal } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FileText, PackageCheck, Pause, Play, Puzzle, RefreshCw, Snowflake, UserRound } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { useProfileDialog } from "@/hooks/use-profile-dialog"
import { useInstanceCurrency } from "@/lib/currency"
import {
  isOperationActive,
  operationStatusLabel,
  OPERATION_STATUS_VARIANT,
  useAsyncOperation,
  type AsyncOperationJob,
} from "@/hooks/use-async-operation"
import { TabbedDialog } from "@/components/common/TabbedDialog"
import { DataPropertySheet } from "@/components/common/DataPropertySheet"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Textarea } from "@/components/shadsnui/textarea"
import { toastError, toastSuccess } from "@/lib/toast"
import { PluginOrderTabPanel, usePluginOrderTabs } from "@/components/orders/PluginOrderTabs"

interface OrderConfigItem {
  tier?: { title?: string; duration_seconds?: number }
  group?: { title?: string }
  components?: Record<string, { value?: unknown; unit?: string; label?: string }>
  form?: Record<string, unknown>
}

export interface Order {
  id: number
  service_id: number
  account_id: number
  payment_id: number | null
  operation_id?: number | null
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
  note?: string | null
  admin_note?: string | null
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


export function OrderDetailDialog({
  order: initialOrder,
  onOpenChange,
}: {
  order: Order
  onOpenChange: (v: boolean) => void
}) {
  const [activeTab, setActiveTab] = useState<string>("info")
  const { t: tr } = useTranslation()
  const [opId, setOpId] = useState<number | null>(null)
  const { openUserProfile } = useProfileDialog()
  const { formatMoney } = useInstanceCurrency()
  const { can } = useAuth()
  const qc = useQueryClient()

  const { data: liveOrder } = useQuery<Order>({
    queryKey: ["admin-order", initialOrder.id],
    queryFn: async () =>
      (await api.get<Order>(`/v1/admin/orders/${initialOrder.id}`)).data,
    initialData: initialOrder,
    refetchInterval: (q) => {
      const status = (q.state.data ?? initialOrder).status
      return status === "pending" || status === "provisioning" ? 1500 : false
    },
  })
  const order = liveOrder ?? initialOrder
  const op = useAsyncOperation(opId, [
    ["admin-orders"],
    ["admin-order", initialOrder.id],
    ["admin-order-direct", String(initialOrder.id)],
    ["admin-operation-jobs"],
  ])
  const opRunning = opId != null && (op.data ? isOperationActive(op.data.status) : true)

  const invalidateOrder = () => {
    void qc.invalidateQueries({ queryKey: ["admin-orders"] })
    void qc.invalidateQueries({ queryKey: ["admin-order", initialOrder.id] })
    void qc.invalidateQueries({ queryKey: ["admin-order-direct", String(initialOrder.id)] })
  }

  const action = useMutation({
    mutationFn: async (name: "stop" | "start" | "freeze" | "unfreeze") =>
      (
        await api.post<AsyncOperationJob>(`/v1/admin/orders/${initialOrder.id}/action`, {
          action: name,
        })
      ).data,
    onSuccess: (result) => {
      setOpId(result.id)
      toastSuccess(tr("orders:actionQueued"))
      invalidateOrder()
    },
    onError: (e: unknown) => toastError(tr("orders:actionFailed"), getErrorDetail(e)),
  })

  const retry = useMutation({
    mutationFn: async () =>
      (await api.post<AsyncOperationJob>(`/v1/admin/orders/${initialOrder.id}/retry`)).data,
    onSuccess: (result) => {
      setOpId(result.id)
      toastSuccess(tr("orders:retryQueued"))
      invalidateOrder()
    },
    onError: (e: unknown) => toastError(tr("orders:retryFailed"), getErrorDetail(e)),
  })

  const adminNote = useMutation({
    mutationFn: async (value: string) =>
      (await api.patch<Order>(`/v1/admin/orders/${initialOrder.id}/admin-note`, { admin_note: value })).data,
    onSuccess: (updated) => {
      qc.setQueryData(["admin-order", initialOrder.id], updated)
      toastSuccess(tr("orders:adminNoteSaved"))
      invalidateOrder()
    },
    onError: (e: unknown) => toastError(tr("orders:adminNoteSaveFailed"), getErrorDetail(e)),
  })

  const canAct = can("orders.action")
  const pluginTabs = usePluginOrderTabs(order)
  const activePluginTab = pluginTabs.find((t) => t.id === activeTab)

  const tabs = [
    { id: "info", title: tr("orders:orderDetails"), icon: FileText },
    {
      id: "delivery",
      title: tr("orders:deliveryData"),
      icon: PackageCheck,
      badge: Object.keys(order.public_data || {}).length > 0 ? tr("orders:data") : undefined,
    },
    ...pluginTabs.map((t) => ({ id: t.id, title: t.title, icon: Puzzle })),
  ]

  return (
    <TabbedDialog
      open
      onOpenChange={onOpenChange}
      title={tr("orders:order", { arg0: order.id })}
      description={tr("orders:service", { arg0: order.service_id, arg1: order.created_at ? formatLocal(new Date(order.created_at), "dateTime") : "—" })}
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
              <p className="text-xs text-muted-foreground">{tr("common:user")}</p>
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false)
                  openUserProfile(order.account_id)
                }}
                className="font-mono text-sm font-medium text-primary hover:underline cursor-pointer flex items-center gap-1.5 mt-0.5"
                title={tr("orders:openUserProfile")}
              >
                <UserRound className="size-3.5" />
                <span>#{order.account_id}</span>
              </button>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr("common:service")}</p>
              <p className="font-mono text-sm font-medium mt-0.5">#{order.service_id}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr("common:price")}</p>
              <p className="text-sm font-semibold mt-0.5">
                {formatMoney(order.price)} {Number(order.discount) > 0 && <span className="text-xs text-muted-foreground font-normal">{tr("orders:discount")} {formatMoney(order.discount)})</span>}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr("common:status")}</p>
              <div className="mt-0.5">
                <Badge variant={ORDER_STATUS_VARIANT[order.status] ?? "outline"}>{order.status}</Badge>
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr("orders:createdAt")}</p>
              <p className="text-xs mt-0.5">{formatLocal(new Date(order.created_at), "dateTime")}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{tr("common:validity")}</p>
              <p className="text-xs mt-0.5">
                {order.expires_at ? formatLocal(new Date(order.expires_at), "dateTime") : tr("common:noExpiry")}
              </p>
            </div>
          </div>

          <OrderNotes
            key={order.admin_note ?? ""}
            order={order}
            canEdit={can("orders.note")}
            saving={adminNote.isPending}
            onSave={(value) => adminNote.mutate(value)}
          />

          {order.order_config && Object.keys(order.order_config).length > 0 && (() => {
            const cfg = order.order_config as OrderConfigItem
            return (
              <div className="rounded-xl border border-border/80 bg-card/60 p-4 space-y-3">
                <span className="text-xs text-muted-foreground font-medium block">{tr("orders:serviceConfigurationServiceEngine20")}</span>
                <div className="space-y-2">
                  {cfg.tier && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">{tr("orders:plan")}</span>
                      <Badge variant="outline" className="font-mono text-xs">
                        {cfg.group?.title || ""} {cfg.tier.title || ""}
                      </Badge>
                      {cfg.tier.duration_seconds ? (
                        <span className="text-[11px] text-muted-foreground font-mono">
                          ({Math.round(cfg.tier.duration_seconds / 86400)} {tr("common:d")})
                        </span>
                      ) : null}
                    </div>
                  )}

                  {cfg.components && (
                    <div className="space-y-1 text-xs">
                      <span className="text-muted-foreground block">{tr("orders:resources")}</span>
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
                      <span className="text-muted-foreground block">{tr("orders:clientData")}</span>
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
              <span className="text-xs text-muted-foreground font-medium">{tr("orders:issuedLicenseKey")}</span>
              <div className="flex items-center justify-between rounded-lg bg-muted/50 p-2 font-mono text-xs">
                <span className="select-all font-semibold">{order.product_key}</span>
              </div>
            </div>
          )}

          {order.error && (
            <div className="rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-xs text-destructive">
              <span className="font-semibold">{tr("orders:deliveryError")}</span> {order.error}
            </div>
          )}

          {opId != null && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-card/60 p-3 text-xs">
              <span className="text-muted-foreground">{tr("operations:operationNumber", { arg0: opId })}:</span>
              <Badge variant={OPERATION_STATUS_VARIANT[op.data?.status ?? "pending"] ?? "outline"}>
                {operationStatusLabel(op.data?.status ?? "pending")}
              </Badge>
              {op.data?.error_message && (
                <span className="text-destructive">{op.data.error_message}</span>
              )}
            </div>
          )}

          {canAct && ["failed", "provisioning", "active", "stopped", "frozen"].includes(order.status) && (
            <div className="rounded-xl border border-border/80 bg-card/60 p-4 space-y-3">
              <span className="text-xs text-muted-foreground font-medium block">{tr("common:actions")}</span>
              <div className="flex flex-wrap gap-2">
                {order.status === "failed" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => retry.mutate()}
                    disabled={retry.isPending || opRunning}
                  >
                    <RefreshCw className={retry.isPending ? "size-3.5 animate-spin" : "size-3.5"} />
                    {tr("orders:retryDelivery")}
                  </Button>
                )}
                {order.status === "provisioning" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => retry.mutate()}
                    disabled={retry.isPending || opRunning}
                  >
                    <RefreshCw className={retry.isPending ? "size-3.5 animate-spin" : "size-3.5"} />
                    {tr("orders:checkProvisioning")}
                  </Button>
                )}
                {order.status === "active" && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => action.mutate("stop")} disabled={action.isPending || opRunning}>
                      <Pause className="size-3.5" /> {tr("lua:actionStop")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => action.mutate("freeze")} disabled={action.isPending || opRunning}>
                      <Snowflake className="size-3.5" /> {tr("lua:actionFreeze")}
                    </Button>
                  </>
                )}
                {order.status === "stopped" && (
                  <Button size="sm" variant="outline" onClick={() => action.mutate("start")} disabled={action.isPending || opRunning}>
                    <Play className="size-3.5" /> {tr("lua:actionStart")}
                  </Button>
                )}
                {order.status === "frozen" && (
                  <Button size="sm" variant="outline" onClick={() => action.mutate("unfreeze")} disabled={action.isPending || opRunning}>
                    <Play className="size-3.5" /> {tr("lua:actionUnfreeze")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === "delivery" && (
        <div className="space-y-4">
          <DataPropertySheet
            title={tr("orders:publicDeliveryDataPublicData")}
            data={order.public_data}
            emptyText={tr("orders:theScriptReturnedNoPublicData")}
          />

          <DataPropertySheet
            title={tr("orders:privateDeliveryDataPrivateDataAdminsOnly")}
            data={order.private_data}
            emptyText={tr("orders:noPrivateData")}
          />
        </div>
      )}

      {activePluginTab && <PluginOrderTabPanel key={activePluginTab.id} tab={activePluginTab} />}
    </TabbedDialog>
  )
}

/** 用户备注只读；内部备注只在后台显示，有 orders.note 权限才能改。 */
function OrderNotes({
  order,
  canEdit,
  saving,
  onSave,
}: {
  order: Order
  canEdit: boolean
  saving: boolean
  onSave: (value: string) => void
}) {
  const { t: tr } = useTranslation()
  const [draft, setDraft] = useState(order.admin_note ?? "")
  const dirty = draft.trim() !== (order.admin_note ?? "")

  return (
    <div className="space-y-3 rounded-xl border border-border/80 bg-card/60 p-4">
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-muted-foreground">{tr("orders:userNote")}</span>
        {order.note ? (
          <p className="rounded-lg bg-muted/50 px-2.5 py-2 text-sm">{order.note}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{tr("orders:userNoteEmpty")}</p>
        )}
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">{tr("orders:adminNote")}</span>
          <span className="text-[11px] text-muted-foreground">{tr("orders:adminNoteHint")}</span>
        </div>
        {canEdit ? (
          <>
            <Textarea
              value={draft}
              maxLength={500}
              rows={2}
              placeholder={tr("orders:adminNotePlaceholder")}
              onChange={(e) => setDraft(e.target.value)}
              className="resize-y text-sm"
            />
            <div className="flex justify-end">
              <Button size="sm" onClick={() => onSave(draft)} disabled={!dirty || saving}>
                {tr("orders:saveAdminNote")}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm">{order.admin_note || "—"}</p>
        )}
      </div>
    </div>
  )
}
