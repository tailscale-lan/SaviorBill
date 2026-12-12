import { formatLocal, translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { guardReason, securityText } from "@/lib/monitoring-text"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Ban,
  Check,
  Copy,
  Lock,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  Unlock,
} from "lucide-react"

import { api } from "@/api/api.ts"
import { useAuth } from "@/hooks/use-auth"
import { toastError, toastSuccess } from "@/lib/toast"
import { TraceLog } from "@/components/system/TraceLog"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Input } from "@/components/shadsnui/input"
import { Label } from "@/components/shadsnui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadsnui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadsnui/tabs"

interface SecurityEventItem {
  id: string
  trace_id: string | null
  ray_id?: string | null
  timestamp: string
  ip: string
  scope: string
  kind: string
  action: string
  reason: string
  details: string
  user_id: number | null
  user_login: string | null
}

interface BannedIpItem {
  ip: string
  banned_at?: string
  reason?: string
  duration_sec?: number
  ttl_remaining_sec?: number
}

const ACTION_BADGES: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  plugin_guard_denied: { get label() { return translate("system:pluginGuardDenied") }, variant: "destructive" },
  rate_limit_exceeded: { get label() { return translate("system:rateLimitExceeded") }, variant: "destructive" },
  rate_limited: { get label() { return translate("system:rateLimitExceeded") }, variant: "destructive" },
  ip_guard_rate_limited: { get label() { return translate("system:ipGuardExceeded") }, variant: "destructive" },
  burst_rate_limited: { get label() { return translate("system:burstExceeded") }, variant: "destructive" },
  ip_banned: { get label() { return translate("system:ipBlocked") }, variant: "destructive" },
  ip_unbanned: { get label() { return translate("system:ipUnblocked") }, variant: "secondary" },
  scraping_detected: { get label() { return translate("system:suspiciousScraping") }, variant: "outline" },
  bruteforce_attempt: { get label() { return translate("system:bruteForceAttempt") }, variant: "destructive" },
}

export function SystemSecurityEvents() {
  const { t: tr } = useTranslation()
  const eventReason = (ev: { action: string; reason: string }) =>
    ev.action === "plugin_guard_denied" ? guardReason(ev.reason, tr) : securityText(ev.reason, tr, ACTION_BADGES)
  const { can } = useAuth()
  const qc = useQueryClient()
  const canManage = can("system.security.manage") || can("settings.security.edit") || can("system")

  const [activeTab, setActiveTab] = useState("events")
  const [filterIp, setFilterIp] = useState("")
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState("100")
  const [copiedTraceId, setCopiedTraceId] = useState<string | null>(null)

  // Manual Ban State
  const [isBanDialogOpen, setIsBanDialogOpen] = useState(false)
  const [manualIp, setManualIp] = useState("")
  const [manualDuration, setManualDuration] = useState("900")
  const [manualReason, setManualReason] = useState<string | null>(null)

  // 1. Security events
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["system-security-events", limit, filterIp],
    queryFn: async () => {
      const params = new URLSearchParams()
      params.set("limit", limit)
      if (filterIp.trim()) {
        params.set("ip", filterIp.trim())
      }
      return (await api.get<SecurityEventItem[]>(`/v1/system/security/events?${params.toString()}`)).data
    },
    refetchInterval: 10000,
  })

  // 2. Active banned IPs
  const { data: bannedIps, isLoading: isBansLoading, refetch: refetchBans, isFetching: isBansFetching } = useQuery({
    queryKey: ["system-banned-ips"],
    queryFn: async () => (await api.get<BannedIpItem[]>("/v1/system/security/banned-ips")).data,
    refetchInterval: 10000,
  })

  const banMutation = useMutation({
    mutationFn: async ({ ip, reason, duration }: { ip: string; reason: string; duration?: number }) => {
      await api.post("/v1/system/security/banned-ips", {
        ip,
        duration_sec: duration ?? 900,
        reason,
      })
    },
    onSuccess: () => {
      toastSuccess(tr("system:ipAddressBlocked"))
      setIsBanDialogOpen(false)
      setManualIp("")
      setManualReason(null)
      void qc.invalidateQueries({ queryKey: ["system-security-events"] })
      void qc.invalidateQueries({ queryKey: ["system-banned-ips"] })
    },
    onError: () => toastError(tr("system:failedToBlockTheIP")),
  })

  const unbanMutation = useMutation({
    mutationFn: async (ip: string) => {
      await api.delete(`/v1/system/security/banned-ips/${encodeURIComponent(ip)}`)
    },
    onSuccess: () => {
      toastSuccess(tr("system:ipAddressUnblocked"))
      void qc.invalidateQueries({ queryKey: ["system-security-events"] })
      void qc.invalidateQueries({ queryKey: ["system-banned-ips"] })
    },
    onError: () => toastError(tr("system:failedToUnblockTheIP")),
  })

  const [traceId, setTraceId] = useState<string | null>(null)

  const copyTraceId = (traceId: string) => {
    navigator.clipboard.writeText(traceId)
    setCopiedTraceId(traceId)
    setTimeout(() => setCopiedTraceId(null), 2000)
    toastSuccess(tr("system:traceIDCopied"))
  }

  const filteredEvents = data?.filter((ev) => {
    if (!search.trim()) return true
    const q = search.toLowerCase()
    const tid = ev.trace_id || ev.ray_id || ""
    return (
      ev.ip.toLowerCase().includes(q) ||
      tid.toLowerCase().includes(q) ||
      ev.action.toLowerCase().includes(q) ||
      ev.reason.toLowerCase().includes(q) ||
      ev.details?.toLowerCase().includes(q) ||
      eventReason(ev).toLowerCase().includes(q) ||
      securityText(ev.details, tr).toLowerCase().includes(q) ||
      ACTION_BADGES[ev.action]?.label.toLowerCase().includes(q) ||
      ev.scope.toLowerCase().includes(q) ||
      (ev.user_login && ev.user_login.toLowerCase().includes(q))
    )
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <ShieldAlert className="size-5 text-amber-500" />{tr("system:securityOperationsSecOps")}</h2>
          <p className="text-sm text-muted-foreground">{tr("system:logOfLimitViolationsAndSecurityEventsAnd")}</p>
        </div>

        <div className="flex items-center gap-2">
          {canManage && (
            <Button size="sm" variant="destructive" onClick={() => setIsBanDialogOpen(true)}>
              <Lock className="size-3.5 mr-1" />{tr("system:blockIP")}</Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refetch()
              void refetchBans()
            }}
            disabled={isFetching || isBansFetching}
          >
            <RefreshCw className={`size-3.5 mr-1 ${isFetching || isBansFetching ? "animate-spin" : ""}`} />{tr("common:refresh")}</Button>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="mb-4">
          <TabsTrigger value="events" className="flex items-center gap-2">
            <ShieldAlert className="size-4" />{tr("system:eventLog")}{data && data.length > 0 && (
              <Badge variant="secondary" className="text-xs px-1.5 py-0">
                {data.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="bans" className="flex items-center gap-2">
            <Ban className="size-4 text-destructive" />{tr("system:blockedIPs")}{bannedIps && bannedIps.length > 0 && (
              <Badge variant="destructive" className="text-xs px-1.5 py-0">
                {bannedIps.length}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: EVENTS */}
        <TabsContent value="events" className="space-y-4">
          {/* Панель фильтрации */}
          <div className="flex flex-col sm:flex-row items-center gap-2">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder={tr("system:searchByReasonActionUserOrTraceID")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 h-9"
              />
            </div>

            <div className="w-full sm:w-48">
              <Input
                placeholder={tr("system:filterByIP")}
                value={filterIp}
                onChange={(e) => setFilterIp(e.target.value)}
                className="h-9"
              />
            </div>

            <div className="w-full sm:w-32">
              <Select value={limit} onValueChange={(v) => v && setLimit(v)}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="50">{tr("system:50Records")}</SelectItem>
                  <SelectItem value="100">{tr("system:100Records")}</SelectItem>
                  <SelectItem value="200">{tr("system:200Records")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Таблица событий */}
          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("system:timeUTCMSK")}</TableHead>
                  <TableHead>{tr("common:action")}</TableHead>
                  <TableHead>{tr("system:ipAddress")}</TableHead>
                  <TableHead>{tr("system:scopeCategory")}</TableHead>
                  <TableHead>{tr("system:reasonAndDetails")}</TableHead>
                  <TableHead>{tr("common:user")}</TableHead>
                  <TableHead>{tr("system:traceID")}</TableHead>
                  <TableHead className="w-24 text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">{tr("system:loadingSecurityLog")}</TableCell>
                  </TableRow>
                )}
                {filteredEvents?.length === 0 && !isLoading && (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">{tr("system:noSecurityEventsRecorded")}</TableCell>
                  </TableRow>
                )}
                {filteredEvents?.map((ev) => {
                  const badgeDef = ACTION_BADGES[ev.action] ?? {
                    label: ev.action,
                    variant: "secondary" as const,
                  }
                  const tid = ev.trace_id || ev.ray_id

                  return (
                    <TableRow key={ev.id}>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatLocal(new Date(ev.timestamp), "dateTime")}
                      </TableCell>
                      <TableCell>
                        <Badge variant={badgeDef.variant}>{badgeDef.label}</Badge>
                      </TableCell>
                      <TableCell>
                        <span className="font-mono text-xs font-semibold">{ev.ip}</span>
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-medium">{ev.scope}</div>
                        <code className="text-[10px] text-muted-foreground">{ev.kind}</code>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium">{eventReason(ev)}</div>
                        {ev.details && (
                          <div className="text-xs text-muted-foreground line-clamp-1">{securityText(ev.details, tr)}</div>
                        )}
                      </TableCell>
                      <TableCell>
                        {ev.user_login ? (
                          <span className="text-xs font-medium">
                            {ev.user_login} {tr("system:id")} {ev.user_id})
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {tid ? (
                          <button
                            type="button"
                            onClick={() => copyTraceId(tid)}
                            className="inline-flex items-center gap-1 font-mono text-[11px] bg-muted hover:bg-muted/80 px-1.5 py-0.5 rounded cursor-pointer transition-colors max-w-[120px] truncate"
                            title={tr("system:clickToCopyTraceID", { arg0: tid })}
                          >
                            <span className="truncate">{tid.slice(0, 8)}…{tid.slice(-6)}</span>
                            {copiedTraceId === tid ? (
                              <Check className="size-3 text-emerald-500 shrink-0" />
                            ) : (
                              <Copy className="size-3 text-muted-foreground shrink-0" />
                            )}
                          </button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {tid && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs"
                            title={tr("system:requestLog2")}
                            onClick={() => setTraceId(tid)}
                          >
                            <ScrollText className="size-3 mr-1" />{tr("common:log")}</Button>
                        )}
                        {canManage && ev.action !== "ip_banned" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-destructive hover:bg-destructive/10"
                            title={tr("system:blockIPFor15Min")}
                            onClick={() =>
                              banMutation.mutate({
                                ip: ev.ip,
                                reason: tr("system:blockOnEvent", { arg0: ev.action }),
                                duration: 900,
                              })
                            }
                            disabled={banMutation.isPending}
                          >
                            <Lock className="size-3 mr-1" />{tr("system:ban")}</Button>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* TAB 2: BANNED IPS */}
        <TabsContent value="bans" className="space-y-4">
          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("system:ipAddress")}</TableHead>
                  <TableHead>{tr("system:blockTime")}</TableHead>
                  <TableHead>{tr("common:reason")}</TableHead>
                  <TableHead>{tr("system:remainingTTL")}</TableHead>
                  <TableHead className="w-32 text-right">{tr("common:action")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isBansLoading && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">{tr("system:loadingBlockList")}</TableCell>
                  </TableRow>
                )}
                {bannedIps?.length === 0 && !isBansLoading && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">{tr("system:noActiveIPBlocksTheSystemIsRunning")}</TableCell>
                  </TableRow>
                )}
                {bannedIps?.map((item) => {
                  const remSec = item.ttl_remaining_sec ?? 0
                  const remMin = Math.ceil(remSec / 60)
                  return (
                    <TableRow key={item.ip}>
                      <TableCell>
                        <span className="font-mono text-sm font-semibold text-destructive">
                          {item.ip}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {item.banned_at ? formatLocal(new Date(item.banned_at), "dateTime") : "—"}
                      </TableCell>
                      <TableCell className="text-sm">
                        {securityText(item.reason, tr, ACTION_BADGES) || tr("system:autoBanLimitsExceeded")}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {remSec > 0 ? tr("system:minS", { arg0: remMin, arg1: remSec }) : tr("system:noExpiryExpires")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {canManage && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs hover:bg-emerald-500/10 hover:text-emerald-500 hover:border-emerald-500/30"
                            title={tr("system:unblockIP")}
                            onClick={() => unbanMutation.mutate(item.ip)}
                            disabled={unbanMutation.isPending}
                          >
                            <Unlock className="size-3 mr-1" />{tr("system:unban")}</Button>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      {/* Модалка ручной блокировки IP */}
      <Dialog open={Boolean(traceId)} onOpenChange={(open) => !open && setTraceId(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{tr("system:requestLog2")}</DialogTitle>
            <DialogDescription className="font-mono text-xs">{traceId}</DialogDescription>
          </DialogHeader>
          {traceId && <TraceLog traceId={traceId} />}
        </DialogContent>
      </Dialog>

      <Dialog open={isBanDialogOpen} onOpenChange={setIsBanDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("system:blockIPAddress")}</DialogTitle>
            <DialogDescription>{tr("system:aBlockedIPWillBeRejectedByThe")}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="ban-ip">{tr("system:ipAddress")}</Label>
              <Input
                id="ban-ip"
                placeholder={tr("system:forExample1985110042")}
                value={manualIp}
                onChange={(e) => setManualIp(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ban-duration">{tr("common:blockDuration")}</Label>
              <Select value={manualDuration} onValueChange={(val) => val && setManualDuration(val)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="300">{tr("system:5Minutes300S")}</SelectItem>
                  <SelectItem value="900">{tr("system:15Minutes900S")}</SelectItem>
                  <SelectItem value="3600">{tr("system:1Hour3600S")}</SelectItem>
                  <SelectItem value="86400">{tr("system:24Hours1Day")}</SelectItem>
                  <SelectItem value="604800">{tr("common:7Days")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ban-reason">{tr("system:blockReason")}</Label>
              <Input
                id="ban-reason"
                placeholder={tr("system:manualBlockByAnOperator")}
                value={manualReason ?? tr("system:manualBlockByAnOperator")}
                onChange={(e) => setManualReason(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsBanDialogOpen(false)}>{tr("common:cancel")}</Button>
            <Button
              variant="destructive"
              disabled={!manualIp.trim() || banMutation.isPending}
              onClick={() =>
                banMutation.mutate({
                  ip: manualIp.trim(),
                  duration: Number(manualDuration),
                  reason: manualReason === null ? tr("system:manualBlockByAnOperator") : manualReason.trim() || tr("system:manualBlock"),
                })
              }
            >{tr("common:block")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
