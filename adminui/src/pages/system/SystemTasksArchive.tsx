import { formatTaskDateTime, formatDurationMs, STATE_VARIANT, taskStatus, taskKind } from "@/lib/task-display"
import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertCircle, ChevronLeft, ChevronRight, Copy, FileText, Search } from "lucide-react"

import { api } from "@/api/api.ts"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Input } from "@/components/shadsnui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadsnui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadsnui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/shadsnui/dialog"
import { toastSuccess } from "@/lib/toast"
import { cn } from "@/lib/utils"

interface ArchivedTaskListItem {
  id: number
  task_id: string
  kind: string
  operation: string
  status: string
  created_at: string
  started_at: string | null
  finished_at: string | null
  duration_ms: number | null
  initiator_type: string | null
  initiator_id: string | null
  error_message: string | null
}

interface ArchivedTaskDetail extends ArchivedTaskListItem {
  logs: unknown[] | null
  meta: Record<string, unknown> | null
}

interface ArchivedTaskPage {
  items: ArchivedTaskListItem[]
  total: number
  page: number
  page_size: number
}

function getPaginationItems(current: number, total: number): (number | "...")[] {
  if (total <= 5) {
    return Array.from({ length: total }, (_, i) => i + 1)
  }
  if (current <= 3) {
    return [1, 2, 3, "...", total]
  }
  if (current >= total - 2) {
    return [1, "...", total - 2, total - 1, total]
  }
  return [1, "...", current, "...", total]
}

function TaskDetailDialog({
  taskId,
  open,
  onOpenChange,
}: {
  taskId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t: tr } = useTranslation()
  const { data: task, isLoading } = useQuery({
    queryKey: ["admin-task-detail", taskId],
    queryFn: async () => (await api.get<ArchivedTaskDetail>(`/v1/admin/tasks/archive/${taskId}`)).data,
    enabled: !!taskId && open,
  })

  const copyLogs = () => {
    if (!task?.logs) return
    const text = typeof task.logs === "string" ? task.logs : JSON.stringify(task.logs, null, 2)
    void navigator.clipboard.writeText(text)
    toastSuccess(tr("system:logsCopiedToClipboard"))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] sm:max-w-3xl overflow-y-auto overflow-x-hidden">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="font-mono text-base break-all">{tr("system:task")} {taskId}</DialogTitle>
            {task && (
              <Badge variant={STATE_VARIANT[task.status] ?? "outline"}>{taskStatus(task.status)}</Badge>
            )}
          </div>
          <DialogDescription>
            {task ? tr("system:operation2", { arg0: taskKind(task.kind), arg1: task.operation }) : tr("system:loadingInformation")}
          </DialogDescription>
        </DialogHeader>

        {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">{tr("common:loading2")}</p>}

        {task && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-lg bg-muted/40 p-3">
              <div>
                <p className="text-xs text-muted-foreground">{tr("common:type")}</p>
                <p className="font-medium">{taskKind(task.kind)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{tr("system:operation")}</p>
                <p className="font-medium">{task.operation}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{tr("common:duration")}</p>
                <p className="font-mono text-xs font-medium">
                  {task.duration_ms != null ? formatDurationMs(task.duration_ms) : "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{tr("system:initiator")}</p>
                <p className="font-mono text-xs">{task.initiator_type ? `${task.initiator_type}:${task.initiator_id}` : "system"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{tr("system:created")}</p>
                <p className="font-mono text-xs">{formatTaskDateTime(task.created_at)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{tr("system:run")}</p>
                <p className="font-mono text-xs">{task.started_at ? formatTaskDateTime(task.started_at) : "—"}</p>
              </div>
              <div className="col-span-2">
                <p className="text-xs text-muted-foreground">{tr("system:finished")}</p>
                <p className="font-mono text-xs">{task.finished_at ? formatTaskDateTime(task.finished_at) : "—"}</p>
              </div>
            </div>

            {task.error_message && (
              <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-destructive">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertCircle className="size-4 shrink-0" />
                  <span>{tr("system:executionError")}</span>
                </div>
                <pre className="mt-1 max-h-36 overflow-y-auto font-mono text-xs whitespace-pre-wrap break-all">
                  {task.error_message}
                </pre>
              </div>
            )}

            <div>
              <div className="mb-1 flex items-center justify-between">
                <p className="font-medium flex items-center gap-1.5">
                  <FileText className="size-4" /> {tr("system:logJournal")}</p>
                {task.logs && task.logs.length > 0 && (
                  <Button variant="ghost" size="xs" onClick={copyLogs}>
                    <Copy className="size-3 mr-1" /> {tr("common:copy2")}</Button>
                )}
              </div>
              <div className="max-h-64 overflow-y-auto rounded-lg bg-neutral-950 p-3 font-mono text-xs text-neutral-200 whitespace-pre-wrap break-all">
                {!task.logs || task.logs.length === 0 ? (
                  <span className="text-neutral-500">{tr("system:noLogs")}</span>
                ) : Array.isArray(task.logs) ? (
                  task.logs.map((line, idx) => (
                    <div key={idx} className="leading-relaxed">
                      {typeof line === "object" ? JSON.stringify(line) : String(line)}
                    </div>
                  ))
                ) : (
                  <pre className="whitespace-pre-wrap break-all">{String(task.logs)}</pre>
                )}
              </div>
            </div>

            {task.meta && Object.keys(task.meta).length > 0 && (
              <div>
                <p className="mb-1 font-medium">{tr("system:metadata")}</p>
                <pre className="max-h-48 overflow-y-auto rounded-lg bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all">
                  {JSON.stringify(task.meta, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function SystemTasksArchive() {
  const { t: tr } = useTranslation()
  const [kind, setKind] = useState<string>("all")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null)
  const pageSize = 25

  const { data, isLoading } = useQuery({
    queryKey: ["admin-tasks-archive", kind, statusFilter, search, page],
    queryFn: async () =>
      (
        await api.get<ArchivedTaskPage>("/v1/admin/tasks/archive", {
          params: {
            kind: kind === "all" ? undefined : kind,
            status: statusFilter === "all" ? undefined : statusFilter,
            search: search.trim() || undefined,
            page,
            page_size: pageSize,
          },
        })
      ).data,
  })

  const totalPages = Math.ceil((data?.total ?? 0) / pageSize) || 1
  const paginationPages = getPaginationItems(page, totalPages)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{tr("common:taskArchive")}</h2>
          <p className="text-xs text-muted-foreground">{tr("system:historyOfCompletedTasksWithFilteringErrorTracing")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder={tr("system:searchTaskID")}
              className="h-8 pl-8 text-xs"
            />
          </div>

          <Select
            value={kind}
            onValueChange={(v) => {
              setKind(v ?? "all")
              setPage(1)
            }}
          >
            <SelectTrigger size="sm" className="w-36">
              <SelectValue placeholder={tr("common:type")}>
                {kind === "all" ? tr("common:allTypes") : taskKind(kind)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tr("common:allTypes")}</SelectItem>
              <SelectItem value="media">{tr("system:media")}</SelectItem>
              <SelectItem value="lua">{tr("common:lua")}</SelectItem>
              <SelectItem value="billing">{tr("system:billing2")}</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v ?? "all")
              setPage(1)
            }}
          >
            <SelectTrigger size="sm" className="w-36">
              <SelectValue placeholder={tr("common:status")}>
                {statusFilter === "all"
                  ? tr("common:allStatuses")
                  : taskStatus(statusFilter)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tr("common:allStatuses")}</SelectItem>
              <SelectItem value="success">{tr("system:success")}</SelectItem>
              <SelectItem value="failed">{tr("system:failed")}</SelectItem>
              <SelectItem value="running">{tr("system:running")}</SelectItem>
              <SelectItem value="timeout">{tr("system:timeout")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("common:time")}</TableHead>
              <TableHead>{tr("common:type")}</TableHead>
              <TableHead>{tr("system:operation")}</TableHead>
              <TableHead>{tr("system:taskID")}</TableHead>
              <TableHead>{tr("common:status")}</TableHead>
              <TableHead>{tr("common:duration")}</TableHead>
              <TableHead className="text-right">{tr("system:details")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">{tr("system:loadingArchive")}</TableCell>
              </TableRow>
            )}
            {!isLoading && (data?.items?.length ?? 0) === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">{tr("system:noArchivedTasksMatchTheSelectedFilters")}</TableCell>
              </TableRow>
            )}
            {data?.items?.map((item) => (
              <TableRow
                key={item.id}
                className="cursor-pointer hover:bg-muted/50"
                onClick={() => setDetailTaskId(item.task_id)}
              >
                <TableCell className="font-mono text-xs whitespace-nowrap">
                  {formatTaskDateTime(item.created_at)}
                </TableCell>
                <TableCell className="font-medium text-xs">{taskKind(item.kind)}</TableCell>
                <TableCell className="text-xs">{item.operation}</TableCell>
                <TableCell className="max-w-[160px] truncate font-mono text-xs text-primary underline underline-offset-4" title={item.task_id}>
                  {item.task_id}
                </TableCell>
                <TableCell>
                  <Badge variant={STATE_VARIANT[item.status] ?? "outline"}>{taskStatus(item.status)}</Badge>
                </TableCell>
                <TableCell className="font-mono text-xs tabular-nums">
                  {item.duration_ms != null ? formatDurationMs(item.duration_ms) : "—"}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={(e) => {
                      e.stopPropagation()
                      setDetailTaskId(item.task_id)
                    }}
                  >{tr("system:more")}</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Пагинация */}
      {(data?.total ?? 0) > pageSize && (
        <div className="flex items-center justify-between gap-4 pt-2">
          <span className="text-xs text-muted-foreground">{tr("common:total")} {data?.total ?? 0}
          </span>

          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              className="size-8 p-0 rounded-md shrink-0"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              title={tr("common:previousPage")}
            >
              <ChevronLeft className="size-4" />
            </Button>

            {paginationPages.map((p, idx) =>
              p === "..." ? (
                <span
                  key={`ellipsis-${idx}`}
                  className="flex size-8 shrink-0 select-none items-center justify-center text-xs font-semibold text-muted-foreground"
                  aria-hidden="true"
                >
                  …
                </span>
              ) : (
                <Button
                  key={p}
                  variant={p === page ? "default" : "outline"}
                  size="sm"
                  className={cn(
                    "size-8 p-0 shrink-0 text-xs font-medium transition-all",
                    p === page
                      ? "font-semibold shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  onClick={() => setPage(p)}
                >
                  {p}
                </Button>
              )
            )}

            <Button
              variant="outline"
              size="icon-sm"
              className="size-8 p-0 rounded-md shrink-0"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              title={tr("common:nextPage")}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      <TaskDetailDialog
        taskId={detailTaskId}
        open={!!detailTaskId}
        onOpenChange={(open) => !open && setDetailTaskId(null)}
      />
    </div>
  )
}
