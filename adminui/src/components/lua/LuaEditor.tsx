import { scriptKind as kindLabel } from "@/lib/script-labels"
import { formatLocal } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import * as monaco from "monaco-editor"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, Check, Copy, History, Layers, MoreVertical, Settings2, Sparkles, X } from "lucide-react"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/shadsnui/tooltip"

import { api } from "@/api/api.ts"
import { getErrorDetail, getErrorStatus } from "@/lib/api-error.ts"
import { ensureMonacoWorkers } from "@/lib/monaco-setup"
import { toastError, toastSuccess } from "@/lib/toast"
import { hasScriptManifest } from "@/lib/script-manifest"
import { Button } from "@/components/shadsnui/button"
import { Textarea } from "@/components/shadsnui/textarea"
import { Badge } from "@/components/shadsnui/badge"
import { Separator } from "@/components/shadsnui/separator"
import { Skeleton } from "@/components/shadsnui/skeleton"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/shadsnui/sheet"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/shadsnui/dropdown-menu"
import { LuaSettingsDialog } from "@/components/lua/LuaSettingsDialog"

export interface LuaScriptVersion {
  version: number
  sha256: string | null
  commit_message: string | null
  created_at: string
  created_by: number | null
  artifact_status: "ready" | "missing" | "corrupt" | "unknown"
}

export interface LuaScriptVersionDetail extends LuaScriptVersion {
  code: string
}

export interface LuaEditorProps {
  scriptId: number
  scriptKind?: string
  scriptName?: string | null
  initialCode: string
  initialSettings: Record<string, unknown>
  /** 清单 required_settings 里还没填的脚本设置（服务端计算），非空时脚本待配置。 */
  missingSettings?: string[]
  /** Текущая версия скрипта (для подсветки в списке версий). */
  currentVersion: number
  /** Счётчик оптимистичной блокировки — присылается назад при PATCH/activate;
   * расхождение с сервером даёт 409 (кто-то другой сохранил раньше). */
  lockVersion: number
  /** Есть ли у текущего пользователя право редактировать (lua.edit). */
  canEdit: boolean
  /** Есть ли у текущего пользователя право на sandboxed test-run (lua.test). */
  canTest: boolean
}

function formatDateTime(iso: string): string {
  return formatLocal(new Date(iso), "dateTime", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/**
 * Редактор Lua-скрипта: Monaco-editor (lua, vs-dark) + панель версий
 * (реальная серверная история, см. Ф3 — `GET /admin/lua/{id}/versions`),
 * diff с любой прошлой версией, откат (`activate`, без создания нового
 * файла), Lint и sandboxed Test-run.
 *
 * Раньше версии жили только в localStorage браузера — серверный API версий
 * (миграция 0008, потом Ф3) не использовался вообще (см. PLAN.md Ф6).
 */
export function LuaEditor({
  scriptId,
  scriptKind,
  scriptName,
  initialCode,
  initialSettings,
  missingSettings = [],
  currentVersion,
  lockVersion,
  canEdit,
  canTest,
}: LuaEditorProps) {
  const { t: tr } = useTranslation()
  const isPaymentScript = scriptKind === "payment"
  const [showPaymentNotice, setShowPaymentNotice] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sb_dismiss_pay_lua_notice") !== "true"
    } catch {
      return true
    }
  })
  const qc = useQueryClient()
  const editorHostRef = useRef<HTMLDivElement>(null)
  const diffHostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)

  const navigate = useNavigate()
  const [diffAgainst, setDiffAgainst] = useState<number | null>(null)
  const [diffSideBySide, setDiffSideBySide] = useState(true)
  const [commitMessage, setCommitMessage] = useState("")
  const [settingsText, setSettingsText] = useState(() =>
    JSON.stringify(initialSettings, null, 2),
  )

  useEffect(() => {
    setSettingsText(JSON.stringify(initialSettings, null, 2))
  }, [initialSettings])

  const hasManifest = useMemo(() => {
    try {
      const s = JSON.parse(settingsText || "{}")
      return hasScriptManifest(s)
    } catch {
      return false
    }
  }, [settingsText])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [editorCode, setEditorCode] = useState(initialCode)
  const [ready, setReady] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [activateTarget, setActivateTarget] = useState<number | null>(null)
  const [lintResult, setLintResult] = useState<{ ok: boolean; error?: string | null } | null>(null)
  const [lintCopied, setLintCopied] = useState(false)
  const [testRunOpen, setTestRunOpen] = useState(false)
  const [testCtx, setTestCtx] = useState("{}")
  const [testResult, setTestResult] = useState<{
    public: unknown
    private: unknown
    logs: unknown[]
    error?: string | null
  } | null>(null)
  const [versionsSheetOpen, setVersionsSheetOpen] = useState(false)

  const { data: versions } = useQuery({
    queryKey: ["admin-lua-versions", scriptId],
    queryFn: async () =>
      (await api.get<LuaScriptVersion[]>(`/v1/admin/lua/${scriptId}/versions`)).data,
  })

  const { data: diffCode } = useQuery({
    queryKey: ["admin-lua-version-code", scriptId, diffAgainst],
    queryFn: async () =>
      (
        await api.get<LuaScriptVersionDetail>(
          `/v1/admin/lua/${scriptId}/versions/${diffAgainst}`,
        )
      ).data.code,
    enabled: diffAgainst !== null,
  })

  // Инициализация редактора — один раз на маунт компонента.
  useEffect(() => {
    ensureMonacoWorkers()
    if (!editorHostRef.current) return

    const editor = monaco.editor.create(editorHostRef.current, {
      value: initialCode,
      language: "lua",
      theme: "vs-dark",
      automaticLayout: true,
      minimap: { enabled: true },
      fontSize: 13,
      readOnly: !canEdit,
      scrollBeyondLastLine: false,
      tabSize: 2,
    })
    editorRef.current = editor
    setReady(true)

    const sub = editor.onDidChangeModelContent(() => {
      const code = editor.getValue()
      setEditorCode(code)
      setDirty(code !== initialCode)
    })

    return () => {
      sub.dispose()
      editor.dispose()
      editorRef.current = null
    }
    // initialCode/canEdit намеренно не в deps — переинициализация редактора
    // при смене выбранного скрипта делается через смену `key` на уровне
    // родителя (LuaScriptsPage), а не здесь.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Diff-редактор — создаётся лениво, когда выбрана версия для сравнения.
  useEffect(() => {
    if (diffAgainst === null || diffCode === undefined || !diffHostRef.current || !editorRef.current) return

    const originalModel = monaco.editor.createModel(diffCode, "lua")
    const modifiedModel = monaco.editor.createModel(editorRef.current.getValue(), "lua")

    const diffEditor = monaco.editor.createDiffEditor(diffHostRef.current, {
      theme: "vs-dark",
      automaticLayout: true,
      readOnly: true,
      renderSideBySide: diffSideBySide,
      diffAlgorithm: "advanced",
      ignoreTrimWhitespace: false,
      renderIndicators: true,
      originalEditable: false,
      fontSize: 13,
    })
    diffEditor.setModel({ original: originalModel, modified: modifiedModel })
    diffEditorRef.current = diffEditor

    return () => {
      diffEditor.dispose()
      originalModel.dispose()
      modifiedModel.dispose()
      diffEditorRef.current = null
    }
  }, [diffAgainst, diffCode, diffSideBySide])

  const save = useMutation({
    mutationFn: async () => {
      const editor = editorRef.current
      if (!editor) throw new Error("editor not ready")
      const code = editor.getValue()
      let settings: unknown
      try {
        settings = JSON.parse(settingsText || "{}")
      } catch {
        throw new Error(tr("lua:scriptSettingsMustBeValidJSON"))
      }
      if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
        throw new Error(tr("lua:scriptSettingsMustBeAJSONObject"))
      }
      return (
        await api.patch(`/v1/admin/lua/${scriptId}`, {
          code,
          settings,
          commit_message: commitMessage.trim() || undefined,
          lock_version: lockVersion,
        })
      ).data
    },
    onSuccess: () => {
      setCommitMessage("")
      setDirty(false)
      setConflict(false)
      toastSuccess(tr("lua:newScriptVersionSaved"))
      void qc.invalidateQueries({ queryKey: ["admin-lua-script", scriptId] })
      void qc.invalidateQueries({ queryKey: ["admin-lua-scripts"] })
      void qc.invalidateQueries({ queryKey: ["admin-lua-versions", scriptId] })
    },
    onError: (err: unknown) => {
      if (getErrorStatus(err) === 409) {
        setConflict(true)
        toastError(
          tr("lua:theScriptWasChangedInAnotherTabBy"),
          tr("lua:reloadThePageSoYouDoNotLose"),
        )
        return
      }
      toastError(
        tr("lua:failedToSaveTheScript"),
        err instanceof Error ? err.message : getErrorDetail(err),
      )
    },
  })

  // Ctrl+S — сохранить (та же логика, что и кнопка). Отдельный эффект с
  // актуальными canEdit/dirty/save в зависимостях (переустанавливается при
  // их смене) — без ref-хака "последний коллбэк": мутация ref вне
  // рендера/эффекта создания редактора запрещена линтером проекта (см.
  // react-hooks/immutability).
  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    const sub = editor.onKeyDown((e) => {
      if ((e.ctrlKey || e.metaKey) && e.keyCode === monaco.KeyCode.KeyS) {
        e.preventDefault()
        if (canEdit && dirty && !save.isPending) save.mutate()
      }
    })
    return () => sub.dispose()
  }, [canEdit, dirty, save, ready])

  const activate = useMutation({
    mutationFn: async (version: number) =>
      (
        await api.post(`/v1/admin/lua/${scriptId}/versions/${version}/activate`, {
          lock_version: lockVersion,
        })
      ).data,
    onSuccess: (_data, version) => {
      toastSuccess(tr("lua:versionIsNowActive", { arg0: version }))
      setActivateTarget(null)
      setDiffAgainst(null)
      void qc.invalidateQueries({ queryKey: ["admin-lua-script", scriptId] })
      void qc.invalidateQueries({ queryKey: ["admin-lua-scripts"] })
      void qc.invalidateQueries({ queryKey: ["admin-lua-versions", scriptId] })
    },
    onError: (err: unknown) => {
      if (getErrorStatus(err) === 409) {
        setConflict(true)
        toastError(tr("lua:theScriptWasChangedInAnotherTabBy"), tr("lua:reloadThePage"))
        return
      }
      toastError(tr("lua:failedToActivateTheVersion"), getErrorDetail(err))
    },
  })

  const lint = useMutation({
    mutationFn: async () => {
      const editor = editorRef.current
      if (!editor) throw new Error("editor not ready")
      return (await api.post<{ ok: boolean; error?: string | null }>("/v1/admin/lua/lint", { code: editor.getValue() })).data
    },
    onSuccess: (data) => {
      setLintResult(data)
      if (data.ok) toastSuccess(tr("lua:theScriptCompilesWithoutErrors"))
      else toastError(tr("lua:scriptError"), data.error ?? undefined)
    },
    onError: (err: unknown) => toastError(tr("lua:failedToCheckTheScript"), getErrorDetail(err)),
  })

  async function copyLintResult() {
    if (!lintResult) return
    const text = lintResult.ok
      ? tr("lua:compilesWithoutErrors")
      : lintResult.error || tr("lua:compilationErrorWithNoFurtherDescription")
    try {
      await navigator.clipboard.writeText(text)
      setLintCopied(true)
      window.setTimeout(() => setLintCopied(false), 1500)
    } catch {
      toastError(tr("lua:failedToCopyTheResult"), tr("lua:copyTheTextManually"))
    }
  }

  const testRun = useMutation({
    mutationFn: async () => {
      const editor = editorRef.current
      if (!editor) throw new Error("editor not ready")
      let ctx: unknown
      try {
        ctx = JSON.parse(testCtx || "{}")
      } catch {
        throw new SyntaxError(tr("lua:ctxMustBeValidJSON"))
      }
      return (
        await api.post(`/v1/admin/lua/${scriptId}/test-run`, {
          code: editor.getValue(),
          ctx,
        })
      ).data
    },
    onSuccess: (data) => {
      setTestResult(data)
      if (data.error) toastError(tr("lua:testRunFailed"), data.error)
      else toastSuccess(tr("lua:testRunCompletedSandboxNoRealHttpBilling"))
    },
    onError: (err: unknown) =>
      toastError(
        tr("lua:failedToRunTheTest"),
        err instanceof SyntaxError
          ? err.message
          : getErrorDetail(err),
      ),
  })

  const refreshVersions = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-lua-versions", scriptId] })
  }, [qc, scriptId])

  const versionsList = (
    <>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{tr("lua:versions")}</h3>
        <Button size="sm" variant="ghost" onClick={refreshVersions}>{tr("common:refresh")}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{tr("lua:savingWithoutChangesDoesNotCreateANew")}</p>
      <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
        {!versions && (
          <div className="space-y-1.5">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}
        {versions?.length === 0 && (
          <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">{tr("lua:noSavedVersionsYet")}</p>
        )}
        {versions?.map((v) => (
          <div key={v.version} className="space-y-1.5 rounded-md border p-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                №{v.version}
                {v.version === currentVersion && (
                  <Badge variant="secondary" className="ml-1.5 text-[10px]">{tr("common:active")}</Badge>
                )}
                {v.artifact_status !== "ready" && (
                  <Badge variant="destructive" className="ml-1.5 text-[10px]">
                    {v.artifact_status === "missing" ? tr("common:fileMissing") : tr("common:fileCorrupted")}
                  </Badge>
                )}
              </span>
              <span className="text-xs text-muted-foreground">{formatDateTime(v.created_at)}</span>
            </div>
            {v.commit_message && (
              <p className="line-clamp-2 text-xs text-muted-foreground">{v.commit_message}</p>
            )}
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 flex-1 px-2 text-xs"
                onClick={() => {
                  setDiffAgainst(v.version)
                  setVersionsSheetOpen(false)
                }}
              >{tr("lua:diff")}</Button>
              {canEdit && v.version !== currentVersion && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 flex-1 px-2 text-xs"
                  onClick={() => {
                    setActivateTarget(v.version)
                    setVersionsSheetOpen(false)
                  }}
                >{tr("lua:activate")}</Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 xl:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{tr("common:lua")}</Badge>
            {scriptKind && <Badge variant="secondary">{kindLabel(scriptKind)}</Badge>}
            <Badge variant="outline">v{currentVersion}</Badge>
            {isPaymentScript && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => setShowPaymentNotice((v) => !v)}
                      className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 hover:bg-amber-500/20 dark:text-amber-400 cursor-pointer border border-amber-500/30"
                      title={tr("lua:paymentCurrencyAndAmountRequirements")}
                    >
                      <AlertTriangle className="size-3.5 text-amber-500" />
                      <span>{tr("lua:amountAndCurrency")}</span>
                    </button>
                  }
                />
                <TooltipContent className="max-w-xs text-xs">{tr("lua:clickToShowOrHideTheAmountAnd")}</TooltipContent>
              </Tooltip>
            )}
            {dirty && <Badge variant="secondary">{tr("lua:notSaved")}</Badge>}
            {conflict && <Badge variant="destructive">{tr("lua:versionConflictReloadThePage")}</Badge>}
            {diffAgainst !== null && (
              <Badge variant="secondary">{tr("lua:comparisonWithVersion")}{diffAgainst}</Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {hasManifest && (
              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-8 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs"
                onClick={() => {
                  if (isPaymentScript) {
                    navigate(`/providers/payment?create_from_script=${scriptId}`)
                  } else {
                    navigate(`/services/new?from_script=${scriptId}`)
                  }
                }}
                title={tr("lua:createAServiceOrGatewayWithPresetsFrom")}
              >
                <Sparkles className="size-3.5" />
                <span>{tr("common:create")} {isPaymentScript ? tr("lua:gateway") : tr("lua:service")}</span>
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    aria-label={tr("lua:additionalScriptActions")}
                  />
                }
              >
                <MoreVertical className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[200px] w-max">
                {canTest && (
                  <DropdownMenuItem className="whitespace-nowrap" onClick={() => setTestRunOpen((v) => !v)}>
                    <History className="size-4" /> {tr("lua:runTest")}</DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem className="whitespace-nowrap" disabled={lint.isPending} onClick={() => lint.mutate()}>
                    <Settings2 className="size-4" /> {tr("lua:verifyCode")}</DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem className="whitespace-nowrap" onClick={() => setSettingsOpen(true)}>
                    <Settings2 className="size-4" /> {tr("common:scriptSettings")}</DropdownMenuItem>
                )}
                <DropdownMenuItem className="whitespace-nowrap" onClick={() => navigate(`/lua/${scriptId}/manifest`)}>
                  <Layers className="size-4" /> {tr("lua:formManifest")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {diffAgainst !== null && (
              <Button size="sm" variant="outline" onClick={() => setDiffAgainst(null)}>{tr("lua:closeDiff")}</Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="xl:hidden"
              onClick={() => setVersionsSheetOpen(true)}
            >
              <History className="size-4" /> {tr("lua:versions")}</Button>
          </div>
        </div>

        {missingSettings.length > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/50 p-3 text-xs">
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">{tr("lua:setupRequired")}</p>
              <p className="text-muted-foreground">
                {tr("lua:setupRequiredHint", { keys: missingSettings.join(", ") })}
              </p>
            </div>
            {canEdit && (
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setSettingsOpen(true)}>
                <Settings2 className="size-4" /> {tr("lua:fillInSettings")}
              </Button>
            )}
          </div>
        )}

        {isPaymentScript && showPaymentNotice && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="size-4 shrink-0 mt-0.5 text-amber-500" />
                <div className="space-y-1">
                  <p className="font-semibold text-xs text-foreground">{tr("lua:requirementsForPaymentScriptsKindPayment")}{scriptName ? ` · ${scriptName}` : ""}
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-muted-foreground leading-relaxed">
                    <li>
                      <strong>{tr("lua:actionCreate")}</strong>{tr("lua:theAmountAndCurrencyIn")} <code className="font-mono text-foreground">{tr("lua:ctxPaymentAmount")}</code> {tr("lua:and")} <code className="font-mono text-foreground">{tr("lua:ctxPaymentCurrency")}</code> {tr("lua:haveAlreadyBeenConvertedByTheCoreTo")}</li>
                    <li>
                      <strong>{tr("lua:actionCallbackCheck")}</strong>{tr("lua:theScriptMustReturnTheAmountAndCurrency")}<code className="font-mono text-foreground">{tr("lua:privatePaidAmount")}</code>, <code className="font-mono text-foreground">{tr("lua:privatePaidCurrency")}</code>{tr("lua:theCoreWillConvertBackToTheBase")}</li>
                    <li>
                      <strong>{tr("lua:billContext")}</strong>{tr("lua:in")} <code className="font-mono text-foreground">{tr("lua:ctxPayment")}</code> {tr("lua:theOriginalValuesAreAlsoPassed")} <code className="font-mono text-foreground">{tr("lua:baseAmount")}</code>, <code className="font-mono text-foreground">{tr("lua:baseCurrency")}</code> {tr("lua:and")} <code className="font-mono text-foreground">{tr("lua:fxRate")}</code>.
                    </li>
                  </ul>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={tr("lua:closeReminder")}
                title={tr("lua:closeReminder")}
                onClick={() => {
                  setShowPaymentNotice(false)
                  try {
                    localStorage.setItem("sb_dismiss_pay_lua_notice", "true")
                  } catch {
                    // ignore
                  }
                }}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        )}

        {lintResult && (
          <div
            className={
              "rounded-md border px-3 py-2 text-xs " +
              (lintResult.ok
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                : "border-destructive/30 bg-destructive/10 text-destructive")
            }
          >
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-words">
                {lintResult.ok
                  ? tr("lua:compilesWithoutErrors")
                  : lintResult.error || tr("lua:compilationErrorWithNoFurtherDescription")}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label={tr("lua:copyCheckResult")}
                  title={tr("lua:copyResult")}
                  onClick={() => void copyLintResult()}
                >
                  {lintCopied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label={tr("lua:closeCheckResult")}
                  title={tr("common:close")}
                  onClick={() => {
                    setLintResult(null)
                    setLintCopied(false)
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>
        )}

        {testRunOpen && (
          <div className="space-y-2 rounded-md border p-3">
            <label className="text-xs font-medium text-muted-foreground">{tr("lua:ctxJSONIsPassedToHandleCtxIn")}</label>
            <Textarea
              value={testCtx}
              onChange={(e) => setTestCtx(e.target.value)}
              rows={3}
              className="font-mono text-xs"
            />
            <Button size="sm" disabled={testRun.isPending} onClick={() => testRun.mutate()}>
              {testRun.isPending ? tr("lua:running") : tr("common:run")}
            </Button>
            {testResult && (
              <pre className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2 text-xs">
                {JSON.stringify(testResult, null, 2)}
              </pre>
            )}
          </div>
        )}

        <div className="relative flex min-h-[360px] flex-1 flex-col overflow-hidden rounded-md border">
          {!ready && (
            <div className="absolute inset-0 z-10 bg-background">
              <Skeleton className="h-full w-full" />
            </div>
          )}

          {diffAgainst !== null && (
            <div className="flex h-9 items-center justify-between border-b border-border/70 bg-muted/40 px-3 text-xs shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-semibold text-muted-foreground truncate">{tr("lua:version")}{diffAgainst}
                </span>
                <span className="text-muted-foreground/50">{tr("lua:vs")}</span>
                <span className="font-semibold text-foreground truncate">
                  → {dirty ? tr("lua:currentCodeNotSaved") : tr("lua:versionActive", { arg0: currentVersion })}
                </span>
                {diffCode !== undefined && diffCode.trim() === editorCode.trim() && (
                  <Badge variant="outline" className="text-emerald-500 border-emerald-500/40 bg-emerald-500/10 text-[10px] hidden sm:inline-flex">{tr("lua:theCodeIsIdenticalNoDifferences")}</Badge>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 text-[11px] px-2"
                  onClick={() => setDiffSideBySide(!diffSideBySide)}
                >
                  {diffSideBySide ? tr("lua:inline") : tr("lua:sideBySideSplit")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[11px] px-2"
                  onClick={() => setDiffAgainst(null)}
                >{tr("lua:closeDiff2")}</Button>
              </div>
            </div>
          )}

          {/* Оба хоста существуют всегда — просто скрываем неактивный,
              чтобы не терять состояние/выделение основного редактора при
              открытии diff-режима. */}
          <div
            ref={editorHostRef}
            className="h-full w-full flex-1"
            style={{ display: diffAgainst !== null ? "none" : "block" }}
          />
          <div
            ref={diffHostRef}
            className="h-full w-full flex-1"
            style={{ display: diffAgainst !== null ? "block" : "none" }}
          />
        </div>



        <LuaSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          value={settingsText}
          onChange={(next) => {
            setSettingsText(next)
            setDirty(true)
          }}
        />

      </div>

      <Separator orientation="vertical" className="hidden h-full xl:block" />

      {/* Десктоп (xl+) — постоянная колонка справа. */}
      <div className="hidden w-72 shrink-0 flex-col gap-2 xl:flex">
        {versionsList}
        {canEdit && (
          <div className="space-y-2 border-t pt-3">
            <label className="text-xs font-medium text-muted-foreground">{tr("lua:changeDescriptionCommitMessage")}</label>
            <Textarea
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder={tr("lua:forExampleFixedTimeoutErrorHandling")}
              rows={3}
              disabled={save.isPending}
            />
            {dirty && (
              <Button className="w-full" onClick={() => save.mutate()} disabled={save.isPending}>
                {save.isPending ? tr("common:saving2") : tr("lua:saveVersionCtrlS")}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Мобильный — та же панель, но во всплывающей шторке по кнопке
          "Версии" в тулбаре (см. PLAN.md Ф6: три resizable-панели на
          десктопе, Sheet на мобильном — здесь панель одна, но принцип тот же:
          не занимать драгоценную ширину экрана постоянно). */}
      <Sheet open={versionsSheetOpen} onOpenChange={setVersionsSheetOpen}>
        <SheetContent side="right" className="w-[85vw] max-w-sm">
          <SheetHeader>
            <SheetTitle>{tr("lua:versions")}</SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden px-4 pb-4">
            {versionsList}
            {canEdit && (
              <div className="space-y-2 border-t pt-3">
                <label className="text-xs font-medium text-muted-foreground">{tr("lua:changeDescriptionCommitMessage")}</label>
                <Textarea
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  placeholder={tr("lua:forExampleFixedTimeoutErrorHandling")}
                  rows={3}
                  disabled={save.isPending}
                />
                {dirty && (
                  <Button className="w-full" onClick={() => save.mutate()} disabled={save.isPending}>
                    {save.isPending ? tr("common:saving2") : tr("lua:saveVersionCtrlS")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={activateTarget !== null} onOpenChange={(v) => !v && setActivateTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("lua:activateVersion")}{activateTarget}?</AlertDialogTitle>
            <AlertDialogDescription>{tr("lua:theScriptWillStartRunningVersion")}{activateTarget} {tr("lua:immediatelyWithoutCreatingANewFileRollbackTo")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={activate.isPending}
              onClick={() => activateTarget !== null && activate.mutate(activateTarget)}
            >{tr("lua:activate")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
