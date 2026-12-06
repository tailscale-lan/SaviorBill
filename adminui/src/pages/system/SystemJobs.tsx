import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ListChecks, Play, RefreshCw, Search } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error"
import { toastError, toastSuccess } from "@/lib/toast"
import { useAuth } from "@/hooks/use-auth"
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

interface JobEntry {
  name: string
  last_run: number | null
}

function fmt(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—"
  const d = typeof value === "number" ? new Date(value * 1000) : new Date(value)
  return d.toLocaleString()
}

// 插件后台任务，以及按 Trace ID 查请求日志。
export function SystemJobs() {
  const { can } = useAuth()
  const canManage = can("system.jobs.manage")
  const [traceInput, setTraceInput] = useState("")
  const [traceId, setTraceId] = useState<string | null>(null)

  const { data, refetch, isFetching } = useQuery({
    queryKey: ["system-jobs"],
    queryFn: async () => (await api.get<JobEntry[]>("/v1/system/jobs")).data,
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

  const openTrace = (id: string) => setTraceId(id.trim().toLowerCase())

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <ListChecks className="size-5 text-primary" />
            Задачи и журнал
          </h2>
          <p className="text-sm text-muted-foreground">
            Фоновые задачи плагинов и журнал отдельного запроса.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`size-3.5 mr-1 ${isFetching ? "animate-spin" : ""}`} />
          Обновить
        </Button>
      </div>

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
              {data?.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="py-6 text-center text-sm text-muted-foreground">
                    Плагины не зарегистрировали фоновых задач
                  </TableCell>
                </TableRow>
              )}
              {data?.map((j) => (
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
          Trace ID есть в заголовке ответа X-Trace-Id; журнал хранится 3 дня.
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
