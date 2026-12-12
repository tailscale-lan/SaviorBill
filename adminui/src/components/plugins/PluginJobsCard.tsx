import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { formatDateTime } from "@/i18n"
import { Play, RefreshCw } from "lucide-react"

import { api } from "@/api/api"
import { getErrorDetail } from "@/lib/api-error"
import { toastError, toastSuccess } from "@/lib/toast"
import { useAuth } from "@/hooks/use-auth"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadsnui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/shadsnui/dialog"
import { TraceLog } from "@/components/system/TraceLog"

interface JobStatus {
  name: string
  last_run: number | null
  ok: boolean | null
  error: string | null
  duration: number | null
  trace_id: string | null
  next_run: number | null
  running: boolean
}

const when = (ts: number | null) => (ts ? formatDateTime(new Date(ts * 1000)) : "—")

/** 插件的周期性后台任务：上次运行和结果、下次运行，可以立即运行、查看运行日志。 */
export function PluginJobsCard({ slug }: { slug: string }) {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const canRun = can("system.jobs.manage") || can("plugins.manage")
  const [trace, setTrace] = useState<JobStatus | null>(null)
  const { data = [], refetch, isFetching } = useQuery({
    queryKey: ["plugin-jobs", slug],
    queryFn: async () => (await api.get<JobStatus[]>("/v1/system/jobs", { params: { plugin: slug } })).data,
    refetchInterval: 15000,
  })
  const run = useMutation({
    mutationFn: async (name: string) => (await api.post(`/v1/system/jobs/${name}/run`)).data,
    onSuccess: () => toastSuccess(tr("plugins:jobFinished")),
    onError: (err) => toastError(getErrorDetail(err) || tr("plugins:failedToRunTheJob")),
    onSettled: () => refetch(),
  })

  if (data.length === 0) return null

  function jobName(name: string) {
    switch (name) {
      case "epay.complaints": return tr("plugins:checkComplaints")
      case "remnawave.routes": return tr("plugins:syncRoutes")
      case "remnawave.health": return tr("plugins:checkHealth")
      case "remnawave.ban": return tr("plugins:syncBans")
      case "remnawave.geodata": return tr("plugins:refreshGeoData")
      case "antiabuse.prune": return tr("plugins:pruneRecords")
      default: return name.startsWith(slug + ".") ? name.slice(slug.length + 1) : name
    }
  }

  return (
    <Card className="border-border/60 bg-card/60">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center justify-between">
          <span>{tr("plugins:backgroundJobs")}</span>
          <Button size="icon" variant="ghost" className="size-7" onClick={() => refetch()} title={tr("common:refresh")}>
            <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
        </CardTitle>
        <CardDescription className="text-xs">{tr("plugins:runOnTheScheduleSetInPluginSettings")}</CardDescription>
      </CardHeader>
      <CardContent className="divide-y divide-border/40 text-xs">
        {data.map((j) => (
          <div key={j.name} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-medium" title={j.name}>{jobName(j.name)}</span>
                {j.running ? (
                  <Badge variant="secondary">{tr("plugins:running")}</Badge>
                ) : j.ok === false ? (
                  <Badge variant="destructive">{tr("common:error")}</Badge>
                ) : j.ok ? (
                  <Badge variant="outline">{tr("plugins:succeeded")}</Badge>
                ) : null}
              </div>
              <p className="flex flex-wrap gap-x-3 text-muted-foreground">
                <span>{tr("plugins:lastRun")} {when(j.last_run)}</span>
                {j.duration !== null && <span>{tr("plugins:duration")} {j.duration} {tr("plugins:s")}</span>}
                <span>{tr("plugins:nextRun")} {j.next_run ? when(j.next_run) : tr("plugins:disabled")}</span>
              </p>
              {j.error && <p className="text-destructive break-all">{j.error}</p>}
            </div>
            <div className="flex shrink-0 gap-1.5">
              {j.trace_id && (
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setTrace(j)}>{tr("common:log")}</Button>
              )}
              {canRun && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={run.isPending || j.running}
                  onClick={() => run.mutate(j.name)}
                >
                  {run.isPending && run.variables === j.name ? <RefreshCw className="animate-spin" /> : <Play />}{tr("common:run")}</Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
      <Dialog open={Boolean(trace)} onOpenChange={(open) => !open && setTrace(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {trace && jobName(trace.name)} · {when(trace?.last_run ?? null)}
            </DialogTitle>
          </DialogHeader>
          {trace?.trace_id && <TraceLog traceId={trace.trace_id} />}
        </DialogContent>
      </Dialog>
    </Card>
  )
}
