import { formatLocal } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState, useEffect } from "react"
import { useSearchParams } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus, Sparkles } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { useProfileDialog } from "@/hooks/use-profile-dialog"
import { useInstanceCurrency } from "@/lib/currency"
import { useDataTableQuery } from "@/hooks/use-data-table"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { UserPickerDialog } from "@/components/users/UserPickerDialog"
import { TabbedDialog } from "@/components/common/TabbedDialog"
import { ServiceSelect } from "@/components/common/ServiceSelect"
import { ORDER_STATUS_VARIANT, OrderDetailDialog, type Order } from "@/components/orders/OrderDetailDialog"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Label } from "@/components/shadsnui/label"
import { Switch } from "@/components/shadsnui/switch"
import { toastError, toastSuccess } from "@/lib/toast"

interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}


function GrantServiceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t: tr } = useTranslation()
  const [activeTab, setActiveTab] = useState<string>("main")
  const [userPickerOpen, setUserPickerOpen] = useState(false)
  const [accountId, setAccountId] = useState<number | null>(null)
  const [accountLabel, setAccountLabel] = useState("")
  const [serviceId, setServiceId] = useState<string>("")
  const [charge, setCharge] = useState(false)
  const qc = useQueryClient()

  const reset = () => {
    setAccountId(null)
    setAccountLabel("")
    setServiceId("")
    setCharge(false)
    setActiveTab("main")
  }

  const grant = useMutation({
    mutationFn: async () =>
      api.post("/v1/admin/orders/grant", {
        account_id: accountId,
        service_id: Number(serviceId),
        charge,
      }),
    onSuccess: () => {
      toastSuccess(tr("orders:orderCreatedDeliveryQueued"))
      onOpenChange(false)
      reset()
      void qc.invalidateQueries({ queryKey: ["admin-orders"] })
      void qc.invalidateQueries({ queryKey: ["admin-operation-jobs"] })
    },
    onError: (e: unknown) => toastError(tr("orders:failedToIssueTheService"), getErrorDetail(e)),
  })

  const tabs = [{ id: "main", title: tr("common:parameters"), icon: Sparkles }]

  return (
    <>
      <TabbedDialog
        open={open}
        onOpenChange={(v) => {
          onOpenChange(v)
          if (!v) reset()
        }}
        title={tr("orders:issueServiceManually")}
        description={tr("orders:anAdministratorCreatesAnOrderDirectlyForThe")}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("common:cancel")}</Button>
            <Button
              disabled={!accountId || !serviceId || grant.isPending}
              onClick={() => grant.mutate()}
            >{tr("orders:issueService")}</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{tr("common:user")}</Label>
            <Button
              variant="outline"
              className="w-full justify-start text-sm"
              onClick={() => setUserPickerOpen(true)}
            >
              {accountLabel ? (
                <span className="font-medium text-foreground">{accountLabel}</span>
              ) : (
                <span className="text-muted-foreground">{tr("orders:selectAUser")}</span>
              )}
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label>{tr("orders:serviceProduct")}</Label>
            <ServiceSelect
              value={serviceId}
              onChange={setServiceId}
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border/80 bg-card/60 p-3.5">
            <div>
              <Label className="text-sm font-medium">{tr("orders:debitFromBalance")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("orders:otherwiseTheServiceIsIssuedForFreeAs")}</p>
            </div>
            <Switch checked={charge} onCheckedChange={setCharge} />
          </div>
        </div>
      </TabbedDialog>

      <UserPickerDialog
        open={userPickerOpen}
        onOpenChange={setUserPickerOpen}
        onSelect={(u) => {
          setAccountId(u.id)
          setAccountLabel(`${u.login} (#${u.id})`)
        }}
      />
    </>
  )
}

export function OrdersPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const { openUserProfile } = useProfileDialog()
  const { formatMoney } = useInstanceCurrency()
  const table = useDataTableQuery()
  const [searchParams] = useSearchParams()
  const orderIdParam = searchParams.get("id")
  const [detail, setDetail] = useState<Order | null>(null)
  const [granting, setGranting] = useState(false)
  const canGrant = can("orders.create")

  const { data: directOrder } = useQuery({
    queryKey: ["admin-order-direct", orderIdParam],
    queryFn: async () => (await api.get<Order>(`/v1/admin/orders/${orderIdParam}`)).data,
    enabled: Boolean(orderIdParam),
  })

  useEffect(() => {
    if (directOrder) {
      setDetail(directOrder)
    }
  }, [directOrder])

  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-orders", table.limit, table.offset, table.sort, table.search],
    queryFn: async () =>
      (
        await api.get<Page<Order>>("/v1/admin/orders", {
          params: {
            limit: table.limit,
            offset: table.offset,
            sort: table.sort ?? undefined,
            q: table.search || undefined,
          },
        })
      ).data,
    placeholderData: (prev) => prev,
  })

  const columns: DataTableColumn<Order>[] = [
    { key: "id", header: "ID", render: (o) => <span className="font-mono text-xs">{o.id}</span> },
    {
      header: tr("common:user"),
      render: (o) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            openUserProfile(o.account_id)
          }}
          className="font-mono text-xs text-primary underline-offset-4 hover:underline cursor-pointer flex items-center gap-1 hover:text-primary/80"
          title={tr("orders:openProfileOfUser", { arg0: o.account_id })}
        >
          #{o.account_id}
        </button>
      ),
    },
    { header: tr("common:service"), render: (o) => <span className="font-mono text-xs">#{o.service_id}</span> },
    {
      header: tr("orders:note"),
      render: (o) =>
        o.note || o.admin_note ? (
          <div className="max-w-56 text-xs">
            {o.note && <p className="truncate">{o.note}</p>}
            {o.admin_note && (
              <p className="truncate text-muted-foreground">{tr("orders:internalNoteShort", { arg0: o.admin_note })}</p>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      header: tr("common:status"),
      render: (o) => <Badge variant={ORDER_STATUS_VARIANT[o.status] ?? "outline"}>{o.status}</Badge>,
    },
    { key: "price", header: tr("common:price"), render: (o) => (o.price ? formatMoney(o.price) : "—") },
    {
      key: "created_at",
      header: tr("common:created"),
      render: (o) => (o.created_at ? formatLocal(new Date(o.created_at), "dateTime") : "—"),
    },
    {
      key: "expires_at",
      header: tr("orders:expires"),
      render: (o) => (o.expires_at ? formatLocal(new Date(o.expires_at), "date") : tr("common:noExpiry")),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">{tr("common:orders")}</h1>
        {canGrant && (
          <Button size="sm" onClick={() => setGranting(true)}>
            <Plus className="size-4" /> {tr("orders:issueService")}</Button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        total={data?.total ?? 0}
        isLoading={isLoading}
        isError={isError}
        getRowId={(o) => o.id}
        onRowClick={(o) => setDetail(o)}
        sort={table.sort}
        onToggleSort={table.toggleSort}
        searchValue={table.searchInput}
        onSearchChange={table.setSearchInput}
        searchPlaceholder={tr("orders:searchByProductKey")}
        emptyMessage={tr("orders:noOrdersFound")}
        emptyHint={table.search ? tr("common:tryChangingTheQuery") : tr("orders:issuedServicesWillAppearHere")}
        limit={table.limit}
        offset={table.offset}
        hasMore={data?.has_more ?? false}
        onLimitChange={table.changeLimit}
        onOffsetChange={table.setOffset}
      />

      {detail && <OrderDetailDialog order={detail} onOpenChange={(v) => !v && setDetail(null)} />}
      <GrantServiceDialog open={granting} onOpenChange={setGranting} />
    </div>
  )
}
