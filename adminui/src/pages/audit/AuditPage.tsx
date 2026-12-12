import { formatLocal, translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { api } from "@/api/api.ts"
import { useDataTableQuery } from "@/hooks/use-data-table"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { Badge } from "@/components/shadsnui/badge"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/shadsnui/dialog"

interface AuditEntry {
  id: number
  ts: string
  actor_account_id: number | null
  actor_role: string | null
  action: string
  target_type: string | null
  target_id: string | null
  ip: string | null
  meta: Record<string, unknown>
  result: string
}

interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}

const columns: DataTableColumn<AuditEntry>[] = [
  { key: "id", header: "ID", render: (e) => e.id },
  {
    key: "ts",
    get header() { return translate("common:time") },
    render: (e) => formatLocal(new Date(e.ts), "dateTime"),
  },
  {
    get header() { return translate("audit:actor") },
    render: (e) =>
      e.actor_account_id != null ? (
        <span>
          #{e.actor_account_id}
          {e.actor_role && <span className="text-muted-foreground"> · {e.actor_role}</span>}
        </span>
      ) : (
        <span className="text-muted-foreground">{translate("common:system2")}</span>
      ),
  },
  { key: "action", get header() { return translate("common:action") }, render: (e) => <span className="font-medium">{e.action}</span> },
  {
    get header() { return translate("audit:target") },
    render: (e) =>
      e.target_type ? (
        <span>
          {e.target_type}
          {e.target_id && <span className="text-muted-foreground"> #{e.target_id}</span>}
        </span>
      ) : (
        "—"
      ),
  },
  {
    get header() { return translate("audit:result") },
    render: (e) => (
      <Badge variant={e.result === "ok" ? "outline" : "destructive"}>{e.result}</Badge>
    ),
  },
  { header: "IP", render: (e) => e.ip ?? "—" },
]

export function AuditPage({ embedded = false }: { embedded?: boolean }) {
  const { t: tr } = useTranslation()
  const table = useDataTableQuery()
  const [detail, setDetail] = useState<AuditEntry | null>(null)

  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-audit", table.limit, table.offset, table.sort, table.search],
    queryFn: async () =>
      (
        await api.get<Page<AuditEntry>>("/v1/admin/audit", {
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

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        {embedded ? (
          <h2 className="text-lg font-semibold">{tr("common:audit")}</h2>
        ) : (
          <h1 className="text-xl font-semibold">{tr("common:audit")}</h1>
        )}
        {data && <span className="text-sm text-muted-foreground">{tr("common:total")} {data.total}</span>}
      </div>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        total={data?.total ?? 0}
        isLoading={isLoading}
        isError={isError}
        getRowId={(e) => e.id}
        onRowClick={setDetail}
        sort={table.sort}
        onToggleSort={table.toggleSort}
        searchValue={table.searchInput}
        onSearchChange={table.setSearchInput}
        searchPlaceholder={tr("audit:searchByActionTarget")}
        emptyMessage={tr("audit:noRecords")}
        emptyHint={table.search ? tr("common:tryChangingTheQuery") : tr("audit:administratorActionsWillAppearHere")}
        limit={table.limit}
        offset={table.offset}
        hasMore={data?.has_more ?? false}
        onLimitChange={table.changeLimit}
        onOffsetChange={table.setOffset}
      />

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-w-lg overflow-hidden">
          <DialogHeader>
            <DialogTitle>{tr("audit:auditRecord")}{detail?.id}</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm min-w-0">
              <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 min-w-0 break-words">
                <dt className="text-muted-foreground">{tr("common:time")}</dt>
                <dd>{formatLocal(new Date(detail.ts), "dateTime")}</dd>
                <dt className="text-muted-foreground">{tr("audit:actor")}</dt>
                <dd className="min-w-0 break-all">
                  {detail.actor_account_id != null ? (
                    <>
                      #{detail.actor_account_id}
                      {detail.actor_role && <span className="text-muted-foreground"> · {detail.actor_role}</span>}
                    </>
                  ) : (
                    <span className="text-muted-foreground">{tr("common:system2")}</span>
                  )}
                </dd>
                <dt className="text-muted-foreground">{tr("common:action")}</dt>
                <dd className="font-medium break-all">{detail.action}</dd>
                <dt className="text-muted-foreground">{tr("audit:target")}</dt>
                <dd className="min-w-0 break-all">
                  {detail.target_type ? (
                    <>
                      {detail.target_type}
                      {detail.target_id && <span className="text-muted-foreground"> #{detail.target_id}</span>}
                    </>
                  ) : (
                    "—"
                  )}
                </dd>
                <dt className="text-muted-foreground">{tr("audit:result")}</dt>
                <dd>
                  <Badge variant={detail.result === "ok" ? "outline" : "destructive"}>{detail.result}</Badge>
                </dd>
                <dt className="text-muted-foreground">{tr("common:ip")}</dt>
                <dd>{detail.ip ?? "—"}</dd>
              </dl>
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{tr("audit:technicalDetailsMeta")}</p>
                {Object.keys(detail.meta).length > 0 ? (
                  <pre className="max-h-72 w-full min-w-0 overflow-auto rounded-md border bg-muted/40 p-3 text-xs font-mono whitespace-pre-wrap break-all">
                    {JSON.stringify(detail.meta, null, 2)}
                  </pre>
                ) : (
                  <p className="text-xs text-muted-foreground">{tr("audit:empty")}</p>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
