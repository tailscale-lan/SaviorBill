import type { FormFieldSchema } from "@/components/common/forms/KeySecretEditor"

// 预置数据（examples/bundle.json 的脚本设置）里的文字。数据里只存俄语原文，
// 在界面上翻译：如果由后端按语言替换，后台编辑器保存时会把译文写回数据。
// 键不经过翻译，值在构建时替换成当前语言的译文，所以每项写两遍。
// 预置数据只在首次安装时写入，已改过的文字保留旧条目，老实例的表单也能翻译。
const DATA_TEXT: Record<string, string> = {
  "Ключ мерчанта (V1)": "Ключ мерчанта (V1)",
  "Ключ мерчанта из кабинета 易支付, обязателен для V1 (подпись MD5)": "Ключ мерчанта из кабинета 易支付, обязателен для V1 (подпись MD5)",
  "Закрытый ключ мерчанта (V2)": "Закрытый ключ мерчанта (V2)",
  "Обязателен для V2 (подпись RSA), можно вставить только содержимое Base64": "Обязателен для V2 (подпись RSA), можно вставить только содержимое Base64",
  "Открытый ключ платформы (V2)": "Открытый ключ платформы (V2)",
  "Обязателен для V2, выдаётся в кабинете 易支付": "Обязателен для V2, выдаётся в кабинете 易支付",
  "Адрес шлюза": "Адрес шлюза",
  "Корневой адрес шлюза 易支付, только https": "Корневой адрес шлюза 易支付, только https",
  "Версия API": "Версия API",
  "V1 (подпись MD5)": "V1 (подпись MD5)",
  "V2 (подпись RSA)": "V2 (подпись RSA)",
  "ID мерчанта": "ID мерчанта",
  "Способ оплаты": "Способ оплаты",
  "Alipay (支付宝)": "Alipay (支付宝)",
  "WeChat Pay (微信支付)": "WeChat Pay (微信支付)",
  "Способ создания заказа": "Способ создания заказа",
  "Переход на страницу оплаты": "Переход на страницу оплаты",
  "Создание заказа через API": "Создание заказа через API",
  "Адрес уведомлений": "Адрес уведомлений",
  "<адрес сайта>/api/v1/plugin/epay/notify/<slug провайдера>": "<адрес сайта>/api/v1/plugin/epay/notify/<slug провайдера>",
  "Оставьте пустым: адрес будет <адрес сайта>/api/v1/plugin/epay/notify/<slug провайдера>":
    "Оставьте пустым: адрес будет <адрес сайта>/api/v1/plugin/epay/notify/<slug провайдера>",
  "Название товара": "Название товара",
  "Название, которое уходит в шлюз; не указывайте настоящее название товара": "Название, которое уходит в шлюз; не указывайте настоящее название товара",
  "Ссылка на подписку": "Ссылка на подписку",
  "Отсканируйте QR-код в приложении (Hiddify, v2rayNG, Shadowrocket и т. п.) или скопируйте ссылку и добавьте подписку вручную":
    "Отсканируйте QR-код в приложении (Hiddify, v2rayNG, Shadowrocket и т. п.) или скопируйте ссылку и добавьте подписку вручную",
  "Перепроверять заказ после оплаты": "Перепроверять заказ после оплаты",
  "После уведомления запросить заказ у шлюза и сверить сумму и статус": "После уведомления запросить заказ у шлюза и сверить сумму и статус",
}

export function dataText(text: string | undefined): string | undefined {
  return text !== undefined && Object.hasOwn(DATA_TEXT, text) ? DATA_TEXT[text] : text
}

export function translateFields(fields: FormFieldSchema[] | undefined): FormFieldSchema[] | undefined {
  return fields?.map((f) => ({
    ...f,
    label: dataText(f.label),
    description: dataText(f.description),
    placeholder: dataText(f.placeholder),
    options: f.options?.map((o) => ({ ...o, label: dataText(o.label) ?? o.label })),
  }))
}

const NODE_TEXT_KEYS = ["content", "label", "title", "description", "header", "placeholder", "view_trigger_label"]

/** 脚本清单（SDUI 节点树）里的预置文字按界面语言翻译，用于商品页的预览。 */
export function translateManifest<T>(node: T): T {
  if (Array.isArray(node)) return node.map((n) => translateManifest(n)) as T
  if (!node || typeof node !== "object") return node
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    out[k] = typeof v === "string" && NODE_TEXT_KEYS.includes(k) ? dataText(v) : translateManifest(v)
  }
  return out as T
}
