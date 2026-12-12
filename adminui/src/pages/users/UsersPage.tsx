import { formatLocal, translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useEffect, useRef, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { MoreHorizontal, Plus, Trash2 } from "lucide-react"

import { useNavigate, useParams } from "react-router-dom"
import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { useProfileDialog } from "@/hooks/use-profile-dialog"
import { useDataTableQuery } from "@/hooks/use-data-table"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { ChartCard } from "@/components/charts/ChartCard"
import { StatCard } from "@/components/charts/StatCard"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Input } from "@/components/shadsnui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/shadsnui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/shadsnui/alert-dialog"
import { toastError, toastSuccess } from "@/lib/toast"

interface User {
  id: number
  login: string
  email: string | null
  is_active: boolean
  is_verified: boolean
  role_id: number | null
  balance: string
  bonus_balance: string
  created_at: string
  last_login: string | null
}

interface Role {
  id: number
  key: string
  name: string
}

interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}

interface UserStats {
  total: number
  registered_1d: number
  registered_7d: number
  registered_30d: number
  registered_90d: number
}

interface RegDay {
  day: string
  count: number
}

const PERIODS = [
  { value: "7", get label() { return translate("common:7Days") }, statKey: "registered_7d" },
  { value: "30", get label() { return translate("common:30Days") }, statKey: "registered_30d" },
  { value: "90", get label() { return translate("common:90Days") }, statKey: "registered_90d" },
] as const

const USER_REG_SERIES = [{ key: "count", get label() { return translate("users:signUps") }, color: "#009080" }] as const

/** Карточка "регистрации": группа кнопок-периодов над графиком (через
 * общий ChartCard), под группой — сумма за выбранный период. */
function RegistrationsCard({ stats }: { stats: UserStats | undefined }) {
  const { t: tr } = useTranslation()
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["value"]>("30")
  const current = PERIODS.find((p) => p.value === period) ?? PERIODS[1]

  const { data: byDay } = useQuery({
    queryKey: ["admin-users-stats-by-day", period],
    queryFn: async () =>
      (
        await api.get<RegDay[]>("/v1/admin/users/stats/by-day", {
          params: { days: period },
        })
      ).data,
  })

  return (
    <ChartCard
      title={tr("users:signUpsByDay")}
      data={byDay ?? []}
      xKey="day"
      xTickFormatter={(d) => d.slice(5)}
      tooltipLabelFormatter={(d) => tr("users:date", { arg0: d })}
      series={USER_REG_SERIES as unknown as { key: string; label: string; color: string }[]}
      periods={PERIODS}
      period={period}
      onPeriodChange={(v) => setPeriod(v as typeof period)}
      totalLabel={tr("users:signUpsIn", { arg0: current.label })}
      totalValue={stats?.[current.statKey]}
      height={160}
    />
  )
}

function DeleteUserDialog({
  user,
  open,
  onOpenChange,
}: {
  user: User
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { t: tr } = useTranslation()
  const [confirmText, setConfirmText] = useState("")
  const qc = useQueryClient()

  const del = useMutation({
    mutationFn: async () => api.delete(`/v1/admin/users/${user.id}`),
    onSuccess: () => {
      toastSuccess(tr("common:userDeleted", { arg0: user.login }))
      onOpenChange(false)
      setConfirmText("")
      void qc.invalidateQueries({ queryKey: ["admin-users"] })
      void qc.invalidateQueries({ queryKey: ["admin-users-stats"] })
      void qc.invalidateQueries({ queryKey: ["admin-users-stats-by-day"] })
    },
    onError: (e: unknown) => {
      toastError(tr("common:failedToDeleteTheUser"), getErrorDetail(e))
    },
  })

  return (
    <AlertDialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) setConfirmText("") }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{tr("common:deleteTheUser")}</AlertDialogTitle>
          <AlertDialogDescription>{tr("common:thisCannotBeUndoneTheUserSServices")}{" "}
            <code className="rounded bg-muted px-1 py-0.5 select-all">{user.login}</code>{" "}{tr("common:toConfirm")}</AlertDialogDescription>
        </AlertDialogHeader>
        <Input
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder={tr("common:enterLogin")}
          autoFocus
        />
        <AlertDialogFooter>
          <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={confirmText !== user.login || del.isPending}
            onClick={() => del.mutate()}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >{tr("common:delete")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function UsersPage() {
  const { t: tr } = useTranslation()
  const { openUserProfile, openCreateUser, isOpen } = useProfileDialog()
  const { userId: routeUserId } = useParams<{ userId?: string }>()
  const navigate = useNavigate()
  const { can } = useAuth()
  const table = useDataTableQuery()
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null)
  const canDelete = can("admin.user.delete")
  const canCreate = can("admin.user.create")

  const wasOpenRef = useRef(false)
  const lastOpenedIdRef = useRef<number | null>(null)

  // Deep-linking: если роут /users/:userId — автоматически открываем карточку
  useEffect(() => {
    if (routeUserId) {
      const id = Number(routeUserId)
      if (!Number.isNaN(id) && id > 0 && lastOpenedIdRef.current !== id) {
        lastOpenedIdRef.current = id
        openUserProfile(id)
      }
    } else {
      lastOpenedIdRef.current = null
    }
  }, [routeUserId, openUserProfile])

  // Синхронизация URL при закрытии модального окна профиля
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false
      lastOpenedIdRef.current = null
      if (routeUserId) {
        navigate("/users", { replace: true })
      }
    }
  }, [isOpen, routeUserId, navigate])

  const { data: roles } = useQuery({
    queryKey: ["admin-roles-lookup"],
    queryFn: async () => (await api.get<Role[]>("/v1/admin/roles")).data,
    staleTime: 5 * 60_000,
  })
  const roleByI = (id: number | null) => roles?.find((r) => r.id === id)
  const isOwnerRow = (u: User) => roleByI(u.role_id)?.key === "owner"

  const { data: stats } = useQuery({
    queryKey: ["admin-users-stats"],
    queryFn: async () => (await api.get<UserStats>("/v1/admin/users/stats")).data,
  })

  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-users", table.limit, table.offset, table.sort, table.search],
    queryFn: async () =>
      (
        await api.get<Page<User>>("/v1/admin/users", {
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

  const columns: DataTableColumn<User>[] = [
    { key: "id", header: "ID", render: (u) => <span className="font-mono text-xs">{u.id}</span> },
    { key: "login", header: tr("common:login"), render: (u) => <span className="font-medium">{u.login}</span> },
    { key: "email", header: "Email", render: (u) => u.email ?? "—" },
    {
      header: tr("users:role"),
      render: (u) => {
        const r = roleByI(u.role_id)
        return r ? (
          <Badge variant={r.key === "owner" ? "default" : "outline"}>{r.name}</Badge>
        ) : (
          "—"
        )
      },
    },
    {
      header: tr("common:status"),
      render: (u) => (
        <Badge variant={u.is_active ? "outline" : "destructive"}>
          {u.is_active ? tr("common:active4") : tr("users:banned")}
        </Badge>
      ),
    },
    { key: "balance", header: tr("users:balance"), render: (u) => u.balance },
    {
      key: "created_at",
      header: tr("users:signUp"),
      render: (u) => formatLocal(new Date(u.created_at), "date"),
    },
    ...(canDelete
      ? [
          {
            header: "",
            render: (u: User) =>
              isOwnerRow(u) ? null : (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    }
                  />
                  <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDeleteTarget(u)}
                    >
                      <Trash2 className="size-4" /> {tr("common:delete")}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ),
          } satisfies DataTableColumn<User>,
        ]
      : []),
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">{tr("common:users")}</h1>
        {canCreate && (
          <Button size="sm" onClick={() => openCreateUser()}>
            <Plus className="size-4" /> {tr("common:create")}</Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(160px,220px)_1fr]">
        <div className="grid gap-3">
          <StatCard
            label={tr("users:totalUsers")}
            value={stats?.total}
            delta={stats?.registered_7d}
            deltaLabel={tr("users:perWeek")}
          />
          <StatCard label={tr("users:today")} value={stats?.registered_1d} />
        </div>
        <RegistrationsCard stats={stats} />
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        total={data?.total ?? 0}
        isLoading={isLoading}
        isError={isError}
        getRowId={(u) => u.id}
        onRowClick={(u) => { openUserProfile(u.id); navigate(`/users/${u.id}`) }}
        sort={table.sort}
        onToggleSort={table.toggleSort}
        searchValue={table.searchInput}
        onSearchChange={table.setSearchInput}
        searchPlaceholder={tr("users:searchByLoginEmail")}
        emptyMessage={tr("users:noUsersFound")}
        emptyHint={table.search ? tr("common:tryChangingTheQuery") : tr("users:registeredAccountsWillAppearHere")}
        limit={table.limit}
        offset={table.offset}
        hasMore={data?.has_more ?? false}
        onLimitChange={table.changeLimit}
        onOffsetChange={table.setOffset}
      />

      {deleteTarget && (
        <DeleteUserDialog
          user={deleteTarget}
          open={!!deleteTarget}
          onOpenChange={(v) => !v && setDeleteTarget(null)}
        />
      )}

    </div>
  )
}

