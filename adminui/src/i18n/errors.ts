import { i18n, translate } from "./index"

// 后端给面向用户的错误附带稳定的 code（src/i18n/codes.py），detail 已按请求语言翻译。
// 界面对个别 code 有自己的措辞时用 errors:<code>，否则直接显示 detail。
export function errorMessage(detail: string, code?: string) {
  return code && i18n.exists("errors:" + code) ? translate("errors:" + code) : detail
}
