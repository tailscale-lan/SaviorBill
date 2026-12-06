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
      toastSuccess("Услуга выдана")
      onOpenChange(false)
      reset()
      void qc.invalidateQueries({ queryKey: ["admin-orders"] })
    },
    onError: (e: unknown) => toastError("Не удалось выдать услугу", getErrorDetail(e)),
  })

  const tabs = [{ id: "main", title: "Параметры", icon: Sparkles }]

  return (
    <>
      <TabbedDialog
        open={open}
        onOpenChange={(v) => {
          onOpenChange(v)
          if (!v) reset()
        }}
        title="Выдать услугу вручную"
        description="Создание заказа администратором напрямую для пользователя"
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button
              disabled={!accountId || !serviceId || grant.isPending}
              onClick={() => grant.mutate()}
            >
              Выдать услугу
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Пользователь</Label>
            <Button
              variant="outline"
              className="w-full justify-start text-sm"
              onClick={() => setUserPickerOpen(true)}
            >
              {accountLabel ? (
                <span className="font-medium text-foreground">{accountLabel}</span>
              ) : (
                <span className="text-muted-foreground">Выбрать пользователя…</span>
              )}
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label>Услуга / Товар</Label>
            <ServiceSelect
              value={serviceId}
              onChange={setServiceId}
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border/80 bg-card/60 p-3.5">
            <div>
              <Label className="text-sm font-medium">Списать с баланса</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Иначе услуга выдаётся бесплатно (бонусом)
              </p>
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
      header: "Пользователь",
      render: (o) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            openUserProfile(o.account_id)
          }}
          className="font-mono text-xs text-primary underline-offset-4 hover:underline cursor-pointer flex items-center gap-1 hover:text-primary/80"
          title={`Открыть профиль пользователя #${o.account_id}`}
        >
          #{o.account_id}
        </button>
      ),
    },
    { header: "Услуга", render: (o) => <span className="font-mono text-xs">#{o.service_id}</span> },
    {
      header: "Статус",
      render: (o) => <Badge variant={ORDER_STATUS_VARIANT[o.status] ?? "outline"}>{o.status}</Badge>,
    },
    { key: "price", header: "Цена", render: (o) => (o.price ? formatMoney(o.price) : "—") },
    {
      key: "created_at",
      header: "Создан",
      render: (o) => (o.created_at ? new Date(o.created_at).toLocaleString() : "—"),
    },
    {
      key: "expires_at",
      header: "Истекает",
      render: (o) => (o.expires_at ? new Date(o.expires_at).toLocaleDateString() : "бессрочно"),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">Заказы</h1>
        {canGrant && (
          <Button size="sm" onClick={() => setGranting(true)}>
            <Plus className="size-4" /> Выдать услугу
          </Button>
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
        searchPlaceholder="Поиск по ключу продукта…"
        emptyMessage="Заказов не найдено"
        emptyHint={table.search ? "Попробуйте изменить запрос." : "Здесь появятся выданные услуги."}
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
