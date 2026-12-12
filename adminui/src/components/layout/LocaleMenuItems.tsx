import { useTranslation } from "react-i18next"
import { Check, Languages } from "lucide-react"
import { getLocale, getLocales, localeName, setLocale } from "@/i18n"

import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/shadsnui/dropdown-menu"

/** 用户菜单里的“语言”二级菜单；语言再多也只占一行。 */
export function LocaleMenuItems() {
  const { t: tr } = useTranslation()
  const current = getLocale()
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Languages />
        <span>{tr("layout:language")}</span>
        <span className="ml-auto pl-3 text-xs text-muted-foreground" lang={current}>
          {localeName(current)}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 min-w-40 overflow-y-auto">
        {getLocales().map((l) => (
          <DropdownMenuItem key={l} lang={l} onClick={() => setLocale(l)}>
            <span className="flex-1">{localeName(l)}</span>
            {l === current && <Check className="text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
