import { translate, formatLocal } from "@/i18n"
/** Общие форматтеры для карточек/модалок медиа-галереи (§5, ProfileMediaSection). */

export const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  ready: "default",
  processing: "secondary",
  queued: "secondary",
  failed: "destructive",
  error: "destructive",
}

export const STATUS_LABEL: Record<string, string> = {
  get ready() { return translate("common:done") },
  get processing() { return translate("common:processing") },
  get queued() { return translate("common:queued") },
  get failed() { return translate("common:error") },
  get error() { return translate("common:error") },
}

export function fmtSize(bytes: number | null | undefined): string {
  if (!bytes) return "—"
  if (bytes < 1024 * 1024) return translate("common:kb", { arg0: Math.round(bytes / 1024) })
  return translate("common:mb", { arg0: (bytes / (1024 * 1024)).toFixed(1) })
}

export function fmtDateTime(iso: string): string {
  return formatLocal(iso, "dateTime", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** Человекочитаемый ETA конвертации (секунды -> "≈2 мин 30 с"). */
export function fmtEta(sec: number | null | undefined): string | null {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return null
  if (sec < 60) return translate("common:s", { arg0: Math.round(sec) })
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return s > 0 ? translate("common:minS", { arg0: m, arg1: s }) : translate("common:min", { arg0: m })
}

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : translate("common:s2", { arg0: s })
}

/**
 * Технические метаданные (``system_media.meta``, см. §5.7) как готовые
 * пары "подпись/значение" для панели информации в модалке превью-галереи.
 * Только техническое — без EXIF/geo, см. решение по вопросам §5.7 в плане.
 */
export function metaRows(
  meta: Record<string, number> | null | undefined,
  kind: string,
): { label: string; value: string }[] {
  if (!meta) return []
  const rows: { label: string; value: string }[] = []
  if (meta.width && meta.height) {
    rows.push({ label: translate("common:resolution"), value: `${meta.width}×${meta.height}` })
  }
  if (kind === "video") {
    if (meta.duration_sec != null) {
      rows.push({ label: translate("common:duration"), value: fmtDuration(meta.duration_sec) })
    }
    if (meta.codec) rows.push({ label: translate("common:codec"), value: String(meta.codec).toUpperCase() })
    if (meta.fps) rows.push({ label: "FPS", value: String(meta.fps) })
    if (meta.bitrate) rows.push({ label: translate("common:bitrate"), value: translate("common:kilobitsPerSecond", { rate: Math.round(meta.bitrate / 1000) }) })
  }
  return rows
}
