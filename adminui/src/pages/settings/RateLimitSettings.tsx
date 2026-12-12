import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/api/api.ts"
import { toastError, toastSuccess } from "@/lib/toast"
import { useAuth } from "@/hooks/use-auth"
import { Button } from "@/components/shadsnui/button"
import { Badge } from "@/components/shadsnui/badge"
import { Input } from "@/components/shadsnui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadsnui/table"

interface RateLimitRule {
  kind: string
  max_hits: number
  window: number
  overridden: boolean
}

const KIND_LABEL: Record<string, string> = {
  get default() { return translate("settings:default") },
  get auth() { return translate("settings:authentication") },
  get mail() { return translate("common:mail") },
  get sensitive() { return translate("settings:sensitiveOperations") },
}

export function RateLimitSettings() {
  const { t: tr } = useTranslation()
  const qc = useQueryClient()
  const { can } = useAuth()
  const canEdit = can("settings.raw.edit") || can("settings.edit")
  const [drafts, setDrafts] = useState<Record<string, { max_hits: string; window: string }>>({})

  const { data, isLoading } = useQuery({
    queryKey: ["admin-ratelimits"],
    queryFn: async () => (await api.get<RateLimitRule[]>("/v1/admin/settings/ratelimits")).data,
  })

  const save = useMutation({
    mutationFn: async (kind: string) => {
      const d = drafts[kind]
      const rule = data?.find((r) => r.kind === kind)
      await api.put(`/v1/admin/settings/ratelimits/${kind}`, {
        max_hits: Number(d?.max_hits ?? rule?.max_hits),
        window: Number(d?.window ?? rule?.window),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-ratelimits"] })
      toastSuccess(tr("settings:limitUpdated"))
    },
    onError: () => toastError(tr("settings:failedToUpdateTheLimit")),
  })

  const reset = useMutation({
    mutationFn: async (kind: string) => {
      await api.delete(`/v1/admin/settings/ratelimits/${kind}`)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-ratelimits"] })
      toastSuccess(tr("settings:resetToTheEnvironmentValue"))
    },
    onError: () => toastError(tr("settings:failedToResetTheLimit")),
  })

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{tr("settings:rateLimiting")}</h2>
        <p className="text-sm text-muted-foreground">{tr("settings:overridesAreStoredInTheSettingsTableAnd")}</p>
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("common:category")}</TableHead>
              <TableHead>{tr("settings:requests")}</TableHead>
              <TableHead>{tr("settings:windowS")}</TableHead>
              <TableHead>{tr("settings:source3")}</TableHead>
              <TableHead className="w-48" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">{tr("common:loading2")}</TableCell>
              </TableRow>
            )}
            {data?.map((r) => {
              const draft = drafts[r.kind] ?? { max_hits: String(r.max_hits), window: String(r.window) }
              return (
                <TableRow key={r.kind}>
                  <TableCell className="font-medium">{KIND_LABEL[r.kind] ?? r.kind}</TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={1}
                      className="w-24"
                      disabled={!canEdit}
                      value={draft.max_hits}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [r.kind]: { ...draft, max_hits: e.target.value },
                        }))
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={1}
                      className="w-24"
                      disabled={!canEdit}
                      value={draft.window}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [r.kind]: { ...draft, window: e.target.value },
                        }))
                      }
                    />
                  </TableCell>
                  <TableCell>
                    {r.overridden ? (
                      <Badge variant="outline">{tr("settings:overridden")}</Badge>
                    ) : (
                      <Badge variant="secondary">{tr("settings:env")}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="flex gap-2">
                    {canEdit && (
                      <Button size="sm" onClick={() => save.mutate(r.kind)} disabled={save.isPending}>{tr("common:save")}</Button>
                    )}
                    {canEdit && r.overridden && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => reset.mutate(r.kind)}
                        disabled={reset.isPending}
                      >{tr("common:reset")}</Button>
                    )}
                    {!canEdit && (
                      <span className="text-xs text-muted-foreground self-center">{tr("settings:readOnly")}</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
