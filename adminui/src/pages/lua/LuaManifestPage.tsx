import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate, useParams } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import * as monaco from "monaco-editor"
import { ArrowLeft, Check, Code2, Eye, LayoutList, QrCode, Save, Sliders, Sparkles } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { ensureMonacoWorkers } from "@/lib/monaco-setup"
import { scriptName } from "@/lib/script-labels"
import { extractScriptManifest } from "@/lib/script-manifest"
import { useBreadcrumbExtra } from "@/hooks/use-breadcrumb"
import { toastError, toastSuccess } from "@/lib/toast"
import { Button } from "@/components/shadsnui/button"
import { KeySecretEditor, type FormFieldSchema } from "@/components/common/forms/KeySecretEditor"
import { ManifestLivePreview } from "@unvislate/sbui-sdk"

interface LuaScriptDetail {
  id: number
  slug: string
  name?: string | null
  kind: string
  settings: Record<string, unknown>
  lock_version: number
}

interface LuaManifestData extends Record<string, unknown> {
  settings_form?: FormFieldSchema[]
  extra_form?: FormFieldSchema[]
}

const TEMPLATES: Record<string, Record<string, unknown>> = {
  vps: {
    version: "1.0",
    get name() { return translate("lua:cloudVPSServer") },
    slug: "cloud-vps",
    get description() { return translate("lua:automaticVirtualServerOrderWithOSAndSSH") },
    author: "UNVI Cloud",
    prefill: {
      get name() { return translate("lua:cloudVPSStandard") },
      get description() { return translate("lua:fastNVMeServerWithGuaranteedResources") },
      scopes: ["vps.manage", "billing.read"],
    },
    client_order_form: [
      {
        id: "hostname",
        type: "text",
        get label() { return translate("lua:serverNameHostname") },
        placeholder: "myserver.example.com",
        required: true,
        regex: "^[a-z0-9.-]+$",
        get regex_error() { return translate("lua:onlyLowercaseLatinLettersDigitsAndHyphensAre") },
      },
      {
        id: "os",
        type: "select",
        get label() { return translate("lua:operatingSystem") },
        required: true,
        default: "ubuntu-24-04",
        options: [
          { value: "ubuntu-24-04", label: "Ubuntu 24.04 LTS" },
          { value: "debian-12", label: "Debian 12 Bookworm" },
          { value: "alpine-3-20", label: "Alpine Linux 3.20" },
        ],
      },
      {
        id: "ssh_key",
        type: "text",
        get label() { return translate("lua:publicSSHKey") },
        placeholder: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5...",
        required: true,
        get description() { return translate("lua:yourPublicSSHKeyForPasswordlessRootSign") },
      },
      {
        id: "enable_backup",
        type: "toggle",
        get label() { return translate("lua:automaticDailyBackup") },
        default: true,
      },
    ],
  },
  payment: {
    version: "1.0",
    get name() { return translate("lua:paymentGateway") },
    slug: "custom-gateway",
    get description() { return translate("lua:paymentProviderIntegrationWithWebhookSignatureVerification") },
    author: "UNVI Payments",
    prefill: {
      get name() { return translate("lua:customAcquiring") },
      get description() { return translate("lua:acceptingPaymentsViaAnExternalAPI") },
    },
    settings_form: [
      {
        id: "merchant_id",
        type: "text",
        get label() { return translate("lua:merchantID") },
        required: true,
      },
      {
        id: "api_key",
        type: "password",
        get label() { return translate("lua:secretAPIKey") },
        required: true,
      },
      {
        id: "test_mode",
        type: "toggle",
        get label() { return translate("lua:sandboxTestMode") },
        default: false,
      },
    ],
  },
}

export function LuaManifestPage() {
  const { t: tr } = useTranslation()
  const { scriptId } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const editorHostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const isUpdatingFromCode = useRef(false)

  const [manifestJson, setManifestJson] = useState("{\n  \n}")
  const [parseError, setParseError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [activeTab, setActiveTab] = useState<"settings_form" | "client_order_form" | "view_layout">("settings_form")
  const [previewSettingsData, setPreviewSettingsData] = useState<Record<string, unknown>>({})

  const parsedManifest = useMemo(() => {
    try {
      return JSON.parse(manifestJson)
    } catch {
      return null
    }
  }, [manifestJson])

  const manifestData = useMemo(() => {
    if (!parsedManifest || typeof parsedManifest !== "object") return null
    return (parsedManifest.manifest || parsedManifest) as LuaManifestData
  }, [parsedManifest])

  const settingsFields = [
    ...(Array.isArray(manifestData?.settings_form) ? manifestData.settings_form : []),
    ...(Array.isArray(manifestData?.extra_form) ? manifestData.extra_form : []),
  ]
  const hasSettingsForm = settingsFields.length > 0
  const hasOrderForm =
    (Array.isArray(manifestData?.client_order_form) && manifestData.client_order_form.length > 0) ||
    (Array.isArray(manifestData?.order_form) && manifestData.order_form.length > 0)
  const hasViewLayout = Boolean(manifestData?.view_layout || manifestData?.client_view_form || manifestData?.layout)

  // Fetch script details
  const { data: script } = useQuery({
    queryKey: ["admin-lua-script", scriptId ? Number(scriptId) : null],
    queryFn: async () => (await api.get<LuaScriptDetail>(`/v1/admin/lua/${scriptId}`)).data,
    enabled: Boolean(scriptId),
  })

  const scriptTitle = script
    ? scriptName(script)
    : scriptId
      ? `#${scriptId}`
      : null

  const breadcrumbSegments = useMemo(
    () =>
      scriptTitle
        ? [
            { title: scriptTitle, path: scriptId ? `/lua/${scriptId}` : "/lua" },
            { title: tr("lua:manifest") },
          ]
        : [{ title: tr("lua:manifest") }],
    [tr, scriptTitle, scriptId],
  )
  useBreadcrumbExtra(breadcrumbSegments)

  const initialManifestText = useMemo(() => {
    if (!script) return "{\n  \n}"
    const manifestObj = extractScriptManifest(script.settings)
    return manifestObj ? JSON.stringify(manifestObj, null, 2) : "{\n  \n}"
  }, [script])

  const latestManifestRef = useRef("{\n  \n}")

  // Initialize Monaco Editor once (reading ref inside effect so StrictMode & cached queries work cleanly)
  useEffect(() => {
    ensureMonacoWorkers()
    if (!editorHostRef.current) return

    const initialValue = latestManifestRef.current
    const editor = monaco.editor.create(editorHostRef.current, {
      value: initialValue,
      language: "json",
      theme: "vs-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 2,
      scrollBeyondLastLine: false,
    })
    editorRef.current = editor

    const sub = editor.onDidChangeModelContent(() => {
      if (isUpdatingFromCode.current) return
      const val = editor.getValue()
      setManifestJson(val)
      setDirty(true)
      try {
        JSON.parse(val)
        setParseError(null)
      } catch (e) {
        setParseError((e as Error).message)
      }
    })

    return () => {
      sub.dispose()
      editor.dispose()
      editorRef.current = null
    }
  }, [])

  // Sync script data into Monaco editor when loaded or changed
  useEffect(() => {
    if (!script) return
    latestManifestRef.current = initialManifestText
    setManifestJson(initialManifestText)
    setParseError(null)
    setDirty(false)

    if (editorRef.current && editorRef.current.getValue() !== initialManifestText) {
      isUpdatingFromCode.current = true
      editorRef.current.setValue(initialManifestText)
      isUpdatingFromCode.current = false
    }
  }, [script, initialManifestText])

  const handleApplyTemplate = (key: string) => {
    const tmpl = TEMPLATES[key]
    if (!tmpl) return
    const text = JSON.stringify(tmpl, null, 2)
    setManifestJson(text)
    setDirty(true)
    setParseError(null)
    if (editorRef.current) {
      isUpdatingFromCode.current = true
      editorRef.current.setValue(text)
      isUpdatingFromCode.current = false
    }
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!scriptId) throw new Error(tr("lua:scriptIDIsNotDefined"))
      const parsed = JSON.parse(manifestJson)
      const currentSettings = { ...(script?.settings || {}) }
      const isEmpty =
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        (Object.keys(parsed).length === 0 &&
          !parsed.client_view_form &&
          !parsed.layout &&
          !parsed.client_order_form)

      if (isEmpty) {
        delete currentSettings.manifest
      } else {
        currentSettings.manifest = parsed
      }

      return (
        await api.patch(`/v1/admin/lua/${scriptId}`, {
          settings: currentSettings,
        })
      ).data
    },
    onSuccess: () => {
      setDirty(false)
      toastSuccess(tr("lua:manifestSaved"))
      void qc.invalidateQueries({ queryKey: ["admin-lua-script", Number(scriptId)] })
      void qc.invalidateQueries({ queryKey: ["admin-lua-scripts"] })
    },
    onError: (e) => {
      toastError(tr("common:saveError"), getErrorDetail(e))
    },
  })

  return (
    <div className="-m-6 flex h-[calc(100vh-3rem)] flex-col bg-background">
      {/* Top Bar */}
      <header className="flex h-12 items-center justify-between border-b border-border/60 px-4 sm:px-6 bg-muted/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => navigate(`/lua/${scriptId}`)}
          >
            <ArrowLeft className="size-3.5 mr-1" /> {tr("lua:toTheScript")}</Button>
          <div className="h-4 w-px bg-border/60" />
          <div className="flex items-center gap-1.5 text-xs truncate">
            <Link to="/lua" className="text-muted-foreground hover:text-foreground transition-colors">{tr("common:scripts")}</Link>
            <span className="text-muted-foreground">/</span>
            <Link
              to={scriptId ? `/lua/${scriptId}` : "/lua"}
              className="text-muted-foreground hover:text-foreground transition-colors truncate max-w-[16rem]"
            >
              {scriptTitle}
            </Link>
            <span className="text-muted-foreground">/</span>
            <span className="font-semibold text-foreground">{tr("lua:manifest")}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={() => handleApplyTemplate(script?.kind === "payment" ? "payment" : "vps")}
          >
            <Sparkles className="size-3" /> {tr("common:template")} {script?.kind === "payment" ? tr("common:payment") : "VPS"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={Boolean(parseError) || saveMutation.isPending || !dirty}
            onClick={() => saveMutation.mutate()}
            className="h-7 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs"
          >
            <Save className="size-3" />
            <span>{saveMutation.isPending ? tr("common:saving") : tr("common:save")}</span>
          </Button>
        </div>
      </header>

      {/* Split View */}
      <div className="grid grid-cols-1 md:grid-cols-2 flex-1 min-h-0 overflow-hidden">
        {/* Left: Editor */}
        <div className="flex flex-col border-r border-border/60 overflow-hidden bg-background">
          <div className="flex h-8 items-center justify-between border-b border-border/60 px-4 text-xs text-muted-foreground bg-muted/20 shrink-0">
            <span className="flex items-center gap-1.5 font-medium">
              <Code2 className="size-3.5 text-primary" /> {tr("common:editor")}</span>
            {parseError ? (
              <span className="text-red-500 text-[11px]">{tr("lua:syntaxError")}</span>
            ) : (
              <span className="text-emerald-500 text-[11px] flex items-center gap-1">
                <Check className="size-3" /> {tr("lua:jsonOK")}</span>
            )}
          </div>
          <div ref={editorHostRef} className="flex-1 w-full min-h-0" />
        </div>

        {/* Right: Preview */}
        <div className="flex flex-col overflow-hidden bg-zinc-950/40">
          <div className="flex h-8 items-center justify-between border-b border-border/60 px-4 text-xs text-muted-foreground bg-muted/20 shrink-0">
            <span className="flex items-center gap-1.5 font-medium">
              <Eye className="size-3.5 text-primary" /> {tr("common:preview2")}</span>

            {/* Вкладки переключения между типами форм */}
            <div className="flex items-center rounded-lg border border-border/80 bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab("settings_form")}
                className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer ${
                  activeTab === "settings_form"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{tr("lua:adminPanelSettings")}</span>
                {hasSettingsForm && <span className="size-1.5 rounded-full bg-emerald-500" />}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("client_order_form")}
                className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer ${
                  activeTab === "client_order_form"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{tr("common:orderForm")}</span>
                {hasOrderForm && <span className="size-1.5 rounded-full bg-emerald-500" />}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("view_layout")}
                className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer ${
                  activeTab === "view_layout"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{tr("common:accountCard")}</span>
                {hasViewLayout && <span className="size-1.5 rounded-full bg-emerald-500" />}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-xl mx-auto">
              {activeTab === "settings_form" ? (
                hasSettingsForm ? (
                  /* Настройки для админки — чистые нативные поля админки */
                  <KeySecretEditor
                    title={tr("lua:integrationSettings")}
                    description={tr("lua:generatedIntegrationParameterFormForTheAdministrator")}
                    value={previewSettingsData}
                    schema={settingsFields}
                    variant="flat"
                    onChange={(parsed) => setPreviewSettingsData(parsed)}
                  />
                ) : (
                  <div className="rounded-xl border border-dashed border-border/80 bg-muted/10 p-6 text-center space-y-3">
                    <div className="mx-auto size-10 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                      <Sliders className="size-5" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-foreground">{tr("lua:theSettingsFormSectionIsMissingInThe")}</h4>
                      <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">{tr("lua:section")} <code className="text-primary font-mono">{tr("lua:settingsForm")}</code> {tr("lua:definesTheIntegrationParameterFormTheAdministratorFills")}</p>
                    </div>
                  </div>
                )
              ) : activeTab === "client_order_form" ? (
                hasOrderForm ? (
                  /* Форма заказа на витрине */
                  <ManifestLivePreview
                    manifest={manifestData}
                    previewType="client_order_form"
                  />
                ) : (
                  <div className="rounded-xl border border-dashed border-border/80 bg-muted/10 p-6 text-center space-y-3">
                    <div className="mx-auto size-10 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                      <LayoutList className="size-5" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-foreground">{tr("lua:theClientOrderFormSectionIsMissingIn")}</h4>
                      <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">{tr("lua:section")} <code className="text-primary font-mono">{tr("lua:clientOrderForm")}</code> {tr("lua:generatesAnInteractiveOrderFormOnTheStorefront")}</p>
                    </div>
                  </div>
                )
              ) : activeTab === "view_layout" ? (
                hasViewLayout ? (
                  /* Виджет карточки выданной услуги в личном кабинете */
                  <ManifestLivePreview
                    manifest={manifestData}
                    previewType="view_layout"
                  />
                ) : (
                  <div className="rounded-xl border border-dashed border-border/80 bg-muted/10 p-6 text-center space-y-3">
                    <div className="mx-auto size-10 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                      <QrCode className="size-5" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-sm font-semibold text-foreground">{tr("lua:theViewLayoutSchemeIsMissingInThe")}</h4>
                      <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">{tr("lua:scheme")} <code className="text-primary font-mono">{tr("lua:viewLayout")}</code> {tr("lua:serverDrivenUIIsUsedToDisplayThe")}</p>
                    </div>
                  </div>
                )
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}