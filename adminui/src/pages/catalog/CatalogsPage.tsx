import { TranslationsEditor, type Translations } from "./TranslationsEditor"
import { useTranslation } from "react-i18next"
import { useMemo, useState, useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FolderTree, MoreHorizontal, Plus, Trash2 } from "lucide-react"

import { api } from "@/api/api.ts"
import { getErrorDetail } from "@/lib/api-error.ts"
import { useAuth } from "@/hooks/use-auth"
import { DataTable, type DataTableColumn } from "@/components/data-table/DataTable"
import { Button } from "@/components/shadsnui/button"
import { Input } from "@/components/shadsnui/input"
import { Label } from "@/components/shadsnui/label"
import { Switch } from "@/components/shadsnui/switch"
import { Badge } from "@/components/shadsnui/badge"
import { CatalogTreeSelect } from "@/components/common/CatalogTreeSelect"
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
import { TabbedDialog, type TabDefinition } from "@/components/common/TabbedDialog"
import { toastError, toastSuccess } from "@/lib/toast"

interface Catalog {
  translations?: Translations
  id: number
  name: string
  slug: string
  parent_id: number | null
  description: string | null
  icon: string | null
  sort: number
  is_active: boolean
}

function CatalogFormDialog({
  open,
  onOpenChange,
  catalog,
  catalogs,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  catalog: Catalog | null
  catalogs: Catalog[]
}) {
  const { t: tr } = useTranslation()
  const isEdit = !!catalog
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [parentId, setParentId] = useState<string>("")
  const [translations, setTranslations] = useState<Translations>({})
  const [description, setDescription] = useState("")
  const [sort, setSort] = useState("0")
  const [isActive, setIsActive] = useState(true)
  const qc = useQueryClient()

  useEffect(() => {
    if (open) {
      setTranslations(catalog?.translations ?? {})
      setName(catalog?.name ?? "")
      setSlug(catalog?.slug ?? "")
      setParentId(catalog?.parent_id ? String(catalog.parent_id) : "")
      setDescription(catalog?.description ?? "")
      setSort(String(catalog?.sort ?? 0))
      setIsActive(catalog?.is_active ?? true)
    }
  }, [open, catalog])

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name,
        slug,
        parent_id: parentId ? Number(parentId) : null,
        description: description || null,
        translations,
        sort: Number(sort) || 0,
        is_active: isActive,
      }
      if (isEdit) return api.patch(`/v1/admin/catalogs/${catalog!.id}`, body)
      return api.post("/v1/admin/catalogs", body)
    },
    onSuccess: () => {
      toastSuccess(isEdit ? tr("common:catalogUpdated") : tr("common:catalogCreated"))
      onOpenChange(false)
      void qc.invalidateQueries({ queryKey: ["admin-catalogs"] })
    },
    onError: (e: unknown) =>
      toastError(isEdit ? tr("common:failedToUpdateTheCatalog") : tr("common:failedToCreateTheCatalog"), getErrorDetail(e)),
  })

  const tabs: TabDefinition[] = [
    {
      id: "general",
      label: tr("common:general"),
      icon: FolderTree,
      content: (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">{tr("catalog:categoryName")}</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr("catalog:vpnServers")}
              className="text-xs"
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("catalog:categorySlugURLSlug")}</Label>
            <Input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder={tr("catalog:vpnServers2")}
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("catalog:parentCatalog")}</Label>
            <CatalogTreeSelect
              catalogs={catalogs}
              value={parentId ? Number(parentId) : null}
              onChange={(id) => setParentId(id !== null ? String(id) : "")}
              excludeId={catalog?.id}
              allowRoot={true}
              rootLabel={tr("catalog:rootLevel")}
              placeholder={tr("catalog:rootTopLevel")}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("common:descriptionOptional")}</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={tr("catalog:shortCategoryDescription")}
              className="text-xs"
            />
          </div>

          <TranslationsEditor value={translations} onChange={setTranslations} />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{tr("catalog:sortOrder")}</Label>
              <Input
                type="number"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{tr("catalog:visibility")}</Label>
              <div className="flex h-9 items-center justify-between rounded-md border border-input bg-background px-3 py-1">
                <span className="text-xs text-muted-foreground">{isActive ? tr("common:active2") : tr("catalog:hidden")}</span>
                <Switch checked={isActive} onCheckedChange={setIsActive} />
              </div>
            </div>
          </div>
        </div>
      ),
    },
  ]

  return (
    <TabbedDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? tr("catalog:catalog", { arg0: catalog?.name }) : tr("catalog:newCatalog")}
      description={tr("catalog:manageTheStructureOfCatalogsAndProductCategories")}
      tabs={tabs}
      primaryAction={{
        label: isEdit ? tr("common:saveChanges") : tr("common:createCatalog"),
        onClick: () => save.mutate(),
        disabled: name.trim().length < 1 || slug.trim().length < 2 || save.isPending,
        loading: save.isPending,
      }}
      secondaryAction={{
        label: tr("common:cancel"),
        onClick: () => onOpenChange(false),
      }}
    />
  )
}

function DeleteCatalogDialog({
  catalog,
  open,
  onOpenChange,
}: {
  catalog: Catalog
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const del = useMutation({
    mutationFn: async () => api.delete(`/v1/admin/catalogs/${catalog.id}`),
    onSuccess: () => {
      toastSuccess(tr("common:catalogDeleted", { arg0: catalog.name }))
      onOpenChange(false)
      void qc.invalidateQueries({ queryKey: ["admin-catalogs"] })
    },
    onError: (e: unknown) => toastError(tr("common:failedToDeleteTheCatalog"), getErrorDetail(e)),
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{tr("common:deleteCatalog")}{catalog.name}»?</AlertDialogTitle>
          <AlertDialogDescription>{tr("catalog:servicesInsideTheCatalogWillNotBeDeleted")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={del.isPending}
            onClick={() => del.mutate()}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >{tr("common:delete")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function CatalogsPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Catalog | null>(null)
  const [deleting, setDeleting] = useState<Catalog | null>(null)
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<string | null>(null)

  const canCreate = can("catalogs.create")
  const canEdit = can("catalogs.edit")
  const canDelete = can("catalogs.delete")

  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin-catalogs"],
    queryFn: async () => (await api.get<Catalog[]>("/v1/admin/catalogs")).data,
  })

  const byId = (id: number | null) => data?.find((c) => c.id === id)

  const toggleSort = (field: string) => {
    setSort((prev) => {
      if (prev === field) return `-${field}`
      if (prev === `-${field}`) return null
      return field
    })
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = data ?? []
    if (q) {
      list = list.filter(
        (c) => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q),
      )
    }
    const field = sort?.replace(/^-/, "") ?? "sort"
    const dir = sort?.startsWith("-") ? -1 : 1
    const sorted = [...list].sort((a, b) => {
      const cmp =
        field === "name"
          ? a.name.localeCompare(b.name)
          : field === "slug"
            ? a.slug.localeCompare(b.slug)
            : a.sort - b.sort
      return cmp !== 0 ? cmp * dir : a.id - b.id
    })
    return sorted
  }, [data, search, sort])

  const columns: DataTableColumn<Catalog>[] = [
    {
      key: "name",
      header: tr("common:name"),
      render: (c) => (
        <div className="flex items-center gap-2">
          <span className="font-medium">{c.name}</span>
          {!c.is_active && <Badge variant="destructive">{tr("catalog:inactive")}</Badge>}
        </div>
      ),
    },
    { key: "slug", header: tr("common:slug"), render: (c) => <span className="font-mono text-xs">{c.slug}</span> },
    {
      header: tr("catalog:parent"),
      render: (c) => (c.parent_id ? byId(c.parent_id)?.name ?? `#${c.parent_id}` : tr("catalog:root")),
    },
    { header: tr("catalog:description"), render: (c) => c.description ?? "—" },
    { key: "sort", header: tr("catalog:sorting"), render: (c) => c.sort },
    {
      header: "",
      className: "w-10",
      render: (c) =>
        (canEdit || canDelete) && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={(e) => e.stopPropagation()}>
                  <MoreHorizontal className="size-4" />
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              {canEdit && <DropdownMenuItem onClick={() => setEditing(c)}>{tr("common:edit")}</DropdownMenuItem>}
              {canDelete && (
                <DropdownMenuItem
                  onClick={() => setDeleting(c)}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 className="size-4 mr-1.5" /> {tr("common:delete")}</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <div>
          <h1 className="text-xl font-semibold">{tr("catalog:serviceCatalogs")}</h1>
          <p className="text-sm text-muted-foreground">{tr("catalog:hierarchicalServiceCatalogCategories")}</p>
        </div>
        {canCreate && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> {tr("common:create")}</Button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        total={filtered.length}
        isLoading={isLoading}
        isError={isError}
        getRowId={(c) => c.id}
        onRowClick={canEdit ? (c) => setEditing(c) : undefined}
        sort={sort}
        onToggleSort={toggleSort}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={tr("catalog:searchByNameSlug")}
        emptyMessage={tr("catalog:noCatalogsFound")}
        emptyHint={search ? tr("common:tryChangingTheQuery") : tr("catalog:createTheFirstCatalogToGroupServices")}
        limit={filtered.length || 1}
        offset={0}
        hasMore={false}
        onLimitChange={() => {}}
        onOffsetChange={() => {}}
      />

      <CatalogFormDialog open={creating} onOpenChange={setCreating} catalog={null} catalogs={data ?? []} />
      {editing && (
        <CatalogFormDialog
          open={!!editing}
          onOpenChange={(v) => !v && setEditing(null)}
          catalog={editing}
          catalogs={data ?? []}
        />
      )}
      {deleting && (
        <DeleteCatalogDialog catalog={deleting} open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)} />
      )}
    </div>
  )
}
