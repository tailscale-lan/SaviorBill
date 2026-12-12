import { translate } from "@/i18n"
import { useTranslation } from "react-i18next"
import { useMemo } from "react"
import { Navigate, Route, Routes } from "react-router-dom"
import {
  Activity,
  AlertTriangle,
  Bug,
  Clock,
  Database,
  FileClock,
  ListTodo,
  Server,
  ShieldAlert,
} from "lucide-react"

import { useAuth } from "@/hooks/use-auth"
import { SectionTabs } from "@/components/layout/SectionTabs"
import { AuditPage } from "@/pages/audit/AuditPage"
import { SystemOverview } from "./SystemOverview"
import { SystemInstances } from "./SystemInstances"
import { SystemTasks } from "./SystemTasks"
import { SystemTasksArchive } from "./SystemTasksArchive"
import { SystemDlq } from "./SystemDlq"
import { SystemCache } from "./SystemCache"
import { SystemSecurityEvents } from "./SystemSecurityEvents"
import { SystemErrorLogs } from "./SystemErrorLogs"

interface SystemTabDef {
  path: string
  title: string
  to: string
  icon: React.ReactNode
  element: React.ReactNode
  group?: string
  hint?: string
  anyPerm?: string[]
}

const SYSTEM_TABS: SystemTabDef[] = [
  // Группа 1: Обзор
  {
    path: "overview",
    get title() { return translate("common:overview") },
    to: "/system/overview",
    icon: <Activity className="size-4" />,
    element: <SystemOverview />,
    get group() { return translate("common:overview") },
    anyPerm: ["system.stats.read", "system.stats", "system"],
  },
  {
    path: "instances",
    get title() { return translate("common:instances") },
    to: "/system/instances",
    icon: <Server className="size-4" />,
    element: <SystemInstances />,
    get group() { return translate("common:overview") },
    anyPerm: ["system.stats.read", "system.stats", "system"],
  },
  {
    path: "cache",
    get title() { return translate("system:cache") },
    to: "/system/cache",
    icon: <Database className="size-4" />,
    element: <SystemCache />,
    get group() { return translate("common:overview") },
    anyPerm: ["system.cache.read", "system.cache.manage", "system.cache", "system"],
  },

  // Группа 2: Безопасность
  {
    path: "security-events",
    get title() { return translate("common:security") },
    to: "/system/security-events",
    icon: <ShieldAlert className="size-4" />,
    element: <SystemSecurityEvents />,
    get group() { return translate("common:security") },
    anyPerm: ["system.security.read", "system.security.manage", "system.security", "system"],
  },
  {
    path: "error-logs",
    get title() { return translate("system:errorLog") },
    to: "/system/error-logs",
    icon: <Bug className="size-4" />,
    element: <SystemErrorLogs />,
    get group() { return translate("common:security") },
    anyPerm: ["system.errors.read", "system.errors", "system"],
  },
  {
    path: "audit",
    get title() { return translate("common:audit") },
    to: "/system/audit",
    icon: <FileClock className="size-4" />,
    element: <AuditPage embedded />,
    get group() { return translate("common:security") },
    anyPerm: ["audit.read", "audit"],
  },

  // Группа 3: Задачи
  {
    path: "tasks",
    get title() { return translate("common:tasks") },
    to: "/system/tasks",
    icon: <ListTodo className="size-4" />,
    element: <SystemTasks />,
    get group() { return translate("common:tasks") },
    anyPerm: ["system.tasks.summary.read", "system.tasks.tail.read", "system.tasks", "system"],
  },
  {
    path: "tasks/archive",
    get title() { return translate("common:archive") },
    to: "/system/tasks/archive",
    icon: <Clock className="size-4" />,
    element: <SystemTasksArchive />,
    get group() { return translate("common:tasks") },
    anyPerm: ["system.tasks.summary.read", "system.tasks.tail.read", "system.tasks", "system"],
  },
  {
    path: "dlq",
    title: "DLQ",
    to: "/system/dlq",
    icon: <AlertTriangle className="size-4" />,
    element: <SystemDlq />,
    get group() { return translate("common:tasks") },
    get hint() { return translate("system:deadLetterQueueDeferredTasksThatFailedAfter") },
    anyPerm: ["system.tasks.dlq.read", "system.tasks.dlq.retry", "system.tasks.dlq", "system"],
  },
]

/** /system — мониторинг инстансов/потребления, кэша, безопасности и фоновых очередей задач.
 * Вкладки фильтруются строго по правам пользователя, с автоматическим редиректом на первую доступную. */
export function SystemPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()

  const visibleTabs = useMemo(() => {
    return SYSTEM_TABS.filter((tab) => {
      if (!tab.anyPerm || tab.anyPerm.length === 0) return true
      return tab.anyPerm.some((p) => can(p))
    })
  }, [can])

  // The getters resolve labels in the active language on each render.
  const tabItems = visibleTabs.map(({ title, to, icon, group, hint }) => ({
    title, to, icon, group, hint,
  }))

  if (visibleTabs.length === 0) {
    return (
      <div className="py-12 text-center text-muted-foreground">{tr("system:youDoNotHavePermissionToViewThe")}</div>
    )
  }

  const defaultRedirect = visibleTabs[0]?.path ?? "overview"

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{tr("common:system")}</h1>
        <p className="text-sm text-muted-foreground">{tr("system:instanceManagementValkeyCacheMonitoringSecurityLogAnd")}</p>
      </div>

      <SectionTabs items={tabItems}>
        <Routes>
          <Route path="/" element={<Navigate to={defaultRedirect} replace />} />
          {visibleTabs.map((tab) => (
            <Route key={tab.path} path={tab.path} element={tab.element} />
          ))}
          <Route path="*" element={<Navigate to={defaultRedirect} replace />} />
        </Routes>
      </SectionTabs>
    </div>
  )
}
