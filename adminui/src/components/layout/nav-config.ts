import { translate } from "@/i18n"
import {
  ClipboardList,
  CreditCard,
  FolderTree,
  Gauge,
  Images,
  KeyRound,
  Mail,
  Package,
  Plug,
  Receipt,
  ShoppingCart,
  Settings,
  Ticket,
  Users,
  MonitorCog,
  ScrollText,
  Zap,
} from "lucide-react"

/**
 * Разделы навигации админки. `perm` — dot-path право (см. `lib/rbac.ts`),
 * `anyPerm` — набор прав, хотя бы одно из которых открывает доступ.
 * Пункт скрывается, если у текущей роли нет ни одного требуемого права.
 */
export interface NavItem {
  title: string
  url: string
  icon: typeof Gauge
  perm?: string
  anyPerm?: string[]
  badge?: number
}

export function isNavItemVisible(can: (p: string) => boolean, item: NavItem): boolean {
  if (item.anyPerm && item.anyPerm.length > 0) {
    return item.anyPerm.some((p) => can(p))
  }
  if (item.perm) {
    return can(item.perm)
  }
  return true
}

export interface NavGroup {
  title: string
  /** Иконка категории — показывается на сайдбаре в свёрнутом (icon-rail) виде. */
  icon: typeof Gauge
  items: NavItem[]
}

export const navGroups: NavGroup[] = [
  {
    get title() { return translate("common:overview") },
    icon: Gauge,
    items: [
      { get title() { return translate("common:dashboard") }, url: "/", icon: Gauge },
    ],
  },
  {
    get title() { return translate("common:users") },
    icon: Users,
    items: [
      {
        get title() { return translate("common:users") },
        url: "/users",
        icon: Users,
        anyPerm: ["users.read", "users", "admin.user.create", "admin.user.edit", "admin.user.delete"],
      },
      { get title() { return translate("common:orders") }, url: "/orders", icon: ShoppingCart, anyPerm: ["orders.read", "orders"] },
      { get title() { return translate("common:payments") }, url: "/purchases", icon: Receipt, anyPerm: ["purchases.read", "purchases"] },
      { get title() { return translate("common:promoCodes") }, url: "/promo", icon: Ticket, anyPerm: ["promo.catalogs.read", "promo.codes.read", "promo"] },
    ],
  },
  {
    get title() { return translate("common:catalog") },
    icon: FolderTree,
    items: [
      { get title() { return translate("common:catalogs") }, url: "/catalog", icon: FolderTree, anyPerm: ["catalogs.read", "catalogs"] },
      { get title() { return translate("common:services") }, url: "/services", icon: Package, anyPerm: ["services.read", "services"] },
      { get title() { return translate("common:keys2") }, url: "/service-keys", icon: KeyRound, anyPerm: ["services.keys.read", "ownersec.servicekeys.read", "services.keys"] },
      { get title() { return translate("common:mediaLibrary") }, url: "/media", icon: Images, anyPerm: ["media.read", "media"] },
    ],
  },
  {
    get title() { return translate("layout:automation") },
    icon: Zap,
    items: [
      { get title() { return translate("common:scripts") }, url: "/lua", icon: ScrollText, anyPerm: ["lua.read", "lua"] },
      { get title() { return translate("common:triggers") }, url: "/triggers", icon: Zap, anyPerm: ["triggers.read", "triggers"] },
      { get title() { return translate("common:emailTemplates") }, url: "/emailtemplate", icon: Mail, anyPerm: ["email.read", "email"] },
      { get title() { return translate("common:operations") }, url: "/operations/jobs", icon: ClipboardList, anyPerm: ["operations.read", "operations"] },
    ],
  },
  {
    get title() { return translate("common:providers") },
    icon: Plug,
    items: [
      { get title() { return translate("common:paymentProviders") }, url: "/providers/payment", icon: CreditCard, anyPerm: ["purchases.providers.read", "purchases.providers"] },
      { title: "OAuth", url: "/providers/oauth", icon: KeyRound, anyPerm: ["oauth.read", "oauth"] },
    ],
  },
]

/**
 * Нижний блок сайдбара (над карточкой пользователя) — системные разделы,
 * не относящиеся к повседневной работе с каталогом/пользователями, вынесены
 * из общих групп навигации, как "Settings/Get Help/Search" в референсе.
 */
export const footerNavItems: NavItem[] = [
  {
    get title() { return translate("common:system") },
    url: "/system",
    icon: MonitorCog,
    anyPerm: [
      "system.stats.read",
      "system.tasks.summary.read",
      "system.tasks.tail.read",
      "system.tasks.dlq.read",
      "audit.read",
      "audit",
      "system",
    ],
  },
  {
    get title() { return translate("common:settings") },
    url: "/settings",
    icon: Settings,
    anyPerm: [
      "settings",
      "apptokens",
      "branding",
      "roles",
      "settings.raw.read",
      "settings.read",
      "settings.edit",
      "settings.raw.edit",
      "settings.ratelimits.read",
      "settings.email_domains.read",
      "apptokens.read",
      "roles.read",
    ],
  },
]
