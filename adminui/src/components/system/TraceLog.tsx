import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/api"
import { getErrorDetail } from "@/lib/api-error"

/** 一次请求或任务运行的日志（按 Trace ID 收集，保存 3 天）。 */
export function TraceLog({ traceId }: { traceId: string }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ["system-trace", traceId],
    retry: false,
    queryFn: async () =>
      (await api.get<{ trace_id: string; lines: string[] }>(`/v1/system/traces/${encodeURIComponent(traceId)}`)).data,
  })

  if (isLoading) return <p className="text-xs text-muted-foreground">Загрузка журнала…</p>
  if (error) return <p className="text-xs text-destructive">{getErrorDetail(error) || "Не удалось загрузить журнал"}</p>
  return (
    <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border/60 bg-muted/30 p-3 font-mono text-[11px]">
      {data?.lines.length ? data.lines.join("\n") : "Журнал не найден или уже удалён (хранится 3 дня)"}
    </pre>
  )
}
