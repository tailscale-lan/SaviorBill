import { useTranslation } from "react-i18next"
import { useMemo, useState, type ReactNode } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronRight, KeyRound, Minus, ShieldCheck, Trash2 } from "lucide-react"

import { api } from "@/api/api.ts"
import { hasPerm, type PermNode } from "@/api/rbac.ts"
import { toastError, toastSuccess } from "@/lib/toast"
import { Button } from "@/components/shadsnui/button"
import { Badge } from "@/components/shadsnui/badge"
import { Checkbox } from "@/components/shadsnui/checkbox"
import { Input } from "@/components/shadsnui/input"
import { Label } from "@/components/shadsnui/label"
import { Switch } from "@/components/shadsnui/switch"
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadsnui/table"
import { TabbedDialog, type TabDefinition } from "@/components/common/TabbedDialog"

interface Role {
  id: number
  name: string
  key: string | null
  title: string | null
  is_system: boolean
  is_protected: boolean
  admin_login_allowed: boolean
  allow_login: boolean
  perms: PermNode
}

interface RoleImpact {
  assigned_accounts: number
  is_system: boolean
  is_protected: boolean
  can_delete: boolean
}

interface PermTree {
  [key: string]: PermTree | boolean
}

function buildPermsTree(paths: string[]): Record<string, unknown> {
  const tree: Record<string, unknown> = {}
  for (const path of paths) {
    const segs = path.split(".")
    let node = tree
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i]
      if (typeof node[seg] !== "object" || node[seg] === null) node[seg] = {}
      node = node[seg] as Record<string, unknown>
    }
    node[segs[segs.length - 1]] = true
  }
  return tree
}

function treePaths(tree: PermTree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (value === true) return [path]
    if (typeof value === "object" && value !== null) {
      const keys = Object.keys(value)
      return keys.length === 0 ? [path] : treePaths(value as PermTree, path)
    }
    return [path]
  })
}

export function RolesPage() {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Role | null>(null)
  const [editTitle, setEditTitle] = useState("")
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [permFilter, setPermFilter] = useState("")
  const [adminLoginAllowed, setAdminLoginAllowed] = useState(false)
  const [allowLogin, setAllowLogin] = useState(true)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState("")
  const [newTitle, setNewTitle] = useState("")
  const [collapsedPermGroups, setCollapsedPermGroups] = useState<Set<string>>(new Set())
  const [deleteTarget, setDeleteTarget] = useState<Role | null>(null)

  const { data: roles, isLoading } = useQuery({
    queryKey: ["admin-roles"],
    queryFn: async () => (await api.get<Role[]>("/v1/admin/roles")).data,
  })

  const { data: catalog } = useQuery({
    queryKey: ["admin-perms-catalog"],
    queryFn: async () => (await api.get<{ flat: string[]; tree: unknown }>("/v1/admin/perms")).data,
  })

  const { data: deleteImpact, isLoading: isImpactLoading, isError: isImpactError } = useQuery({
    queryKey: ["admin-role-impact", deleteTarget?.id],
    queryFn: async () => (
      await api.get<RoleImpact>(`/v1/admin/roles/${deleteTarget!.id}/impact`)
    ).data,
    enabled: deleteTarget !== null,
  })

  const save = useMutation({
    mutationFn: async () => {
      if (!editing) return
      await api.patch(`/v1/admin/roles/${editing.id}`, {
        title: editTitle.trim() || null,
        perms: buildPermsTree(Array.from(checked)),
        admin_login_allowed: adminLoginAllowed,
        allow_login: allowLogin,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-roles"] })
      toastSuccess(tr("roles:rolePermissionsUpdated"))
      setEditing(null)
    },
    onError: () => toastError(tr("roles:failedToSaveTheRolePermissions")),
  })

  const create = useMutation({
    mutationFn: async () => {
      await api.post("/v1/admin/roles", {
        name: newName.trim(),
        title: newTitle.trim() || null,
        perms: buildPermsTree(Array.from(checked)),
        admin_login_allowed: adminLoginAllowed,
        allow_login: allowLogin,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-roles"] })
      toastSuccess(tr("roles:roleCreated"))
      setCreating(false)
      setNewName("")
      setNewTitle("")
    },
    onError: () => toastError(tr("roles:failedToCreateTheRole")),
  })

  const remove = useMutation({
    mutationFn: async (role: Role) => {
      await api.delete(`/v1/admin/roles/${role.id}`)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-roles"] })
      toastSuccess(tr("roles:roleDeleted"))
    },
    onError: () => toastError(tr("roles:theRoleCannotBeDeletedRemoveItsAssignments")),
  })

  function openEdit(role: Role) {
    const flat = catalog?.flat ?? []
    setChecked(new Set(flat.filter((p) => hasPerm(role.perms, p))))
    setPermFilter("")
    setEditTitle(role.title ?? "")
    setAdminLoginAllowed(role.admin_login_allowed)
    setAllowLogin(role.allow_login)
    setEditing(role)
  }

  const permissionTree = (catalog?.tree ?? {}) as PermTree
  const filteredPerms = useMemo(() => {
    const flat = catalog?.flat ?? []
    if (!permFilter.trim()) return flat
    const q = permFilter.trim().toLowerCase()
    return flat.filter((p) => p.toLowerCase().includes(q))
  }, [catalog, permFilter])

  function togglePermission(path: string, enabled: boolean) {
    const descendants = (catalog?.flat ?? []).filter(
      (permission) => permission === path || permission.startsWith(`${path}.`),
    )
    setChecked((prev) => {
      const next = new Set(prev)
      descendants.forEach((permission) =>
        enabled ? next.add(permission) : next.delete(permission),
      )
      return next
    })
  }

  function togglePermissionGroup(path: string) {
    setCollapsedPermGroups((previous) => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function permissionRows(tree: PermTree, prefix = "", depth = 0): ReactNode[] {
    return Object.entries(tree).flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key
      const descendants = treePaths({ [key]: value }, prefix)
      const selected = descendants.filter((item) => checked.has(item))
      const isLeaf = value === true || (typeof value === "object" && value !== null && Object.keys(value).length === 0)
      const isExpanded = depth === 0 ? !collapsedPermGroups.has(path) : collapsedPermGroups.has(path)
      const isCollapsed = !isExpanded
      const isPartiallySelected = selected.length > 0 && selected.length < descendants.length
      const row = (
        <div key={path} className={`flex min-h-8 items-center gap-1 rounded-md text-sm hover:bg-muted/50 ${!isLeaf ? "bg-muted/20" : ""}`}>
          {!isLeaf ? (
            <button
              type="button"
              className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
              aria-label={isCollapsed ? tr("common:expand", { arg0: key }) : tr("common:collapse", { arg0: key })}
              onClick={() => togglePermissionGroup(path)}
            >
              <ChevronRight className={`size-4 transition-transform ${isCollapsed ? "" : "rotate-90"}`} />
            </button>
          ) : (
            <span className="size-6 shrink-0" />
          )}
          <Checkbox
            checked={selected.length === descendants.length && descendants.length > 0}
            onCheckedChange={(v) => togglePermission(path, !!v)}
            aria-label={tr("common:select", { arg0: path })}
          />
          <span className={isLeaf ? "font-mono text-xs" : "font-semibold"}>{key}</span>
          {!isLeaf && isPartiallySelected && (
            <Minus className="ml-1 size-3.5 text-primary" aria-label={tr("common:partiallySelected")} />
          )}
        </div>
      )
      if (isLeaf || isCollapsed) return [row]
      return [
        row,
        <div
          key={`${path}-children`}
          className="ml-3 border-l border-border/70 pl-2"
        >
          {permissionRows(value as PermTree, path, depth + 1)}
        </div>,
      ]
    })
  }

  const editTabs: TabDefinition[] = editing ? [
    {
      id: "general",
      label: tr("roles:roleProperties"),
      icon: ShieldCheck,
      content: (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">{tr("roles:systemRoleIdentifier")}</Label>
            <div className="flex items-center gap-2">
              <Input value={editing.name} disabled className="font-mono text-xs bg-muted/40" />
              {editing.is_system && <Badge variant="secondary">{tr("roles:system")}</Badge>}
              {editing.is_protected && <Badge variant="outline">{tr("roles:protected")}</Badge>}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("roles:displayNameOfTheRole")}</Label>
            <Input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder={tr("roles:contentManager")}
              className="text-xs"
            />
          </div>

          <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs font-medium">{tr("roles:adminPanelSignIn")}</Label>
                <p className="text-[10px] text-muted-foreground">{tr("roles:withoutThisFlagTheRoleCannotEnterThe")}</p>
              </div>
              <Switch checked={adminLoginAllowed} onCheckedChange={setAdminLoginAllowed} />
            </div>

            <div className="border-t border-border/40 pt-2 flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs font-medium">{tr("roles:gettingAndRefreshingTokensLogin")}</Label>
                <p className="text-[10px] text-muted-foreground">{tr("roles:blocksSignInForAllUsersWithThis")}</p>
              </div>
              <Switch checked={allowLogin} onCheckedChange={setAllowLogin} />
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "permissions",
      label: tr("roles:accessPermissions"),
      icon: KeyRound,
      badge: `${checked.size}`,
      content: (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              value={permFilter}
              onChange={(e) => setPermFilter(e.target.value)}
              placeholder={tr("roles:quickPermissionSearchForExampleServicesEdit")}
              className="h-8 text-xs"
            />
            {permFilter && (
              <Button size="sm" variant="ghost" onClick={() => setPermFilter("")} className="h-8 text-xs">{tr("common:reset")}</Button>
            )}
          </div>

          <div className="max-h-[350px] overflow-y-auto rounded-lg border border-border/60 p-2.5 space-y-1 bg-background/50">
            {permFilter.trim() ? (
              filteredPerms.map((p) => (
                <label key={p} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted/50 cursor-pointer">
                  <Checkbox checked={checked.has(p)} onCheckedChange={(v) => togglePermission(p, !!v)} />
                  <span className="font-mono text-xs">{p}</span>
                </label>
              ))
            ) : (
              permissionRows(permissionTree)
            )}
          </div>
        </div>
      ),
    },
  ] : []

  const createTabs: TabDefinition[] = [
    {
      id: "general",
      label: tr("roles:roleProperties"),
      icon: ShieldCheck,
      content: (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">{tr("roles:systemRoleNameSlug")}</Label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={tr("roles:supportLead")}
              className="font-mono text-xs"
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{tr("roles:displayNameOptional")}</Label>
            <Input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={tr("roles:seniorSupportSpecialist")}
              className="text-xs"
            />
          </div>

          <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs font-medium">{tr("roles:adminPanelSignIn")}</Label>
                <p className="text-[10px] text-muted-foreground">{tr("roles:allowSigningInToTheAdminPanelInterface")}</p>
              </div>
              <Switch checked={adminLoginAllowed} onCheckedChange={setAdminLoginAllowed} />
            </div>

            <div className="border-t border-border/40 pt-2 flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs font-medium">{tr("roles:allowSignIn")}</Label>
                <p className="text-[10px] text-muted-foreground">{tr("roles:allowUsersWithThisRoleToSignIn")}</p>
              </div>
              <Switch checked={allowLogin} onCheckedChange={setAllowLogin} />
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "permissions",
      label: tr("roles:accessPermissions"),
      icon: KeyRound,
      badge: `${checked.size}`,
      content: (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              value={permFilter}
              onChange={(e) => setPermFilter(e.target.value)}
              placeholder={tr("roles:filterPermissions")}
              className="h-8 text-xs"
            />
          </div>

          <div className="max-h-[350px] overflow-y-auto rounded-lg border border-border/60 p-2.5 space-y-1 bg-background/50">
            {permFilter.trim() ? (
              filteredPerms.map((p) => (
                <label key={p} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted/50 cursor-pointer">
                  <Checkbox checked={checked.has(p)} onCheckedChange={(v) => togglePermission(p, !!v)} />
                  <span className="font-mono text-xs">{p}</span>
                </label>
              ))
            ) : (
              permissionRows(permissionTree)
            )}
          </div>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <div>
          <h1 className="text-xl font-semibold">{tr("roles:rolesAndAccessPermissions")}</h1>
          <p className="text-sm text-muted-foreground">{tr("roles:manageAccessPermissionsRBACSystemRolesAndPermissions")}</p>
        </div>
        <div className="flex items-center gap-2">
          {roles && <span className="text-sm text-muted-foreground">{tr("common:total")} {roles.length}</span>}
          <Button onClick={() => {
            setChecked(new Set())
            setAdminLoginAllowed(false)
            setAllowLogin(true)
            setNewName("")
            setNewTitle("")
            setCreating(true)
          }}>{tr("roles:createRole")}</Button>
        </div>
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("common:id")}</TableHead>
              <TableHead>{tr("common:name")}</TableHead>
              <TableHead>{tr("common:type")}</TableHead>
              <TableHead>{tr("roles:adminSignIn")}</TableHead>
              <TableHead>{tr("common:login")}</TableHead>
              <TableHead>{tr("roles:permissions")}</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">{tr("common:loading2")}</TableCell>
              </TableRow>
            )}
            {roles?.map((r) => (
              <TableRow
                key={r.id}
                className={r.name !== "owner" ? "cursor-pointer" : undefined}
                onClick={() => r.name !== "owner" && openEdit(r)}
              >
                <TableCell>{r.id}</TableCell>
                <TableCell>
                  <span className="font-medium">{r.title ?? r.name}</span>
                  <span className="ml-1.5 text-xs text-muted-foreground">{r.name}</span>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {r.name === "owner" ? (
                      <Badge variant="outline">{tr("roles:ownerUntouchable")}</Badge>
                    ) : r.is_system ? (
                      <Badge variant="secondary">{tr("roles:system")}</Badge>
                    ) : (
                      <Badge variant="outline">{tr("roles:custom")}</Badge>
                    )}
                    {(r.name === "media" || r.name === "support") && (
                      <Badge variant="outline" className="text-muted-foreground">{tr("roles:reservedNotUsedYet")}</Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  {r.name === "owner" ? (
                    <Badge variant="secondary">{tr("roles:always")}</Badge>
                  ) : r.admin_login_allowed ? (
                    <Badge variant="secondary">{tr("roles:allowed")}</Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">{tr("roles:denied")}</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {r.name === "owner" ? (
                    <Badge variant="secondary">{tr("roles:always")}</Badge>
                  ) : r.allow_login ? (
                    <Badge variant="secondary">{tr("roles:allowed")}</Badge>
                  ) : (
                    <Badge variant="destructive">{tr("roles:denied")}</Badge>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {catalog ? catalog.flat.filter((p) => hasPerm(r.perms, p)).length : "—"}
                </TableCell>
                <TableCell>
                  {!r.is_system && !r.is_protected && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(event) => {
                        event.stopPropagation()
                        setDeleteTarget(r)
                      }}
                    >
                      <Trash2 className="size-4" />
                      <span className="sr-only">{tr("roles:deleteRole")}</span>
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {editing && (
        <TabbedDialog
          open={!!editing}
          onOpenChange={(v) => !v && setEditing(null)}
          title={tr("roles:role", { arg0: editing.title ?? editing.name })}
          description={tr("roles:editTheRoleSParametersAndPermissionMatrix")}
          tabs={editTabs}
          primaryAction={{
            label: tr("common:saveChanges"),
            onClick: () => save.mutate(),
            loading: save.isPending,
          }}
          secondaryAction={{
            label: tr("common:cancel"),
            onClick: () => setEditing(null),
          }}
        />
      )}

      {creating && (
        <TabbedDialog
          open={creating}
          onOpenChange={setCreating}
          title={tr("roles:newRole")}
          description={tr("roles:createACustomRoleAndSetUpAccess")}
          tabs={createTabs}
          primaryAction={{
            label: tr("roles:createRole"),
            onClick: () => create.mutate(),
            disabled: !newName.trim() || create.isPending,
            loading: create.isPending,
          }}
          secondaryAction={{
            label: tr("common:cancel"),
            onClick: () => setCreating(false),
          }}
        />
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("roles:deleteRole2")}{deleteTarget?.title ?? deleteTarget?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              {isImpactLoading
                ? tr("roles:checkingRoleAssignments")
                : isImpactError
                  ? tr("roles:failedToCheckTheRoleAssignmentsTheServer")
                  : deleteImpact && deleteImpact.assigned_accounts > 0
                    ? tr("roles:theRoleIsAssignedToAccountsDeletionWill", { arg0: deleteImpact.assigned_accounts })
                    : tr("roles:theRoleIsNotAssignedToAnyAccount")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending || (deleteImpact ? !deleteImpact.can_delete : false)}
              onClick={() => deleteTarget && remove.mutate(deleteTarget)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >{tr("common:delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
