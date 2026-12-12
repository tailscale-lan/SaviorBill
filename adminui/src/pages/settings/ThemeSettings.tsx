import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2, RotateCcw } from "lucide-react"

import { api } from "@/api/api.ts"
import { useSettingsMap } from "@/hooks/use-settings-map"
import { toastError, toastSuccess } from "@/lib/toast"
import { Button } from "@/components/shadsnui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/shadsnui/card"
import { ColorPicker, parseColor } from "@/components/shadsnui/fill-picker/color-picker"
import { Label } from "@/components/shadsnui/label"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/shadsnui/popover"
import { Skeleton } from "@/components/shadsnui/skeleton"

/** Роли цветов темы — ключи внутри JSON-настройки `ui.{scope}.theme`. */
const ADMIN_THEME_COLORS = [
  { key: "primary", get label() { return translate("settings:accent") }, fallback: "#009080" },
  { key: "primaryDark", get label() { return translate("settings:darkAccent") }, fallback: "#0C5E53" },
  { key: "surface", get label() { return translate("settings:backdrop") }, fallback: "#0D504B" },
] as const

const CLIENT_THEME_COLORS = [
  { key: "primary", get label() { return translate("settings:primaryAccent") }, fallback: "#009080" },
  { key: "accentHover", get label() { return translate("settings:hoverAccent") }, fallback: "#00A896" },
  { key: "primaryDark", get label() { return translate("settings:darkAccentShade") }, fallback: "#0C5E53" },
  { key: "background", get label() { return translate("settings:canvasBackground") }, fallback: "#0A0A0B" },
  { key: "surface", get label() { return translate("settings:cardBackground") }, fallback: "#171719" },
] as const

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (next: string) => void
}) {
  const parsed = parseColor(value) ?? parseColor("#009080")!

  return (
    <div className="flex items-center justify-between gap-4">
      <Label className="font-normal">{label}</Label>
      <Popover>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs transition-colors hover:bg-accent"
            >
              <span
                className="size-5 rounded border"
                style={{ backgroundColor: value }}
              />
              <span className="font-mono uppercase">{value}</span>
            </button>
          }
        />
        <PopoverContent align="end" className="w-auto border-0 bg-transparent p-0 shadow-none">
          <ColorPicker.Root
            value={parsed}
            onValueChange={(_next, _formatted, formats) => onChange(formats.hex)}
          >
            <ColorPicker.Area />
            <ColorPicker.Hue />
            <ColorPicker.ChannelInput />
          </ColorPicker.Root>
        </PopoverContent>
      </Popover>
    </div>
  )
}

/**
 * Цвета темы (`ui.{scope}.theme`) — раньше эту JSON-настройку можно было
 * задать только руками через Raw settings, не видя результата.
 */
export function ThemeSettings({
  scope,
  embedded,
}: {
  scope: "admin" | "client"
  embedded?: boolean
}) {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const { map, isLoading } = useSettingsMap()
  const savedRaw = map.get(`ui.${scope}.theme`) ?? ""

  const saved = (() => {
    try {
      const parsed = JSON.parse(savedRaw || "{}")
      return typeof parsed === "object" && parsed ? (parsed as Record<string, string>) : {}
    } catch {
      return {}
    }
  })()

  const colors = scope === "client" ? CLIENT_THEME_COLORS : ADMIN_THEME_COLORS
  const defaults = Object.fromEntries(colors.map((c) => [c.key, c.fallback]))
  const effectiveSaved = { ...defaults, ...saved }

  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const current = draft ?? effectiveSaved
  const dirty = JSON.stringify(current) !== JSON.stringify(effectiveSaved)
  const isDefaults = JSON.stringify(current) === JSON.stringify(defaults)

  const save = useMutation({
    mutationFn: async (value: string) =>
      api.put(`/v1/branding/${scope}`, { theme: value ? JSON.parse(value) : defaults }),
    onSuccess: () => {
      toastSuccess(tr("settings:themeSaved"))
      setDraft(null)
      void qc.invalidateQueries({ queryKey: ["admin-settings-all"] })
      void qc.invalidateQueries({ queryKey: ["branding-admin"] })
    },
    onError: () => toastError(tr("settings:failedToSaveTheTheme")),
  })

  if (isLoading) {
    if (embedded) {
      return <Skeleton className="h-24 w-full" />
    }
    return (
      <Card>
        <CardHeader>
          <CardTitle>{tr("settings:themeColors")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (embedded) {
    return (
      <div className="space-y-4 pt-1">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-sm font-medium">{tr("settings:colorPalette")}</h4>
            <p className="text-xs text-muted-foreground">{tr("settings:accentAndBackgroundShadesOfTheInterface")}</p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
            disabled={save.isPending || isDefaults}
            onClick={() => {
              setDraft(defaults)
              save.mutate("")
            }}
          >
            <RotateCcw className="mr-1.5 size-3.5" /> {tr("common:reset")}</Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {colors.map((c) => (
            <div key={c.key} className="rounded-lg border bg-muted/20 p-2.5">
              <ColorField
                key={c.key}
                label={c.label}
                value={current[c.key] ?? c.fallback}
                onChange={(next) => setDraft({ ...current, [c.key]: next })}
              />
            </div>
          ))}
        </div>
        {dirty && (
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>{tr("common:cancel2")}</Button>
            <Button
              size="sm"
              disabled={save.isPending}
              onClick={() => save.mutate(JSON.stringify(current))}
            >
              {save.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}{tr("settings:savePalette")}</Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("settings:themeColors")}</CardTitle>
        <CardDescription>{tr("settings:sentToTheClientAlongWithTheRest")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {colors.map((c) => (
          <ColorField
            key={c.key}
            label={c.label}
            value={current[c.key] ?? c.fallback}
            onChange={(next) => setDraft({ ...current, [c.key]: next })}
          />
        ))}
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={save.isPending || isDefaults}
          onClick={() => {
            setDraft(defaults)
            save.mutate("")
          }}
        >
          <RotateCcw className="size-4" /> {tr("common:reset")}</Button>
        {dirty && (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>{tr("common:cancel2")}</Button>
            <Button
              size="sm"
              disabled={save.isPending}
              onClick={() => save.mutate(JSON.stringify(current))}
            >
              {save.isPending && <Loader2 className="size-4 animate-spin" />}{tr("common:save")}</Button>
          </div>
        )}
      </CardFooter>
    </Card>
  )
}
