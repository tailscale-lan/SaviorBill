import { Check, Languages } from "lucide-react"
import { getLocale, getLocales, localeName, setLocale } from "virtual:sb-i18n"

import { DropdownMenuItem } from "@/components/shadsnui/dropdown-menu"

/** 界面语言选项；切换语言会刷新页面。 */
export function LocaleMenuItems() {
  const current = getLocale()
  return getLocales().map((l) => (
    <DropdownMenuItem key={l} onClick={() => setLocale(l)}>
      {l === current ? <Check /> : <Languages />}
      {localeName(l)}
    </DropdownMenuItem>
  ))
}
