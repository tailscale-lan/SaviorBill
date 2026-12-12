import { useAccountLocale } from "@/i18n"
import { useTranslation } from "react-i18next"
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { api, AUTH_LOGOUT_EVENT, BACKEND_UNAVAILABLE_EVENT } from "@/api/api.ts"
import { hasPerm, type PermNode } from "@/api/rbac.ts"
import { getErrorCode, getErrorDetail, getErrorStatus } from "@/lib/api-error.ts"

export interface AdminMe {
  locale?: string | null
  id: number
  login: string
  email: string | null
  role: string | null
  perms: PermNode
}

interface AuthContextValue {
  me: AdminMe | undefined
  isLoading: boolean
  isAuthenticated: boolean
  isBackendUnavailable: boolean
  error: unknown
  refetchMe: () => void
  login: (login: string, password: string, totp?: string) => Promise<void>
  logout: () => Promise<void>
  can: (perm: string) => boolean
  canAny: (...perms: string[]) => boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

async function saveLocale(locale: string) {
  await api.patch("/v1/user/me", { locale })
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const [runtimeUnavailable, setRuntimeUnavailable] = useState<{ message?: string } | null>(null)

  // Токены — httpOnly cookies (JS их не видит вовсе, см. api/api.ts), поэтому
  // единственный способ узнать "залогинен ли клиент" — спросить сервер;
  // `enabled: true` всегда, состояние сессии полностью определяется этим
  // запросом (`isAuthenticated = !!me`), а не отдельным локальным флагом.
  const meQuery = useQuery({
    queryKey: ["admin-me"],
    queryFn: async () => {
      // 先问服务端有没有登录 cookie；都没有就是未登录，不再请求 /admin/me 和
      // /auth/refresh 收两个 401。接口不可用（旧版后端）时照原来的方式检查。
      const session = await api
        .get<{ access: boolean; refresh: boolean }>("/v1/auth/session")
        .then((r) => r.data)
        .catch(() => null)
      if (session && !session.access && !session.refresh) return null
      return (await api.get<AdminMe>("/v1/admin/me")).data
    },
    retry: false,
    staleTime: 60_000,
  })

  useAccountLocale(meQuery.data?.id, meQuery.data?.locale, saveLocale)

  useEffect(() => {
    const onUnavailable = (e: Event) => {
      const custom = e as CustomEvent<{ message?: string; response?: { status?: number } }>
      const status = custom.detail?.response?.status
      const msg =
        custom.detail?.message ||
        (status === 503 ? tr("common:serviceTemporarilyUnavailable503ServiceUnavailable") : tr("common:connectionToTheServerLost"))
      setRuntimeUnavailable({ message: msg })
    }
    window.addEventListener(BACKEND_UNAVAILABLE_EVENT, onUnavailable)
    return () => window.removeEventListener(BACKEND_UNAVAILABLE_EVENT, onUnavailable)
  }, [tr])

  const isBackendUnavailable = useMemo(() => {
    if (runtimeUnavailable) return true
    if (!meQuery.isError) return false
    const err = meQuery.error as { response?: { status?: number }; code?: string } | undefined
    const status = err?.response?.status
    if (status && status < 500) return false
    return err?.code === "ERR_NETWORK" || (status !== undefined && status >= 500)
  }, [runtimeUnavailable, meQuery.isError, meQuery.error])

  useEffect(() => {
    // Сработавший refresh-фейл где-то в дереве запросов -> сбросить сессию и перенаправить на логин
    const onLogout = () => {
      qc.setQueryData(["admin-me"], null)
      if (!window.location.pathname.startsWith("/login")) {
        const fromPath = encodeURIComponent(window.location.pathname + window.location.search)
        window.location.href = `/login?from=${fromPath}`
      }
    }
    window.addEventListener(AUTH_LOGOUT_EVENT, onLogout)
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, onLogout)
  }, [qc])

  const value = useMemo<AuthContextValue>(
    () => ({
      me: meQuery.data ?? undefined,
      isLoading: meQuery.isLoading,
      isAuthenticated: Boolean(meQuery.data),
      isBackendUnavailable,
      error: runtimeUnavailable ? new Error(runtimeUnavailable.message) : meQuery.error,
      refetchMe: () => {
        setRuntimeUnavailable(null)
        void meQuery.refetch()
      },
      async login(login: string, password: string, totp?: string) {
        try {
          await api.post("/v1/auth/login", { login, password, totp })
        } catch (err) {
          const detail = getErrorCode(err) ?? getErrorDetail(err)
          if (detail === "AUTH_TOTP_REQUIRED") throw new Error("TOTP_REQUIRED", { cause: err })
          if (detail === "AUTH_TOTP_INVALID") throw new Error("TOTP_INVALID", { cause: err })
          throw new Error("LOGIN_FAILED", { cause: err })
        }
        try {
          // Гейт на вход в админку — на бэкенде (role.admin_login_allowed),
          // запрашиваем актуальный профиль администратора
          const res = await api.get<AdminMe>("/v1/admin/me")
          qc.setQueryData(["admin-me"], res.data)
        } catch (err) {
          await api.post("/v1/auth/logout").catch(() => undefined)
          qc.setQueryData(["admin-me"], null)
          const status = getErrorStatus(err)
          throw new Error(
            status === 403 ? "ACCESS_DENIED" : "LOGIN_FAILED",
            { cause: err },
          )
        }
      },
      async logout() {
        try {
          await api.post("/v1/auth/logout")
        } catch {
          // Игнорируем сетевые сбои при логауте
        }
        qc.clear()
        window.location.href = "/login"
      },
      can(perm: string) {
        return hasPerm(meQuery.data?.perms, perm)
      },
      canAny(...perms: string[]) {
        return perms.some((p) => hasPerm(meQuery.data?.perms, p))
      },
    }),
    [meQuery, isBackendUnavailable, qc, runtimeUnavailable],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used within AuthProvider")
  return ctx
}
