import { type ReactNode } from "react"
import { I18nextProvider, useTranslation } from "react-i18next"
import { SbuiProvider } from "@unvislate/sbui-sdk/components/locale"
import { getLocale, i18n } from "./index"

function Controls({ children }: { children: ReactNode }) {
  useTranslation()
  return <SbuiProvider locale={getLocale()}>{children}</SbuiProvider>
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  return (
    <I18nextProvider i18n={i18n}>
      <Controls>{children}</Controls>
    </I18nextProvider>
  )
}
