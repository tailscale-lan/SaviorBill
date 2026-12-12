import { useEffect, useRef } from "react"
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query"

import { api } from "@/api/api.ts"
import { translate } from "@/i18n"

export interface AsyncOperationJob {
  id: number
  account_id: number
  actor_id: number | null
  kind: string
  target_type: string
  target_id: number | null
  status: string
  result?: Record<string, unknown> | null
  error_code?: string | null
  error_message?: string | null
  request_payload?: Record<string, unknown> | null
  idempotency_key?: string | null
  created_at: string
  started_at?: string | null
  finished_at?: string | null
  updated_at?: string
}

export interface Page<T> {
  items: T[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}

export const OPERATION_ACTIVE_STATUSES = new Set(["pending", "processing"])

export function isOperationActive(status?: string | null): boolean {
  return Boolean(status && OPERATION_ACTIVE_STATUSES.has(status))
}

export const OPERATION_STATUS_VARIANT: Record<
  string,
  "default" | "outline" | "destructive" | "secondary"
> = {
  pending: "secondary",
  processing: "secondary",
  succeeded: "default",
  failed: "destructive",
  cancelled: "outline",
  review: "destructive",
}

const OPERATION_STATUS_KEYS: Record<string, string> = {
  pending: "operations:jobStatusPending",
  processing: "operations:jobStatusProcessing",
  succeeded: "operations:jobStatusSucceeded",
  failed: "operations:jobStatusFailed",
  cancelled: "operations:jobStatusCancelled",
  review: "operations:jobStatusReview",
}

/** 操作状态的显示文字；未知状态原样显示。 */
export function operationStatusLabel(status: string): string {
  const key = OPERATION_STATUS_KEYS[status]
  return key ? translate(key) : status
}

const OPERATION_KIND_KEYS: Record<string, string> = {
  "payment.create": "operations:kindPaymentCreate",
  "payment.recheck": "operations:handledRecheck",
  "payment.refund": "operations:handledRefund",
  "payment.refund_to_balance": "operations:handledRefundToBalance",
  "payment.fulfill": "operations:kindPaymentFulfill",
  "service.create": "operations:kindServiceCreate",
  "service.action": "operations:kindServiceAction",
  "service.renew": "catalog:serviceRenewal",
  "service.upgrade": "operations:targetUpgrade",
  "service.auto_renew": "operations:kindServiceAutoRenew",
  "service.retry": "settings:deliveryRetry",
  "service.apply_config": "operations:kindServiceApplyConfig",
  "promo.redeem_service": "operations:kindPromoRedeemService",
}

/** 操作类型（kind）的显示文字；未知类型原样显示。 */
export function operationKindLabel(kind: string): string {
  const key = OPERATION_KIND_KEYS[kind]
  return key ? translate(key) : kind
}

/**
 * Polls one async operation until terminal and invalidates dependent queries.
 * SSE/polling is a hint: the GET endpoint remains the source of truth.
 */
export function useAsyncOperation(
  operationId: number | null,
  invalidateKeys: QueryKey[] = [],
) {
  const qc = useQueryClient()
  const query = useQuery<AsyncOperationJob>({
    queryKey: ["admin-operation-job", operationId],
    queryFn: async () =>
      (await api.get<AsyncOperationJob>(`/v1/admin/operations/jobs/${operationId}`))
        .data,
    enabled: operationId != null,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return isOperationActive(status) ? 1000 : false
    },
  })

  const data = query.data
  const lastInvalidated = useRef<string | null>(null)
  useEffect(() => {
    if (!data || isOperationActive(data.status)) return
    const marker = `${data.id}:${data.status}`
    if (lastInvalidated.current === marker) return
    lastInvalidated.current = marker
    for (const key of invalidateKeys) {
      void qc.invalidateQueries({ queryKey: key })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.id, data?.status, qc])

  return query
}
