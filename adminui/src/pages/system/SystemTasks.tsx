import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState } from "react"

import { useTaskLogFeed } from "@/hooks/use-task-log-feed"
import { Badge } from "@/components/shadsnui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/shadsnui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadsnui/table"

function formatTimeMs(ts: number | string | Date | null | undefined): string {
  if (!ts) return "—"
  const d = typeof ts === "number" ? new Date(ts * 1000) : new Date(ts)
  if (isNaN(d.getTime())) return "—"
  const h = String(d.getHours()).padStart(2, "0")
  const m = String(d.getMinutes()).padStart(2, "0")
  const s = String(d.getSeconds()).padStart(2, "0")
  const ms = String(d.getMilliseconds()).padStart(3, "0")
  return `${h}:${m}:${s}.${ms}`
}

function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null) return "—"
  const totalSec = Math.floor(ms / 1000)
  const remMs = ms % 1000
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const timeStr = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(remMs).padStart(3, "0")}`
  if (ms < 1000) {
    return `${ms} ${translate("system:ms")} (${timeStr})`
  }
  return `${timeStr} (${ms} ${translate("system:ms")})`
}

const STATE_VARIANT: Record<string, "outline" | "secondary" | "destructive" | "default"> = {
  ready: "outline",
  processing: "secondary",
  queued: "secondary",
  running: "secondary",
  success: "default",
  failed: "destructive",
  error: "destructive",
  timeout: "destructive",
}

type TaskService = "all" | "media" | "lua"

export function SystemTasks() {
  const { t: tr } = useTranslation()
  const [service, setService] = useState<TaskService>("all")
  const { items, connected, isLoading, isError } = useTaskLogFeed()

  const data = items.filter(
    (entry) => service === "all" || entry.kind === service,
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold tracking-tight">{tr("system:liveEventBuffer")}</h2>
          <Badge variant={connected ? "default" : "outline"}>
            {connected ? "live" : "polling"}
          </Badge>
        </div>
        <Select value={service} onValueChange={(v) => setService(v as TaskService)}>
          <SelectTrigger size="sm" className="w-40">
            <span>
              {service === "all"
                ? tr("system:all")
                : service === "media"
                  ? "Mediaworker"
                  : "Lua"}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("system:all")}</SelectItem>
            <SelectItem value="media">Mediaworker</SelectItem>
            <SelectItem value="lua">Lua</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("common:time")}</TableHead>
              <TableHead>{tr("settings:source3")}</TableHead>
              <TableHead>{tr("system:operation")}</TableHead>
              <TableHead>{tr("system:tokenCID")}</TableHead>
              <TableHead>{tr("common:status")}</TableHead>
              <TableHead>{tr("common:duration")}</TableHead>
              <TableHead>{tr("system:owner")}</TableHead>
              <TableHead>{tr("system:details")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                  {tr("common:loading2")}
                </TableCell>
              </TableRow>
            )}
            {!isLoading && isError && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-sm text-destructive">
                  {tr("system:failedToLoadTaskLog")}
                </TableCell>
              </TableRow>
            )}
            {!isLoading && !isError && data.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                  {tr("system:noActiveTasksInTheBuffer")}
                </TableCell>
              </TableRow>
            )}
            {data?.map((e, i) => {
              const durMs = (e.meta as Record<string, unknown> | undefined)?.duration_ms as number | undefined
              return (
                <TableRow key={i}>
                  <TableCell className="font-mono text-xs whitespace-nowrap">{formatTimeMs(e.ts)}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{e.kind}</Badge>
                  </TableCell>
                  <TableCell className="font-medium text-xs">{e.op}</TableCell>
                  <TableCell className="max-w-[160px] truncate font-mono text-xs">{e.token_or_cid}</TableCell>
                  <TableCell>
                    <Badge variant={STATE_VARIANT[e.state] ?? "outline"}>{e.state}</Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs tabular-nums">
                    {durMs != null ? formatDurationMs(durMs) : "—"}
                  </TableCell>
                  <TableCell className="text-xs">{e.owner_id ?? "—"}</TableCell>
                  <TableCell className="max-w-xs truncate text-xs text-muted-foreground">{e.detail ?? "—"}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
