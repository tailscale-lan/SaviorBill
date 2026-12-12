import { useTranslation } from "react-i18next"
import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Code2,
  Info,
  Key,
  Loader2,
  RotateCcw,
  Send,
  Server,
  Shield,
  Trash2,
  XCircle,
} from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { toastError, toastSuccess } from "@/lib/toast"
import { useAuth } from "@/hooks/use-auth"
import { Badge } from "@/components/shadsnui/badge"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadsnui/select"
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
import { LuaScriptSelect } from "@/components/common/LuaScriptSelect"

interface SmtpData {
  driver: "smtp" | "lua"
  lua_script_id: number | null
  lua_script_version: string | null
  host: string | null
  port: number
  user: string | null
  has_password: boolean
  from_email: string | null
  from_name: string | null
  encryption: "starttls" | "ssl" | "none"
  timeout: number
  configured: boolean
}

export function SmtpSettings() {
  const { t: tr } = useTranslation()
  const { me, can } = useAuth()
  const canEdit = can("settings.raw.edit") || can("settings.edit") || can("smtp.edit")
  const qc = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ["admin-settings-smtp"],
    queryFn: async () => (await api.get<SmtpData>("/v1/admin/settings/smtp")).data,
  })

  const [driver, setDriver] = useState<"smtp" | "lua">("smtp")
  const [luaScriptId, setLuaScriptId] = useState<string>("")
  const [luaScriptVersion, setLuaScriptVersion] = useState<string>("")

  const [host, setHost] = useState("")
  const [port, setPort] = useState(587)
  const [encryption, setEncryption] = useState<"starttls" | "ssl" | "none">("starttls")
  const [timeoutSec, setTimeoutSec] = useState(10)
  const [user, setUser] = useState("")
  const [password, setPassword] = useState("")
  const [clearPassword, setClearPassword] = useState(false)
  const [fromEmail, setFromEmail] = useState("")
  const [fromName, setFromName] = useState("")

  const [testEmail, setTestEmail] = useState("")
  const [testFromEmail, setTestFromEmail] = useState("")
  const [testFromName, setTestFromName] = useState("")
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [isResetDialogOpen, setIsResetDialogOpen] = useState(false)

  useEffect(() => {
    if (data) {
      setDriver(data.driver || "smtp")
      setLuaScriptId(data.lua_script_id ? String(data.lua_script_id) : "")
      setLuaScriptVersion(data.lua_script_version || "")
      setHost(data.host || "")
      setPort(data.port || 587)
      setEncryption(data.encryption || "starttls")
      setTimeoutSec(data.timeout || 10)
      setUser(data.user || "")
      setPassword("")
      setClearPassword(false)
      setFromEmail(data.from_email || "")
      setFromName(data.from_name || "")
    }
  }, [data])

  useEffect(() => {
    if (me?.email && !testEmail) {
      setTestEmail(me.email)
    }
  }, [me?.email, testEmail])

  // Загрузка реальных доступных версий выбранного скрипта
  const { data: scriptVersions = [] } = useQuery({
    queryKey: ["admin-lua-script-versions", luaScriptId],
    queryFn: async () => {
      if (!luaScriptId) return []
      const res = await api.get<{ version: string; is_active: boolean }[]>(
        `/v1/admin/lua/scripts/${luaScriptId}/versions`,
      )
      return res.data || []
    },
    enabled: Boolean(luaScriptId),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      await api.post("/v1/admin/settings/smtp", {
        driver,
        lua_script_id: driver === "lua" && luaScriptId ? Number(luaScriptId) : null,
        lua_script_version: driver === "lua" && luaScriptVersion ? luaScriptVersion.trim() : null,
        host: host.trim() || null,
        port: Number(port) || 587,
        encryption,
        timeout: Number(timeoutSec) || 10,
        user: user.trim() || null,
        password: password || undefined,
        clear_password: clearPassword,
        from_email: fromEmail.trim() || null,
        from_name: fromName.trim() || null,
      })
    },
    onSuccess: () => {
      toastSuccess(tr("settings:mailTransportSettingsSaved"))
      setPassword("")
      setClearPassword(false)
      void qc.invalidateQueries({ queryKey: ["admin-settings-smtp"] })
    },
    onError: (e) => toastError(tr("settings:failedToSaveTheSettings"), getErrorDetail(e)),
  })

  const resetMutation = useMutation({
    mutationFn: async () => {
      await api.delete("/v1/admin/settings/smtp")
    },
    onSuccess: () => {
      toastSuccess(tr("settings:mailTransportSettingsCleared"))
      setDriver("smtp")
      setLuaScriptId("")
      setLuaScriptVersion("")
      setHost("")
      setPort(587)
      setEncryption("starttls")
      setTimeoutSec(10)
      setUser("")
      setPassword("")
      setClearPassword(false)
      setFromEmail("")
      setFromName("")
      setIsResetDialogOpen(false)
      void qc.invalidateQueries({ queryKey: ["admin-settings-smtp"] })
    },
    onError: (e) => toastError(tr("settings:failedToResetTheSettings"), getErrorDetail(e)),
  })

  const testMutation = useMutation({
    mutationFn: async () => {
      return (
        await api.post<{ ok: boolean; message: string }>("/v1/admin/settings/smtp/test", {
          to_email: testEmail.trim(),
          from_email: testFromEmail.trim() || undefined,
          from_name: testFromName.trim() || undefined,
        })
      ).data
    },
    onSuccess: (res) => {
      setTestResult({ ok: true, message: res.message })
      toastSuccess(tr("settings:testEmailSent"))
    },
    onError: (e) => {
      const err = getErrorDetail(e) || tr("settings:sendingError")
      setTestResult({ ok: false, message: err })
      toastError(tr("settings:errorSendingTheTestEmail"), err)
    },
  })

  if (isLoading) {
    return (
      <Card className="bg-card/70 border-border/80">
        <CardContent className="p-12 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
          <Loader2 className="size-4 animate-spin" /> {tr("settings:loadingMailSettings")}</CardContent>
      </Card>
    )
  }

  const isConfigured = Boolean(data?.configured)

  return (
    <div className="space-y-6">
      {/* Карточка 1: Конфигурация транспорта */}
      <Card className="bg-card/70 border-border/80 shadow-2xs">
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <Server className="size-4 text-primary" /> {tr("settings:mailTransportEmailDelivery")}</CardTitle>
              <CardDescription className="text-xs">{tr("settings:selectTheTransportForSystemEmailsConfirmationCodes")}</CardDescription>
            </div>
            {isConfigured ? (
              <Badge variant="outline" className="border-emerald-500/40 text-emerald-500 bg-emerald-500/10 gap-1 text-[11px]">
                <CheckCircle2 className="size-3.5" /> {tr("settings:configured")}</Badge>
            ) : (
              <Badge variant="outline" className="border-amber-500/40 text-amber-500 bg-amber-500/10 gap-1 text-[11px]">
                <XCircle className="size-3.5" /> {tr("settings:notConfigured")}</Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Выбор драйвера */}
          <div className="flex items-center gap-2 border-b border-border/60 pb-3">
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => setDriver("smtp")}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${!canEdit ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${
                driver === "smtp"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted"
              }`}
            >{tr("settings:builtInSMTP")}</button>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => setDriver("lua")}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${!canEdit ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${
                driver === "lua"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted"
              }`}
            >
              <Code2 className="size-3.5" /> {tr("settings:luaScriptAPIProvider")}</button>
          </div>

          {/* Режим Lua-драйвера */}
          {driver === "lua" ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs text-muted-foreground">
                <Info className="size-4 text-sky-400 shrink-0" />
                <span>{tr("settings:connectAMailProviderViaAnExternalHTTP")}</span>
              </div>

              <div className="grid gap-4 sm:grid-cols-12">
                <div className={`space-y-1.5 ${luaScriptId ? "sm:col-span-6" : "sm:col-span-12"}`}>
                  <Label>{tr("settings:selectATransportLuaScript")}</Label>
                  <LuaScriptSelect
                    kind={["email", "generic"]}
                    value={luaScriptId}
                    onChange={(id) => {
                      setLuaScriptId(id || "")
                      setLuaScriptVersion("")
                    }}
                    placeholder={tr("settings:selectAMailTransportScript")}
                  />
                  <span className="text-[10px] text-muted-foreground">{tr("settings:scriptsOfKindEmailOrGeneric")}</span>
                </div>

                {luaScriptId && (
                  <div className="space-y-1.5 sm:col-span-6">
                    <Label htmlFor="lua-script-ver">{tr("settings:scriptVersion")}</Label>
                    <Select
                      value={luaScriptVersion || "__latest__"}
                      onValueChange={(val) => setLuaScriptVersion(val === "__latest__" || !val ? "" : val)}
                    >
                      <SelectTrigger id="lua-script-ver" className="w-full">
                        <SelectValue placeholder={tr("settings:latestActive")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__latest__">{tr("settings:latestActiveVersionDefault")}</SelectItem>
                        {scriptVersions.map((v) => (
                          <SelectItem key={v.version} value={v.version}>
                            {v.version} {v.is_active ? tr("settings:active") : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="text-[10px] text-muted-foreground">
                      {scriptVersions.length === 0
                        ? tr("settings:loadingAvailableVersions")
                        : tr("settings:versionsAvailable", { arg0: scriptVersions.length })}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Режим SMTP */
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-12">
                <div className="space-y-1.5 sm:col-span-6">
                  <Label htmlFor="smtp-host">{tr("settings:serverHostSMTPHost")}</Label>
                  <Input
                    id="smtp-host"
                    placeholder={tr("settings:smtpBzSmtpMailgunOrgSmtpYandexRu")}
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="smtp-port">{tr("settings:port")}</Label>
                  <Input
                    id="smtp-port"
                    type="number"
                    min={1}
                    max={65535}
                    placeholder="587"
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value))}
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="smtp-encryption" className="flex items-center gap-1">
                    <Shield className="size-3 text-primary" /> {tr("settings:encryption")}</Label>
                  <Select
                    value={encryption}
                    onValueChange={(val) => setEncryption(val as "starttls" | "ssl" | "none")}
                  >
                    <SelectTrigger id="smtp-encryption" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="starttls">{tr("settings:starttls")}</SelectItem>
                      <SelectItem value="ssl">{tr("settings:sslTLS")}</SelectItem>
                      <SelectItem value="none">{tr("settings:noEncryption")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="smtp-timeout" className="flex items-center gap-1">
                    <Clock className="size-3 text-muted-foreground" /> {tr("settings:timeoutS")}</Label>
                  <Input
                    id="smtp-timeout"
                    type="number"
                    min={1}
                    max={120}
                    placeholder="10"
                    value={timeoutSec}
                    onChange={(e) => setTimeoutSec(Number(e.target.value))}
                  />
                </div>
              </div>

              {/* Аутентификация SMTP */}
              <div className="grid gap-4 sm:grid-cols-12 pt-2 border-t border-border/60">
                <div className="space-y-1.5 sm:col-span-6">
                  <Label htmlFor="smtp-user">{tr("settings:loginUser")}</Label>
                  <Input
                    id="smtp-user"
                    placeholder={tr("settings:userExampleComOrAPILogin")}
                    value={user}
                    onChange={(e) => setUser(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-6">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="smtp-pass">{tr("common:password")}</Label>
                    {data?.has_password && !clearPassword && (
                      <span className="text-[10px] text-emerald-500 font-medium flex items-center gap-1">
                        <Key className="size-3" /> {tr("settings:passwordSavedInSecBox")}</span>
                    )}
                    {clearPassword && (
                      <span className="text-[10px] text-destructive font-medium">{tr("settings:willBeDeletedOnSave")}</span>
                    )}
                  </div>
                  <Input
                    id="smtp-pass"
                    type="password"
                    placeholder={
                      clearPassword
                        ? tr("settings:thePasswordWillBeCleared")
                        : data?.has_password
                        ? tr("settings:unchanged")
                        : tr("settings:appPasswordOrToken")
                    }
                    value={password}
                    disabled={clearPassword}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  {data?.has_password && (
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setClearPassword(!clearPassword)
                          setPassword("")
                        }}
                        className="text-[11px] text-destructive hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="size-3" />
                        {clearPassword ? tr("settings:undoPasswordRemoval") : tr("settings:clearTheSavedPassword")}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Отправитель (From) — общий для обоих режимов */}
          <div className="grid gap-4 sm:grid-cols-12 pt-2 border-t border-border/60">
            <div className="space-y-1.5 sm:col-span-6">
              <Label htmlFor="smtp-from">{tr("settings:defaultSenderAddressFromEmail")}</Label>
              <Input
                id="smtp-from"
                type="email"
                placeholder={tr("settings:noreplyMyshopCom")}
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
              />
              <span className="text-[10px] text-muted-foreground">{tr("settings:emailAddressSystemEmailsAreSentFrom")}</span>
            </div>

            <div className="space-y-1.5 sm:col-span-6">
              <Label htmlFor="smtp-from-name">{tr("settings:senderNameFromNameOptional")}</Label>
              <Input
                id="smtp-from-name"
                placeholder={tr("settings:saviorbillShopSupport")}
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
              />
              <span className="text-[10px] text-muted-foreground">{tr("settings:displayNameInTheRecipientSMailClient")}</span>
            </div>
          </div>
        </CardContent>

        {canEdit ? (
          <CardFooter className="flex items-center justify-between gap-2 border-t pt-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsResetDialogOpen(true)}
              disabled={saveMutation.isPending || resetMutation.isPending || !data?.configured}
              className="text-destructive border-destructive/30 hover:bg-destructive/10 gap-1.5"
            >
              <RotateCcw className="size-3.5" /> {tr("settings:resetSettings")}</Button>

            <Button
              size="sm"
              onClick={() => {
                if (driver === "smtp" && (!host.trim() || !fromEmail.trim())) {
                  toastError(tr("settings:fillInTheRequiredFieldsSMTPHostAnd"))
                  return
                }
                saveMutation.mutate()
              }}
              disabled={saveMutation.isPending || resetMutation.isPending}
              className="gap-2"
            >
              {saveMutation.isPending && <Loader2 className="size-4 animate-spin" />}{tr("settings:saveSettings")}</Button>
          </CardFooter>
        ) : (
          <CardFooter className="border-t pt-4 text-xs text-muted-foreground">{tr("settings:readOnlyModeChangingMailSettingsRequiresAdministrator")}</CardFooter>
        )}
      </Card>

      {/* Карточка 2: Тестовая отправка */}
      <Card className="bg-card/70 border-border/80 shadow-2xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <Send className="size-4 text-primary" /> {tr("settings:deliveryCheckTransportTest")}</CardTitle>
          <CardDescription className="text-xs">{tr("settings:sendATestEmailViaTheCurrentlyConfigured")}{driver === "lua" ? tr("settings:apiLuaScript") : "SMTP"}).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-1">
              <Label htmlFor="test-email">{tr("settings:recipientEmail")}</Label>
              <Input
                id="test-email"
                placeholder={tr("settings:yourEmailExampleCom")}
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-1">
              <Label htmlFor="test-from-email">{tr("settings:overrideFromEmailOptional")}</Label>
              <Input
                id="test-from-email"
                placeholder={fromEmail || "custom-from@domain.com"}
                value={testFromEmail}
                onChange={(e) => setTestFromEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-1">
              <Label htmlFor="test-from-name">{tr("settings:overrideFromNameOptional")}</Label>
              <Input
                id="test-from-name"
                placeholder={fromName || "Custom Sender Name"}
                value={testFromName}
                onChange={(e) => setTestFromName(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => testMutation.mutate()}
              disabled={testMutation.isPending || !testEmail}
              className="gap-2"
            >
              {testMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> {tr("settings:sendingVia")} {driver === "lua" ? "Lua API" : "SMTP"}…
                </>
              ) : (
                <>
                  <Send className="size-4" /> {tr("settings:sendATestEmail")}</>
              )}
            </Button>
          </div>

          {/* Результат проверки */}
          {testResult && (
            <div
              className={`rounded-xl border p-3.5 text-xs flex items-start gap-2.5 transition-all ${
                testResult.ok
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                  : "bg-destructive/10 border-destructive/30 text-destructive"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="size-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="size-4 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 flex-1">
                <div className="font-semibold">{testResult.ok ? tr("settings:delivered") : tr("settings:deliveryError")}</div>
                <div className="font-mono text-[11px] whitespace-pre-wrap break-all">{testResult.message}</div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Диалог подтверждения сброса */}
      <AlertDialog open={isResetDialogOpen} onOpenChange={setIsResetDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("settings:resetTheMailTransportSettings")}</AlertDialogTitle>
            <AlertDialogDescription>{tr("settings:allSavedMailSettingsSelectedDriverSMTPHost")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => resetMutation.mutate()}
              className="bg-destructive hover:bg-destructive/90 text-white"
            >{tr("settings:resetSettings")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
