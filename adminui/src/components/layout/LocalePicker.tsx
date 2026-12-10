import { LanguagePicker } from "@unvislate/sbui-sdk"
import { getLocale, getLocales, localeName, setLocale } from "virtual:sb-i18n"

/** 登录页右上角的语言选择器（登录前没有用户菜单）。 */
export function LocalePicker({ className }: { className?: string }) {
  return (
    <LanguagePicker
      locales={getLocales()}
      value={getLocale()}
      onChange={setLocale}
      getName={localeName}
      className={className}
    />
  )
}
