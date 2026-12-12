import { useTranslation } from "react-i18next"
import { useEffect, useState, useMemo } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"
import {
  Archive,
  ArchiveRestore,
  Copy,
  CreditCard,
  KeyRound,
  Percent,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { scriptName } from "@/lib/script-labels"
import { useAuth } from "@/hooks/use-auth"
import { useInstanceCurrency } from "@/lib/currency"
import { toastError, toastSuccess } from "@/lib/toast"
import { TabbedDialog, type TabDefinition } from "@/components/common/TabbedDialog"
import { MediaPickerDialog } from "@/components/media/MediaPickerDialog"
import { KeySecretEditor, type FormFieldSchema } from "@/components/common/forms/KeySecretEditor"
import { CurrencySelect } from "@/components/common/CurrencySelect"
import { CurrencyTagSelect } from "@/components/common/CurrencyTagSelect"
import { LuaScriptSelect, type LuaScriptOption } from "@/components/common/LuaScriptSelect"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/shadsnui/alert-dialog"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/shadsnui/card"
import { Input } from "@/components/shadsnui/input"
import { Label } from "@/components/shadsnui/label"
import { Switch } from "@/components/shadsnui/switch"

interface Provider {
  id: number
  slug: string
  title: string | null
  enabled: boolean
  is_recommended?: boolean
  currency: string
  currencies: string[]
  fee_enabled?: boolean
  fee_percent?: number
  add_fee_to_amount?: boolean
  min_amount?: string | number | null
  max_amount?: string | number | null
  script_id: number | null
  script_version: number | null
  icon_media_id?: number | null
  icon_url?: string | null
  extra?: Record<string, unknown>
}


function ProviderFormDialog({
  open,
  onOpenChange,
  provider,
  paymentScripts,
  initialScriptId,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  provider: Provider | null
  paymentScripts: LuaScriptOption[] | undefined
  initialScriptId?: string | null
}) {
  const { t: tr } = useTranslation()
  const isEdit = !!provider
  const [slug, setSlug] = useState("")
  const [title, setTitle] = useState("")
  const { currency: instanceCurrency } = useInstanceCurrency()
  const [currency, setCurrency] = useState(instanceCurrency || "RUB")
  const [optionalCurrencies, setOptionalCurrencies] = useState<string[]>([])
  const [feeEnabled, setFeeEnabled] = useState(false)
  const [feePercent, setFeePercent] = useState("0")
  const [addFeeToAmount, setAddFeeToAmount] = useState(true)
  // 单笔金额上下限（基础货币，不含手续费），空表示不限。
  const [minAmount, setMinAmount] = useState("")
  const [maxAmount, setMaxAmount] = useState("")
  const [scriptId, setScriptId] = useState("")
  const [enabled, setEnabled] = useState(false)
  const [isRecommended, setIsRecommended] = useState(false)
  const [iconMediaId, setIconMediaId] = useState<number | null>(null)
  const [iconUrl, setIconUrl] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [secretsText, setSecretsText] = useState("{}")
  // 渠道参数（extra）：不加密，编辑时能看到原值。归档标记不在表单里显示，保存时原样带回。
  const [extraText, setExtraText] = useState("{}")
  const qc = useQueryClient()

  useEffect(() => {
    if (open) {
      if (provider) {
        setSlug(provider.slug ?? "")
        setTitle(provider.title ?? "")
        setCurrency(provider.currency ?? instanceCurrency ?? "RUB")
        setOptionalCurrencies(provider.currencies ?? [])
        setFeeEnabled(provider.fee_enabled ?? false)
        setFeePercent(String(provider.fee_percent ?? 0))
        setAddFeeToAmount(provider.add_fee_to_amount ?? true)
        setMinAmount(provider.min_amount != null ? String(Number(provider.min_amount)) : "")
        setMaxAmount(provider.max_amount != null ? String(Number(provider.max_amount)) : "")
        setScriptId(provider.script_id ? String(provider.script_id) : "")
        setEnabled(provider.enabled ?? false)
        setIsRecommended(Boolean(provider.is_recommended))
        setIconMediaId(provider.icon_media_id ?? null)
        setIconUrl(provider.icon_url ?? null)
        setSecretsText("")
        const { is_archived: _archived, ...params } = provider.extra ?? {}
        setExtraText(JSON.stringify(params, null, 2))
      } else {
        const matched = initialScriptId && paymentScripts ? paymentScripts.find((s) => String(s.id) === String(initialScriptId)) : null
        const rawSettings = (matched?.settings || {}) as Record<string, unknown>
        const m = (rawSettings.manifest || rawSettings) as Record<string, unknown>
        const pref = (m.prefill || {}) as Record<string, unknown>
        setSlug(String(pref.slug || matched?.slug || ""))
        setTitle(String(pref.name || matched?.name || matched?.slug || ""))
        setCurrency(instanceCurrency || "RUB")
        setOptionalCurrencies([])
        setFeeEnabled(false)
        setFeePercent("0")
        setAddFeeToAmount(true)
        setScriptId(matched ? String(matched.id) : "")
        setEnabled(true)
        setIsRecommended(false)
        setIconMediaId(null)
        setIconUrl(null)
        setSecretsText("{}")
        setExtraText("{}")
      }
    }
  }, [open, provider, instanceCurrency, initialScriptId, paymentScripts])

  const save = useMutation({
    mutationFn: async () => {
      const trimmedSecrets = secretsText.trim()
      let secrets: unknown = undefined
      if (trimmedSecrets && trimmedSecrets !== "{}") {
        try {
          secrets = JSON.parse(trimmedSecrets)
        } catch {
          throw new Error("invalid json")
        }
      }
      let extra: Record<string, unknown>
      try {
        extra = JSON.parse(extraText.trim() || "{}") as Record<string, unknown>
      } catch {
        throw new Error("invalid json")
      }
      if (provider?.extra?.is_archived !== undefined) {
        extra = { ...extra, is_archived: provider.extra.is_archived }
      }
      const body: Record<string, unknown> = {
        title: title || null,
        enabled,
        is_recommended: isRecommended,
        currency,
        currencies: optionalCurrencies,
        fee_enabled: feeEnabled,
        fee_percent: Number(feePercent) || 0,
        add_fee_to_amount: addFeeToAmount,
        min_amount: Number(minAmount) > 0 ? Number(minAmount) : null,
        max_amount: Number(maxAmount) > 0 ? Number(maxAmount) : null,
        script_id: scriptId ? Number(scriptId) : null,
        icon_media_id: iconMediaId,
        extra,
      }
      if (secrets !== undefined || !isEdit) {
        body.secrets = secrets ?? {}
      }
      if (isEdit) return api.patch(`/v1/admin/purchases/providers/${provider!.id}`, body)
      return api.post("/v1/admin/purchases/providers", { slug, ...body })
    },
    onSuccess: () => {
      toastSuccess(isEdit ? tr("common:providerUpdated") : tr("common:providerCreated"))
      onOpenChange(false)
      void qc.invalidateQueries({ queryKey: ["admin-pay-providers"] })
    },
    onError: (e: unknown) =>
      toastError(
        isEdit ? tr("common:failedToUpdateTheProvider") : tr("common:failedToCreateTheProvider"),
        (e as Error).message === "invalid json" ? tr("providers:parametersAndSecretsMustBeValidJSON") : getErrorDetail(e),
      ),
  })

  const selectedScript = useMemo(() => {
    if (!scriptId || !paymentScripts) return null
    return paymentScripts.find((s) => String(s.id) === String(scriptId)) ?? null
  }, [scriptId, paymentScripts])

  const scriptSettingsSchema = useMemo(() => {
    if (!selectedScript?.settings) return undefined
    const set = (selectedScript.settings || {}) as Record<string, unknown>
    const m = (set.manifest || set) as Record<string, unknown>
    const fields = (m.settings_form || m.client_order_form) as unknown
    return Array.isArray(fields) && fields.length > 0 ? fields as FormFieldSchema[] : undefined
  }, [selectedScript])

  const scriptExtraSchema = useMemo(() => {
    if (!selectedScript?.settings) return undefined
    const set = (selectedScript.settings || {}) as Record<string, unknown>
    const m = (set.manifest || set) as Record<string, unknown>
    const fields = m.extra_form as unknown
    return Array.isArray(fields) && fields.length > 0 ? fields as FormFieldSchema[] : undefined
  }, [selectedScript])

  const tabs: TabDefinition[] = [
    {
      id: "general",
      label: tr("common:general"),
      icon: CreditCard,
      content: (
        <div className="space-y-4 text-xs">
          <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-muted/20 p-2.5">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background hover:border-primary transition-colors cursor-pointer"
              title={tr("common:selectAnIconFromTheMediaArchive")}
            >
              {iconUrl ? (
                <img src={iconUrl} alt="" className="size-full object-cover" />
              ) : (
                <CreditCard className="size-5 text-muted-foreground" />
              )}
            </button>
            <div className="space-y-0.5">
              <p className="text-xs font-medium">{tr("providers:paymentProviderIcon")}</p>
              <p className="text-[10px] text-muted-foreground">{tr("providers:shownToBuyersInThePaymentSelectionWindow")}</p>
              {iconUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setIconMediaId(null)
                    setIconUrl(null)
                  }}
                  className="text-[10px] text-destructive hover:underline cursor-pointer"
                >{tr("common:deleteIcon")}</button>
              )}
            </div>
          </div>

          {!isEdit && (
            <div className="space-y-1.5">
              <Label className="text-xs">{tr("common:providerSlugUniqueKey")}</Label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={tr("providers:yookassa")}
                autoFocus
                className="font-mono text-xs"
              />
              <p className="text-[10px] text-muted-foreground">{tr("providers:usedInTheAPIForExampleYookassaRobokassa")}</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">{tr("common:displayName")}</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tr("providers:yookassaBankCards")}
              className="text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{tr("providers:mainCurrency")}</Label>
              <CurrencySelect
                value={currency}
                onChange={setCurrency}
                placeholder={tr("providers:rub")}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{tr("providers:activityStatus")}</Label>
              <div className="flex h-9 items-center justify-between rounded-md border border-input bg-background px-3 py-1">
                <span className="text-xs text-muted-foreground">{enabled ? tr("common:active2") : tr("common:disabled2")}</span>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/20">
            <div className="space-y-0.5">
              <Label className="text-xs">{tr("common:recommended")}</Label>
              <p className="text-[10px] text-muted-foreground">{tr("providers:highlightThePaymentMethodWithARecommendedBadge")}</p>
            </div>
            <Switch checked={isRecommended} onCheckedChange={setIsRecommended} />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("providers:supportedCurrenciesTags")}</Label>
            <CurrencyTagSelect
              value={optionalCurrencies}
              onChange={setOptionalCurrencies}
              placeholder={tr("common:selectOrEnterACurrency")}
            />
            <p className="text-[10px] text-muted-foreground">{tr("providers:additionalCurrenciesThePaymentMethodSupportsIfThere")}</p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("providers:amountPerPayment")} {instanceCurrency || "RUB"}</Label>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                step="0.01"
                min="0"
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
                placeholder={tr("providers:from")}
                className="font-mono text-xs max-w-[140px]"
              />
              <span className="text-xs text-muted-foreground">—</span>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={maxAmount}
                onChange={(e) => setMaxAmount(e.target.value)}
                placeholder={tr("common:until")}
                className="font-mono text-xs max-w-[140px]"
              />
            </div>
            <p className="text-[10px] text-muted-foreground">{tr("providers:gatewayLimitsFeeExcludedLeaveEmptyForNo")}</p>
          </div>

          {/* Настройка комиссии платежного провайдера */}
          <div className="space-y-3 rounded-lg border p-3 bg-muted/20">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs flex items-center gap-1.5">
                  <Percent className="size-3.5 text-primary" /> {tr("providers:accountForThePaymentSystemFee")}</Label>
                <p className="text-[11px] text-muted-foreground">{tr("providers:paymentGatewayFeeSetupForAutomaticCalculation")}</p>
              </div>
              <Switch checked={feeEnabled} onCheckedChange={setFeeEnabled} />
            </div>

            {feeEnabled && (
              <div className="space-y-3 pt-2 border-t text-xs">
                <div className="space-y-1.5">
                  <Label className="text-xs">{tr("providers:paymentProviderFee")}</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      value={feePercent}
                      onChange={(e) => setFeePercent(e.target.value)}
                      placeholder="3.5"
                      className="font-mono text-xs max-w-[120px]"
                    />
                    <span className="text-xs font-semibold text-muted-foreground">%</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground">{tr("providers:thePercentageTheGatewayChargesForAcquiringPayment")}</p>
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label className="text-xs">{tr("providers:addTheFeeToTheBillAmount")}</Label>
                    <p className="text-[10px] text-muted-foreground">
                      {addFeeToAmount
                        ? tr("providers:theBuyerPaysTheFeeAddedToThe")
                        : tr("providers:theStoreCoversTheFeeTheBuyerPays")}
                    </p>
                  </div>
                  <Switch checked={addFeeToAmount} onCheckedChange={setAddFeeToAmount} />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("providers:paymentProcessingLuaScript")}</Label>
            <LuaScriptSelect
              value={scriptId}
              onChange={setScriptId}
              scripts={paymentScripts}
              kind="payment"
              placeholder={tr("providers:selectAPaymentProcessingScript")}
            />
            <p className="text-[10px] text-muted-foreground">{tr("providers:theScriptCreatesPaymentLinksAndVerifiesWebhook")}</p>
          </div>
        </div>
      ),
    },
    {
      id: "extra",
      label: tr("common:parameters"),
      icon: Settings2,
      content: (
        <div className="space-y-3">
          <KeySecretEditor
            title={tr("providers:connectionParameters")}
            description={tr("providers:nonSecretParametersForTheScriptStoredIn")}
            value={extraText}
            schema={scriptExtraSchema}
            variant="flat"
            onChange={(_, text) => setExtraText(text)}
          />
        </div>
      ),
    },
    {
      id: "secrets",
      label: tr("common:keysAndSecrets"),
      icon: KeyRound,
      badge: isEdit ? tr("common:encrypted") : undefined,
      content: (
        <div className="space-y-3">
          <KeySecretEditor
            title={tr("providers:secretAPIKeys")}
            description={
              isEdit
                ? tr("providers:leaveValuesEmptyOrIfYouDoNot")
                : selectedScript
                ? tr("common:integrationParametersForTheScript", { arg0: scriptName(selectedScript) })
                : tr("providers:enterThePaymentGatewayParametersAndSecretAPI")
            }
            value={secretsText}
            schema={scriptSettingsSchema}
            variant="flat"
            onChange={(_, text) => setSecretsText(text)}
          />
        </div>
      ),
    },
  ]

  return (
    <>
      <TabbedDialog
        open={open}
        onOpenChange={onOpenChange}
        title={isEdit ? tr("providers:provider", { arg0: provider?.title || provider?.slug }) : tr("providers:newPaymentProvider")}
        description={tr("providers:paymentGatewayAndPaymentSystemIntegrationSetup")}
        tabs={tabs}
        primaryAction={{
          label: isEdit ? tr("common:saveChanges") : tr("common:createProvider"),
          onClick: () => save.mutate(),
          disabled: (!isEdit && slug.trim().length < 2) || save.isPending,
          loading: save.isPending,
        }}
        secondaryAction={{
          label: tr("common:cancel"),
          onClick: () => onOpenChange(false),
        }}
      />

      <MediaPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelect={(m) => {
          setIconMediaId(m.id)
          setIconUrl(m.url)
        }}
      />
    </>
  )
}

export function PaymentProvidersPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const createScriptId = searchParams.get("create_from_script")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Provider | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Provider | null>(null)
  const canCreate = can("purchases.providers.create")
  const canEdit = can("purchases.providers.edit")
  const canDelete = can("purchases.providers.delete")
  const qc = useQueryClient()

  const { data: providers, isLoading } = useQuery({
    queryKey: ["admin-pay-providers"],
    queryFn: async () => (await api.get<Provider[]>("/v1/admin/purchases/providers")).data,
  })

  const { data: allScripts } = useQuery({
    queryKey: ["admin-lua-scripts"],
    queryFn: async () => {
      const res = await api.get<LuaScriptOption[]>("/v1/admin/lua")
      return Array.isArray(res.data) ? res.data : []
    },
  })

  const paymentScripts = useMemo(
    () => allScripts?.filter((s) => s.kind === "payment") ?? [],
    [allScripts]
  )

  useEffect(() => {
    if (createScriptId && allScripts) {
      setCreating(true)
    }
  }, [createScriptId, allScripts])

  const toggle = useMutation({
    mutationFn: async ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.patch(`/v1/admin/purchases/providers/${id}`, { enabled }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-pay-providers"] })
      toastSuccess(tr("common:providerStatusUpdated"))
    },
    onError: (e: unknown) => toastError(tr("common:failedToUpdateTheStatus"), getErrorDetail(e)),
  })

  const remove = useMutation({
    mutationFn: async (id: number) => api.delete(`/v1/admin/purchases/providers/${id}`),
    onSuccess: () => {
      setDeleteTarget(null)
      toastSuccess(tr("providers:providerDeleted"))
      void qc.invalidateQueries({ queryKey: ["admin-pay-providers"] })
    },
    onError: (e: unknown) => toastError(tr("common:failedToDeleteTheProvider"), getErrorDetail(e)),
  })

  const [showArchived, setShowArchived] = useState(false)

  const archive = useMutation({
    mutationFn: async (id: number) => api.post(`/v1/admin/purchases/providers/${id}/archive`),
    onSuccess: () => {
      toastSuccess(tr("providers:providerMovedToTheArchive"))
      void qc.invalidateQueries({ queryKey: ["admin-pay-providers"] })
    },
    onError: (e: unknown) => toastError(tr("common:failedToArchiveTheProvider"), getErrorDetail(e)),
  })

  const unarchive = useMutation({
    mutationFn: async (id: number) => api.post(`/v1/admin/purchases/providers/${id}/unarchive`),
    onSuccess: () => {
      toastSuccess(tr("providers:providerRestoredFromTheArchive"))
      void qc.invalidateQueries({ queryKey: ["admin-pay-providers"] })
    },
    onError: (e: unknown) => toastError(tr("common:failedToRestoreTheProvider"), getErrorDetail(e)),
  })

  const filteredProviders = useMemo(
    () =>
      (providers ?? []).filter((p) =>
        showArchived ? Boolean(p.extra?.is_archived) : !p.extra?.is_archived
      ),
    [providers, showArchived]
  )

  const copyWebhookUrl = (slug: string) => {
    const url = `${window.location.origin}/api/v1/callback/payment/${slug}`
    void navigator.clipboard.writeText(url)
      .then(() => toastSuccess(tr("providers:webhookURLCopied")))
      .catch(() => toastError(tr("providers:couldNotCopyTheWebhookURL")))
  }

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{tr("common:paymentProviders")}</h1>
          <p className="text-sm text-muted-foreground">{tr("providers:paymentGatewaysAndIntegrationsWithExternalSystems")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={showArchived ? "secondary" : "outline"}
            onClick={() => setShowArchived((v) => !v)}
          >
            <Archive className="mr-1.5 size-4" />
            {showArchived ? tr("common:active3") : tr("common:archive")}
          </Button>
          {canCreate && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 size-4" /> {tr("common:add2")}</Button>
          )}
        </div>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">{tr("common:loadingProviders")}</p>}

      {!isLoading && filteredProviders.length === 0 && (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {showArchived
            ? tr("providers:thePaymentProviderArchiveIsEmpty")
            : tr("providers:noProvidersConnectedCreateTheFirstProviderSo")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredProviders.map((p) => {
          const script = paymentScripts?.find((s) => s.id === p.script_id)
          return (
            <Card
              key={p.id}
              className="flex flex-col justify-between transition-colors hover:border-primary/50 cursor-pointer"
              onClick={() => canEdit && setEditing(p)}
            >
              <CardHeader className="space-y-1">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40">
                      {p.icon_url ? (
                        <img src={p.icon_url} alt="" className="size-full object-cover" />
                      ) : (
                        <CreditCard className="size-4 text-muted-foreground" />
                      )}
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <CardTitle className="text-base truncate">{p.title || p.slug}</CardTitle>
                        {p.is_recommended && (
                          <Badge className="text-[10px] shrink-0">{tr("common:recommended")}</Badge>
                        )}
                      </div>
                      <p className="font-mono text-xs text-muted-foreground">{p.slug}</p>
                    </div>
                  </div>
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <Switch
                      checked={p.enabled}
                      disabled={!canEdit || toggle.isPending || Boolean(p.extra?.is_archived)}
                      onCheckedChange={(v) => toggle.mutate({ id: p.id, enabled: v })}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex flex-wrap items-center gap-1">
                  <Badge variant="outline" className="font-mono text-[10px]">{tr("providers:main")} {p.currency}
                  </Badge>
                  {p.currencies && p.currencies.length > 0 && (
                    p.currencies.map((c) => (
                      <Badge key={c} variant="secondary" className="font-mono text-[10px]">
                        {c}
                      </Badge>
                    ))
                  )}
                  {p.fee_enabled && (
                    <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-500/30">
                      +{p.fee_percent}% {p.add_fee_to_amount ? tr("providers:toTheBill") : tr("providers:fee")}
                    </Badge>
                  )}
                  {(p.min_amount != null || p.max_amount != null) && (
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {p.min_amount != null ? Number(p.min_amount) : 0}–{p.max_amount != null ? Number(p.max_amount) : "∞"}
                    </Badge>
                  )}
                </div>
                <div className="text-muted-foreground">{tr("common:script3")} {script ? <span className="text-foreground">{scriptName(script)}</span> : <span className="italic">{tr("providers:notSelected")}</span>}
                </div>
                <div className="flex items-center justify-between pt-2 border-t">
                  <button
                    type="button"
                    title={tr("providers:copyWebhookURL")}
                    onClick={(e) => {
                      e.stopPropagation()
                      copyWebhookUrl(p.slug)
                    }}
                    className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                  >{tr("providers:webhookURL")} <Copy className="size-3" />
                  </button>
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    {canEdit && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-foreground"
                        title={p.extra?.is_archived ? tr("common:restoreFromArchive") : tr("common:archive2")}
                        onClick={() =>
                          p.extra?.is_archived ? unarchive.mutate(p.id) : archive.mutate(p.id)
                        }
                      >
                        {p.extra?.is_archived ? (
                          <ArchiveRestore className="size-3.5" />
                        ) : (
                          <Archive className="size-3.5" />
                        )}
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                        onClick={() => setDeleteTarget(p)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <ProviderFormDialog
        open={creating || editing !== null}
        onOpenChange={(v) => {
          if (!v) {
            setCreating(false)
            setEditing(null)
            if (createScriptId) {
              setSearchParams({})
            }
          }
        }}
        provider={editing}
        paymentScripts={paymentScripts}
        initialScriptId={createScriptId}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("providers:deleteProvider", { arg0: deleteTarget?.slug ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{tr("providers:theProviderWillBeDeletedPermanentlyIfIt")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (deleteTarget) remove.mutate(deleteTarget.id)
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >{tr("common:delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
