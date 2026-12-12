import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState, useRef, type ChangeEvent, type DragEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  AlertTriangle,
  Camera,
  Copy,
  Dices,
  KeyRound,
  Loader2,
  Trash2,
  Wallet,
} from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { toastError, toastSuccess } from "@/lib/toast.ts"
import { useInstanceCurrency } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { useAuth } from "@/hooks/use-auth.tsx"
import { useProfileDialog } from "@/hooks/use-profile-dialog"
import {
  useUserProfile,
  useInvalidateUserProfile,
  type UserProfile,
} from "@/hooks/use-user-profile.ts"
import { useMediaUploadQueue } from "@/hooks/use-media-upload-queue"
import { MediaUploadConfigModal } from "@/components/media/MediaUploadConfigModal"
import { isMediaConfigRequired, type MediaUploadConfig } from "@/api/media-upload"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/shadsnui/avatar"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Field, FieldLabel } from "@/components/shadsnui/field"
import { Input } from "@/components/shadsnui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadsnui/select"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/shadsnui/dialog"
import { Progress } from "@/components/shadsnui/progress"
import { Separator } from "@/components/shadsnui/separator"
import { Skeleton } from "@/components/shadsnui/skeleton"

interface Role {
  id: number
  key: string
  name: string
}

interface OAuthProvider {
  slug: string
  title: string
  icon_url: string | null
}

interface UserOAuthConn {
  id: number
  provider: string
  subject: string
  email?: string | null
  created_at?: string
}

const KNOWN_PROVIDERS: Record<string, { title: string; icon: string }> = {
  google: { title: "Google", icon: "🌐" },
  telegram: { title: "Telegram", icon: "✈️" },
  discord: { title: "Discord", icon: "💬" },
  vk: { get title() { return translate("profile:vk") }, icon: "🔵" },
  github: { title: "GitHub", icon: "🐙" },
  yandex: { get title() { return translate("profile:yandex") }, icon: "🔴" },
}

function initials(login: string): string {
  return login.slice(0, 2).toUpperCase()
}

/** Диалог пополнения/списания баланса (обычного или бонусного) — использует
 * POST /admin/users/{id}/balance (дельта + причина для аудита). */
function BalanceAdjustDialog({
  userId,
  kind,
  open,
  onOpenChange,
}: {
  userId: number
  kind: "main" | "bonus"
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t: tr } = useTranslation()
  const [amount, setAmount] = useState("")
  const [reason, setReason] = useState("")
  const qc = useQueryClient()
  const { symbol, formatMoney } = useInstanceCurrency()

  const adjust = useMutation({
    mutationFn: async () => {
      const num = Number(amount)
      if (Number.isNaN(num) || num === 0) throw new Error(tr("profile:enterAnAmountNotZero"))
      await api.post(`/v1/admin/users/${userId}/balance`, {
        amount: num.toString(),
        kind: kind === "bonus" ? "bonus" : "main",
        reason: reason.trim(),
      })
    },
    onSuccess: () => {
      const num = Number(amount)
      const actionText = num > 0 ? tr("profile:credited") : tr("profile:debited")
      toastSuccess(
        tr("profile:toBalance", { arg0: actionText, arg1: formatMoney(Math.abs(num)), arg2: kind === "bonus" ? tr("profile:bonus") : tr("profile:main") }),
      )
      onOpenChange(false)
      setAmount("")
      setReason("")
      qc.invalidateQueries({ queryKey: ["admin-user-profile", userId] })
      qc.invalidateQueries({ queryKey: ["admin-users"] })
    },
    onError: (e: unknown) => {
      toastError(tr("profile:errorChangingTheBalance"), getErrorDetail(e))
    },
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {kind === "bonus" ? tr("profile:bonusBalance") : tr("profile:mainBalance")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field>
            <FieldLabel htmlFor="balance-delta-amount">{tr("profile:amount")}{symbol})</FieldLabel>
            <Input
              id="balance-delta-amount"
              type="number"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={tr("profile:10000Or5000")}
              autoFocus
            />
            <p className="text-[11px] text-muted-foreground">{tr("profile:aPositiveNumberCreditsANegativeOneWith")}</p>
          </Field>
          <Field>
            <FieldLabel htmlFor="balance-delta-reason">{tr("profile:reasonForAudit")}</FieldLabel>
            <Input
              id="balance-delta-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={tr("profile:manualAdjustment")}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("common:cancel")}</Button>
          <Button
            disabled={!amount || Number(amount) === 0 || Number.isNaN(Number(amount)) || !reason.trim() || adjust.isPending}
            onClick={() => adjust.mutate()}
          >{tr("common:apply")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"

// 生成 16 位随机密码；去掉了 0/O、1/l/I 这类容易抄错的字符。
function generatePassword(length = 16): string {
  const limit = 256 - (256 % PASSWORD_ALPHABET.length)
  let out = ""
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2))
    for (const b of bytes) {
      if (b < limit && out.length < length) out += PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]
    }
  }
  return out
}

/** Задать пользователю новый пароль — POST /admin/users/{id}/password.
 * Все сессии пользователя после этого завершаются. */
function SetPasswordDialog({
  userId,
  open,
  onOpenChange,
}: {
  userId: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t: tr } = useTranslation()
  const [password, setPassword] = useState("")
  const qc = useQueryClient()

  const save = useMutation({
    mutationFn: async () => {
      await api.post(`/v1/admin/users/${userId}/password`, { password })
    },
    onSuccess: () => {
      toastSuccess(tr("profile:passwordSet"), tr("profile:theUserSSessionsWereEnded"))
      qc.invalidateQueries({ queryKey: ["admin-user-sessions", userId] })
      onOpenChange(false)
      setPassword("")
    },
    onError: (e: unknown) => toastError(tr("profile:failedToSetThePassword"), getErrorDetail(e)),
  })

  async function copy() {
    await navigator.clipboard.writeText(password)
    toastSuccess(tr("profile:passwordCopied"))
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) setPassword("")
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{tr("profile:newPassword")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field>
            <FieldLabel htmlFor="admin-set-password">{tr("common:password")}</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="admin-set-password"
                type="text"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={tr("profile:atLeast8Characters3")}
                autoFocus
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                title={tr("profile:generate")}
                aria-label={tr("profile:generate")}
                onClick={() => setPassword(generatePassword())}
              >
                <Dices className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                title={tr("common:copy")}
                aria-label={tr("common:copy")}
                disabled={!password}
                onClick={() => void copy()}
              >
                <Copy className="size-4" />
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">{tr("profile:theCurrentPasswordWillBeReplacedAndAll")}</p>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("common:cancel")}</Button>
          <Button
            disabled={password.length < 8 || password.length > 128 || save.isPending}
            onClick={() => save.mutate()}
          >{tr("profile:set")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ProfileOverviewSection({
  mode,
  userId,
  onDeleteClick,
}: {
  mode: "own" | "view"
  userId?: number
  onDeleteClick?: () => void
}) {
  const { t: tr } = useTranslation()
  const isOwn = mode === "own"
  const qc = useQueryClient()
  const { can } = useAuth()
  const { formatMoney } = useInstanceCurrency()
  const ownProfile = useUserProfile()
  const invalidateOwnProfile = useInvalidateUserProfile()
  const viewProfile = useQuery({
    queryKey: ["admin-user-profile", userId],
    queryFn: async () => (await api.get<UserProfile>(`/v1/admin/users/${userId}/profile`)).data,
    enabled: !isOwn,
  })
  const { data: profile, isLoading } = isOwn ? ownProfile : viewProfile
  const invalidateProfile = () => {
    if (isOwn) {
      invalidateOwnProfile()
    } else {
      qc.invalidateQueries({ queryKey: ["admin-user-profile", userId] })
      qc.invalidateQueries({ queryKey: ["admin-user-brief", userId] })
    }
  }
  const canEditEmail = isOwn || can("admin.user.edit")
  const canManageAvatar = isOwn || can("admin.media.manage_any")
  const canEditRole = !isOwn && can("admin.user.role.edit")
  const canAdjustBalance = !isOwn && can("admin.user.balance.edit")
  const canDelete = can("admin.user.delete")
  const canSetPassword = !isOwn && can("privacy.user.password.set")
  const isOwnerTarget = !isOwn && profile?.role === "owner"

  const { data: roles } = useQuery({
    queryKey: ["admin-roles-lookup"],
    queryFn: async () => (await api.get<Role[]>("/v1/admin/roles")).data,
    staleTime: 5 * 60_000,
    enabled: canEditRole,
  })
  const assignableRoles = roles?.filter((r) => r.key !== "owner") ?? []

  const { setBusy } = useProfileDialog()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [dragOver, setDragOver] = useState(false)
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null)
  const [avatarConfigOpen, setAvatarConfigOpen] = useState(false)

  const [login, setLogin] = useState("")
  const [email, setEmail] = useState("")
  const [savingProfile, setSavingProfile] = useState(false)

  const [pwOpen, setPwOpen] = useState(false)
  const [pwCurrent, setPwCurrent] = useState("")
  const [pwNew, setPwNew] = useState("")
  const [pwSaving, setPwSaving] = useState(false)
  const [setPasswordOpen, setSetPasswordOpen] = useState(false)

  const [idCopied, setIdCopied] = useState(false)
  const [topUpKind, setTopUpKind] = useState<"main" | "bonus" | null>(null)

  const [syncedFor, setSyncedFor] = useState<number | null>(null)
  if (profile && syncedFor !== profile.id) {
    setLogin(profile.login)
    setEmail(profile.email ?? "")
    setSyncedFor(profile.id)
  }

  const {
    jobs: avatarJobs,
    uploadFile: uploadAvatarFile,
    isBusy: avatarUploading,
  } = useMediaUploadQueue({
    tag: "avatar",
    autoRestoreJobs: false,
    onJobSuccess: async (_job, mediaId) => {
      try {
        let resolvedId = mediaId
        if (!resolvedId && _job.token) {
          const { data: page } = await api.get<{ items: { id: number; token: string }[] }>("/v1/user/media", {
            params: { limit: 10, offset: 0 },
          })
          const found = page.items?.find((m) => m.token === _job.token)
          resolvedId = found?.id
        }
        if (resolvedId) {
          if (isOwn) {
            await api.put("/v1/user/me/avatar", { media_id: resolvedId })
          } else if (userId) {
            await api.put(`/v1/admin/users/${userId}/avatar`, { media_id: resolvedId })
          }
          invalidateProfile()
          toastSuccess(tr("common:avatarUpdated"))
        }
      } catch (err) {
        toastError(tr("common:failedToSetTheAvatar"), err instanceof Error ? err.message : undefined)
      } finally {
        setBusy(false)
      }
    },
  })

  const { data: oauthProviders } = useQuery({
    queryKey: ["oauth-providers"],
    queryFn: async () => (await api.get<OAuthProvider[]>("/v1/oauth/providers")).data,
    staleTime: 60_000,
  })

  const { data: userOauthConns, refetch: refetchConns } = useQuery({
    queryKey: isOwn ? ["user-oauth"] : ["admin-user-oauth", userId],
    queryFn: async () => {
      const url = isOwn ? "/v1/user/oauth" : `/v1/admin/users/${userId}/oauth`
      return (await api.get<UserOAuthConn[]>(url)).data
    },
    enabled: isOwn || !!userId,
  })

  const linkOAuth = async (providerSlug: string) => {
    try {
      const res = await api.get<{ authorize_url: string }>(`/v1/user/oauth/${providerSlug}/link`)
      if (res.data.authorize_url) {
        const parsed = new URL(res.data.authorize_url, window.location.origin)
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error(tr("common:invalidOAuthAuthorizationURL"))
        }
        window.location.assign(parsed.toString())
      }
    } catch (err) {
      toastError(tr("profile:failedToStartLinking"), getErrorDetail(err))
    }
  }

  const unlinkOAuth = useMutation({
    mutationFn: async (providerSlug: string) => {
      if (isOwn) {
        await api.delete(`/v1/user/oauth/${providerSlug}`)
      } else if (userId) {
        await api.delete(`/v1/admin/users/${userId}/oauth/${providerSlug}`)
      }
    },
    onSuccess: () => {
      toastSuccess(tr("profile:linkRemoved"))
      void refetchConns()
      invalidateProfile()
    },
    onError: (err) => {
      toastError(tr("profile:failedToUnlinkTheAccount"), getErrorDetail(err))
    },
  })

  const displayProviders = [
    ...(oauthProviders ?? []),
    ...(userOauthConns ?? [])
      .filter((c) => !oauthProviders?.some((p) => p.slug === c.provider))
      .map((c) => ({
        slug: c.provider,
        title: KNOWN_PROVIDERS[c.provider]?.title ?? c.provider,
        icon_url: null,
      })),
  ]

  async function clearAvatar() {
    if (!userId && !isOwn) return
    setBusy(true)
    try {
      if (isOwn) {
        await api.put("/v1/user/me/avatar", { media_id: null })
      } else {
        await api.put(`/v1/admin/users/${userId}/avatar`, { media_id: null })
      }
      invalidateProfile()
      toastSuccess(tr("profile:avatarReset"))
    } catch {
      toastError(tr("profile:failedToResetTheAvatar"))
    } finally {
      setBusy(false)
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (file) {
      if (!isMediaConfigRequired(file)) {
        void uploadAvatarFile(file, undefined, "avatar")
      } else {
        setPendingAvatarFile(file)
        setAvatarConfigOpen(true)
      }
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement | HTMLButtonElement>) {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (file) {
      if (!isMediaConfigRequired(file)) {
        void uploadAvatarFile(file, undefined, "avatar")
      } else {
        setPendingAvatarFile(file)
        setAvatarConfigOpen(true)
      }
    }
  }

  const handleConfirmAvatarConfig = async (config: MediaUploadConfig) => {
    if (!pendingAvatarFile) return
    const file = pendingAvatarFile
    setAvatarConfigOpen(false)
    setPendingAvatarFile(null)
    setBusy(true)
    try {
      await uploadAvatarFile(file, config, "avatar")
    } catch (err) {
      setBusy(false)
      toastError(tr("profile:uploadError"), err instanceof Error ? err.message : undefined)
    }
  }

  async function handleSaveProfile() {
    if (!profile) return
    setSavingProfile(true)
    try {
      if (isOwn) {
        const patch: Record<string, string> = {}
        if (login !== profile.login) patch.login = login
        if (email !== (profile.email ?? "")) patch.email = email
        if (Object.keys(patch).length > 0) {
          await api.patch("/v1/user/me", patch)
          invalidateProfile()
        }
      } else if (canEditEmail && email !== (profile.email ?? "")) {
        await api.patch(`/v1/admin/users/${userId}`, { email })
        invalidateProfile()
      }
      toastSuccess(tr("profile:profileSaved"))
    } catch {
      toastError(tr("profile:failedToSave"), tr("profile:theLoginEmailMayAlreadyBeTaken"))
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleRoleChange(roleId: string) {
    if (!userId) return
    try {
      await api.patch(`/v1/admin/users/${userId}`, { role_id: Number(roleId) })
      invalidateProfile()
      toastSuccess(tr("profile:roleChanged"))
    } catch (e: unknown) {
      toastError(tr("profile:failedToChangeTheRole"), getErrorDetail(e))
    }
  }

  async function handleChangePassword() {
    setPwSaving(true)
    try {
      await api.post("/v1/user/me/password", {
        current_password: pwCurrent || undefined,
        new_password: pwNew,
      })
      toastSuccess(tr("profile:passwordChanged"))
      setPwOpen(false)
      setPwCurrent("")
      setPwNew("")
    } catch {
      toastError(tr("profile:failedToChangeThePassword"), tr("profile:checkTheCurrentPassword"))
    } finally {
      setPwSaving(false)
    }
  }

  const toggleActive = useMutation({
    mutationFn: async () => {
      if (!userId || !profile) return
      await api.patch(`/v1/admin/users/${userId}`, { is_active: !profile.is_active })
    },
    onSuccess: () => {
      invalidateProfile()
      toastSuccess(profile?.is_active ? tr("profile:accountBlocked") : tr("profile:accountUnblocked"))
    },
    onError: (e) => toastError(tr("profile:failedToChangeTheStatus"), getErrorDetail(e)),
  })

  // 用户收不到验证码时，管理员人工确认邮箱（guest -> user）。
  const verifyEmail = useMutation({
    mutationFn: async () => {
      await api.post(`/v1/admin/users/${userId}/verify-email`)
    },
    onSuccess: () => {
      invalidateProfile()
      toastSuccess(tr("profile:emailMarkedAsVerified"))
    },
    onError: (e) => toastError(tr("profile:couldNotVerifyTheEmail"), getErrorDetail(e)),
  })

  const revokeSessions = useMutation({
    mutationFn: async () => {
      if (isOwn) {
        await api.post("/v1/user/me/sessions/revoke-all")
      } else if (userId) {
        await api.post(`/v1/admin/users/${userId}/sessions/revoke-all`)
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: isOwn ? ["user-sessions"] : ["admin-user-sessions", userId] })
      toastSuccess(tr("profile:allActiveSessionsEnded"))
    },
    onError: (e) => toastError(tr("profile:failedToEndTheSessions"), getErrorDetail(e)),
  })

  async function copyId() {
    if (!profile) return
    await navigator.clipboard.writeText(String(profile.id))
    setIdCopied(true)
    setTimeout(() => setIdCopied(false), 1500)
  }

  const profileDirty =
    !!profile &&
    ((isOwn && (login !== profile.login || email !== (profile.email ?? ""))) ||
      (!isOwn && canEditEmail && email !== (profile.email ?? "")))

  if (isLoading || !profile) {
    return (
      <div className="space-y-4">
        <Skeleton className="size-20 rounded-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    )
  }

  const currentRoleObj = roles?.find((r) => r.name === profile.role)

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFileChange}
      />

      {/* Верхняя плашка: Аватар + Никнейм, ID, Роль + Баланс */}
      <div className="flex items-center gap-4">
        <button
          type="button"
          className={`group relative size-16 shrink-0 rounded-full text-left p-0 border-0 bg-transparent transition-all outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            (isOwn || canManageAvatar) ? "cursor-pointer" : "cursor-default"
          } ${dragOver ? "ring-2 ring-primary" : ""}`}
          onDragOver={(e) => {
            if (!isOwn && !canManageAvatar) return
            e.preventDefault()
            e.stopPropagation()
            setDragOver(true)
          }}
          onDragLeave={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setDragOver(false)
          }}
          onDrop={handleDrop}
          onClick={() => {
            if ((isOwn || canManageAvatar) && !avatarUploading) fileInputRef.current?.click()
          }}
          title={isOwn || canManageAvatar ? tr("profile:clickToChooseAFileOrDragAn") : undefined}
        >
          <Avatar className="size-16 ring-2 ring-border/50 transition group-hover:ring-primary">
            {profile.avatar_url && <AvatarImage src={profile.avatar_url} alt={profile.login} />}
            <AvatarFallback className="bg-muted text-lg font-semibold">
              {initials(profile.login)}
            </AvatarFallback>
          </Avatar>

          {avatarUploading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center rounded-full bg-black/70 text-white z-10">
              <Loader2 className="size-4 animate-spin mb-0.5" />
              <span className="font-mono text-[9px] font-bold">
                {avatarJobs[0]?.phase === "uploading"
                  ? `${avatarJobs[0].uploadPct}%`
                  : `${Math.round(avatarJobs[0]?.convertPct ?? 0)}%`}
              </span>
            </div>
          )}

          {(isOwn || canManageAvatar) && !avatarUploading && (
            <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
              <Camera className="size-5 text-white" />
            </div>
          )}

          {(isOwn || canManageAvatar) && !avatarUploading && (
            <div
              className={cn(
                "absolute -bottom-1 size-5 rounded-full shadow-sm flex items-center justify-center bg-primary text-primary-foreground transition-transform group-hover:scale-110",
                profile.avatar_url ? "-left-1" : "-right-1"
              )}
              title={tr("profile:uploadAvatar")}
            >
              <Camera className="size-3" />
            </div>
          )}

          {canManageAvatar && profile.avatar_url && (
            <Button
              type="button"
              size="icon-xs"
              variant="destructive"
              className="absolute -bottom-1 -right-1 size-5 rounded-full shadow-sm"
              title={tr("profile:deleteAvatar")}
              onClick={(e) => {
                e.stopPropagation()
                void clearAvatar()
              }}
            >
              <Trash2 className="size-3" />
            </Button>
          )}
        </button>

        <div className="min-w-0 flex-1 space-y-2">
          {/* Строка 1: Логин + ID + Роль + Статус */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-bold text-foreground tracking-tight sm:text-lg">
              {profile.login}
            </span>

            <button
              type="button"
              onClick={copyId}
              className="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground transition hover:text-foreground"
              title={tr("profile:copyID")}
            >{tr("profile:id")} {profile.id}
              <Copy className="size-3" />
              {idCopied && <span className="text-[10px] text-emerald-500">{tr("profile:copied")}</span>}
            </button>

            {(isOwn || canManageAvatar) && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="h-6 gap-1 px-2 text-xs"
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarUploading}
              >
                <Camera className="size-3" />
                <span>{profile.avatar_url ? tr("profile:changePhoto") : tr("common:uploadPhoto")}</span>
              </Button>
            )}

            {canEditRole ? (
              <Select
                value={currentRoleObj?.id.toString() ?? ""}
                onValueChange={(v) => v && handleRoleChange(v)}
              >
                <SelectTrigger size="sm" className="h-7 w-auto min-w-[120px] px-2 text-xs">
                  <SelectValue placeholder={profile.role ?? "—"}>
                    {currentRoleObj?.name ?? profile.role ?? "—"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {assignableRoles.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              profile.role && (
                <Badge variant={profile.role === "owner" ? "default" : "secondary"}>
                  {profile.role}
                  {isOwnerTarget && tr("profile:untouchable")}
                </Badge>
              )
            )}

            {!profile.is_active && (
              <Badge variant="destructive">{tr("profile:blocked")}</Badge>
            )}
          </div>

          {/* Строка 2: Баланс + Бонусный баланс плашками (клик = открытие) */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role={canAdjustBalance && !isOwnerTarget ? "button" : undefined}
              tabIndex={canAdjustBalance && !isOwnerTarget ? 0 : undefined}
              onClick={() => {
                if (canAdjustBalance && !isOwnerTarget) setTopUpKind("main")
              }}
              title={canAdjustBalance && !isOwnerTarget ? tr("profile:clickToChangeTheBalance") : undefined}
              className={`flex items-center gap-1.5 rounded-md border bg-muted/40 px-2.5 py-1 text-xs select-none transition-colors ${
                canAdjustBalance && !isOwnerTarget
                  ? "cursor-pointer hover:bg-muted/80 hover:border-foreground/30 active:scale-95"
                  : ""
              }`}
            >
              <Wallet className="size-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">{tr("profile:balance")}</span>
              <span className="font-semibold tabular-nums text-foreground">{formatMoney(profile.balance)}</span>
            </div>

            <div
              role={canAdjustBalance && !isOwnerTarget ? "button" : undefined}
              tabIndex={canAdjustBalance && !isOwnerTarget ? 0 : undefined}
              onClick={() => {
                if (canAdjustBalance && !isOwnerTarget) setTopUpKind("bonus")
              }}
              title={canAdjustBalance && !isOwnerTarget ? tr("profile:clickToChangeTheBonusBalance") : undefined}
              className={`flex items-center gap-1.5 rounded-md border bg-muted/40 px-2.5 py-1 text-xs select-none transition-colors ${
                canAdjustBalance && !isOwnerTarget
                  ? "cursor-pointer hover:bg-muted/80 hover:border-foreground/30 active:scale-95"
                  : ""
              }`}
            >
              <span className="text-muted-foreground">{tr("profile:bonus2")}</span>
              <span className="font-semibold tabular-nums text-foreground">{formatMoney(profile.bonus_balance)}</span>
            </div>
          </div>

          {avatarUploading && avatarJobs.length > 0 && (
            <div className="w-56 space-y-1 pt-1">
              <Progress
                value={
                  avatarJobs[0].phase === "uploading"
                    ? avatarJobs[0].uploadPct
                    : (avatarJobs[0].convertPct ?? 0)
                }
              />
            </div>
          )}
        </div>
      </div>

      <Separator />

      {/* Учётные данные: 2 колонки (Логин + Email) + Смена пароля */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">{tr("profile:credentials")}</p>
          {profileDirty && (
            <Button type="button" size="sm" onClick={handleSaveProfile} disabled={savingProfile}>
              {savingProfile ? tr("common:saving2") : tr("common:save")}
            </Button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="profile-login">{tr("common:login")}</FieldLabel>
            <Input
              id="profile-login"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              readOnly={!isOwn}
              disabled={!isOwn}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="profile-email">{tr("profile:email")}</FieldLabel>
            <Input
              id="profile-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              readOnly={!canEditEmail}
              disabled={!canEditEmail}
            />
            {!isOwn && profile.email && !profile.is_verified && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{tr("profile:emailNotVerified")}</span>
                {can("admin.user.edit") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    disabled={verifyEmail.isPending}
                    onClick={() => verifyEmail.mutate()}
                  >{tr("profile:markAsVerified")}</Button>
                )}
              </div>
            )}
          </Field>
        </div>

        {canSetPassword && !isOwnerTarget && (
          <Button type="button" size="sm" variant="outline" onClick={() => setSetPasswordOpen(true)}>
            <KeyRound className="mr-1.5 size-3.5" />{tr("profile:setANewPassword")}</Button>
        )}

        {isOwn && (!pwOpen ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setPwOpen(true)}>
            <KeyRound className="mr-1.5 size-3.5" />{tr("profile:changePassword")}</Button>
        ) : (
          <div className="space-y-3 rounded-md border p-3">
            <Field>
              <FieldLabel htmlFor="profile-pw-current">{tr("profile:currentPassword")}</FieldLabel>
              <Input
                id="profile-pw-current"
                type="password"
                value={pwCurrent}
                onChange={(e) => setPwCurrent(e.target.value)}
                placeholder={tr("profile:leaveEmptyIfThereIsNoPasswordYet")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-pw-new">{tr("profile:newPassword")}</FieldLabel>
              <Input
                id="profile-pw-new"
                type="password"
                value={pwNew}
                onChange={(e) => setPwNew(e.target.value)}
              />
            </Field>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={handleChangePassword}
                disabled={pwSaving || pwNew.length < 8}
              >
                {pwSaving ? tr("common:saving2") : tr("profile:savePassword")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPwOpen(false)
                  setPwCurrent("")
                  setPwNew("")
                }}
              >{tr("common:cancel")}</Button>
            </div>
          </div>
        ))}
      </div>

      {displayProviders.length > 0 && (
        <>
          <Separator />

          {/* OAuth / Связанные аккаунты */}
          <div className="space-y-3">
            <div>
              <h4 className="text-sm font-medium">{tr("profile:linkedAccounts")}</h4>
              <p className="text-xs text-muted-foreground">{tr("profile:signInViaThirdPartyServicesAndLinked")}</p>
            </div>

            <div className="divide-y divide-border rounded-lg border bg-card">
              {displayProviders.map((provider) => {
                const conn = userOauthConns?.find((c) => c.provider === provider.slug)
                const isConnected = !!conn
                return (
                  <div key={provider.slug} className="flex items-center justify-between p-3">
                    <div className="flex items-center gap-3">
                      {provider.icon_url ? (
                        <img
                          src={provider.icon_url}
                          alt={provider.title}
                          className="size-6 rounded object-contain"
                        />
                      ) : (
                        <div className="flex size-6 items-center justify-center rounded bg-muted text-xs font-semibold">
                          {KNOWN_PROVIDERS[provider.slug]?.icon ?? provider.title.charAt(0)}
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{provider.title}</span>
                          {isConnected ? (
                            <Badge
                              variant="outline"
                              className="border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0 text-[10px] text-emerald-600 dark:text-emerald-400"
                            >{tr("profile:connected")}</Badge>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">{tr("profile:notConnected")}</span>
                          )}
                        </div>
                        {conn?.email && (
                          <p className="text-xs text-muted-foreground">{conn.email}</p>
                        )}
                      </div>
                    </div>

                    <div>
                      {isConnected ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                          disabled={unlinkOAuth.isPending}
                          onClick={() => unlinkOAuth.mutate(provider.slug)}
                        >{tr("profile:unlink")}</Button>
                      ) : isOwn ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 px-2.5 text-xs"
                          onClick={() => linkOAuth(provider.slug)}
                        >{tr("profile:connect")}</Button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </>
      )}

      <Separator />

      {/* Danger Zone (GitHub-style) */}
      <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
        <div className="flex items-center gap-2">
          <AlertTriangle className="size-4 text-destructive" />
          <h4 className="text-sm font-semibold text-destructive">{tr("profile:dangerZone")}</h4>
        </div>

        <div className="divide-y divide-destructive/20 text-xs">
          {/* Блокировка/разблокировка чужого аккаунта */}
          {!isOwn && (
            <div className="flex items-center justify-between py-2.5">
              <div className="space-y-0.5 pr-4">
                <p className="font-medium text-foreground">
                  {profile.is_active ? tr("profile:blockAccount") : tr("profile:unblockAccount")}
                </p>
                <p className="text-muted-foreground">
                  {profile.is_active
                    ? tr("profile:theUserWillLoseAccessToTheService")
                    : tr("profile:restoreTheUserSAccessToTheService")}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={
                  profile.is_active
                    ? "border-destructive/30 text-destructive hover:bg-destructive/10"
                    : "border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                }
                disabled={isOwnerTarget || toggleActive.isPending}
                onClick={() => toggleActive.mutate()}
              >
                {profile.is_active ? tr("common:block") : tr("common:unblock")}
              </Button>
            </div>
          )}

          {/* Сброс активных сессий */}
          <div className="flex items-center justify-between py-2.5">
            <div className="space-y-0.5 pr-4">
              <p className="font-medium text-foreground">{tr("profile:resetActiveSessions")}</p>
              <p className="text-muted-foreground">
                {isOwn
                  ? tr("profile:endSessionsOnAllOtherDevices")
                  : tr("profile:forceRevokeAllIssuedTokensAndEndSessions")}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="border-destructive/30 text-destructive hover:bg-destructive/10"
              disabled={revokeSessions.isPending}
              onClick={() => revokeSessions.mutate()}
            >{tr("profile:endSessions")}</Button>
          </div>

          {/* Удаление пользователя */}
          {!isOwn && canDelete && !isOwnerTarget && (
            <div className="flex items-center justify-between py-2.5">
              <div className="space-y-0.5 pr-4">
                <p className="font-medium text-destructive">{tr("profile:deleteUser")}</p>
                <p className="text-muted-foreground">{tr("profile:completeAndPermanentDeletionOfTheAccountOrders")}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={onDeleteClick}
              >{tr("profile:deleteUser")}</Button>
            </div>
          )}
        </div>
      </div>

      {canSetPassword && userId && (
        <SetPasswordDialog userId={userId} open={setPasswordOpen} onOpenChange={setSetPasswordOpen} />
      )}

      {topUpKind && userId && (
        <BalanceAdjustDialog
          userId={userId}
          kind={topUpKind}
          open={!!topUpKind}
          onOpenChange={(v) => !v && setTopUpKind(null)}
        />
      )}

      <MediaUploadConfigModal
        open={avatarConfigOpen}
        file={pendingAvatarFile}
        initialTag="avatar"
        onConfirm={handleConfirmAvatarConfig}
        onCancel={() => {
          setAvatarConfigOpen(false)
          setPendingAvatarFile(null)
        }}
      />
    </div>
  )
}
