import { createInstance, type ResourceLanguage } from "i18next"
import LanguageDetector from "i18next-browser-languagedetector"
import { initReactI18next } from "react-i18next"
import { useEffect } from "react"

const modules = import.meta.glob<Record<string, string>>(
  "../../locales/*/*.json",
  { import: "default" }
)
const available = [
  ...new Set(Object.keys(modules).map((file) => file.split("/").at(-2)!)),
]
const supported = (import.meta.env.VITE_SUPPORTED_LOCALES || "zh-CN,en,ru")
  .split(",")
  .map((s: string) => s.trim())
  .filter((s: string) => available.includes(s)) as string[]
if (!supported.length) throw new Error("No supported languages have catalogs")
const fallback = supported.includes(import.meta.env.VITE_DEFAULT_LOCALE)
  ? import.meta.env.VITE_DEFAULT_LOCALE
  : supported[0]
const storageKey = "sb.locale"
export const i18n = createInstance()
export const getLocales = () => supported.slice()
export const getLocale = (): string => i18n.resolvedLanguage || fallback
export function localeName(locale: string) {
  if (locale === "zh-CN") return "简体中文"
  const label =
    new Intl.DisplayNames([locale], { type: "language" }).of(locale) || locale
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
}

function match(tag: string) {
  const lower = tag.toLowerCase()
  return (
    supported.find((l) => l.toLowerCase() === lower) ??
    supported.find((l) => l.toLowerCase().split("-")[0] === lower.split("-")[0])
  )
}

async function load(locale: string) {
  const entries = await Promise.all(
    Object.entries(modules)
      .filter(([file]) => file.includes("/" + locale + "/"))
      .map(
        async ([file, read]) =>
          [file.split("/").pop()!.slice(0, -5), await read()] as const
      )
  )
  return Object.fromEntries(entries) as ResourceLanguage
}

function sync(locale: string) {
  document.documentElement.lang = locale
  document.documentElement.dir = i18n.dir(locale)
  document.cookie =
    "sb_locale=" +
    encodeURIComponent(locale) +
    "; Path=/; Max-Age=31536000; SameSite=Lax"
}

export async function initI18n() {
  const detector = new LanguageDetector()
  detector.init(undefined, { lookupLocalStorage: storageKey, caches: [] })
  const order =
    import.meta.env.VITE_AUTO_DETECT_LOCALE === "false"
      ? ["localStorage"]
      : ["localStorage", "navigator"]
  const choices = order.flatMap((source) => detector.detect([source]) || [])
  const locale = choices.map(match).find(Boolean) || fallback
  const resources = await load(locale)
  await i18n.use(initReactI18next).init({
    lng: locale,
    supportedLngs: supported,
    load: "currentOnly",
    fallbackLng: false,
    resources: { [locale]: resources },
    ns: Object.keys(resources),
    defaultNS: "common",
    returnEmptyString: false,
    react: { bindI18n: "languageChanged timeZoneChanged" },
    // Keep literal {{ user.login }} and other server-side templates intact.
    interpolation: { escapeValue: false, prefix: "%{", suffix: "}" },
  })
  sync(locale)
}

let revision = 0
async function select(locale: string) {
  if (!supported.includes(locale)) return false
  const id = ++revision
  if (!i18n.hasResourceBundle(locale, "common")) {
    const resources = await load(locale)
    for (const [ns, strings] of Object.entries(resources))
      i18n.addResourceBundle(locale, ns, strings)
  }
  if (id !== revision) return false
  if (locale !== getLocale()) {
    sync(locale)
    await i18n.changeLanguage(locale)
  }
  return true
}

type SavePreference = (locale: string) => Promise<void>
let savePreference: SavePreference | undefined
let pendingPreference = Promise.resolve()

// Bind only while signed in. Do not write a guest's choice to another account.
export function useAccountLocale(
  id: number | undefined,
  locale: string | null | undefined,
  save: SavePreference
) {
  useEffect(() => {
    if (!id) return
    savePreference = (next) => save(next)
    if (locale) void select(locale)
    return () => {
      savePreference = undefined
      revision++
    }
  }, [id, locale, save])
}

export async function setLocale(locale: string) {
  const save = savePreference
  if (!(await select(locale))) return
  try {
    localStorage.setItem(storageKey, locale)
  } catch {
    /* Private browsing */
  }
  if (save && save === savePreference) {
    // Serialize rapid changes, and drop queued writes if the account has changed.
    pendingPreference = pendingPreference.then(async () => {
      if (save !== savePreference) return
      try {
        await save(locale)
      } catch {
        console.warn("Could not sync language preference")
      }
    })
    await pendingPreference
  }
}

export function translate(
  key: string,
  values?: Record<string, unknown>
): string {
  return i18n.t(key, values ?? {})
}

let zone = "Asia/Shanghai"
export function setTimeZone(next: string) {
  if (!next || next === zone) return
  try {
    new Intl.DateTimeFormat("en", { timeZone: next })
    zone = next
    if (i18n.isInitialized) i18n.emit("timeZoneChanged", zone)
  } catch {
    /* Keep the last valid site setting. */
  }
}

setTimeZone(import.meta.env.VITE_DEFAULT_TIMEZONE)

export function formatLocal(
  value: Date | string | number,
  kind: "date" | "time" | "dateTime",
  options?: Intl.DateTimeFormatOptions
) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return "—"
  const defaults: Intl.DateTimeFormatOptions = {
    ...(kind !== "time" && { dateStyle: "medium" }),
    ...(kind !== "date" && { timeStyle: "short" }),
  }
  return new Intl.DateTimeFormat(getLocale(), {
    ...(options ?? defaults),
    timeZone: zone,
  }).format(date)
}
export const formatDateTime = (value: Date | string | number) =>
  formatLocal(value, "dateTime")

function zoneParts(at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at)
  return Object.fromEntries(parts.map((p) => [p.type, p.value]))
}

/** 显示时区里的墙上时间（`YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm[:ss]`）对应的 ISO 时刻；日期输入框的值按它换算。 */
export function zonedToIso(wall: string): string {
  const [day, time = "00:00:00"] = wall.split("T")
  const [y, mo, d] = day.split("-").map(Number)
  const [h, mi, s = 0] = time.split(":").map(Number)
  const target = Date.UTC(y, mo - 1, d, h, mi, s)
  const offset = (at: number) => {
    const p = zoneParts(new Date(at))
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at
  }
  // 第二次按换算结果处的偏移再算一遍，夏令时切换附近也准确。
  const first = target - offset(target)
  return new Date(target - offset(first)).toISOString()
}

/** 某个时刻在显示时区里的 `YYYY-MM-DDTHH:mm`，用作 datetime-local 输入框的值或下限。 */
export function toZonedInput(value: Date | string | number): string {
  const p = zoneParts(new Date(value))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}
