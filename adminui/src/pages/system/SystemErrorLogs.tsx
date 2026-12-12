import { formatLocal } from "@/i18n"
import { useTranslation } from "react-i18next"
import React, { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileCode2,
  Globe,
  RefreshCw,
  Search,
  Server,
  User,
} from "lucide-react"

import { api } from "@/api/api.ts"
import { toastSuccess } from "@/lib/toast"
import { TraceLog } from "@/components/system/TraceLog"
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

interface ErrorLogEntry {
  id: string
  trace_id: string
  ray_id?: string
  timestamp: string
  client_ip: string
  user_id: number | null
  user_login: string | null
  user_role?: string | null
  method: string
  path: string
  query_params?: string
  status_code: number
  duration_ms?: number
  user_agent?: string
  referer?: string
  exception_type?: string
  error_detail: string
  instance_id: string
}

function getStatusBadge(code: number) {
  if (code >= 500) {
    return <Badge variant="destructive" className="font-mono">{code}</Badge>
  }
  if (code === 404) {
    return <Badge variant="outline" className="font-mono text-muted-foreground border-dashed">{code}</Badge>
  }
  if (code === 401 || code === 403) {
    return <Badge variant="secondary" className="font-mono">{code}</Badge>
  }
  return <Badge variant="outline" className="font-mono">{code}</Badge>
}

export function SystemErrorLogs() {
  const { t: tr } = useTranslation()
  const [statusCodeFilter, setStatusCodeFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState("100")
  const [copiedTraceId, setCopiedTraceId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [modalEntry, setModalEntry] = useState<ErrorLogEntry | null>(null)

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["system-error-logs", statusCodeFilter, limit, search],
    queryFn: async () => {
      const params = new URLSearchParams()
      params.set("limit", limit)
      if (statusCodeFilter !== "all") {
        params.set("status_code", statusCodeFilter)
      }
      if (search.trim()) {
        params.set("search", search.trim())
      }
      return (await api.get<ErrorLogEntry[]>(`/v1/system/errors?${params.toString()}`)).data
    },
    refetchInterval: 10000,
  })

  const copyTraceId = (traceId: string) => {
    navigator.clipboard.writeText(traceId)
    setCopiedTraceId(traceId)
    setTimeout(() => setCopiedTraceId(null), 2000)
    toastSuccess(tr("system:traceIDCopied"))
  }

  const toggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id))
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Bug className="size-5 text-destructive" />{tr("system:apiErrorLog4xx5xx")}</h2>
          <p className="text-sm text-muted-foreground">{tr("system:recordsFailuresAndRejectedRequestsWithTheInstance")}</p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`size-3.5 mr-1 ${isFetching ? "animate-spin" : ""}`} />{tr("common:refresh")}</Button>
        </div>
      </div>

      {/* Панель фильтров */}
      <div className="flex flex-col sm:flex-row items-center gap-2">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            placeholder={tr("system:searchByPathIPTraceIDUserOr")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9"
          />
        </div>

        <div className="w-full sm:w-48">
          <Select value={statusCodeFilter} onValueChange={(v) => v && setStatusCodeFilter(v)}>
            <SelectTrigger className="h-9">
              <SelectValue>
                {statusCodeFilter === "all"
                  ? tr("system:allStatuses4xx5xx")
                  : statusCodeFilter}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tr("system:allStatuses4xx5xx")}</SelectItem>
              <SelectItem value="500">{tr("system:500ServerError")}</SelectItem>
              <SelectItem value="404">{tr("system:404NotFound")}</SelectItem>
              <SelectItem value="422">{tr("system:422ValidationError")}</SelectItem>
              <SelectItem value="403">{tr("system:403Forbidden")}</SelectItem>
              <SelectItem value="401">{tr("system:401Unauthorized")}</SelectItem>
              <SelectItem value="429">{tr("system:429TooManyRequests")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="w-full sm:w-36">
          <Select value={limit} onValueChange={(v) => v && setLimit(v)}>
            <SelectTrigger className="h-9">
              <SelectValue>{tr("system:records", { arg0: limit })}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="50">{tr("system:50Records")}</SelectItem>
              <SelectItem value="100">{tr("system:100Records")}</SelectItem>
              <SelectItem value="200">{tr("system:200Records")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Таблица журнала ошибок */}
      <div className="rounded-lg border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>{tr("system:timeUTCMSK")}</TableHead>
              <TableHead>{tr("common:status")}</TableHead>
              <TableHead>{tr("system:methodAndPath")}</TableHead>
              <TableHead>{tr("system:clientIP")}</TableHead>
              <TableHead>{tr("common:user")}</TableHead>
              <TableHead>{tr("system:latency")}</TableHead>
              <TableHead className="text-right">{tr("system:traceID")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">{tr("system:loadingErrorLog")}</TableCell>
              </TableRow>
            )}
            {data?.length === 0 && !isLoading && (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">{tr("system:noErrorsFoundForTheSelectedFilters")}</TableCell>
              </TableRow>
            )}
            {data?.map((err) => {
              const isExpanded = expandedId === err.id
              const tid = err.trace_id || err.ray_id || ""

              return (
                <React.Fragment key={err.id}>
                  {/* Основная строка ошибки */}
                  <TableRow
                    className={`cursor-pointer transition-colors ${
                      isExpanded ? "bg-muted/40 font-medium" : "hover:bg-muted/50"
                    }`}
                    onClick={() => toggleExpand(err.id)}
                  >
                    <TableCell className="p-2 text-center text-muted-foreground">
                      {isExpanded ? (
                        <ChevronDown className="size-4 inline text-primary transition-transform" />
                      ) : (
                        <ChevronRight className="size-4 inline text-muted-foreground/60 transition-transform" />
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap font-mono">
                      {formatLocal(new Date(err.timestamp), "dateTime")}
                    </TableCell>
                    <TableCell>{getStatusBadge(err.status_code)}</TableCell>
                    <TableCell className="max-w-[260px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-xs font-semibold px-1 py-0.5 rounded bg-muted shrink-0">
                          {err.method}
                        </span>
                        <code className="text-xs font-mono font-medium text-foreground truncate" title={err.path}>
                          {err.path}
                        </code>
                        {err.query_params && (
                          <span className="text-[11px] text-muted-foreground font-mono truncate max-w-[120px] shrink-0">
                            ?{err.query_params}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-xs">{err.client_ip}</span>
                    </TableCell>
                    <TableCell>
                      {err.user_login ? (
                        <span className="text-xs font-medium">
                          {err.user_login}
                          {err.user_role && (
                            <Badge variant="outline" className="ml-1 text-[10px] py-0 px-1">
                              {err.user_role}
                            </Badge>
                          )}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {err.duration_ms !== undefined && err.duration_ms > 0 ? (
                        <span
                          className={`text-xs font-mono ${
                            err.duration_ms > 1000
                              ? "text-red-500 font-semibold"
                              : err.duration_ms > 300
                              ? "text-amber-500"
                              : "text-muted-foreground"
                          }`}
                        >
                          {err.duration_ms} {tr("system:ms")}</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      {tid ? (
                        <button
                          type="button"
                          onClick={() => copyTraceId(tid)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] bg-muted hover:bg-muted/80 px-1.5 py-0.5 rounded cursor-pointer transition-colors max-w-[130px] truncate"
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
                  </TableRow>

                  {/* Вложенная строка деталей, раскрывающаяся ПРЯМО ПОД СТРОКОЙ */}
                  {isExpanded && (
                    <TableRow className="bg-muted/20 hover:bg-muted/20 border-b border-border">
                      <TableCell colSpan={8} className="p-0">
                        <div className="p-4 space-y-3 bg-muted/10 border-l-4 border-l-primary">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                              <FileCode2 className="size-4 text-primary" />
                              <span className="font-semibold text-sm">{tr("system:incidentDetails")} <code className="font-mono text-xs">{tid}</code>
                              </span>
                              {err.exception_type && (
                                <Badge variant="destructive" className="font-mono text-xs">
                                  {err.exception_type}
                                </Badge>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => setModalEntry(err)}
                              >
                                <ExternalLink className="size-3 mr-1" />{tr("system:openInAWindow")}</Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => setExpandedId(null)}
                              >{tr("system:collapse")}</Button>
                            </div>
                          </div>

                          {/* Сетка расширенных параметров запроса */}
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3 rounded-lg bg-card text-xs border">
                            <div className="space-y-0.5">
                              <div className="text-muted-foreground flex items-center gap-1">
                                <Server className="size-3 text-blue-500" />{tr("system:instanceContainer")}</div>
                              <div className="font-mono font-medium">{err.instance_id}</div>
                            </div>

                            <div className="space-y-0.5">
                              <div className="text-muted-foreground flex items-center gap-1">
                                <Clock className="size-3 text-emerald-500" />{tr("system:durationLatency")}</div>
                              <div className="font-mono font-medium">
                                {err.duration_ms ? tr("system:ms2", { arg0: err.duration_ms }) : tr("system:instant1Ms")}
                              </div>
                            </div>

                            <div className="space-y-0.5">
                              <div className="text-muted-foreground flex items-center gap-1">
                                <Globe className="size-3 text-purple-500" />{tr("system:clientIP2")}</div>
                              <div className="font-mono font-medium">{err.client_ip}</div>
                            </div>

                            <div className="space-y-0.5">
                              <div className="text-muted-foreground flex items-center gap-1">
                                <User className="size-3 text-amber-500" />{tr("system:user")}</div>
                              <div className="font-medium">
                                {err.user_login
                                  ? `${err.user_login}${err.user_id ? ` (id: ${err.user_id})` : ""}`
                                  : err.user_id
                                    ? tr("system:user2", { arg0: err.user_id })
                                    : tr("system:anonymousClient")}
                              </div>
                            </div>

                            {err.query_params && (
                              <div className="col-span-2 space-y-0.5">
                                <div className="text-muted-foreground">{tr("system:queryParameters")}</div>
                                <code className="font-mono text-[11px] block bg-muted p-1 rounded break-all">
                                  {err.query_params}
                                </code>
                              </div>
                            )}

                            {err.referer && (
                              <div className="col-span-2 space-y-0.5">
                                <div className="text-muted-foreground">{tr("system:refererSource")}</div>
                                <div className="font-mono text-[11px] truncate">{err.referer}</div>
                              </div>
                            )}

                            {err.user_agent && (
                              <div className="col-span-full space-y-0.5">
                                <div className="text-muted-foreground">{tr("system:userAgent")}</div>
                                <div className="font-mono text-[11px] text-muted-foreground break-all">
                                  {err.user_agent}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Тело ошибки / Сообщение */}
                          <div className="space-y-1">
                            <div className="text-xs text-muted-foreground font-medium">{tr("system:responseBodyErrorMessage")}</div>
                            <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-100 dark:bg-zinc-900 font-mono text-xs overflow-x-auto whitespace-pre-wrap max-h-56 overflow-y-auto">
                              {err.error_detail}
                            </pre>
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {/* Модальное диалоговое окно для детального разбора ошибки */}
      <Dialog open={!!modalEntry} onOpenChange={(open) => !open && setModalEntry(null)}>
        {modalEntry && (
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center gap-2">
                <Bug className="size-5 text-destructive" />
                <DialogTitle>{tr("system:apiErrorHTTP")} {modalEntry.status_code}</DialogTitle>
                {modalEntry.exception_type && (
                  <Badge variant="destructive">{modalEntry.exception_type}</Badge>
                )}
              </div>
              <DialogDescription className="font-mono text-xs">{tr("system:traceID2")} {modalEntry.trace_id || modalEntry.ray_id}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2 text-xs">
              {/* Сводка параметров */}
              <div className="grid grid-cols-2 gap-2 p-3 rounded-lg border bg-muted/40">
                <div>
                  <span className="text-muted-foreground">{tr("system:methodAndPath2")} </span>
                  <span className="font-mono font-semibold">{modalEntry.method} {modalEntry.path}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{tr("system:time")} </span>
                  <span className="font-mono">{formatLocal(new Date(modalEntry.timestamp), "dateTime")}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{tr("system:instance")} </span>
                  <span className="font-mono">{modalEntry.instance_id}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{tr("system:latency2")} </span>
                  <span className="font-mono">{modalEntry.duration_ms ?? 0} {tr("system:ms")}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{tr("system:clientIP3")} </span>
                  <span className="font-mono">{modalEntry.client_ip}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{tr("system:user")} </span>
                  <span>{modalEntry.user_login ? `${modalEntry.user_login} (${modalEntry.user_role || "user"})` : tr("system:notAuthorized")}</span>
                </div>
                {modalEntry.query_params && (
                  <div className="col-span-2">
                    <span className="text-muted-foreground">{tr("system:query")} </span>
                    <code className="font-mono break-all">{modalEntry.query_params}</code>
                  </div>
                )}
                {modalEntry.user_agent && (
                  <div className="col-span-2">
                    <span className="text-muted-foreground">{tr("system:userAgent")} </span>
                    <span className="font-mono text-[11px] break-all">{modalEntry.user_agent}</span>
                  </div>
                )}
              </div>

              {/* Тело ошибки */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-muted-foreground font-medium">
                  <span>{tr("system:errorTextCallStack")}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 text-[11px]"
                    onClick={() => {
                      navigator.clipboard.writeText(modalEntry.error_detail)
                      toastSuccess(tr("system:errorBodyCopied"))
                    }}
                  >
                    <Copy className="size-3 mr-1" />{tr("common:copy")}</Button>
                </div>
                <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-100 dark:bg-zinc-900 font-mono text-xs overflow-x-auto whitespace-pre-wrap max-h-72 overflow-y-auto">
                  {modalEntry.error_detail}
                </pre>
              </div>

              {(modalEntry.trace_id || modalEntry.ray_id) && (
                <div className="space-y-1.5">
                  <span className="text-muted-foreground font-medium">{tr("system:requestLog")}</span>
                  <TraceLog traceId={modalEntry.trace_id || modalEntry.ray_id || ""} />
                </div>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
