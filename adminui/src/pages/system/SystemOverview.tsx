import { formatLocal } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { api } from "@/api/api.ts"
import { ChartCardBody } from "@/components/charts/ChartCard"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadsnui/card"

interface ServiceTotal {
  count: number
  cpu_percent: number
  rss_mb: number
}

interface StatsResponse {
  instances: unknown[]
  totals_by_service: Record<string, ServiceTotal>
  grand_total: ServiceTotal
}

const SERVICE_LABEL: Record<string, string> = {
  billing: "Billing",
  media: "Mediaworker",
  lua: "Lua",
  scheduler: "Scheduler",
}

// Живые "последние N точек" без сохранения истории на backend — проще и
// достаточно для наблюдения за трендом прямо сейчас (см. IMPLEMENTATION_PLAN.md
// §2: явно решили не персистить историю метрик).
const MAX_POINTS = 30
const POLL_MS = 4000

interface ChartPoint {
  t: string
  cpu: number
  rss: number
}

export function SystemOverview() {
  const { t: tr } = useTranslation()
  const [points, setPoints] = useState<ChartPoint[]>([])

  const { data } = useQuery({
    queryKey: ["system-stats"],
    queryFn: async () => (await api.get<StatsResponse>("/v1/system/stats")).data,
    refetchInterval: POLL_MS,
  })

  useEffect(() => {
    if (!data) return
    setPoints((prev) => {
      const next = [
        ...prev,
        {
          t: formatLocal(new Date(), "time"),
          cpu: Math.round(data.grand_total.cpu_percent * 10) / 10,
          rss: Math.round(data.grand_total.rss_mb),
        },
      ]
      return next.slice(-MAX_POINTS)
    })
  }, [data])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{tr("system:totalInstances")}</CardDescription>
            <CardTitle className="text-2xl">{data?.grand_total.count ?? "—"}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{tr("system:totalCPU")}</CardDescription>
            <CardTitle className="text-2xl">
              {data ? `${data.grand_total.cpu_percent.toFixed(1)}%` : "—"}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{tr("system:totalRSS")}</CardDescription>
            <CardTitle className="text-2xl">
              {data ? tr("common:mb", { arg0: Math.round(data.grand_total.rss_mb) }) : "—"}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(data?.totals_by_service ?? {}).map(([svc, t]) => (
          <Card key={svc}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{SERVICE_LABEL[svc] ?? svc}</CardTitle>
              <CardDescription>{t.count} {tr("system:instanceS")}</CardDescription>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">{tr("system:cpu2")} {t.cpu_percent.toFixed(1)}{tr("system:rss2")} {Math.round(t.rss_mb)} {tr("common:mb2")}</CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("system:loadOverTime")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ChartCardBody
            data={points}
            xKey="t"
            series={[
              { key: "cpu", label: "CPU %", color: "#009080", yAxisId: "cpu" },
              { key: "rss", label: tr("system:rssMB"), color: "#0D504B", yAxisId: "rss" },
            ]}
            height={256}
          />
        </CardContent>
      </Card>
    </div>
  )
}
