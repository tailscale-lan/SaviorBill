import { formatLocal, getLocale, translate } from "@/i18n"

type TaskTime = number | string | Date | null | undefined
const clock: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
}

// Live events use Unix seconds. The archive uses ISO timestamps.
export function formatTaskTime(ts: TaskTime): string {
  if (ts == null || ts === "") return "—"
  return formatLocal(typeof ts === "number" ? ts * 1000 : ts, "time", clock)
}

export function formatTaskDateTime(ts: TaskTime): string {
  if (ts == null || ts === "") return "—"
  return formatLocal(typeof ts === "number" ? ts * 1000 : ts, "dateTime", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...clock,
  })
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—"
  const hours = String(Math.floor(ms / 3600000)).padStart(2, "0")
  const minutes = String(Math.floor(ms / 60000) % 60).padStart(2, "0")
  const seconds = ((ms % 60000) / 1000).toLocaleString(getLocale(), {
    minimumIntegerDigits: 2,
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })
  const elapsed = [hours, minutes, seconds].join(":")
  const amount = ms.toLocaleString(getLocale())
  return ms < 1000
    ? translate("system:ms3", { arg0: amount, arg1: elapsed })
    : translate("system:ms4", { arg0: elapsed, arg1: amount })
}

export const STATE_VARIANT: Record<string, "outline" | "secondary" | "destructive" | "default"> = {
  ready: "outline",
  processing: "secondary",
  queued: "secondary",
  running: "secondary",
  success: "default",
  failed: "destructive",
  error: "destructive",
  timeout: "destructive",
}

export function taskStatus(status: string) {
  switch (status) {
    case "ready": return translate("system:taskReady")
    case "processing": return translate("system:processing")
    case "queued": return translate("common:queued")
    case "running": return translate("system:running")
    case "success": return translate("system:success")
    case "failed": return translate("system:failed")
    case "error": return translate("common:error2")
    case "timeout": return translate("system:timeout")
    default: return status
  }
}

export function taskKind(kind: string) {
  switch (kind) {
    case "media": return translate("system:media")
    case "lua": return translate("common:lua")
    case "billing": return translate("system:billing2")
    default: return kind
  }
}
