import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Ban,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  RefreshCw,
  Undo2,
  Wallet,
  type LucideIcon,
} from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail, getErrorStatus } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { useOperationsSocketConnected } from "@/hooks/use-admin-operations-feed"
import {
  isOperationActive,
  operationStatusLabel,
  OPERATION_STATUS_VARIANT,
  useAsyncOperation,
  type AsyncOperationJob,
} from "@/hooks/use-async-operation"
import { useProfileDialog } from "@/hooks/use-profile-dialog"
import { useDataTableQuery } from "@/hooks/use-data-table"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { DataPropertySheet } from "@/components/common/DataPropertySheet"
import { Badge } from "@/components/shadsnui/badge"
import { Button, buttonVariants } from "@/components/shadsnui/button"
import { Checkbox } from "@/components/shadsnui/checkbox"
import { TabbedDialog } from "@/components/common/TabbedDialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/shadsnui/dropdown-menu"
import { Input } from "@/components/shadsnui/input"
import { Textarea } from "@/components/shadsnui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/shadsnui/tooltip"
import { toastError, toastSuccess } from "@/lib/toast"

interface AdminTask {
  id: number
  created_at: string
  updated_at: string
  task_type: string
  status: string
  severity: string
  ref_type: string | null
  ref_id: number | null
  payload: Record<string, unknown>
  required_perm: string | null
  last_error: string | null
  notes: string | null
  handled_at: string | null
  handled_by: number | null
  handled_by_login: string | null
  handled_action: string | null
  account_id: number | null
  account_login: string | null
  service_id: number | null
  service_name: string | null
  order_id: number | null
  payment_id: number | null
  payment_status: string | null
  payment_amount: string | null
  payment_currency: string | null
  payment_provider: string | null
  payment_target: string | null
  payment_created_at: string | null
  payment_paid_at: string | null
  payment_base_amount: string | null
  payment_base_currency: string | null
  payment_external_id: string | null
  payment_provider_refund_available: boolean
  payment_balance_refund_available: boolean
  payment_check_available: boolean
  order_status: string | null
  order_price: string | null
}

interface OperationsPageData {
  items: AdminTask[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}

interface OperationsSummary {
  visible: number
  open: number
  in_progress: number
  critical: number
}

interface PaymentActionVars {
  paymentId: number
}

interface ResolveActionVars {
  task: AdminTask
  resolution?: string
  notes?: string
}

const TYPE_LABEL: Record<string, string> = {
  get payment_review() { return translate("operations:typePaymentReview") },
  get payment_refund_required() { return translate("operations:typePaymentRefundRequired") },
  get payment_fulfillment_error() { return translate("operations:typePaymentFulfillmentError") },
  get payment_refunding() { return translate("operations:typePaymentRefunding") },
  get delivery_review() { return translate("operations:typeDeliveryReview") },
  get delivery_refund_required() { return translate("operations:typeDeliveryRefundRequired") },
  get plugin_migration_failed() { return translate("operations:typePluginMigrationFailed") },
}

const REASON_LABEL: Record<string, string> = {
  get recheck_exhausted() { return translate("operations:reasonRecheckExhausted") },
  get check_unsupported() { return translate("operations:reasonCheckUnsupported") },
  get check_error() { return translate("operations:reasonCheckError") },
  get service_not_found() { return translate("operations:reasonServiceNotFound") },
  get catalog_service_not_found() { return translate("operations:reasonCatalogServiceNotFound") },
  get renew_service_not_found() { return translate("operations:reasonRenewServiceNotFound") },
  get renew_catalog_service_not_found() { return translate("operations:reasonRenewCatalogServiceNotFound") },
  get upgrade_service_not_found() { return translate("operations:reasonUpgradeServiceNotFound") },
  get upgrade_catalog_service_not_found() { return translate("operations:reasonUpgradeCatalogServiceNotFound") },
  get user_svc_id_missing() { return translate("operations:reasonUserSvcIdMissing") },
  get currency_mismatch() { return translate("operations:reasonCurrencyMismatch") },
  get invalid_paid_amount() { return translate("operations:reasonInvalidPaidAmount") },
  get underpayment() { return translate("operations:reasonUnderpayment") },
  get key_shortage() { return translate("operations:reasonKeyShortage") },
  get fulfillment_error() { return translate("operations:reasonFulfillmentError") },
  get refund_unconfirmed() { return translate("operations:reasonRefundUnconfirmed") },
  get promo_already_used() { return translate("operations:reasonPromoAlreadyUsed") },
  get promo_per_user_exhausted() { return translate("operations:reasonPromoPerUserExhausted") },
  get promo_exhausted() { return translate("operations:reasonPromoExhausted") },
  get delivery_retry_exhausted() { return translate("operations:reasonDeliveryRetryExhausted") },
}

const PAY_TARGET_LABEL: Record<string, string> = {
  get balance() { return translate("common:balanceTopUp") },
  get service() { return translate("operations:targetService") },
  get renew() { return translate("catalog:serviceRenewal") },
  get upgrade() { return translate("operations:targetUpgrade") },
}

const REASON_HELP: Record<string, string> = {
  get recheck_exhausted() { return translate("operations:helpRecheckExhausted") },
  get check_unsupported() { return translate("operations:helpCheckUnsupported") },
  get check_error() { return translate("operations:helpCheckError") },
  get service_not_found() { return translate("operations:helpServiceNotFound") },
  get renew_service_not_found() { return translate("operations:helpRenewServiceNotFound") },
  get renew_catalog_service_not_found() { return translate("operations:helpRenewCatalogServiceNotFound") },
  get upgrade_service_not_found() { return translate("operations:helpUpgradeServiceNotFound") },
  get upgrade_catalog_service_not_found() { return translate("operations:helpUpgradeCatalogServiceNotFound") },
  get user_svc_id_missing() { return translate("operations:helpUserSvcIdMissing") },
  get currency_mismatch() { return translate("operations:helpCurrencyMismatch") },
  get invalid_paid_amount() { return translate("operations:helpInvalidPaidAmount") },
  get underpayment() { return translate("operations:helpUnderpayment") },
  get key_shortage() { return translate("operations:helpKeyShortage") },
  get fulfillment_error() { return translate("operations:helpFulfillmentError") },
  get refund_unconfirmed() { return translate("operations:helpRefundUnconfirmed") },
  get promo_already_used() { return translate("operations:helpPromoAlreadyUsed") },
  get promo_per_user_exhausted() { return translate("operations:helpPromoPerUserExhausted") },
  get promo_exhausted() { return translate("operations:helpPromoExhausted") },
}

const SEVERITY_VARIANT: Record<string, "default" | "destructive" | "secondary" | "outline"> = {
  critical: "destructive",
  error: "destructive",
  warning: "secondary",
  info: "outline",
}

const STATUS_VARIANT: Record<string, "default" | "destructive" | "secondary" | "outline"> = {
  open: "secondary",
  in_progress: "default",
  review: "destructive",
  refunding: "secondary",
  failed: "destructive",
  paid: "default",
}

const STATUS_LABEL: Record<string, string> = {
  get open() { return translate("operations:statusOpen") },
  get in_progress() { return translate("operations:statusInProgress") },
  get resolved() { return translate("operations:statusResolved") },
  get ignored() { return translate("operations:statusIgnored") },
}

const HANDLED_ACTION_LABEL: Record<string, string> = {
  get recheck() { return translate("operations:handledRecheck") },
  get refund() { return translate("operations:handledRefund") },
  get refund_to_balance() { return translate("operations:handledRefundToBalance") },
}

function handledActionLabel(task: AdminTask): string {
  if (!task.handled_action) return translate("common:action")
  return HANDLED_ACTION_LABEL[task.handled_action] ?? task.handled_action
}

function handledActor(task: AdminTask): string {
  if (task.handled_by_login) return task.handled_by_login
  return task.handled_by ? `#${task.handled_by}` : "—"
}

function isActiveTask(task: AdminTask): boolean {
  return task.status === "open" || task.status === "in_progress"
}

function fmtDate(value: string): string {
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString("ru-RU")
}

function reasonOf(task: AdminTask): string {
  const reason = task.payload?.reason
  if (typeof reason === "string" && reason) return reason
  if (task.last_error) return task.last_error
  return "—"
}

function reasonLabel(task: AdminTask): string {
  const reason = reasonOf(task)
  return REASON_LABEL[reason] ?? reason
}

function reasonHelp(task: AdminTask): string | undefined {
  return REASON_HELP[reasonOf(task)]
}

function ReasonInfo({ task }: { task: AdminTask }) {
  return (
    <div className="flex max-w-64 items-center gap-1.5 text-xs">
      <span className="leading-tight">{reasonLabel(task)}</span>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={translate("operations:reasonExplanation")}
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
            >
              <HelpCircle className="size-3.5" />
            </button>
          }
        />
        <TooltipContent className="max-w-sm">
          <div className="space-y-1">
            <p className="font-medium">{reasonLabel(task)}</p>
            <p className="text-xs opacity-80">
              {reasonHelp(task) ??
                translate("operations:reasonUnknown")}
            </p>
            <p className="font-mono text-[10px] opacity-60">{reasonOf(task)}</p>
          </div>
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

function HandledBadge({ task }: { task: AdminTask }) {
  if (!task.handled_at) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            variant="outline"
            className="cursor-help border-emerald-500/40 bg-emerald-500/10 text-[10px] text-emerald-400"
          >
            <CheckCircle2 className="size-3" />
            {translate("operations:handledLower")}
          </Badge>
        }
      />
      <TooltipContent className="max-w-xs">
        <div className="space-y-1">
          <p className="font-medium">{handledActionLabel(task)}</p>
          <p className="text-xs opacity-80">{fmtDate(task.handled_at)}</p>
          <p className="text-xs opacity-80">{handledActor(task)}</p>
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

function ActionIconButton({
  label,
  icon: Icon,
  onClick,
  disabled,
  variant = "ghost",
  size = "icon-sm",
  spinning,
}: {
  label: string
  icon: LucideIcon
  onClick: () => void
  disabled?: boolean
  variant?: "ghost" | "outline" | "default" | "destructive"
  size?: "icon-xs" | "icon-sm" | "icon"
  spinning?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={variant}
            size={size}
            onClick={onClick}
            disabled={disabled}
            aria-label={label}
          >
            <Icon className={spinning ? "animate-spin" : undefined} />
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function ActionTextButton({
  label,
  icon: Icon,
  onClick,
  disabled,
  variant = "outline",
}: {
  label: string
  icon: LucideIcon
  onClick: () => void
  disabled?: boolean
  variant?: "outline" | "default" | "destructive" | "ghost"
}) {
  return (
    <Button variant={variant} size="sm" onClick={onClick} disabled={disabled}>
      <Icon className="size-3.5" />
      {label}
    </Button>
  )
}

function RefundMenuButton({
  canProvider,
  canBalance,
  disabled,
  size = "icon-sm",
  onProvider,
  onBalance,
}: {
  canProvider: boolean
  canBalance: boolean
  disabled?: boolean
  size?: "icon-xs" | "icon-sm" | "icon"
  onProvider: () => void
  onBalance: () => void
}) {
  if (!canProvider && !canBalance) return null
  if (!canProvider || !canBalance) {
    return (
      <ActionIconButton
        label={canProvider ? translate("operations:refundViaProvider") : translate("operations:refundToBalance")}
        icon={canProvider ? Undo2 : Wallet}
        size={size}
        disabled={disabled}
        onClick={canProvider ? onProvider : onBalance}
      />
    )
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size={size}
                  disabled={disabled}
                  aria-label={translate("operations:refundMoney")}
                >
                  <Undo2 />
                </Button>
              }
            />
          }
        />
        <TooltipContent>{translate("operations:refundMoneyHint")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        className="min-w-44"
        onClick={(e) => e.stopPropagation()}
      >
        <DropdownMenuItem className="whitespace-nowrap" onClick={onProvider}>
          <Undo2 />
          {translate("operations:viaProvider")}
        </DropdownMenuItem>
        <DropdownMenuItem className="whitespace-nowrap" onClick={onBalance}>
          <Wallet />
          {translate("operations:toBalance")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function money(task: AdminTask): string {
  if (task.payment_amount) {
    return `${task.payment_amount} ${task.payment_currency ?? ""}`.trim()
  }
  if (task.order_price) return task.order_price
  return "—"
}

export function OperationsPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const { openUserProfile } = useProfileDialog()
  const qc = useQueryClient()
  const table = useDataTableQuery()
  const wsConnected = useOperationsSocketConnected()
  const [selected, setSelected] = useState<AdminTask | null>(null)
  const [notes, setNotes] = useState("")
  const [resolution, setResolution] = useState("resolved")
  const [tab, setTab] = useState("general")
  const [showClosed, setShowClosed] = useState(false)
  const [activeOpId, setActiveOpId] = useState<number | null>(null)
  const activeOp = useAsyncOperation(activeOpId, [
    ["admin-operations"],
    ["admin-operations-summary"],
    ["admin-payments"],
    ["admin-operation-jobs"],
  ])
  const canResolve = can("operations.resolve")
  const canRecheck = can("purchases.recheck")
  const canRefund = can("purchases.refund")

  const { data, isLoading, isError } = useQuery<OperationsPageData>({
    queryKey: [
      "admin-operations",
      table.limit,
      table.offset,
      table.sort,
      table.search,
      showClosed,
    ],
    queryFn: async () =>
      (
        await api.get("/v1/admin/operations", {
          params: {
            limit: table.limit,
            offset: table.offset,
            sort: table.sort ?? undefined,
            q: table.search || undefined,
            status: showClosed
              ? "open,in_progress,resolved,ignored"
              : undefined,
          },
        })
      ).data,
    refetchInterval: wsConnected ? 60_000 : 15_000,
    placeholderData: (prev) => prev,
  })

  const { data: summary } = useQuery<OperationsSummary>({
    queryKey: ["admin-operations-summary"],
    queryFn: async () => (await api.get("/v1/admin/operations/summary")).data,
    refetchInterval: wsConnected ? 60_000 : 15_000,
  })

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-operations"] })
    void qc.invalidateQueries({ queryKey: ["admin-operations-summary"] })
    void qc.invalidateQueries({ queryKey: ["admin-payments"] })
    void qc.invalidateQueries({ queryKey: ["admin-operation-jobs"] })
  }

  const refreshSelected = async (taskId: number) => {
    try {
      const { data: fresh } = await api.get<AdminTask>(`/v1/admin/operations/${taskId}`)
      setSelected(fresh)
    } catch (e: unknown) {
      // 404 — задачу закрыли параллельно; список обновится по invalidate.
      if (getErrorStatus(e) !== 404) {
        toastError(tr("operations:failedToUpdateTask"), getErrorDetail(e))
      }
    }
  }

  const activeOpStatus = activeOp.data?.status
  useEffect(() => {
    if (activeOpId == null || !activeOpStatus || isOperationActive(activeOpStatus)) return
    if (selected) void refreshSelected(selected.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOpId, activeOpStatus])

  const resolve = useMutation({
    mutationFn: async ({ task, resolution: res, notes: n }: ResolveActionVars) =>
      api.post(`/v1/admin/operations/${task.id}/resolve`, {
        resolution: (res ?? "resolved").trim() || "resolved",
        notes: (n ?? "").trim() || null,
      }),
    onSuccess: () => {
      toastSuccess(tr("operations:taskClosed"))
      setSelected(null)
      setNotes("")
      invalidate()
    },
    onError: (e: unknown) => toastError(tr("operations:failedToCloseTask"), getErrorDetail(e)),
  })

  const ignore = useMutation({
    mutationFn: async (task: AdminTask) =>
      api.post(`/v1/admin/operations/${task.id}/ignore`, {
        notes: notes.trim() || null,
      }),
    onSuccess: () => {
      toastSuccess(tr("operations:taskIgnored"))
      setSelected(null)
      setNotes("")
      invalidate()
    },
    onError: (e: unknown) => toastError(tr("operations:failedToIgnoreTask"), getErrorDetail(e)),
  })

  const recheck = useMutation({
    mutationFn: async ({ paymentId }: PaymentActionVars) =>
      (
        await api.post<AsyncOperationJob>(
          `/v1/admin/purchases/${paymentId}/recheck`,
        )
      ).data,
    onSuccess: (op) => {
      setActiveOpId(op.id)
      toastSuccess(tr("operations:recheckQueued"))
      invalidate()
    },
    onError: (e: unknown) => toastError(tr("purchases:failedToCheckThePayment"), getErrorDetail(e)),
  })

  const refund = useMutation({
    mutationFn: async ({ paymentId }: PaymentActionVars) =>
      (
        await api.post<AsyncOperationJob>(
          `/v1/admin/purchases/${paymentId}/refund`,
        )
      ).data,
    onSuccess: (op) => {
      setActiveOpId(op.id)
      toastSuccess(tr("operations:refundQueued"))
      invalidate()
    },
    onError: (e: unknown) => toastError(tr("purchases:failedToIssueTheRefund"), getErrorDetail(e)),
  })

  const refundToBalance = useMutation({
    mutationFn: async ({ paymentId }: PaymentActionVars) =>
      (
        await api.post<AsyncOperationJob>(
          `/v1/admin/purchases/${paymentId}/refund-to-balance`,
        )
      ).data,
    onSuccess: (op) => {
      setActiveOpId(op.id)
      toastSuccess(tr("operations:refundToBalanceQueued"))
      invalidate()
    },
    onError: (e: unknown) =>
      toastError(tr("operations:failedToRefundToBalance"), getErrorDetail(e)),
  })

  const selectTask = (task: AdminTask) => {
    setSelected(task)
    setNotes(task.notes ?? "")
    setResolution("resolved")
    setTab("general")
  }

  const columns: DataTableColumn<AdminTask>[] = useMemo(
    () => [
      {
        key: "task_type",
        header: tr("system:task"),
        render: (task) => (
          <div className="space-y-1">
            <div className="text-sm font-medium">
              {TYPE_LABEL[task.task_type] ?? task.task_type}
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant={SEVERITY_VARIANT[task.severity] ?? "outline"}>
                {task.severity}
              </Badge>
              <Badge
                variant="outline"
                className={
                  task.status === "resolved"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    : task.status === "ignored"
                      ? "text-muted-foreground"
                      : undefined
                }
              >
                {task.status === "resolved" && (
                  <CheckCircle2 className="size-3" />
                )}
                {STATUS_LABEL[task.status] ?? task.status}
              </Badge>
            </div>
          </div>
        ),
      },
      {
        header: tr("operations:customer"),
        render: (task) =>
          task.account_id ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                openUserProfile(task.account_id as number)
              }}
              className="font-mono text-xs text-primary hover:underline"
            >
              {task.account_login ?? `#${task.account_id}`}
            </button>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        header: tr("lua:kindService"),
        render: (task) =>
          task.service_id ? (
            <span className="whitespace-nowrap text-xs">
              <span className="font-medium">{task.service_name ?? "—"}</span>{" "}
              <span className="font-mono text-muted-foreground">#{task.service_id}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        header: tr("operations:amountStatus"),
        render: (task) => (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-mono tabular-nums">{money(task)}</span>
            {(task.payment_status || task.order_status) && (
              <Badge
                variant={
                  STATUS_VARIANT[task.payment_status ?? task.order_status ?? ""] ?? "outline"
                }
              >
                {task.payment_status ?? task.order_status}
              </Badge>
            )}
            {isActiveTask(task) && <HandledBadge task={task} />}
          </div>
        ),
      },
      {
        header: tr("common:reason"),
        render: (task) => <ReasonInfo task={task} />,
      },
      {
        key: "created_at",
        header: tr("system:created"),
        render: (task) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {fmtDate(task.created_at)}
          </span>
        ),
      },
      {
        header: "",
        render: (task) => (
          <div className="flex items-center justify-end gap-1">
            {task.order_id != null && (
              <ActionIconButton
                label={tr("operations:openOrderInNewTab")}
                icon={ExternalLink}
                size="icon-xs"
                onClick={() =>
                  window.open(
                    `/orders?id=${task.order_id}`,
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
              />
            )}
            {isActiveTask(task) &&
              task.payment_id != null &&
              task.payment_status === "pending" &&
              task.payment_check_available &&
              canRecheck && (
                <ActionIconButton
                  label={tr("lua:actionCheck")}
                  icon={RefreshCw}
                  size="icon-xs"
                  spinning={recheck.isPending}
                  disabled={recheck.isPending}
                  onClick={() =>
                    recheck.mutate({
                      paymentId: task.payment_id as number,
                    })
                  }
                />
              )}
            {isActiveTask(task) &&
              task.payment_id != null &&
              canRefund &&
              (task.payment_provider_refund_available ||
                task.payment_balance_refund_available) && (
                <RefundMenuButton
                  size="icon-xs"
                  canProvider={task.payment_provider_refund_available}
                  canBalance={task.payment_balance_refund_available}
                  disabled={refund.isPending || refundToBalance.isPending}
                  onProvider={() =>
                    refund.mutate({
                      paymentId: task.payment_id as number,
                    })
                  }
                  onBalance={() =>
                    refundToBalance.mutate({
                      paymentId: task.payment_id as number,
                    })
                  }
                />
              )}
            {isActiveTask(task) && canResolve && (
              <ActionIconButton
                label={tr("common:close")}
                icon={CheckCircle2}
                size="icon-xs"
                onClick={() => resolve.mutate({ task })}
                disabled={resolve.isPending}
              />
            )}
          </div>
        ),
      },
    ],
    [
      tr,
      openUserProfile,
      canRecheck,
      canRefund,
      canResolve,
      recheck,
      refund,
      refundToBalance,
      resolve,
    ],
  )

  return (
    <TooltipProvider delay={0}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{tr("operations:queue")}</h1>
            <p className="text-xs text-muted-foreground">
              {tr("operations:subtitle")}
            </p>
            {activeOp.data && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{tr("operations:operationNumber", { arg0: activeOp.data.id })}:</span>
                <Badge variant={OPERATION_STATUS_VARIANT[activeOp.data.status] ?? "outline"}>
                  {operationStatusLabel(activeOp.data.status)}
                </Badge>
                {activeOp.data.error_message && (
                  <span className="text-destructive">{activeOp.data.error_message}</span>
                )}
              </div>
            )}
          </div>
          <Link
            to="/operations/jobs"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {tr("common:asyncOperations")}
          </Link>
        </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{tr("catalog:total")}</p>
          <p className="text-xl font-semibold tabular-nums">{summary?.visible ?? 0}</p>
        </div>
        <div className="rounded-lg border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{tr("operations:openCount")}</p>
          <p className="text-xl font-semibold tabular-nums">{summary?.open ?? 0}</p>
        </div>
        <div className="rounded-lg border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{tr("operations:inProgressCount")}</p>
          <p className="text-xl font-semibold tabular-nums">{summary?.in_progress ?? 0}</p>
        </div>
        <div className="rounded-lg border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{tr("operations:critical")}</p>
          <p className="text-xl font-semibold tabular-nums text-destructive">
            {summary?.critical ?? 0}
          </p>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        total={data?.total ?? 0}
        isLoading={isLoading}
        isError={isError}
        getRowId={(task) => task.id}
        onRowClick={selectTask}
        sort={table.sort}
        onToggleSort={table.toggleSort}
        searchValue={table.searchInput}
        onSearchChange={table.setSearchInput}
        searchPlaceholder={tr("operations:searchPlaceholder")}
        emptyMessage={tr("system:theQueueIsEmpty")}
        emptyHint={tr("operations:emptyHint")}
        limit={table.limit}
        offset={table.offset}
        hasMore={data?.has_more ?? false}
        onLimitChange={table.changeLimit}
        onOffsetChange={table.setOffset}
        toolbarExtra={
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              checked={showClosed}
              onCheckedChange={(value) => {
                setShowClosed(value === true)
                table.setOffset(0)
              }}
            />
            {tr("operations:showClosed")}
          </label>
        }
      />

      <TabbedDialog
        open={selected !== null}
        onOpenChange={(v) => !v && setSelected(null)}
        title={
          selected ? (
            <span className="flex flex-wrap items-center gap-2">
              {TYPE_LABEL[selected.task_type] ?? selected.task_type}
              <Badge variant={SEVERITY_VARIANT[selected.severity] ?? "outline"}>
                {selected.severity}
              </Badge>
              {isActiveTask(selected) && <HandledBadge task={selected} />}
            </span>
          ) : (
            tr("system:task")
          )
        }
        description={
          selected
            ? `#${selected.id} · ${fmtDate(selected.created_at)}`
            : undefined
        }
        activeTab={tab}
        onTabChange={setTab}
        maxWidth="w-full max-w-4xl sm:max-w-4xl"
        height="h-[680px] max-h-[90vh]"
        tabs={
          selected
            ? [
                {
                  id: "general",
                  title: tr("settings:general"),
                  icon: HelpCircle,
                  content: (
                    <div className="space-y-4">
                      <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-2">
                        <div>
                          <p className="text-xs text-muted-foreground">{tr("operations:customer")}</p>
                          {selected.account_id ? (
                            <button
                              type="button"
                              onClick={() =>
                                openUserProfile(selected.account_id as number)
                              }
                              className="font-mono text-primary hover:underline"
                            >
                              {selected.account_login ?? `#${selected.account_id}`}
                            </button>
                          ) : (
                            <p>—</p>
                          )}
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tr("lua:kindService")}</p>
                          <p className="flex flex-wrap items-center gap-1.5">
                            <span>{selected.service_name ?? "—"}</span>
                            {selected.service_id && (
                              <span className="font-mono text-xs text-muted-foreground">
                                #{selected.service_id}
                              </span>
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tr("catalog:order")}</p>
                          <p className="flex items-center gap-1.5">
                            <span className="font-mono text-xs">
                              {selected.order_id ? `#${selected.order_id}` : "—"}
                            </span>
                            {selected.order_status && (
                              <Badge
                                variant={
                                  STATUS_VARIANT[selected.order_status] ?? "outline"
                                }
                              >
                                {selected.order_status}
                              </Badge>
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tr("common:payment")}</p>
                          <p className="flex items-center gap-1.5">
                            <span className="font-mono text-xs">
                              {selected.payment_id ? `#${selected.payment_id}` : "—"}
                            </span>
                            {selected.payment_status && (
                              <Badge
                                variant={
                                  STATUS_VARIANT[selected.payment_status] ?? "outline"
                                }
                              >
                                {selected.payment_status}
                              </Badge>
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tr("purchases:amount")}</p>
                          <p className="font-mono tabular-nums">{money(selected)}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">{tr("system:created")}</p>
                          <p>{fmtDate(selected.created_at)}</p>
                        </div>
                        <div className="sm:col-span-2">
                          <p className="text-xs text-muted-foreground">{tr("common:reason")}</p>
                          <div className="mt-1">
                            <ReasonInfo task={selected} />
                          </div>
                        </div>
                        {selected.handled_at && (
                          <div className="sm:col-span-2">
                            <p className="text-xs text-muted-foreground">
                              {tr("operations:handled")}
                            </p>
                            <p className="text-sm">
                              {handledActionLabel(selected)} ·{" "}
                              {fmtDate(selected.handled_at)} ·{" "}
                              {handledActor(selected)}
                            </p>
                          </div>
                        )}
                      </div>

                      <DataPropertySheet
                        title={tr("operations:technicalData")}
                        data={selected.payload}
                        emptyText={tr("operations:noPayload")}
                      />

                      <div className="space-y-2">
                        <label
                          className="text-xs text-muted-foreground"
                          htmlFor="op-notes"
                        >
                          {tr("operations:note")}
                        </label>
                        <Textarea
                          id="op-notes"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder={tr("operations:notePlaceholder")}
                          rows={3}
                          disabled={!isActiveTask(selected)}
                        />
                      </div>

                      {canResolve && isActiveTask(selected) && (
                        <div className="space-y-2">
                          <label
                            className="text-xs text-muted-foreground"
                            htmlFor="op-resolution"
                          >
                            {tr("audit:result")}
                          </label>
                          <Input
                            id="op-resolution"
                            value={resolution}
                            onChange={(e) => setResolution(e.target.value)}
                            placeholder="resolved"
                          />
                        </div>
                      )}

                    </div>
                  ),
                },
                {
                  id: "payment",
                  title: tr("common:payment"),
                  icon: Wallet,
                  badge: selected.payment_id ? `#${selected.payment_id}` : undefined,
                  content: (
                    <div className="space-y-4">
                      {selected.payment_id == null ? (
                        <p className="text-sm text-muted-foreground">
                          {tr("operations:noPayment")}
                        </p>
                      ) : (
                        <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-2">
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("common:payment")}</p>
                            <p className="flex items-center gap-1.5">
                              <span className="font-mono">#{selected.payment_id}</span>
                              {selected.payment_status && (
                                <Badge
                                  variant={
                                    STATUS_VARIANT[selected.payment_status] ?? "outline"
                                  }
                                >
                                  {selected.payment_status}
                                </Badge>
                              )}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("purchases:amount")}</p>
                            <p className="font-mono tabular-nums">{money(selected)}</p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("purchases:provider")}</p>
                            <p className="font-mono text-xs">
                              {selected.payment_provider ?? "—"}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("purchases:purpose")}</p>
                            <p>
                              {selected.payment_target
                                ? PAY_TARGET_LABEL[selected.payment_target] ??
                                  selected.payment_target
                                : "—"}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("common:created")}</p>
                            <p>
                              {selected.payment_created_at
                                ? fmtDate(selected.payment_created_at)
                                : "—"}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("operations:paidAt")}</p>
                            <p>
                              {selected.payment_paid_at
                                ? fmtDate(selected.payment_paid_at)
                                : "—"}
                            </p>
                          </div>
                          {selected.payment_base_amount &&
                            (selected.payment_base_amount !==
                              selected.payment_amount ||
                              selected.payment_base_currency !==
                                selected.payment_currency) && (
                              <div>
                                <p className="text-xs text-muted-foreground">
                                  {tr("operations:baseAmount")}
                                </p>
                                <p className="font-mono tabular-nums">
                                  {selected.payment_base_amount}{" "}
                                  {selected.payment_base_currency ?? ""}
                                </p>
                              </div>
                            )}
                          {selected.payment_external_id && (
                            <div className="sm:col-span-2">
                              <p className="text-xs text-muted-foreground">
                                {tr("operations:externalId")}
                              </p>
                              <p className="break-all font-mono text-xs">
                                {selected.payment_external_id}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  id: "order",
                  title: tr("catalog:order"),
                  icon: ExternalLink,
                  badge: selected.order_id ? `#${selected.order_id}` : undefined,
                  content: (
                    <div className="space-y-4">
                      {selected.order_id == null ? (
                        <p className="text-sm text-muted-foreground">
                          {tr("operations:noOrder")}
                        </p>
                      ) : (
                        <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-2">
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("catalog:order")}</p>
                            <p className="flex items-center gap-1.5">
                              <span className="font-mono">#{selected.order_id}</span>
                              {selected.order_status && (
                                <Badge
                                  variant={
                                    STATUS_VARIANT[selected.order_status] ?? "outline"
                                  }
                                >
                                  {selected.order_status}
                                </Badge>
                              )}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("lua:kindService")}</p>
                            <p>
                              {selected.service_name ?? "—"}{" "}
                              {selected.service_id && (
                                <span className="font-mono text-xs text-muted-foreground">
                                  #{selected.service_id}
                                </span>
                              )}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">{tr("operations:price")}</p>
                            <p className="font-mono tabular-nums">
                              {selected.order_price ?? "—"}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  ),
                },
              ]
            : []
        }
        footer={
          selected ? (
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {isActiveTask(selected) &&
                  selected.payment_id != null &&
                  selected.payment_status === "pending" &&
                  selected.payment_check_available &&
                  canRecheck && (
                    <ActionIconButton
                      label={tr("lua:actionCheck")}
                      icon={RefreshCw}
                      spinning={recheck.isPending}
                      disabled={recheck.isPending}
                      onClick={() =>
                        recheck.mutate({
                          paymentId: selected.payment_id as number,
                        })
                      }
                    />
                  )}
                {isActiveTask(selected) &&
                  selected.payment_id != null &&
                  canRefund &&
                  (selected.payment_provider_refund_available ||
                    selected.payment_balance_refund_available) && (
                    <RefundMenuButton
                      canProvider={selected.payment_provider_refund_available}
                      canBalance={selected.payment_balance_refund_available}
                      disabled={refund.isPending || refundToBalance.isPending}
                      onProvider={() =>
                        refund.mutate({
                          paymentId: selected.payment_id as number,
                        })
                      }
                      onBalance={() =>
                        refundToBalance.mutate({
                          paymentId: selected.payment_id as number,
                        })
                      }
                    />
                  )}
                {selected.order_id != null && (
                  <ActionIconButton
                    label={tr("operations:openOrderInNewTab")}
                    icon={ExternalLink}
                    onClick={() =>
                      window.open(
                        `/orders?id=${selected.order_id}`,
                        "_blank",
                        "noopener,noreferrer",
                      )
                    }
                  />
                )}
              </div>
              {isActiveTask(selected) ? (
                <div className="flex items-center gap-2">
                  <ActionIconButton
                    label={tr("operations:ignore")}
                    icon={Ban}
                    onClick={() => ignore.mutate(selected)}
                    disabled={!canResolve || ignore.isPending}
                  />
                  <ActionTextButton
                    label={tr("common:close")}
                    icon={CheckCircle2}
                    variant="default"
                    onClick={() =>
                      resolve.mutate({ task: selected, resolution, notes })
                    }
                    disabled={!canResolve || resolve.isPending}
                  />
                </div>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {selected.status === "resolved"
                    ? tr("operations:taskClosed")
                    : tr("operations:taskIgnored")}
                </span>
              )}
            </div>
          ) : null
        }
      />
      </div>
    </TooltipProvider>
  )
}
