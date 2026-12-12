import { useTranslation } from "react-i18next"
import { getLocales, localeName } from "@/i18n"
import { Input } from "@/components/shadsnui/input"
import { Textarea } from "@/components/shadsnui/textarea"

export type Translations = Record<string, { name?: string; description?: string }>

export function TranslationsEditor({ value, onChange }: {
  value: Translations
  onChange: (value: Translations) => void
}) {
  const { t: tr } = useTranslation()
  function change(tag: string, field: "name" | "description", text: string) {
    const next = { ...value }
    const item = { ...value[tag], [field]: text }
    if (!text) delete item[field]
    if (item.name || item.description) next[tag] = item
    else delete next[tag]
    onChange(next)
  }
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer text-sm">{tr("catalog:translations")}</summary>
      {getLocales().map(tag => (
        <fieldset className="space-y-2" key={tag}>
          <legend className="text-xs font-medium">{localeName(tag)}</legend>
          <Input lang={tag} maxLength={128} value={value[tag]?.name ?? ""}
            aria-label={localeName(tag) + " " + tr("catalog:translatedName")}
            placeholder={tr("catalog:translatedName")}
            onChange={e => change(tag, "name", e.target.value)} />
          <Textarea lang={tag} rows={2} maxLength={20000} value={value[tag]?.description ?? ""}
            aria-label={localeName(tag) + " " + tr("catalog:description")}
            placeholder={tr("catalog:description")}
            onChange={e => change(tag, "description", e.target.value)} />
        </fieldset>
      ))}
    </details>
  )
}
