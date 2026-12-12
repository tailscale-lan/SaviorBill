import { useTranslation } from "react-i18next"
import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { KeyRound, Loader2, ShieldCheck, ShieldOff } from "lucide-react"
import QRCode from "qrcode"

import { api } from "@/api/api.ts"
import { toastError, toastSuccess } from "@/lib/toast"
import { Alert, AlertDescription, AlertTitle } from "@/components/shadsnui/alert"
import { Button } from "@/components/shadsnui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/shadsnui/field"
import { Input } from "@/components/shadsnui/input"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/shadsnui/input-otp"
import { Skeleton } from "@/components/shadsnui/skeleton"
import { Separator } from "@/components/shadsnui/separator"

interface TwoFAStatus {
  enabled: boolean
  required: boolean
  recovery_codes_left: number
}

interface TwoFASetup {
  secret: string
  otpauth_url: string
}

/** Двухфакторка своего же аккаунта — управление доступно только в режиме
 * "own" (см. ProfileDialogHost — раздел добавляется с `ownOnly: true`),
 * админ не может включать/выключать 2FA за другого пользователя.
 *
 * QR-код рисуется на клиенте из `otpauth_url` (пакет `qrcode`, чистый JS,
 * без сетевых запросов к сторонним генераторам QR — секрет 2FA никуда не
 * уходит с клиента). Секрет/ссылка ниже остаются как копируемый текст —
 * запасной вариант для ручного ввода, если не получается отсканировать.
 */
export function ProfileTwoFASection() {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const [setup, setSetup] = useState<TwoFASetup | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [confirmCode, setConfirmCode] = useState("")
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [disableOpen, setDisableOpen] = useState(false)
  const [disableCode, setDisableCode] = useState("")

  const { data: status, isLoading } = useQuery({
    queryKey: ["twofa-status"],
    queryFn: async () => (await api.get<TwoFAStatus>("/v1/user/me/2fa")).data,
  })

  const startSetup = useMutation({
    mutationFn: async () => (await api.post<TwoFASetup>("/v1/user/me/2fa/setup")).data,
    onSuccess: (data) => {
      setSetup(data)
      setConfirmCode("")
      setQrDataUrl(null)
    },
    onError: () => toastError(tr("profile:failedToStartThe2FASetup")),
  })

  useEffect(() => {
    if (!setup) return
    let cancelled = false
    QRCode.toDataURL(setup.otpauth_url, {
      width: 220,
      margin: 4,
      errorCorrectionLevel: "H",
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [setup])

  const confirmSetup = useMutation({
    mutationFn: async () =>
      (await api.post<{ recovery_codes: string[] }>("/v1/user/me/2fa/enable", { code: confirmCode })).data,
    onSuccess: (data) => {
      setRecoveryCodes(data.recovery_codes)
      setSetup(null)
      setConfirmCode("")
      toastSuccess(tr("profile:twoFactorAuthenticationEnabled"))
      void qc.invalidateQueries({ queryKey: ["twofa-status"] })
    },
    onError: () => toastError(tr("common:wrongCodeTryAgain")),
  })

  const disable = useMutation({
    mutationFn: async () =>
      api.post("/v1/user/me/2fa/disable", {
        code: (disableCode || "").trim(),
      }),
    onSuccess: () => {
      toastSuccess(tr("profile:twoFactorAuthenticationDisabled"))
      setDisableOpen(false)
      setDisableCode("")
      void qc.invalidateQueries({ queryKey: ["twofa-status"] })
    },
    onError: () => toastError(tr("profile:failedToDisable2FA"), tr("profile:checkThe2FACodeOrBackupCode")),
  })

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-20 w-full" />
      </div>
    )
  }

  // Коды восстановления показываются один раз сразу после включения —
  // отдельный экран поверх остального, чтобы их точно не потеряли не глядя.
  if (recoveryCodes) {
    return (
      <div className="space-y-4">
        <Alert>
          <ShieldCheck className="size-4" />
          <AlertTitle>{tr("profile:saveTheRecoveryCodes")}</AlertTitle>
          <AlertDescription>{tr("profile:theyAreShownOnlyOnceEachCodeCan")}</AlertDescription>
        </Alert>
        <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-3 font-mono text-sm">
          {recoveryCodes.map((code) => (
            <span key={code} className="select-all">{code}</span>
          ))}
        </div>
        <Button onClick={() => setRecoveryCodes(null)}>{tr("profile:doneIHaveSavedThem")}</Button>
      </div>
    )
  }

  if (status?.enabled) {
    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-500" />
            <div className="space-y-0.5">
              <h4 className="text-sm font-semibold tracking-tight">{tr("profile:twoFactorAuthenticationEnabled")}</h4>
              <p className="text-xs text-muted-foreground">{tr("profile:recoveryCodesLeft")} {status.recovery_codes_left}.
                {status.required &&
                  tr("profile:2faIsMandatoryForYourRoleByInstance")}
              </p>
            </div>
          </div>
          {!status.required && !disableOpen && (
            <Button
              variant="outline"
              className="shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setDisableOpen(true)}
            >
              <ShieldOff className="mr-1.5 size-4" /> {tr("profile:disable2FA")}</Button>
          )}
        </div>

        {!status.required && disableOpen && (
          <div className="space-y-3 rounded-md border p-4">
            <p className="text-sm text-muted-foreground">{tr("profile:confirmWithYourPasswordOrA2FARecovery")}</p>
            <Field>
              <FieldLabel htmlFor="disable-code">{tr("profile:2faCodeOrBackupCode")}</FieldLabel>
              <Input
                id="disable-code"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder={tr("profile:000000OrABackupCode")}
              />
            </Field>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                disabled={disable.isPending || !disableCode.trim()}
                onClick={() => disable.mutate()}
              >
                {disable.isPending && <Loader2 className="size-4 animate-spin" />}{tr("profile:disable")}</Button>
              <Button variant="ghost" onClick={() => setDisableOpen(false)}>{tr("common:cancel")}</Button>
            </div>
          </div>
        )}
      </div>
    )
  }

  if (setup) {
    return (
      <div className="space-y-4">
        <Alert>
          <KeyRound className="size-4" />
          <AlertTitle>{tr("profile:scanTheQRCodeInTheAuthenticatorApp")}</AlertTitle>
          <AlertDescription>{tr("profile:googleAuthenticatorAuthy1PasswordEtcIfYouCannot")}</AlertDescription>
        </Alert>
        <div className="flex justify-center rounded-md border bg-white p-4">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={tr("profile:2faSetupQRCode")} width={220} height={220} />
          ) : (
            <Skeleton className="h-[220px] w-[220px]" />
          )}
        </div>
        <Field>
          <FieldLabel>{tr("profile:secretForManualEntry")}</FieldLabel>
          <Input readOnly value={setup.secret} onFocus={(e) => e.currentTarget.select()} className="font-mono" />
        </Field>
        <Separator />
        <Field>
          <FieldLabel htmlFor="confirm-code">{tr("profile:codeFromTheApp")}</FieldLabel>
          <InputOTP
            id="confirm-code"
            maxLength={6}
            value={confirmCode}
            onChange={setConfirmCode}
            autoFocus
          >
            <InputOTPGroup>
              <InputOTPSlot index={0} />
              <InputOTPSlot index={1} />
              <InputOTPSlot index={2} />
            </InputOTPGroup>
            <InputOTPSeparator />
            <InputOTPGroup>
              <InputOTPSlot index={3} />
              <InputOTPSlot index={4} />
              <InputOTPSlot index={5} />
            </InputOTPGroup>
          </InputOTP>
          <FieldDescription>{tr("profile:enterTheCurrentCodeToConfirmTheSetup")}</FieldDescription>
        </Field>
        <div className="flex gap-2">
          <Button
            disabled={confirmCode.length < 6 || confirmSetup.isPending}
            onClick={() => confirmSetup.mutate()}
          >
            {confirmSetup.isPending && <Loader2 className="size-4 animate-spin" />}{tr("profile:confirmAndEnable")}</Button>
          <Button variant="ghost" onClick={() => setSetup(null)}>{tr("common:cancel")}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <ShieldOff className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
          <div className="space-y-0.5">
            <h4 className="text-sm font-semibold tracking-tight">{tr("profile:twoFactorAuthenticationDisabled")}</h4>
            <p className="text-xs text-muted-foreground">
              {status?.required
                ? tr("profile:itIsMandatoryForYourRoleByInstance2")
                : tr("profile:extraSignInProtectionWithACodeFrom")}
            </p>
          </div>
        </div>
        <Button
          className="shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
          disabled={startSetup.isPending}
          onClick={() => startSetup.mutate()}
        >
          {startSetup.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}{tr("profile:enable2FA")}</Button>
      </div>
    </div>
  )
}
