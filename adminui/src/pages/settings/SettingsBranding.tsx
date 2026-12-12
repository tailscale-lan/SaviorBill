import { getLocales, localeName, translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ImageOff, Loader2, ShieldAlert, Trash2, Upload, Users } from "lucide-react"

import { api } from "@/api/api.ts"
import { uploadOwnMedia } from "@/api/media-upload.ts"
import { toastError, toastSuccess } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { useAuth } from "@/hooks/use-auth"
import { useSettingsMap } from "@/hooks/use-settings-map"
import { BRANDING_UPDATED_EVENT } from "@/hooks/use-branding"
import { ThemeSettings } from "./ThemeSettings"
import { Button } from "@/components/shadsnui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/shadsnui/card"
import { Input } from "@/components/shadsnui/input"
import { Label } from "@/components/shadsnui/label"
import { Switch } from "@/components/shadsnui/switch"
import { Textarea } from "@/components/shadsnui/textarea"
import { Skeleton } from "@/components/shadsnui/skeleton"

type Scope = "admin" | "client"
type Asset = "logo" | "favicon" | "mascot" | "mascot_not_found" | "catalog_banner"

const ASSET_TAG_MAP: Record<Asset, string> = {
  logo: "logo",
  favicon: "favicon",
  mascot: "mascot",
  mascot_not_found: "mnf",
  catalog_banner: "banner",
}

const CLIENT_LINKS = [
  { key: "support_link", get label() { return translate("settings:support") }, placeholder: "https://t.me/support" },
  { key: "telegram_channel", get label() { return translate("settings:telegramChannel") }, placeholder: "https://t.me/channel" },
  { key: "telegram_chat", get label() { return translate("settings:telegramChat") }, placeholder: "https://t.me/chat" },
  { key: "discord_link", label: "Discord", placeholder: "https://discord.gg/..." },
] as const

// 余额充值弹窗里的快捷金额（基础货币），留空用个人中心的默认值。
const CLIENT_TOPUP = [
  { key: "topup_presets", get label() { return translate("settings:quickTopUpAmounts") }, placeholder: "10, 20, 50, 100, 200, 500" },
  { key: "topup_default", get label() { return translate("settings:defaultAmount") }, placeholder: "100" },
] as const

// 个人中心页脚“Работает на SaviorBill”链接和版本号各自的显隐，存 "true" / "false"，没设置过时视为显示。
const CLIENT_FOOTER = [
  {
    key: "powered_by",
    get label() { return translate("settings:poweredBySaviorBillCredit") },
    get hint() { return translate("settings:theSaviorBillLinkInTheClientAreaFooter") },
  },
  {
    key: "show_version",
    get label() { return translate("settings:versionNumber") },
    get hint() { return translate("settings:theBillingVersionInTheClientAreaFooter") },
  },
] as const

const CLIENT_FIELDS = [...CLIENT_LINKS, ...CLIENT_TOPUP, ...CLIENT_FOOTER]

function mediaUrl(token: string | undefined | null): string | null {
  return token ? `/api/media/${token}` : null
}

/** Загрузка изображения и запись его токена в `ui.{scope}.{asset}`. */
function AssetSlot({
  scope,
  asset,
  label,
  note,
  token,
  disabled,
  onDone,
}: {
  scope: Scope
  asset: Asset
  label: string
  note: string
  token: string
  disabled?: boolean
  onDone: () => void
}) {
  const { t: tr } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)

  const write = useMutation({
    mutationFn: async (value: string) =>
      api.put(`/v1/branding/${scope}`, { [asset]: value }),
    onSuccess: () => {
      toastSuccess(tr("settings:updated2", { arg0: label }))
      setPreview(null)
      window.dispatchEvent(new Event(BRANDING_UPDATED_EVENT))
      onDone()
    },
    onError: () => toastError(tr("settings:failedToSave", { arg0: label.toLowerCase() })),
  })

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const { token: uploaded } = await uploadOwnMedia(file, {
        tag: `${scope}${ASSET_TAG_MAP[asset]}`,
      })
      await api.put(`/v1/branding/${scope}`, { [asset]: uploaded })
    },
    onSuccess: () => {
      toastSuccess(tr("settings:updated2", { arg0: label }))
      setPreview(null)
      window.dispatchEvent(new Event(BRANDING_UPDATED_EVENT))
      onDone()
    },
    onError: (err: unknown) => {
      setPreview(null)
      toastError(
        tr("settings:failedToUpload", { arg0: label.toLowerCase() }),
        err instanceof Error ? err.message : undefined,
      )
    },
  })

  const busy = upload.isPending || write.isPending
  const shown = preview ?? mediaUrl(token)

  return (
    <div className="flex items-center gap-4 rounded-lg border bg-muted/10 p-3 transition-colors hover:bg-muted/20">
      <div
        className={cn(
          "flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/40",
          busy && "opacity-50",
        )}
      >
        {shown ? (
          <img src={shown} alt="" className="size-full object-contain" />
        ) : (
          <ImageOff className="size-5 text-muted-foreground/60" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>

      <div className="flex shrink-0 gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || disabled}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          {token ? tr("settings:replace") : tr("common:upload2")}
        </Button>
        {token && !disabled && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8 text-muted-foreground hover:text-destructive"
            disabled={busy || disabled}
            onClick={() => write.mutate("")}
            title={tr("settings:resetToTheDefaultValue2")}
          >
            <Trash2 className="size-4" />
          </Button>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) {
            setPreview(URL.createObjectURL(file))
            upload.mutate(file)
          }
          e.target.value = ""
        }}
      />
    </div>
  )
}

/** Блок 1: Административная панель (Admin UI) */
function AdminBrandingBlock() {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const { can } = useAuth()
  const canEdit = can("settings.raw.edit") || can("settings.edit") || can("branding")
  const { map, isLoading } = useSettingsMap()

  const savedName = map.get("ui.admin.name") ?? ""
  const savedLoginNotice = map.get("ui.admin.login_notice") ?? ""

  const [name, setName] = useState<string | null>(null)
  const [notices, setNotices] = useState<Record<string, string>>({})
  const [loginNotice, setLoginNotice] = useState<string | null>(null)

  const currentName = name ?? savedName
  const currentLoginNotice = loginNotice ?? savedLoginNotice
  const isDirty = currentName !== savedName || Object.keys(notices).length > 0 || currentLoginNotice !== savedLoginNotice

  function refresh() {
    void qc.invalidateQueries({ queryKey: ["admin-settings-all"] })
    void qc.invalidateQueries({ queryKey: ["branding-admin"] })
    window.dispatchEvent(new Event(BRANDING_UPDATED_EVENT))
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      await api.put("/v1/branding/admin", {
        name: currentName,
        login_notices: notices,
        login_notice: currentLoginNotice.trim() || "",
      })
    },
    onSuccess: () => {
      toastSuccess(tr("settings:adminPanelSettingsSaved"))
      setName(null)
      setLoginNotice(null)
      setNotices({})
      refresh()
    },
    onError: () => toastError(tr("settings:failedToSaveTheAdminPanelSettings")),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{tr("settings:adminPanelAdminUI")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-20 w-full" />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="border-border/60">
      <CardHeader className="border-b bg-muted/20 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ShieldAlert className="size-4" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold">{tr("settings:adminPanelAdminUI2")}</CardTitle>
            <CardDescription className="text-xs">{tr("settings:personalizationOfTheAdminWorkspaceSystemHeadersNotices")}</CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 pt-6">
        {/* Основные текстовые поля */}
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="admin-name" className="text-sm font-medium">{tr("settings:panelName")}</Label>
            <Input
              id="admin-name"
              value={currentName}
              disabled={!canEdit}
              placeholder={tr("settings:saviorbillAdmin")}
              onChange={(e) => setName(e.target.value)}
              className="max-w-md"
            />
            <p className="text-xs text-muted-foreground">{tr("settings:shownInTheBrowserTabTitleAndThe")}</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="admin-login-notice" className="text-sm font-medium">{tr("settings:announcementOnTheAdminSignInPage")}</Label>
            <Textarea
              id="admin-login-notice"
              value={currentLoginNotice}
              disabled={!canEdit}
              rows={3}
              placeholder={tr("settings:informationMessageOrWarningAtSignIn")}
              onChange={(e) => setLoginNotice(e.target.value)}
              className="max-w-2xl text-sm"
            />
            <details>
              <summary className="cursor-pointer text-sm">{tr("catalog:translations")}</summary>
              {getLocales().map(tag => (
                <label key={tag} className="block text-xs mt-2">
                  {localeName(tag)}
                  <Textarea lang={tag} disabled={!canEdit} rows={2} maxLength={4000}
                    value={notices[tag] ?? map.get("ui.admin.login_notice." + tag) ?? ""}
                    onChange={e => setNotices({ ...notices, [tag]: e.target.value })} />
                </label>
              ))}
            </details>
            <p className="text-xs text-muted-foreground">{tr("settings:customNoticeStaffSeeWhenSigningInTo")}</p>
          </div>
        </div>

        {/* Графические ассеты */}
        <div className="space-y-3 border-t pt-5">
          <div>
            <h4 className="text-sm font-medium">{tr("settings:graphicsAndLogos")}</h4>
            <p className="text-xs text-muted-foreground">{tr("settings:visualAssetsOfTheAdminInterface")}</p>
          </div>
          <div className="space-y-2.5">
            <AssetSlot
              scope="admin"
              asset="logo"
              label={tr("settings:panelLogo")}
              note={tr("settings:shownInThePanelHeaderAndOnThe")}
              token={map.get("ui.admin.logo") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
            <AssetSlot
              scope="admin"
              asset="favicon"
              label={tr("settings:tabFavicon")}
              note={tr("settings:browserTabIconOfThePanelSquarePNG")}
              token={map.get("ui.admin.favicon") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
          </div>
        </div>

        {/* Тема оформления */}
        <div className="border-t pt-5">
          <ThemeSettings scope="admin" embedded />
        </div>
      </CardContent>

      {canEdit && isDirty && (
        <CardFooter className="justify-end gap-2 border-t bg-muted/10 py-3">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setName(null)
              setLoginNotice(null)
              setNotices({})
            }}
            disabled={saveMutation.isPending}
          >{tr("common:cancel2")}</Button>
          <Button
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}{tr("settings:saveAdminUI")}</Button>
        </CardFooter>
      )}
    </Card>
  )
}

/** Блок 2: Клиентский личный кабинет (Client UI) */
function ClientBrandingBlock() {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const { can } = useAuth()
  const canEdit = can("settings.raw.edit") || can("settings.edit") || can("branding")
  const { map, isLoading } = useSettingsMap()

  const savedName = map.get("ui.client.name") ?? ""
  const savedLoginNotice = map.get("ui.client.login_notice") ?? ""

  const [name, setName] = useState<string | null>(null)
  const [notices, setNotices] = useState<Record<string, string>>({})
  const [loginNotice, setLoginNotice] = useState<string | null>(null)

  const savedLinks: Record<string, string> = {}
  for (const l of CLIENT_FIELDS) {
    savedLinks[l.key] = map.get(`ui.client.settings.${l.key}`) ?? ""
  }
  for (const f of CLIENT_FOOTER) {
    if (savedLinks[f.key] !== "false") savedLinks[f.key] = "true"
  }
  const [linksDraft, setLinksDraft] = useState<Record<string, string> | null>(null)

  const currentName = name ?? savedName
  const currentLoginNotice = loginNotice ?? savedLoginNotice
  const currentLinks = linksDraft ?? savedLinks

  const isLinksDirty = CLIENT_FIELDS.some(
    (l) => (currentLinks[l.key] ?? "") !== (savedLinks[l.key] ?? ""),
  )
  const isDirty =
    currentName !== savedName ||
    Object.keys(notices).length > 0 || currentLoginNotice !== savedLoginNotice ||
    isLinksDirty

  function refresh() {
    void qc.invalidateQueries({ queryKey: ["admin-settings-all"] })
    void qc.invalidateQueries({ queryKey: ["branding-client"] })
    window.dispatchEvent(new Event(BRANDING_UPDATED_EVENT))
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      await api.put("/v1/branding/client", {
        name: currentName,
        login_notices: notices,
        login_notice: currentLoginNotice.trim() || "",
        settings: currentLinks,
      })
    },
    onSuccess: () => {
      toastSuccess(tr("settings:userAccountSettingsSaved"))
      setName(null)
      setLoginNotice(null)
      setNotices({})
      setLinksDraft(null)
      refresh()
    },
    onError: () => toastError(tr("settings:failedToSaveTheUserAccountSettings")),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{tr("settings:clientUserAccountClientUI")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-20 w-full" />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="border-border/60">
      <CardHeader className="border-b bg-muted/20 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
            <Users className="size-4" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold">{tr("settings:clientUserAccountClientUI")}</CardTitle>
            <CardDescription className="text-xs">{tr("settings:brandingOfTheStorefrontAndUserAccountCharacters")}</CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 pt-6">
        {/* Основные текстовые поля */}
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="client-name" className="text-sm font-medium">{tr("settings:serviceStoreName")}</Label>
            <Input
              id="client-name"
              value={currentName}
              disabled={!canEdit}
              placeholder={tr("settings:saviorbillStore")}
              onChange={(e) => setName(e.target.value)}
              className="max-w-md"
            />
            <p className="text-xs text-muted-foreground">{tr("settings:yourProjectNameShownToCustomersInThe")}</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="client-login-notice" className="text-sm font-medium">{tr("settings:announcementOnTheClientSignInPage")}</Label>
            <Textarea
              id="client-login-notice"
              value={currentLoginNotice}
              disabled={!canEdit}
              rows={3}
              placeholder={tr("settings:informationMessageMaintenanceNoticeOrGreetingForCustomers")}
              onChange={(e) => setLoginNotice(e.target.value)}
              className="max-w-2xl text-sm"
            />
            <details>
              <summary className="cursor-pointer text-sm">{tr("catalog:translations")}</summary>
              {getLocales().map(tag => (
                <label key={tag} className="block text-xs mt-2">
                  {localeName(tag)}
                  <Textarea lang={tag} disabled={!canEdit} rows={2} maxLength={4000}
                    value={notices[tag] ?? map.get("ui.client.login_notice." + tag) ?? ""}
                    onChange={e => setNotices({ ...notices, [tag]: e.target.value })} />
                </label>
              ))}
            </details>
            <p className="text-xs text-muted-foreground">{tr("settings:customNoticeInTheClientAccountAtSign")}</p>
          </div>
        </div>

        {/* Графические ассеты витрины */}
        <div className="space-y-3 border-t pt-5">
          <div>
            <h4 className="text-sm font-medium">{tr("settings:graphicsMascotsAndBanners")}</h4>
            <p className="text-xs text-muted-foreground">{tr("settings:imagesForTheSignInScreens404Error")}</p>
          </div>
          <div className="space-y-2.5">
            <AssetSlot
              scope="client"
              asset="logo"
              label={tr("settings:storeLogo")}
              note={tr("settings:shownInTheClientAccountHeaderAndMobile")}
              token={map.get("ui.client.logo") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
            <AssetSlot
              scope="client"
              asset="favicon"
              label={tr("settings:storefrontFavicon")}
              note={tr("settings:tabIconOfTheClientSite3232")}
              token={map.get("ui.client.favicon") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
            <AssetSlot
              scope="client"
              asset="mascot"
              label={tr("settings:signInScreenMascot")}
              note={tr("settings:characterOnTheLeftSideOfTheSign")}
              token={map.get("ui.client.mascot") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
            <AssetSlot
              scope="client"
              asset="mascot_not_found"
              label={tr("settings:404PageMascot")}
              note={tr("settings:illustrationOnTheMissingPageScreenPNGOr")}
              token={map.get("ui.client.mascot_not_found") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
            <AssetSlot
              scope="client"
              asset="catalog_banner"
              label={tr("settings:serviceCatalogBanner")}
              note={tr("settings:backgroundImageOfTheServiceCatalogHeroBlock")}
              token={map.get("ui.client.catalog_banner") ?? ""}
              disabled={!canEdit}
              onDone={refresh}
            />
          </div>
        </div>

        {/* Ссылки сообщества и соцсетей */}
        <div className="space-y-3 border-t pt-5">
          <div>
            <h4 className="text-sm font-medium">{tr("settings:communityLinksAndSupport")}</h4>
            <p className="text-xs text-muted-foreground">{tr("settings:shownInTheUserAccountFooterWidgetsAnd")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {CLIENT_LINKS.map((item) => (
              <div key={item.key} className="space-y-1.5 rounded-lg border bg-muted/15 p-3">
                <Label htmlFor={`client-link-${item.key}`} className="text-xs font-medium">
                  {item.label}
                </Label>
                <Input
                  id={`client-link-${item.key}`}
                  value={currentLinks[item.key] ?? ""}
                  placeholder={item.placeholder}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setLinksDraft({ ...currentLinks, [item.key]: e.target.value })
                  }
                  className="h-9 text-xs"
                />
              </div>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {CLIENT_FOOTER.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 rounded-lg border bg-muted/15 p-3"
              >
                <div className="space-y-1">
                  <Label htmlFor={`client-footer-${item.key}`} className="text-xs font-medium">
                    {item.label}
                  </Label>
                  <p className="text-xs text-muted-foreground">{item.hint}</p>
                </div>
                <Switch
                  id={`client-footer-${item.key}`}
                  checked={currentLinks[item.key] !== "false"}
                  disabled={!canEdit}
                  onCheckedChange={(on) => setLinksDraft({ ...currentLinks, [item.key]: on ? "true" : "false" })}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Пополнение баланса */}
        <div className="space-y-3 border-t pt-5">
          <div>
            <h4 className="text-sm font-medium">{tr("common:balanceTopUp")}</h4>
            <p className="text-xs text-muted-foreground">{tr("settings:amountsInTheBaseCurrencySeparatedByCommas")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {CLIENT_TOPUP.map((item) => (
              <div key={item.key} className="space-y-1.5 rounded-lg border bg-muted/15 p-3">
                <Label htmlFor={`client-topup-${item.key}`} className="text-xs font-medium">
                  {item.label}
                </Label>
                <Input
                  id={`client-topup-${item.key}`}
                  value={currentLinks[item.key] ?? ""}
                  placeholder={item.placeholder}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setLinksDraft({ ...currentLinks, [item.key]: e.target.value })
                  }
                  className="h-9 text-xs"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Тема оформления */}
        <div className="border-t pt-5">
          <ThemeSettings scope="client" embedded />
        </div>
      </CardContent>

      {canEdit && isDirty && (
        <CardFooter className="justify-end gap-2 border-t bg-muted/10 py-3">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setName(null)
              setLoginNotice(null)
              setNotices({})
              setLinksDraft(null)
            }}
            disabled={saveMutation.isPending}
          >{tr("common:cancel2")}</Button>
          <Button
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}{tr("settings:saveClientUI")}</Button>
        </CardFooter>
      )}
    </Card>
  )
}

/**
 * Брендирование SaviorBill:
 * Разделено на 2 самодостаточных блока: Административная панель и Клиентский личный кабинет.
 */
export function SettingsBranding() {
  const { t: tr } = useTranslation()
  return (
    <div className="max-w-4xl space-y-8 pb-10">
      <div>
        <h2 className="text-xl font-bold tracking-tight">{tr("settings:brandingAndVisualDesign")}</h2>
        <p className="text-sm text-muted-foreground">{tr("settings:manageTheLookNamesAnnouncementBannersMascotsAnd")}</p>
      </div>

      {/* Блок 1: Административная панель */}
      <AdminBrandingBlock />

      {/* Блок 2: Клиентский личный кабинет */}
      <ClientBrandingBlock />
    </div>
  )
}
