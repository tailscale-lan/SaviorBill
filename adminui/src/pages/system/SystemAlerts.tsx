import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { BellRing, Play, RefreshCw, Search } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error"
import { toastError, toastSuccess } from "@/lib/toast"
import { useAuth } from "@/hooks/use-auth"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Input } from "@/components/shadsnui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadsnui/table"

interface ComponentStatus {
  component: string
  title: string
  ok: boolean
  message: string
  trace_id: string | null
  updated_at: string
  last_ok_at: string | null
}

interface AlertEntry {
  id: number
  kind: string
  component: string
  title: string
  message: string
  trace_id: string | null
  notified: boolean
  created_at: string
}

interface JobEntry {
  name: string
  last_run: number | null
}

interface AlertsOverview {
  components: ComponentStatus[]
  alerts: AlertEntry[]
  jobs: JobEntry[]
}

function fmt(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—"
  const d = typeof value === "number" ? new Date(value * 1000) : new Date(value)
  return d.toLocaleString()
}

function TraceLink({ id, onOpen }: { id: string | null; onOpen: (id: string) => void }) {
  if (!id) return <span className="text-xs text-muted-foreground">—</span>
  return (
    <button
      type="button"
      onClick={() => onOpen(id)}
      className="font-mono text-[11px] text-primary hover:underline cursor-pointer"
    >
      {id.slice(0, 8)}…{id.slice(-6)}
    </button>
  )
}

// 组件状态、告警、插件后台任务，以及按 Trace ID 查请求日志。
export function SystemAlerts() {
  const { can } = useAuth()
  const canManage = can("system.alerts.manage")
  const [traceInput, setTraceInput] = useState("")
  const [traceId, setTraceId] = useState<string | null>(null)

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["system-alerts"],
    queryFn: async () => (await api.get<AlertsOverview>("/v1/system/alerts")).data,
    refetchInterval: 15000,
  })

  const trace = useQuery({
    queryKey: ["system-trace", traceId],
    enabled: Boolean(traceId),
    retry: false,
    queryFn: async () =>
      (await api.get<{ trace_id: string; lines: string[] }>(`/v1/system/traces/${traceId}`)).data,
  })

  const runJob = useMutation({
    mutationFn: async (name: string) => (await api.post(`/v1/system/jobs/${name}/run`)).data,
    onSuccess: () => {
      toastSuccess("Задача выполнена")
      refetch()
    },
    onError: (err) => toastError(getErrorDetail(err) || "Не удалось запустить задачу"),
  })

  const openTrace = (id: string) => {
    setTraceInput(id)
    setTraceId(id.trim().toLowerCase())
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <BellRing className="size-5 text-primary" />
            Состояние и тревоги
          </h2>
          <p className="text-sm text-muted-foreground">
            Итог последнего запуска каждой подсистемы, тревоги администраторам и фоновые задачи плагинов.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`size-3.5 mr-1 ${isFetching ? "animate-spin" : ""}`} />
          Обновить
        </Button>
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Подсистемы</h3>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Подсистема</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead>Описание</TableHead>
                <TableHead>Обновлено</TableHead>
                <TableHead>Последний успех</TableHead>
                <TableHead className="text-right">Trace ID</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                    Загрузка…
                  </TableCell>
                </TableRow>
              )}
              {data?.components.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                    Нет данных
                  </TableCell>
                </TableRow>
              )}
              {data?.components.map((c) => (
                <TableRow key={c.component}>
                  <TableCell>
                    <div className="text-sm font-medium">{c.title}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{c.component}</div>
                  </TableCell>
                  <TableCell>
                    {c.ok ? <Badge variant="outline">Норма</Badge> : <Badge variant="destructive">Сбой</Badge>}
                  </TableCell>
                  <TableCell className="text-sm max-w-[420px] whitespace-pre-wrap break-words">
                    {c.message || "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{fmt(c.updated_at)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{fmt(c.last_ok_at)}</TableCell>
                  <TableCell className="text-right">
                    <TraceLink id={c.trace_id} onOpen={openTrace} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Последние тревоги</h3>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Время</TableHead>
                <TableHead>Тревога</TableHead>
                <TableHead>Письмо</TableHead>
                <TableHead className="text-right">Trace ID</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.alerts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">
                    Тревог нет
                  </TableCell>
                </TableRow>
              )}
              {data?.alerts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap align-top">
                    {fmt(a.created_at)}
                  </TableCell>
                  <TableCell className="max-w-[560px]">
                    <div className="text-sm font-medium">{a.title}</div>
                    <div className="text-xs text-muted-foreground whitespace-pre-wrap break-words">{a.message}</div>
                  </TableCell>
                  <TableCell className="align-top">
                    {a.notified ? <Badge variant="outline">Отправлено</Badge> : <Badge variant="secondary">Нет</Badge>}
                  </TableCell>
                  <TableCell className="text-right align-top">
                    <TraceLink id={a.trace_id} onOpen={openTrace} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Фоновые задачи плагинов</h3>
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Задача</TableHead>
                <TableHead>Последний запуск</TableHead>
                <TableHead className="text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.jobs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="py-6 text-center text-sm text-muted-foreground">
                    Плагины не зарегистрировали фоновых задач
                  </TableCell>
                </TableRow>
              )}
              {data?.jobs.map((j) => (
                <TableRow key={j.name}>
                  <TableCell className="font-mono text-xs">{j.name}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{fmt(j.last_run)}</TableCell>
                  <TableCell className="text-right">
                    {canManage && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={runJob.isPending}
                        onClick={() => runJob.mutate(j.name)}
                      >
                        {runJob.isPending && runJob.variables === j.name ? (
                          <RefreshCw className="animate-spin" />
                        ) : (
                          <Play />
                        )}
                        Запустить
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Журнал запроса по Trace ID</h3>
        <p className="text-xs text-muted-foreground">
          Trace ID есть в письме и списке тревог и в заголовке ответа X-Trace-Id; журнал хранится 3 дня.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (traceInput.trim()) openTrace(traceInput)
          }}
        >
          <Input
            value={traceInput}
            onChange={(e) => setTraceInput(e.target.value)}
            placeholder="Trace ID"
            className="h-9 font-mono"
          />
          <Button type="submit" variant="outline" size="sm" className="h-9">
            <Search />
            Найти
          </Button>
        </form>
        {traceId && trace.isError && (
          <p className="text-sm text-destructive">{getErrorDetail(trace.error) || "Не удалось загрузить"}</p>
        )}
        {traceId && trace.data && (
          <pre className="rounded-lg border bg-muted/30 p-3 text-xs max-h-[420px] overflow-auto whitespace-pre-wrap break-all">
            {trace.data.lines.length ? trace.data.lines.join("\n") : "Журнал запроса не найден"}
          </pre>
        )}
      </section>
    </div>
  )
}
