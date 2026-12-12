import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { XCircle, Terminal, Activity, Server, Clock, Cpu, HardDrive } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { toastError, toastSuccess } from "@/lib/toast"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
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

interface Subprocess {
  pid: number
  name: string
  cmdline: string
  cpu_percent: number
  rss_mb: number
  started_at: number
  running_sec: number
}

interface CurrentJob {
  token: string
  op: string
  started_at: number
}

interface Instance {
  service: string
  consumer: string
  online: boolean
  uptime_sec: number
  cpu_percent: number
  rss_mb: number
  last_seen_at: number
  subprocesses?: Subprocess[]
  current_job?: CurrentJob | null
}

interface StatsResponse {
  instances: Instance[]
}

const SERVICE_LABEL: Record<string, string> = {
  billing: "Billing",
  media: "Mediaworker",
  lua: "Lua",
  scheduler: "Scheduler",
}

function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (h > 0) return translate("system:hM", { arg0: h, arg1: m })
  return translate("system:m", { arg0: m })
}

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  if (m > 0) return translate("system:mS", { arg0: m, arg1: s })
  return translate("system:s", { arg0: s })
}

export function SystemInstances() {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const [selectedMediaworker, setSelectedMediaworker] = useState<Instance | null>(null)
  const [confirmCancel, setConfirmCancel] = useState<{
    pid?: number
    token?: string
    description: string
  } | null>(null)

  const { data, dataUpdatedAt, isLoading } = useQuery({
    queryKey: ["system-stats"],
    queryFn: async () => (await api.get<StatsResponse>("/v1/system/stats")).data,
    refetchInterval: 4000,
  })

  // Synchronize selected mediaworker with latest polled data
  const currentMediaworker =
    selectedMediaworker &&
    data?.instances.find(
      (i) => i.service === selectedMediaworker.service && i.consumer === selectedMediaworker.consumer,
    )
  const activeModalInstance = currentMediaworker || selectedMediaworker

  const cancelMutation = useMutation({
    mutationFn: async ({ pid, token }: { pid?: number; token?: string }) => {
      return api.post("/v1/system/instances/media/cancel", { pid, token })
    },
    onSuccess: () => {
      toastSuccess(tr("common:cancelSignalSent"))
      void qc.invalidateQueries({ queryKey: ["system-stats"] })
      setConfirmCancel(null)
    },
    onError: (e: unknown) => {
      toastError(tr("system:errorSendingTheCancelSignal"), getErrorDetail(e))
    },
  })

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{tr("common:instances")}</h2>
        <p className="text-sm text-muted-foreground">{tr("system:liveBillingMediaLuaSchedulerProcessesByHeartbeat")}</p>
      </div>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("system:service")}</TableHead>
              <TableHead>{tr("system:instance2")}</TableHead>
              <TableHead>{tr("common:status")}</TableHead>
              <TableHead>{tr("system:uptime2")}</TableHead>
              <TableHead>{tr("system:cpu")}</TableHead>
              <TableHead>{tr("system:rss")}</TableHead>
              <TableHead className="w-[140px] text-right">{tr("system:subprocesses")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">{tr("common:loading2")}</TableCell>
              </TableRow>
            )}
            {!isLoading && (data?.instances.length ?? 0) === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">{tr("system:noLiveInstances")}</TableCell>
              </TableRow>
            )}
            {data?.instances.map((i) => {
              const id = `${i.service}:${i.consumer}`
              const subCount = i.subprocesses?.length ?? 0
              const isMedia = i.service === "media"

              return (
                <TableRow
                  key={id}
                  className={isMedia ? "cursor-pointer hover:bg-muted/50 transition-colors" : ""}
                  onClick={isMedia ? () => setSelectedMediaworker(i) : undefined}
                >
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-1.5">
                      {SERVICE_LABEL[i.service] ?? i.service}
                      {i.current_job && (
                        <span className="flex size-2 rounded-full bg-amber-500 animate-pulse" title={tr("system:processing")} />
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{i.consumer}</TableCell>
                  <TableCell>
                    <Badge variant={i.online ? "outline" : "destructive"}>
                      {i.online ? "online" : "offline"}
                    </Badge>
                  </TableCell>
                  <TableCell>{fmtUptime(i.uptime_sec)}</TableCell>
                  <TableCell>{i.cpu_percent.toFixed(1)}%</TableCell>
                  <TableCell>{Math.round(i.rss_mb)} {tr("common:mb2")}</TableCell>
                  <TableCell className="text-right">
                    {isMedia ? (
                      <Button
                        variant={subCount > 0 ? "secondary" : "ghost"}
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedMediaworker(i)
                        }}
                        className="h-7 px-2.5 text-xs font-mono gap-1"
                      >
                        {subCount > 0 ? (
                          <>
                            <Activity className="size-3 text-amber-500 animate-pulse" />
                            <span>{subCount} {tr("common:pcs")}</span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">{tr("system:0Pcs")}</span>
                        )}
                      </Button>
                    ) : (
                      <span className="text-muted-foreground text-xs pr-4">—</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {/* Mediaworker Dialog */}
      <Dialog
        open={Boolean(activeModalInstance)}
        onOpenChange={(open) => !open && setSelectedMediaworker(null)}
      >
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col p-6 space-y-4">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Server className="size-5 text-primary" />
              <DialogTitle className="text-lg">{tr("system:mediaworkerInstance")} {activeModalInstance?.consumer}
              </DialogTitle>
              <Badge variant={activeModalInstance?.online ? "outline" : "destructive"} className="ml-auto">
                {activeModalInstance?.online ? "online" : "offline"}
              </Badge>
            </div>
            <DialogDescription>{tr("system:mediaConversionCompressionAndPreviewGenerationViaFFmpeg")}</DialogDescription>
          </DialogHeader>

          {activeModalInstance && (
            <div className="space-y-4 overflow-y-auto pr-1">
              {/* Metrics grid */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border bg-muted/30 p-3 space-y-1">
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                    <Clock className="size-3.5" />
                    <span>{tr("system:uptime")}</span>
                  </div>
                  <div className="font-mono text-sm font-semibold">
                    {fmtUptime(activeModalInstance.uptime_sec)}
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/30 p-3 space-y-1">
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                    <Cpu className="size-3.5" />
                    <span>{tr("system:cpuLoad")}</span>
                  </div>
                  <div className="font-mono text-sm font-semibold">
                    {activeModalInstance.cpu_percent.toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/30 p-3 space-y-1">
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                    <HardDrive className="size-3.5" />
                    <span>{tr("system:memoryRSS")}</span>
                  </div>
                  <div className="font-mono text-sm font-semibold">
                    {Math.round(activeModalInstance.rss_mb)} {tr("common:mb2")}</div>
                </div>
              </div>

              {/* Active job */}
              {activeModalInstance.current_job ? (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-card rounded-lg border text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-foreground flex items-center gap-2">
                      <span className="flex size-2 rounded-full bg-amber-500 animate-pulse" />
                      <span>{tr("system:activeTask")} {activeModalInstance.current_job.op}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {activeModalInstance.current_job.token}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground pl-4">{tr("system:inProgress")} {fmtDuration(Math.max(0, dataUpdatedAt / 1000 - activeModalInstance.current_job.started_at))}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={cancelMutation.isPending}
                    onClick={() =>
                      setConfirmCancel({
                        token: activeModalInstance.current_job?.token,
                        description: tr("system:thisStopsTheConversionTaskForToken", { arg0: activeModalInstance.current_job?.token }),
                      })
                    }
                    className="gap-1.5 h-8 text-xs"
                  >
                    <XCircle className="size-3.5" />
                    <span>{tr("common:cancelConversion")}</span>
                  </Button>
                </div>
              ) : (
                <div className="text-xs text-muted-foreground bg-muted/20 border rounded-lg p-3">{tr("system:noActiveTaskTheWorkerIsWaitingFor")}</div>
              )}

              {/* Subprocesses */}
              <div className="space-y-2">
                <div className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                  <Terminal className="size-3.5 text-muted-foreground" />
                  <span>{tr("system:ffmpegFFprobeSubprocesses")}{activeModalInstance.subprocesses?.length ?? 0})
                  </span>
                </div>

                {(activeModalInstance.subprocesses?.length ?? 0) === 0 ? (
                  <div className="text-xs text-muted-foreground italic py-3 text-center border rounded-lg bg-background">{tr("system:noActiveChildProcessesFFmpegFFprobeTheWorker")}</div>
                ) : (
                  <div className="rounded-lg border bg-background overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="text-xs">
                          <TableHead className="w-[70px]">{tr("system:pid")}</TableHead>
                          <TableHead className="w-[90px]">{tr("system:process")}</TableHead>
                          <TableHead>{tr("system:commandAndParameters")}</TableHead>
                          <TableHead className="w-[60px]">{tr("system:cpu")}</TableHead>
                          <TableHead className="w-[80px]">{tr("system:memory")}</TableHead>
                          <TableHead className="w-[80px]">{tr("common:time")}</TableHead>
                          <TableHead className="w-[100px] text-right">{tr("common:action")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {activeModalInstance.subprocesses?.map((sub) => (
                          <TableRow key={sub.pid} className="text-xs font-mono">
                            <TableCell>{sub.pid}</TableCell>
                            <TableCell className="font-sans font-medium">{sub.name}</TableCell>
                            <TableCell
                              className="text-muted-foreground text-[11px] truncate max-w-[280px]"
                              title={sub.cmdline}
                            >
                              {sub.cmdline}
                            </TableCell>
                            <TableCell>{sub.cpu_percent.toFixed(1)}%</TableCell>
                            <TableCell>{sub.rss_mb.toFixed(1)} {tr("common:mb2")}</TableCell>
                            <TableCell>{fmtDuration(sub.running_sec)}</TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={cancelMutation.isPending}
                                onClick={() =>
                                  setConfirmCancel({
                                    pid: sub.pid,
                                    token: activeModalInstance.current_job?.token,
                                    description: tr("system:theSubprocessPIDWillBeTerminated", { arg0: sub.pid, arg1: sub.name }),
                                  })
                                }
                                className="h-7 px-2 text-[11px] gap-1 font-sans"
                              >
                                <XCircle className="size-3" />
                                <span>{tr("common:cancel2")}</span>
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation AlertDialog for cancel */}
      <AlertDialog open={Boolean(confirmCancel)} onOpenChange={(open) => !open && setConfirmCancel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("system:cancellationConfirmation")}</AlertDialogTitle>
            <AlertDialogDescription>{confirmCancel?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("common:close")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
              disabled={cancelMutation.isPending}
              onClick={() => {
                if (confirmCancel) {
                  cancelMutation.mutate({
                    pid: confirmCancel.pid,
                    token: confirmCancel.token,
                  })
                }
              }}
            >{tr("system:confirmCancellation")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
