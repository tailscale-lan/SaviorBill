import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useParams } from "react-router-dom"
import { ArrowLeft, Code2, MoreVertical, Plus, Sparkles, Trash2 } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { useIsMobile } from "@/hooks/use-mobile"
import { useBreadcrumbExtra } from "@/hooks/use-breadcrumb"
import { toastError, toastSuccess } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { scriptAction, scriptKind, scriptName } from "@/lib/script-labels"
import { hasScriptManifest } from "@/lib/script-manifest"
import { LuaEditor } from "@/components/lua/LuaEditor"
import { CreateLuaScriptDialog } from "@/components/lua/CreateLuaScriptDialog"
import { Badge } from "@/components/shadsnui/badge"
import { Button } from "@/components/shadsnui/button"
import { Skeleton } from "@/components/shadsnui/skeleton"
import { Input } from "@/components/shadsnui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/shadsnui/dropdown-menu"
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

interface LuaScript {
  id: number
  slug: string
  name: string | null
  kind: string
  filename: string
  sha256: string | null
  artifact_status: "ready" | "missing" | "corrupt" | "unknown"
  actions: string[]
  settings: Record<string, unknown>
  missing_settings: string[]
  is_active: boolean
  current_version: number
  lock_version: number
}

interface LuaScriptDetail extends LuaScript {
  code: string
  version: number
}

/**
 * Список скриптов слева, редактор с версиями справа — на десктопе оба видны
 * всегда. Открытый скрипт имеет собственный URL (`/lua/{id}`) — можно дать
 * ссылку, обновить страницу, вернуться кнопкой "Назад" браузера.
 *
 * На мобильном список и редактор — это ДВА разных экрана: список исчезает,
 * как только открыт скрипт (иначе на маленьком экране не помещается ни то,
 * ни другое), и появляется кнопка "Назад к списку".
 */
export function LuaScriptsPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const isMobile = useIsMobile()
  const { scriptId: scriptIdParam } = useParams<{ scriptId?: string }>()
  const selectedId = scriptIdParam ? Number(scriptIdParam) : null
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<LuaScript | null>(null)

  const canRead = can("lua.read")
  const canEdit = can("lua.edit")
  const canTest = can("lua.test")
  const canCreate = can("lua.create")
  const canDelete = can("lua.delete")

  const { data: scripts, isLoading: scriptsLoading } = useQuery({
    queryKey: ["admin-lua-scripts"],
    queryFn: async () => (await api.get<LuaScript[]>("/v1/admin/lua")).data,
    enabled: canRead,
  })

  const {
    data: detail,
    isLoading: detailLoading,
    error: detailError,
  } = useQuery({
    queryKey: ["admin-lua-script", selectedId],
    queryFn: async () =>
      (await api.get<LuaScriptDetail>(`/v1/admin/lua/${selectedId}`)).data,
    enabled: canRead && selectedId !== null,
  })

  // Хлебная крошка получает имя открытого скрипта — /lua сам по себе значит
  // "Скрипты", а конкретный id иначе никак не подписан в цепочке маршрута.
  useBreadcrumbExtra(
    detail ? scriptName(detail) : selectedId !== null ? `#${selectedId}` : null,
  )

  const remove = useMutation({
    mutationFn: async (id: number) => (await api.delete(`/v1/admin/lua/${id}`)).data,
    onSuccess: (_, deletedId) => {
      toastSuccess(tr("lua:scriptDeleted"))
      void qc.invalidateQueries({ queryKey: ["admin-lua-scripts"] })
      if (selectedId === deletedId) {
        navigate("/lua")
      }
    },
    onError: (e) => toastError(tr("lua:failedToDeleteTheScript"), getErrorDetail(e)),
  })

  const query = search.trim().toLowerCase()
  const filtered = (scripts ?? []).filter((s) =>
    [s.slug, s.name, scriptName(s), s.kind, scriptKind(s.kind)]
      .some((value) => value?.toLowerCase().includes(query)) ||
    s.actions.some((a) => a.toLowerCase().includes(query) || scriptAction(a, s.kind).toLowerCase().includes(query))
  )

  const showList = !isMobile || selectedId === null
  const showEditor = !isMobile || selectedId !== null

  const listPane = (
    <div className="flex w-full min-w-0 flex-col gap-2 md:w-64 lg:w-72 md:shrink-0">
      <div className="flex items-center gap-2">
        <Input
          placeholder={tr("lua:searchScripts")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 text-xs"
        />
        {canCreate && (
          <Button
            size="sm"
            onClick={() => setCreating(true)}
            aria-label={tr("lua:createANewScript")}
          >
            <Plus className="size-4" />
          </Button>
        )}
      </div>

      <div className="flex-1 space-y-1 overflow-auto rounded-md border p-1">
        {scriptsLoading && (
          <div className="space-y-2 p-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        )}
        {!scriptsLoading && filtered.length === 0 && (
          <p className="p-4 text-center text-xs text-muted-foreground">
            {search ? tr("common:nothingFound") : tr("lua:noScriptsYet")}
          </p>
        )}
        {filtered.map((s) => (
          <div
            key={s.id}
            onClick={() => navigate(`/lua/${s.id}`)}
            className={cn(
              "group flex cursor-pointer items-start justify-between rounded p-2 text-xs hover:bg-accent",
              selectedId === s.id && "bg-accent font-medium",
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate font-medium">{scriptName(s)}</span>
                <div className="flex items-center gap-1 shrink-0">
                  {!s.is_active && (
                    <Badge variant="outline" className="text-[10px] px-1 py-0">{tr("common:off2")}</Badge>
                  )}
                  {s.missing_settings.length > 0 && (
                    <Badge variant="secondary" className="text-[10px] px-1 py-0" title={s.missing_settings.join(", ")}>
                      {tr("lua:setupRequired")}
                    </Badge>
                  )}
                  {s.artifact_status === "missing" && (
                    <Badge variant="destructive" className="text-[10px] px-1 py-0">{tr("lua:noFile")}</Badge>
                  )}
                  {s.artifact_status === "corrupt" && (
                    <Badge variant="destructive" className="text-[10px] px-1 py-0">{tr("lua:brokenFile")}</Badge>
                  )}
                </div>
              </div>
              <p className="font-mono text-[10px] text-muted-foreground truncate">{s.slug}</p>
              <div className="mt-1 flex items-center gap-1 overflow-hidden">
                <Badge variant="secondary" className="text-[9px] px-1 py-0 shrink-0">
                  {scriptKind(s.kind)}
                </Badge>
                {s.actions.slice(0, 2).map((a) => (
                  <Badge key={a} title={a} variant="outline" className="text-[9px] px-1 py-0 shrink-0">
                    {scriptAction(a, s.kind)}
                  </Badge>
                ))}
                {s.actions.length > 2 && (
                  <Badge
                    variant="outline"
                    className="text-[9px] px-1 py-0 text-muted-foreground shrink-0 cursor-default"
                    title={s.actions.slice(2).map((a) => scriptAction(a, s.kind)).join(", ")}
                  >
                    +{s.actions.length - 2}
                  </Badge>
                )}
              </div>
            </div>

            {(() => {
              const hasManifest = hasScriptManifest(s.settings)

              return (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 shrink-0 text-muted-foreground"
                        aria-label={tr("lua:moreActionsFor", { arg0: scriptName(s) })}
                        onClick={(e) => e.stopPropagation()}
                      />
                    }
                  >
                    <MoreVertical className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-max min-w-[200px]">
                    {hasManifest && (
                      <DropdownMenuItem
                        className="whitespace-nowrap text-emerald-500 hover:text-emerald-400 focus:text-emerald-400 focus:bg-emerald-500/10 cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (s.kind === "payment") {
                            navigate(`/providers/payment?create_from_script=${s.id}`)
                          } else {
                            navigate(`/services/new?from_script=${s.id}`)
                          }
                        }}
                      >
                        <Sparkles className="size-4 mr-2" />{tr("common:create")} {s.kind === "payment" ? tr("lua:gateway") : tr("lua:service")}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      className="whitespace-nowrap cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation()
                        navigate(`/lua/${s.id}/manifest`)
                      }}
                    >
                      <Code2 className="size-4 mr-2" />{tr("lua:manifest")}</DropdownMenuItem>
                    {canDelete && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="whitespace-nowrap text-red-500 hover:text-red-400 focus:text-red-400 focus:bg-red-500/10 cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeleteTarget(s)
                          }}
                        >
                          <Trash2 className="size-4 mr-2" />{tr("lua:deleteScript")}</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            })()}
          </div>
        ))}
      </div>
    </div>
  )

  const editorPane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col rounded-md border p-3">
      {isMobile && selectedId !== null && (
        <Button
          size="sm"
          variant="ghost"
          className="mb-2"
          onClick={() => navigate("/lua")}
        >
          <ArrowLeft className="size-4" /> {tr("lua:toTheScriptList")}</Button>
      )}
      {selectedId === null && (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{tr("lua:selectAScriptOnTheLeft")}</div>
      )}
      {selectedId !== null && detailLoading && (
        <div className="h-full space-y-2">
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-full w-full" />
        </div>
      )}
      {selectedId !== null && detailError && (
        <div className="flex h-full items-center justify-center text-sm text-destructive">{tr("lua:failedToReadTheScriptFile")} {getErrorDetail(detailError)}
        </div>
      )}
      {selectedId !== null && detail && (
        <LuaEditor
          key={detail.id}
          scriptId={detail.id}
          scriptKind={detail.kind}
          scriptName={scriptName(detail)}
          initialCode={detail.code}
          initialSettings={detail.settings}
          missingSettings={detail.missing_settings}
          currentVersion={detail.current_version}
          lockVersion={detail.lock_version}
          canEdit={canEdit}
          canTest={canTest}
        />
      )}
    </div>
  )

  return (
    <div className="flex h-[calc(100vh-8rem)] min-h-0 flex-col gap-4">
      <div className="flex min-h-0 flex-1 gap-4">
        {showList && listPane}
        {showEditor && editorPane}
      </div>

      <CreateLuaScriptDialog open={creating} onOpenChange={setCreating} />

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("lua:deleteTheScript")}</AlertDialogTitle>
            <AlertDialogDescription>{tr("lua:script")}{deleteTarget && scriptName(deleteTarget)}{tr("lua:andAllItsVersionsWillBeDeletedPermanently")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteTarget) remove.mutate(deleteTarget.id)
                setDeleteTarget(null)
              }}
            >{tr("common:delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  )
}
