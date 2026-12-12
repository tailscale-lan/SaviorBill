import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useMemo } from "react"
import { Navigate, Route, Routes } from "react-router-dom"
import {
  Ban,
  Coins,
  Film,
  KeyRound,
  Lock,
  Mail,
  Palette,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react"

import { useAuth } from "@/hooks/use-auth"
import { SectionTabs } from "@/components/layout/SectionTabs"
import { SettingsGeneral } from "./SettingsGeneral"
import { SettingsBranding } from "./SettingsBranding"
import { CurrencySettings } from "./CurrencySettings"
import { SmtpSettings } from "./SmtpSettings"
import { SecuritySettings } from "./SecuritySettings"
import { BillingSettings } from "./BillingSettings"
import { RawSettingsEditor } from "./RawSettingsEditor"
import { BannedDomainsSettings } from "./BannedDomainsSettings"
import { AppTokensSettings } from "./AppTokensSettings"
import { MediaSettingsPage } from "./MediaSettingsPage"
import { RolesPage } from "@/pages/roles/RolesPage"
import { PluginsSettingsPage } from "./PluginsSettingsPage"
import { Plug } from "lucide-react"

interface SettingsTabDef {
  path: string
  title: string
  to: string
  icon: React.ReactNode
  element: React.ReactNode
  group?: string
  hint?: string
  anyPerm?: string[]
}

const SETTINGS_TABS: SettingsTabDef[] = [
  // Группа 1: Общее
  {
    path: "general",
    get title() { return translate("common:general") },
    to: "/settings/general",
    icon: <Settings2 className="size-4" />,
    element: <SettingsGeneral />,
    get group() { return translate("settings:general") },
    anyPerm: ["settings.raw.read", "settings.read", "settings.edit", "settings.raw.edit"],
  },
  {
    path: "branding",
    get title() { return translate("settings:brand") },
    to: "/settings/branding",
    icon: <Palette className="size-4" />,
    element: <SettingsBranding />,
    get group() { return translate("settings:general") },
    anyPerm: ["settings.raw.edit", "settings.raw.read", "branding"],
  },
  {
    path: "currency",
    get title() { return translate("common:currency") },
    to: "/settings/currency",
    icon: <Coins className="size-4" />,
    element: <CurrencySettings />,
    get group() { return translate("settings:general") },
    anyPerm: ["settings.raw.read", "settings.raw.edit"],
  },
  {
    path: "media",
    get title() { return translate("common:media") },
    to: "/settings/media",
    icon: <Film className="size-4" />,
    element: <MediaSettingsPage />,
    get group() { return translate("settings:general") },
    anyPerm: ["settings.raw.read", "settings.raw.edit", "media.read", "media"],
  },
  {
    path: "smtp",
    get title() { return translate("common:mail") },
    to: "/settings/smtp",
    icon: <Mail className="size-4" />,
    element: <SmtpSettings />,
    get group() { return translate("settings:general") },
    anyPerm: ["settings.read", "settings.edit", "settings.raw.read"],
  },
  {
    path: "billing",
    get title() { return translate("system:billing") },
    to: "/settings/billing",
    icon: <Coins className="size-4" />,
    element: <BillingSettings />,
    get group() { return translate("settings:general") },
    anyPerm: ["settings.billing.read", "settings.billing.edit"],
  },

  // Группа 2: Доступ
  {
    path: "roles",
    get title() { return translate("common:roles") },
    to: "/settings/roles",
    icon: <ShieldCheck className="size-4" />,
    element: <RolesPage />,
    get group() { return translate("settings:access") },
    anyPerm: ["roles.read", "roles"],
  },
  {
    path: "app-tokens",
    get title() { return translate("settings:apiTokens") },
    to: "/settings/app-tokens",
    icon: <KeyRound className="size-4" />,
    element: <AppTokensSettings />,
    get group() { return translate("settings:access") },
    anyPerm: [
      "apptokens",
      "apptokens.read",
      "apptokens.create",
      "apptokens.revoke",
      "apptokens.delete",
      "apptokens.manage_any",
    ],
  },

  // Группа 3: Безопасность
  {
    path: "security",
    get title() { return translate("common:security") },
    to: "/settings/security",
    icon: <Lock className="size-4" />,
    element: <SecuritySettings />,
    get group() { return translate("common:security") },
    anyPerm: [
      "settings.security.read",
      "settings.security.edit",
      "settings.ratelimits.read",
      "settings.ratelimits.edit",
      "settings.ratelimits",
      "settings.raw.read",
    ],
  },
  {
    path: "domains",
    get title() { return translate("settings:blockedMail") },
    to: "/settings/domains",
    icon: <Ban className="size-4" />,
    element: <BannedDomainsSettings />,
    get group() { return translate("common:security") },
    anyPerm: [
      "settings.email_domains.read",
      "settings.email_domains.edit",
      "settings.email_domains",
      "settings.raw.read",
    ],
  },

  // Группа 4: Другое
  {
    path: "plugins",
    get title() { return translate("settings:plugins") },
    to: "/settings/plugins",
    icon: <Plug className="size-4" />,
    element: <PluginsSettingsPage />,
    get group() { return translate("settings:other") },
    anyPerm: ["plugins.manage", "settings.read", "settings.edit", "settings.raw.read"],
  },
  {
    path: "raw",
    get title() { return translate("settings:rawSettings") },
    to: "/settings/raw",
    icon: <SlidersHorizontal className="size-4" />,
    element: <RawSettingsEditor />,
    get group() { return translate("settings:other") },
    anyPerm: ["settings.raw.read", "settings.raw.edit"],
  },
]

/** /settings — раздел настроек с группированной структурой. */
export function SettingsPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()

  const visibleTabs = useMemo(() => {
    return SETTINGS_TABS.filter((tab) => {
      if (!tab.anyPerm || tab.anyPerm.length === 0) return true
      return tab.anyPerm.some((p) => can(p))
    })
  }, [can])

  // The getters resolve labels in the active language on each render.
  const tabItems = visibleTabs.map(({ title, to, icon, group, hint }) => ({
    title, to, icon, group, hint,
  }))

  if (visibleTabs.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">{tr("common:settings")}</h1>
        <div className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{tr("settings:insufficientPermissionsToViewTheSettingsSection")}</div>
      </div>
    )
  }

  const defaultTo = visibleTabs[0].to

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{tr("common:settings")}</h1>
      <SectionTabs items={tabItems}>
        <Routes>
          <Route index element={<Navigate to={defaultTo} replace />} />
          {visibleTabs.map((tab) => (
            <Route key={tab.path} path={tab.path} element={tab.element} />
          ))}
          {/* Устаревшие алиасы и редиректы */}
          <Route path="about" element={<Navigate to="/about" replace />} />
          <Route path="ratelimits" element={<Navigate to="/settings/security" replace />} />
          <Route path="adminui" element={<Navigate to="/settings/media" replace />} />
          <Route path="payment-providers" element={<Navigate to="/providers/payment" replace />} />
          <Route path="*" element={<Navigate to={defaultTo} replace />} />
        </Routes>
      </SectionTabs>
    </div>
  )
}
