import { translate } from "@/i18n"

// Keep technical names and custom actions intact when there is no known label.
export function scriptKind(kind: string): string {
  switch (kind) {
    case "payment": return translate("common:payment")
    case "service": return translate("lua:kindService")
    case "auth": return translate("common:authorization")
    case "trigger": return translate("common:trigger")
    case "email": return translate("common:mail")
    case "generic": return translate("lua:kindGeneric")
    default: return kind
  }
}

export function scriptAction(action: string, kind: string): string {
  switch (action) {
    case "create": return translate("lua:actionCreate")
    case "renew": return translate("lua:actionRenew")
    case "stop": return translate("lua:actionStop")
    case "start": return kind === "auth" ? translate("lua:actionAuthorize") : translate("lua:actionStart")
    case "delete": return translate("common:delete")
    case "freeze": return translate("lua:actionFreeze")
    case "unfreeze": return translate("lua:actionUnfreeze")
    case "upgrade": return translate("lua:actionUpgrade")
    case "reconfigure": return translate("lua:actionReconfigure")
    case "poll": return translate("lua:actionPoll")
    case "callback": return translate("lua:actionCallback")
    case "check": return translate("lua:actionCheck")
    case "refund": return translate("lua:actionRefund")
    case "send": return translate("lua:actionSend")
    case "test": return translate("lua:actionTest")
    default: return action
  }
}

export function scriptName(script: { slug?: string | null; name?: string | null }): string {
  const name = script.name?.trim()
  return script.slug === "epay" && name === "易支付" ? translate("lua:epayName") : name || script.slug || ""
}
