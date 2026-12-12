import { useState } from "react"
import { useTranslation } from "react-i18next"
import { formatDateTime } from "@/i18n"
import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, RefreshCw } from "lucide-react"

import { api } from "@/api/api.ts"
import {
  useAsyncOperation,
  isOperationActive,
  operationKindLabel,
  operationStatusLabel,
  OPERATION_STATUS_VARIANT,
  type AsyncOperationJob,
  type Page,
} from "@/hooks/use-async-operation"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { DataPropertySheet } from "@/components/common/DataPropertySheet"
import { Badge } from "@/components/shadsnui/badge"
import { Button, buttonVariants } from "@/components/shadsnui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/shadsnui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadsnui/select"

function fmtDate(value?: string | null): string {
  return value ? formatDateTime(value) : "—"
}

export function AsyncOperationsPage() {
  const { t: tr } = useTranslation()
  const [statusFilter, setStatusFilter] = useState("")
  const [kindFilter, setKindFilter] = useState("")
  const [limit, setLimit] = useState(25)
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<AsyncOperationJob | null>(null)

  const { data, isLoading, isError, isFetching, refetch } = useQuery<Page<AsyncOperationJob>>({
    queryKey: ["admin-operation-jobs", statusFilter, kindFilter, limit, offset],
    queryFn: async () =>
      (
        await api.get<Page<AsyncOperationJob>>("/v1/admin/operations/jobs", {
          params: {
            limit,
            offset,
            status: statusFilter || undefined,
            kind: kindFilter || undefined,
          },
        })
      ).data,
    placeholderData: (prev) => prev,
    refetchInterval: (q) =>
      q.state.data?.items.some((item) => isOperationActive(item.status))
        ? 2000
        : 15000,
  })

  const liveDetail = useAsyncOperation(selected?.id ?? null, [
    ["admin-operation-jobs"],
  ])
  const job = liveDetail.data ?? selected

  const columns: DataTableColumn<AsyncOperationJob>[] = [
    {
      key: "id",
      header: "ID",
      render: (item) => <span className="font-mono text-xs">#{item.id}</span>,
    },
    {
      key: "kind",
      header: tr("system:operation"),
      render: (item) => (
        <div className="space-y-0.5">
          <div className="text-sm font-medium">
            {operationKindLabel(item.kind)}
          </div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {item.kind}
          </div>
        </div>
      ),
    },
    {
      header: tr("common:status"),
      render: (item) => (
        <Badge variant={OPERATION_STATUS_VARIANT[item.status] ?? "outline"}>
          {operationStatusLabel(item.status)}
        </Badge>
      ),
    },
    {
      header: tr("audit:target"),
      render: (item) => (
        <span className="font-mono text-xs">
          {item.target_type}
          {item.target_id != null ? ` #${item.target_id}` : ""}
        </span>
      ),
    },
    {
      header: tr("operations:accountInitiator"),
      render: (item) => (
        <span className="font-mono text-xs">
          #{item.account_id}
          {item.actor_id != null ? ` / #${item.actor_id}` : ""}
        </span>
      ),
    },
    {
      header: tr("common:error2"),
      render: (item) =>
        item.error_code || item.error_message ? (
          <span className="text-xs text-destructive">
            {item.error_code ?? ""}
            {item.error_message ? `: ${item.error_message}` : ""}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "created_at",
      header: tr("system:created"),
      render: (item) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {fmtDate(item.created_at)}
        </span>
      ),
    },
    {
      header: tr("system:finished"),
      render: (item) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {fmtDate(item.finished_at)}
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{tr("common:asyncOperations")}</h1>
          <p className="text-xs text-muted-foreground">
            {tr("operations:asyncSubtitle")}
          </p>
        </div>
        <Link to="/operations" className={buttonVariants({ variant: "outline", size: "sm" })}>
          <ArrowLeft className="size-4" /> {tr("operations:backToQueue")}
        </Link>
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        total={data?.total ?? 0}
        isLoading={isLoading}
        isError={isError}
        getRowId={(item) => item.id}
        onRowClick={(item) => setSelected(item)}
        sort={null}
        onToggleSort={() => {}}
        searchValue={kindFilter}
        onSearchChange={(value) => {
          setKindFilter(value)
          setOffset(0)
        }}
        searchPlaceholder={tr("operations:kindFilterPlaceholder")}
        emptyMessage={tr("operations:noOperations")}
        emptyHint={tr("operations:noOperationsHint")}
        limit={limit}
        offset={offset}
        hasMore={data?.has_more ?? false}
        onLimitChange={(n) => {
          setLimit(n)
          setOffset(0)
        }}
        onOffsetChange={setOffset}
        toolbarExtra={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={statusFilter || "all"}
              onValueChange={(value) => {
                setStatusFilter(!value || value === "all" ? "" : value)
                setOffset(0)
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder={tr("common:status")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{tr("common:allStatuses")}</SelectItem>
                <SelectItem value="pending,processing">{tr("common:active3")}</SelectItem>
                <SelectItem value="succeeded">{operationStatusLabel("succeeded")}</SelectItem>
                <SelectItem value="failed">{operationStatusLabel("failed")}</SelectItem>
                <SelectItem value="review">{operationStatusLabel("review")}</SelectItem>
                <SelectItem value="cancelled">{operationStatusLabel("cancelled")}</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={isFetching ? "size-4 animate-spin" : "size-4"} />
              {tr("common:refresh")}
            </Button>
          </div>
        }
      />

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {tr("operations:operationNumber", { arg0: job?.id })} — {job ? operationKindLabel(job.kind) : ""}
            </DialogTitle>
          </DialogHeader>
          {job && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3">
                <div>
                  <p className="text-xs text-muted-foreground">{tr("common:status")}</p>
                  <Badge variant={OPERATION_STATUS_VARIANT[job.status] ?? "outline"}>
                    {operationStatusLabel(job.status)}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("operations:kindTarget")}</p>
                  <p className="font-mono text-xs">
                    {job.kind} → {job.target_type}
                    {job.target_id != null ? ` #${job.target_id}` : ""}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("operations:account")}</p>
                  <p className="font-mono text-xs">#{job.account_id}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("system:initiator")}</p>
                  <p className="font-mono text-xs">
                    {job.actor_id != null ? `#${job.actor_id}` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("system:created")}</p>
                  <p className="text-xs">{fmtDate(job.created_at)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("operations:started")}</p>
                  <p className="text-xs">{fmtDate(job.started_at)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("system:finished")}</p>
                  <p className="text-xs">{fmtDate(job.finished_at)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("operations:updated")}</p>
                  <p className="text-xs">{fmtDate(job.updated_at)}</p>
                </div>
                {job.idempotency_key && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground">Idempotency-Key</p>
                    <p className="font-mono text-xs break-all">{job.idempotency_key}</p>
                  </div>
                )}
              </div>

              {(job.error_code || job.error_message) && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                  <span className="font-semibold">{job.error_code ?? "error"}:</span>{" "}
                  {job.error_message ?? ""}
                </div>
              )}

              <DataPropertySheet
                title="request_payload"
                data={job.request_payload ?? {}}
                emptyText={tr("operations:emptyRequest")}
              />
              <DataPropertySheet
                title="result"
                data={job.result ?? {}}
                emptyText={tr("operations:noResultYet")}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
