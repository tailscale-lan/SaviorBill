import { formatLocal } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useEffect, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FileUp, Plus, Trash2 } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { useDataTableQuery } from "@/hooks/use-data-table"
import { AnimatedLoader } from "@/components/animbits/AnimatedLoader"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { Button } from "@/components/shadsnui/button"
import { Input } from "@/components/shadsnui/input"
import { Label } from "@/components/shadsnui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadsnui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/shadsnui/dialog"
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
import { toastError, toastSuccess } from "@/lib/toast"

interface BannedDomain {
  domain: string
  reason: string | null
  created_at: string
}

interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}

interface ImportItem {
  line: number
  value: string
  domain: string | null
  status: "new" | "existing" | "duplicate" | "invalid"
  reason: string | null
}

interface ImportPreview {
  items: ImportItem[]
  new_count: number
  existing_count: number
  duplicate_count: number
  invalid_count: number
}

type PreviewFilter = "all" | ImportItem["status"]

const PREVIEW_ITEM_LIMIT = 100

/** Заблокированные для регистрации email-домены — попытка зарегистрироваться
 * с почтой на таком домене отклоняется на бэкенде (защита от временной
 * почты/спама). Список маленький — без пагинации, простая таблица. */
export function BannedDomainsSettings() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState("")
  const [bulkUrl, setBulkUrl] = useState("")
  const [sourceMode, setSourceMode] = useState<"text" | "url">("text")
  const [bulkReason, setBulkReason] = useState("")
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>("all")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const canEdit = can("settings.email_domains.edit")
  const qc = useQueryClient()
  const table = useDataTableQuery()
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [singleDeleteDomain, setSingleDeleteDomain] = useState<string | null>(null)

  const bulkDelete = useMutation({
    mutationFn: async (domains: string[]) =>
      (await api.post<{ requested: number; removed: number }>("/v1/admin/settings/email-domains/bulk/delete", { domains })).data,
    onSuccess: (res) => {
      toastSuccess(tr("settings:domainsDeleted", { arg0: res.removed }))
      setSelected(new Set())
      setBulkDeleteOpen(false)
      void qc.invalidateQueries({ queryKey: ["admin-banned-domains"] })
    },
    onError: (e: unknown) => toastError(tr("settings:failedToDeleteTheDomains"), getErrorDetail(e)),
  })

  const { data, isLoading } = useQuery({
    queryKey: ["admin-banned-domains", table.limit, table.offset, table.search, table.sort],
    queryFn: async () => (
      await api.get<Page<BannedDomain>>("/v1/admin/settings/email-domains", {
        params: {
          limit: table.limit,
          offset: table.offset,
          q: table.search || undefined,
          sort: table.sort || undefined,
        },
      })
    ).data,
    placeholderData: (previous) => previous,
  })

  const remove = useMutation({
    mutationFn: async (domain: string) => api.delete(`/v1/admin/settings/email-domains/${encodeURIComponent(domain)}`),
    onSuccess: () => {
      toastSuccess(tr("settings:domainUnblocked"))
      void qc.invalidateQueries({ queryKey: ["admin-banned-domains"] })
    },
    onError: (e: unknown) => toastError(tr("settings:failedToUnblockTheDomain"), getErrorDetail(e)),
  })

  const bulkPreview = useMutation({
    mutationFn: async () => (
      await api.post<ImportPreview>("/v1/admin/settings/email-domains/bulk/preview", {
        raw_text: sourceMode === "text" ? bulkText : "",
        source_url: sourceMode === "url" ? bulkUrl : null,
        reason: bulkReason || null,
      })
    ).data,
    onSuccess: (result) => {
      setPreview(result)
      setPreviewFilter("all")
    },
    onError: (e: unknown) => toastError(tr("settings:failedToCheckTheList"), getErrorDetail(e)),
  })
  const previewMutateRef = useRef(bulkPreview.mutate)
  const previewResetRef = useRef(bulkPreview.reset)

  const bulkImport = useMutation({
    mutationFn: async () => (
      await api.post<ImportPreview>("/v1/admin/settings/email-domains/bulk", {
        raw_text: sourceMode === "text" ? bulkText : "",
        source_url: sourceMode === "url" ? bulkUrl : null,
        reason: bulkReason || null,
      })
    ).data,
    onSuccess: (result) => {
      toastSuccess(tr("settings:domainsAdded", { arg0: result.new_count }))
      void qc.invalidateQueries({ queryKey: ["admin-banned-domains"] })
      closeBulk()
    },
    onError: (e: unknown) => toastError(tr("settings:failedToImportTheList"), getErrorDetail(e)),
  })
  const bulkBusy = bulkPreview.isPending || bulkImport.isPending

  const closeBulk = () => {
    setBulkOpen(false)
    setBulkText("")
    setBulkUrl("")
    setSourceMode("text")
    setBulkReason("")
    setPreview(null)
    setPreviewFilter("all")
    bulkPreview.reset()
    bulkImport.reset()
  }

  useEffect(() => {
    if (!bulkOpen) return
    if (sourceMode !== "text" || !bulkText.trim()) {
      previewResetRef.current()
      return
    }
    const timer = window.setTimeout(() => previewMutateRef.current(), 350)
    return () => window.clearTimeout(timer)
  }, [bulkOpen, bulkText, sourceMode])

  async function loadFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".txt") && !file.name.toLowerCase().endsWith(".csv")) {
      toastError(tr("settings:unsupportedFile"), tr("settings:selectATxtOrCsvFile"))
      return
    }
    try {
      setPreview(null)
      setBulkUrl("")
      setSourceMode("text")
      setBulkText(await file.text())
    } catch (error) {
      toastError(tr("settings:failedToReadTheFile"), getErrorDetail(error))
    }
  }

  const filteredPreviewItems = preview?.items.filter(
    (item) => previewFilter === "all" || item.status === previewFilter,
  ) ?? []

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>{tr("settings:blockedEmailDomains")}</CardTitle>
          <CardDescription>{tr("settings:signUpsWithEmailsOnTheseDomainsAre")}</CardDescription>
        </div>
        {canEdit && (
          <Button size="sm" onClick={() => setBulkOpen(true)}>
            <Plus className="size-4" /> {tr("settings:addDomains")}</Button>
        )}
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-muted-foreground">{tr("common:loading2")}</p>}
        <DataTable
          columns={[
            { key: "domain", header: tr("settings:domain"), render: (d) => <span className="font-mono text-xs">{d.domain}</span> },
            { key: "reason", header: tr("common:reason"), render: (d) => <span className="text-muted-foreground">{d.reason ?? "—"}</span> },
            {
              key: "created_at",
              header: tr("common:added"),
              render: (d) => <span className="text-xs text-muted-foreground">{formatLocal(new Date(d.created_at), "date")}</span>,
            },
            ...(canEdit
              ? [{
                  header: <span className="block text-right">{tr("common:actions")}</span>,
                  render: (d: BannedDomain) => (
                    <div className="text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 text-destructive"
                        onClick={() => setSingleDeleteDomain(d.domain)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  ),
                } satisfies DataTableColumn<BannedDomain>]
              : []),
          ] satisfies DataTableColumn<BannedDomain>[]}
          data={data?.items ?? []}
          total={data?.total ?? 0}
          isLoading={isLoading}
          getRowId={(d) => d.domain}
          selectable={canEdit}
          selected={selected}
          onSelectedChange={setSelected}
          toolbarExtra={
            selected.size > 0 && canEdit ? (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setBulkDeleteOpen(true)}
              >
                <Trash2 className="size-4" /> {tr("settings:deleteSelected")}{selected.size})
              </Button>
            ) : null
          }
          sort={table.sort}
          onToggleSort={table.toggleSort}
          searchValue={table.searchInput}
          onSearchChange={table.setSearchInput}
          searchPlaceholder={tr("settings:searchByDomainOrReason")}
          limit={table.limit}
          offset={table.offset}
          hasMore={data?.has_more ?? false}
          onLimitChange={table.changeLimit}
          onOffsetChange={table.setOffset}
          emptyMessage={tr("settings:noBlockedDomainsFound")}
          emptyHint={table.search ? tr("settings:tryChangingTheSearchQuery") : tr("settings:addedDomainsWillAppearHere")}
        />
      </CardContent>
      <Dialog open={bulkOpen} onOpenChange={(open) => {
        if (bulkBusy) return
        if (open) setBulkOpen(true)
        else closeBulk()
      }}>
        <DialogContent
          className="!fixed !flex h-[85vh] max-h-[85vh] min-h-0 w-full max-w-[calc(100%-2rem)] flex-col overflow-hidden p-6 sm:max-w-[760px]"
          showCloseButton={!bulkBusy}
          aria-busy={bulkBusy}
        >
          {bulkBusy && (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-background/75 backdrop-blur-[2px]">
              <AnimatedLoader />
            </div>
          )}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <DialogHeader>
              <DialogTitle>{tr("settings:addBlockedDomains")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">{tr("settings:addOneDomainOrAListOneDomain")}{" "}
            <code>{tr("settings:domainReason")}</code>.
            </p>
            <div className="flex gap-1 rounded-md bg-muted p-1">
            <Button
              type="button"
              size="sm"
              variant={sourceMode === "text" ? "secondary" : "ghost"}
              className="flex-1"
              disabled={bulkBusy}
              onClick={() => {
                setSourceMode("text")
                setPreview(null)
                setPreviewFilter("all")
              }}
            >{tr("settings:textFile")}</Button>
            <Button
              type="button"
              size="sm"
              variant={sourceMode === "url" ? "secondary" : "ghost"}
              className="flex-1"
              disabled={bulkBusy}
              onClick={() => {
                setSourceMode("url")
                setPreview(null)
                setPreviewFilter("all")
              }}
            >{tr("settings:link")}</Button>
            </div>
            {sourceMode === "text" ? (
            <>
              <div className="space-y-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.csv,text/plain,text/csv"
                  className="hidden"
                  disabled={bulkBusy}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) void loadFile(file)
                    event.target.value = ""
                  }}
                />
                <button
                  type="button"
                  disabled={bulkBusy}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground transition-colors hover:border-primary hover:bg-muted/40 hover:text-foreground"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault()
                    const file = event.dataTransfer.files[0]
                    if (file) void loadFile(file)
                  }}
                >
                  <FileUp className="size-4" />{tr("settings:uploadACsvTxtOrDragAFile")}</button>
              </div>
              <textarea
                value={bulkText}
                disabled={bulkBusy}
                onChange={(event) => {
                  setPreview(null)
                  setBulkText(event.target.value)
                }}
                placeholder={tr("settings:tempmailComExampleOrgTemporaryMail")}
                className="min-h-40 max-h-[300px] w-full resize-y overflow-y-auto rounded-md border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </>
            ) : (
              <div className="space-y-2">
              <Label>{tr("settings:githubDocumentLink")}</Label>
                <Input
                  className="min-w-0"
                value={bulkUrl}
                disabled={bulkBusy}
                onChange={(event) => {
                  setPreview(null)
                  setBulkUrl(event.target.value)
                }}
                placeholder={tr("settings:httpsRawGithubusercontentComDomainsTxt")}
                type="url"
              />
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={!bulkUrl.trim() || bulkBusy}
                onClick={() => bulkPreview.mutate()}
              >{tr("settings:uploadAndCheckTheLink")}</Button>
              <p className="text-xs text-muted-foreground">{tr("settings:onlyRawGithubusercontentComIsAllowedTheRequest")}</p>
              </div>
            )}
            <div className="space-y-1">
            <Label>{tr("settings:commonReasonOptional")}</Label>
            <Input disabled={bulkBusy} value={bulkReason} onChange={(event) => setBulkReason(event.target.value)} placeholder={tr("settings:temporaryMail")} />
            </div>
            <div className="min-h-5 text-sm">
            {bulkPreview.isPending && <span className="text-muted-foreground">{tr("settings:checkingTheList")}</span>}
            {!bulkPreview.isPending && preview && (
              <span className="text-muted-foreground">{tr("settings:readyToImport")} <strong className="text-emerald-500">{preview.new_count}</strong>
                {" · "}{tr("settings:duplicates")} {preview.duplicate_count + preview.existing_count}
                {" · "}{tr("settings:errors")} <strong className={preview.invalid_count ? "text-destructive" : "text-emerald-500"}>{preview.invalid_count}</strong>
              </span>
            )}
            </div>
            {preview && preview.invalid_count > 0 && (
              <p className="text-xs text-amber-500">{tr("settings:invalidLinesWillBeSkippedAndNotAdded")}</p>
            )}
            {preview && (
            <div className="min-h-0 w-full space-y-2 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap gap-3">
                {([
                  ["new", tr("settings:new"), preview.new_count, "text-emerald-500"],
                  ["existing", tr("settings:alreadyExists"), preview.existing_count, "text-muted-foreground"],
                  ["duplicate", tr("settings:duplicates2"), preview.duplicate_count, "text-amber-500"],
                  ["invalid", tr("settings:errors2"), preview.invalid_count, "text-destructive"],
                ] as const).map(([filter, label, count, color]) => (
                  <button
                    key={filter}
                    type="button"
                    className={`rounded px-1 transition-colors hover:bg-muted ${color} ${previewFilter === filter ? "bg-muted ring-1 ring-ring" : ""}`}
                    aria-pressed={previewFilter === filter}
                    onClick={() => setPreviewFilter(previewFilter === filter ? "all" : filter)}
                  >
                    {label}: {count}
                  </button>
                ))}
              </div>
              <div className="max-h-[250px] w-full space-y-1 overflow-y-auto border-t pt-2">
                {filteredPreviewItems
                  .slice(0, PREVIEW_ITEM_LIMIT)
                  .map((item) => (
                  <div key={`${item.line}-${item.value}`} className="flex gap-2 font-mono text-xs">
                    <span className="w-8 text-muted-foreground">{item.line}</span>
                    <span className="min-w-0 flex-1 truncate">{item.value}</span>
                    <span className={item.status === "new" ? "text-emerald-500" : item.status === "invalid" ? "text-destructive" : "text-muted-foreground"}>
                      {item.status}
                    </span>
                  </div>
                ))}
                {filteredPreviewItems.length > PREVIEW_ITEM_LIMIT && (
                  <div className="border-t pt-2 text-xs text-muted-foreground">{tr("settings:and")} {filteredPreviewItems.length - PREVIEW_ITEM_LIMIT} {tr("settings:items")}</div>
                )}
                {filteredPreviewItems.length === 0 && (
                  <div className="py-4 text-center text-xs text-muted-foreground">{tr("settings:noItemsInThisCategory")}</div>
                )}
              </div>
            </div>
            )}
          </div>
          <DialogFooter className="-mx-6 -mb-6 flex-shrink-0 flex-wrap pt-4">
            <Button disabled={bulkBusy} variant="outline" className="min-w-24" onClick={closeBulk}>{tr("common:cancel")}</Button>
            <Button
              className="min-w-32"
              disabled={!preview || preview.new_count === 0 || bulkBusy}
              onClick={() => bulkImport.mutate()}
            >
              {preview?.invalid_count ? tr("settings:importValid") : tr("common:import")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("settings:deleteTheSelectedDomains")}</AlertDialogTitle>
            <AlertDialogDescription>{tr("settings:domainsToUnblock")} {selected.size}{tr("settings:usersWillBeAbleToSignUpWith")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDelete.isPending}>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={bulkDelete.isPending}
              onClick={() => bulkDelete.mutate(Array.from(selected) as string[])}
            >
              {bulkDelete.isPending ? tr("common:deleting") : tr("common:delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!singleDeleteDomain} onOpenChange={(v) => !v && setSingleDeleteDomain(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("settings:unblockTheDomain")}</AlertDialogTitle>
            <AlertDialogDescription>{tr("settings:domain")} <code className="rounded bg-muted px-1 py-0.5">{singleDeleteDomain}</code> {tr("settings:willBeRemovedFromTheBlockList")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={() => {
                if (singleDeleteDomain) {
                  remove.mutate(singleDeleteDomain)
                  setSingleDeleteDomain(null)
                }
              }}
            >
              {remove.isPending ? tr("common:deleting") : tr("common:unblock")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
