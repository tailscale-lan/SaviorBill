// Remnawave 插件的后台模块（普通 ES 模块，不需要构建）：
// - mount(container, ctx)：插件页面：异常提示、规则写入、告警和预置规则；
// - orderTab(order, ctx)：订单详情里的“Remnawave”标签页，显示面板用户、用量、规则、设备和连接。
// ctx.api 是后台的 axios 实例，ctx.navigate 跳转后台页面，ctx.formatDateTime 按后台设置的时区和格式显示时间。
// 语言跟随后台界面（宿主会把当前语言写到 <html lang>，语言切换后由宿主重新挂载）。

const TEXT = {
  "zh-CN": {
    problems: "以下组件异常，用户规则可能无法写入", retry: "重试",
    setupTitle: "待配置", setupHint: "还没有填写 Remnawave 面板的连接信息（{0}），填好后插件自动开始工作，预置套餐也可以启用。", setupGo: "去填写",
    routesTitle: "规则写入", applyNow: "立即写入",
    lastWrite: "上次写入", nextWrite: "下次写入", immediate: "保存后立即写入",
    never: "尚未写入", ok: "成功", bad: "失败", failedTitle: "未通过校验的订阅（已跳过，其他用户不受影响）",
    order: "订单号", error: "错误", time: "时间",
    alerts: "最近告警", expand: "展开", collapse: "收起", showAll: "显示全部（{0}）", notified: "已发邮件",
    presets: "预置规则", presetsHint: "用户在“规则”里可以一键添加",
    name: "名称", conditions: "匹配条件", conditionsHint: "每行一个，保存时会校验", sort: "排序", enabled: "启用",
    disabled: "停用", add: "添加", addPreset: "添加预置规则", editPreset: "编辑预置规则",
    save: "保存", del: "删除", edit: "编辑", cancel: "取消", yes: "确定", confirmDel: "确定删除？", none: "暂无",
    outboundTitle: "出口", routingTitle: "路由规则", notInPanel: "面板片段里还没有（等待写入或校验没通过）",
    outboundsTotal: "出口总数", rulesTotal: "路由总数", pendingHint: "{0} 条等待写入", json: "查看 JSON", copy: "复制", copied: "已复制", close: "关闭", appliedAt: "写入时间", ruleCount: "{0} 条规则 · {1} 个条件",
    usageTitle: "用量",
    usage: "已用流量", limit: "流量上限", online: "最近在线", devicesLimit: "设备上限", unlimited: "不限",
    rules: "规则", ruleStatus: { none: "未设置", applied: "已生效", error: "有错误" },
    clearRules: "清除规则", confirmClear: "清除这个订阅的节点和全部规则？",
    devices: "设备", hwid: "HWID", platform: "平台", model: "型号", added: "登记时间", osVersion: "系统版本", delAll: "全部移除",
    confirmDelAll: "移除全部设备的登记？已导入的配置仍然能用，各设备下次更新订阅时会重新登记。",
    connections: "当前连接", loadConn: "查询当前连接", node: "节点", ip: "IP", lastSeen: "最近活动",
    dropAll: "断开全部连接", confirmDrop: "断开这个订阅在所有节点上的连接？", noConn: "没有连接",
    loadFail: "加载失败",
  },
  en: {
    problems: "Some components are failing; user rules may not be written", retry: "Retry",
    setupTitle: "Setup required", setupHint: "The Remnawave panel connection ({0}) is not set yet. Once it is, the plugin starts working and the preset plans can be enabled.", setupGo: "Fill in",
    routesTitle: "Rule writing", applyNow: "Write now",
    lastWrite: "Last write", nextWrite: "Next write", immediate: "Right after saving",
    never: "Not written yet", ok: "Succeeded", bad: "Failed", failedTitle: "Subscriptions that failed validation (skipped, others are not affected)",
    order: "Order", error: "Error", time: "Time",
    alerts: "Recent alerts", expand: "Show", collapse: "Hide", showAll: "Show all ({0})", notified: "Mailed",
    presets: "Preset rules", presetsHint: "Users can add them in “Rules” with one click",
    name: "Name", conditions: "Conditions", conditionsHint: "One per line, validated on save", sort: "Order", enabled: "Enabled",
    disabled: "Disabled", add: "Add", addPreset: "Add preset", editPreset: "Edit preset",
    save: "Save", del: "Delete", edit: "Edit", cancel: "Cancel", yes: "Confirm", confirmDel: "Delete it?", none: "Nothing yet",
    outboundTitle: "Outbound", routingTitle: "Routing rules", notInPanel: "Not in the panel snippet yet (waiting to be written or failed validation)",
    outboundsTotal: "Outbounds", rulesTotal: "Routing rules", pendingHint: "{0} waiting to be written", json: "View JSON", copy: "Copy", copied: "Copied", close: "Close", appliedAt: "Written", ruleCount: "{0} rules · {1} conditions",
    usageTitle: "Usage",
    usage: "Traffic used", limit: "Traffic limit", online: "Last online", devicesLimit: "Device limit", unlimited: "Unlimited",
    rules: "Rules", ruleStatus: { none: "Not set", applied: "Active", error: "Error" },
    clearRules: "Clear rules", confirmClear: "Clear the node and all rules of this subscription?",
    devices: "Devices", hwid: "HWID", platform: "Platform", model: "Model", added: "Registered", osVersion: "OS version", delAll: "Remove all",
    confirmDelAll: "Remove all registrations? Imported configs keep working; each device registers again on its next subscription update.",
    connections: "Current connections", loadConn: "Query connections", node: "Node", ip: "IP", lastSeen: "Last seen",
    dropAll: "Drop all connections", confirmDrop: "Drop this subscription's connections on all nodes?", noConn: "No connections",
    loadFail: "Failed to load",
  },
  ru: {
    problems: "Есть проблемы с компонентами, правила пользователей могут не записываться", retry: "Повторить",
    setupTitle: "Требуется настройка", setupHint: "Подключение к панели Remnawave ({0}) ещё не задано. После настройки плагин начнёт работу, а готовые тарифы можно будет включить.", setupGo: "Заполнить",
    routesTitle: "Запись правил", applyNow: "Записать сейчас", lastWrite: "Последняя запись",
    nextWrite: "Следующая запись", immediate: "Сразу после сохранения", never: "Ещё не записывались", ok: "Успешно",
    bad: "Ошибка", failedTitle: "Подписки, не прошедшие проверку (пропущены, остальных не затрагивают)",
    order: "Заказ", error: "Ошибка", time: "Время",
    alerts: "Последние оповещения", expand: "Показать", collapse: "Скрыть", showAll: "Показать все ({0})",
    notified: "Отправлено", presets: "Готовые правила", presetsHint: "Пользователи добавляют их в «Правилах» одним нажатием",
    name: "Название", conditions: "Условия", conditionsHint: "По одному в строке, проверяются при сохранении",
    sort: "Порядок", enabled: "Включено", disabled: "Выключено", add: "Добавить", addPreset: "Новое готовое правило",
    editPreset: "Изменить готовое правило", save: "Сохранить", del: "Удалить", edit: "Изменить", cancel: "Отмена", yes: "Подтвердить",
    confirmDel: "Удалить?", none: "Пока пусто",
    outboundTitle: "Выход", routingTitle: "Правила маршрутизации", notInPanel: "В сниппете панели пока нет (ждёт записи или не прошло проверку)",
    outboundsTotal: "Выходов", rulesTotal: "Правил маршрутизации", pendingHint: "Ждут записи: {0}", json: "Показать JSON", copy: "Копировать", copied: "Скопировано", close: "Закрыть", appliedAt: "Записано", ruleCount: "Правил: {0} · условий: {1}",
    usageTitle: "Использование",
    usage: "Использовано", limit: "Лимит трафика", online: "Был в сети", devicesLimit: "Лимит устройств", unlimited: "Без ограничений",
    rules: "Правила", ruleStatus: { none: "Не задано", applied: "Действует", error: "Ошибка" },
    clearRules: "Очистить правила", confirmClear: "Удалить узел и все правила этой подписки?",
    devices: "Устройства", hwid: "HWID", platform: "Платформа", model: "Модель", added: "Добавлено", osVersion: "Версия ОС", delAll: "Удалить все",
    confirmDelAll: "Удалить все регистрации? Импортированные конфиги продолжат работать; устройства зарегистрируются снова при следующем обновлении подписки.",
    connections: "Текущие подключения", loadConn: "Запросить подключения", node: "Узел", ip: "IP", lastSeen: "Активность",
    dropAll: "Разорвать все подключения", confirmDrop: "Разорвать подключения этой подписки на всех узлах?", noConn: "Подключений нет",
    loadFail: "Не удалось загрузить",
  },
};

const CSS = `
.sb-rw{display:flex;flex-direction:column;gap:16px;color:var(--foreground);font-size:14px}
.sb-rw h2{margin:0 0 4px;font-size:16px;font-weight:600}
.sb-rw h3{margin:16px 0 8px;font-size:14px;font-weight:600}
.sb-rw .card{background:color-mix(in oklab,var(--card) 60%,transparent);border:1px solid color-mix(in oklab,var(--border) 80%,transparent);border-radius:calc(var(--radius) * 1.4);padding:16px}
.sb-rw .card.sub{margin-top:12px;background:var(--muted)}
.sb-rw .title{display:block;margin-bottom:12px;font-size:12px;font-weight:500;color:var(--muted-foreground)}
.sb-rw table{width:100%;border-collapse:collapse;font-size:12px}
.sb-rw th,.sb-rw td{text-align:left;padding:8px 10px;border-bottom:1px solid color-mix(in oklab,var(--border) 40%,transparent);vertical-align:middle}
.sb-rw tr:last-child td{border-bottom:0}
.sb-rw th{color:var(--muted-foreground);font-weight:500}
.sb-rw .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;white-space:nowrap}
.sb-rw .ok{background:rgba(0,144,128,.16);color:#00c7b0}.sb-rw .bad{background:rgba(239,68,68,.15);color:#f87171}
.sb-rw .wait{background:rgba(234,179,8,.15);color:#facc15}
.sb-rw .muted{color:var(--muted-foreground);font-size:12px}
.sb-rw .pre{white-space:pre-wrap;word-break:break-word}
.sb-rw .mono{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all}
.sb-rw button{background:transparent;color:var(--foreground);border:1px solid var(--border);border-radius:var(--radius);padding:5px 12px;cursor:pointer;font-size:12px}
.sb-rw button:hover{background:var(--muted)}
.sb-rw button.primary{background:#009080;border-color:#009080;color:#fff}
.sb-rw button.danger{border-color:color-mix(in oklab,var(--destructive) 50%,transparent);color:var(--destructive)}
.sb-rw button:disabled{opacity:.5;cursor:default}
.sb-rw label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted-foreground)}
.sb-rw input,.sb-rw textarea{background:var(--background);border:1px solid var(--border);border-radius:var(--radius);color:var(--foreground);padding:8px 10px;font:inherit}
.sb-rw input:focus,.sb-rw textarea:focus{outline:none;border-color:#009080}
.sb-rw .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;align-items:start}
.sb-rw .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sb-rw .between{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.sb-rw .head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.sb-rw .check{flex-direction:row;align-items:center;gap:8px;color:var(--foreground)}
.sb-rw input[type=checkbox]{accent-color:#009080}
.sb-rw .note{font-size:12px}.sb-rw .note:empty{display:none}.sb-rw .note.err{color:var(--destructive)}.sb-rw .note.good{color:#00c7b0}
.sb-rw .kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.sb-rw .kv span{display:block;color:var(--muted-foreground);font-size:12px}
.sb-rw .kv div{font-size:14px;font-weight:500}.sb-rw .kv div.muted{font-size:12px;font-weight:400;margin-top:2px}
.sb-rw .line{margin-top:8px;font-size:12px}
.sb-rw pre.code{margin:6px 0 0;padding:10px 12px;max-height:320px;overflow:auto;background:var(--muted);border-radius:var(--radius);font:12px/1.5 ui-monospace,monospace;white-space:pre}
.sb-rw pre.code.tall{max-height:60vh}
.sb-rw button.icon{padding:2px 7px;font:12px/1.4 ui-monospace,monospace;color:var(--muted-foreground)}
.sb-rw button.icon:hover{color:#00c7b0}
.sb-rw .title-row{margin-bottom:12px}.sb-rw .title-row .title{margin-bottom:0}
.sb-rw ul.conds{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px}
.sb-rw a.link{color:#00c7b0;text-decoration:none;font-family:ui-monospace,monospace}.sb-rw a.link:hover{text-decoration:underline}
.sb-rw .nowrap{white-space:nowrap}.sb-rw .strong{font-weight:500}.sb-rw .err{color:var(--destructive)}
.sb-rw .off{background:var(--muted);color:var(--muted-foreground)}
.sb-rw .chip{display:inline-block;padding:1px 6px;border-radius:calc(var(--radius) * .6);background:var(--muted);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sb-rw .row.end{justify-content:flex-end;flex-wrap:nowrap}
.sb-rw .kv.four{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.sb-rw .setup{border:1px solid var(--border);background:var(--muted);border-radius:calc(var(--radius) * 1.4);padding:12px 16px;font-size:13px}
.sb-rw .warn{border:1px solid color-mix(in oklab,var(--destructive) 45%,transparent);background:color-mix(in oklab,var(--destructive) 10%,transparent);border-radius:calc(var(--radius) * 1.4);padding:12px 16px;font-size:13px}
.sb-rw.overlay{position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:16px}
.sb-rw .dialog{width:100%;max-width:640px;max-height:90vh;overflow:auto;background:var(--background);border:1px solid var(--border);border-radius:calc(var(--radius) * 1.6);padding:20px;box-shadow:0 16px 48px rgba(0,0,0,.5)}
.sb-rw .dialog h2{margin-bottom:16px}
.sb-rw .dialog.narrow{max-width:420px}.sb-rw .dialog.narrow h2{font-size:14px;font-weight:500;line-height:1.5}
.sb-rw .form{display:flex;flex-direction:column;gap:12px}
.sb-rw .grid.two{grid-template-columns:2fr 1fr}
.sb-rw .actions{display:flex;justify-content:flex-end;gap:8px}
.sb-rw table.devs td{white-space:nowrap}.sb-rw table.devs tbody tr{cursor:default}.sb-rw table.devs tbody tr:hover{background:var(--muted)}
.sb-rw table.devs td.cut{width:60%;max-width:0;overflow:hidden;text-overflow:ellipsis}.sb-rw table.devs td.cut.os{width:40%}
.sb-rw table.devs td.act{width:1%;padding:4px 6px;text-align:right}
.sb-rw button.trash{padding:4px 6px;line-height:0}
.sb-rw button.trash:hover{background:color-mix(in oklab,var(--destructive) 12%,transparent)}
.sb-rw button.sm{padding:3px 10px}
.sb-rw.pop{position:fixed;z-index:60;width:300px;max-width:calc(100vw - 16px);background:var(--popover,var(--card));border:1px solid var(--border);border-radius:var(--radius);padding:12px;box-shadow:0 8px 24px rgba(0,0,0,.35);font-size:12px;gap:0}
.sb-rw.pop dl{margin:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 12px}
.sb-rw.pop dt{color:var(--muted-foreground)}.sb-rw.pop dd{margin:0;overflow-wrap:anywhere}
.sb-rw.pop .hwid{display:flex;align-items:flex-start;gap:6px}.sb-rw.pop .hwid button{flex:none;padding:1px 8px}
`;

function texts() {
  const tag = (document.documentElement.lang || "").toLowerCase();
  const lang = tag.split("-")[0];
  const key = Object.keys(TEXT).find((k) => k.toLowerCase() === tag || k.split("-")[0] === lang);
  return TEXT[key || "zh-CN"];
}

const t = texts();
const BASE = "/v1/plugin/remnawave/admin";

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// replaceChildren 会把 null 变成文本 "null"，这里先过滤掉空值。
function fill(el, ...children) {
  el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
}

function errText(err) {
  const d = err && err.response && err.response.data && err.response.data.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map((x) => x.msg).join("; ");
  return t.loadFail;
}

// 宿主旧版本没有传 formatDateTime 时用浏览器格式。
let formatDateTime = (v) => new Date(v).toLocaleString();

function setHost(ctx) {
  if (ctx.formatDateTime) formatDateTime = ctx.formatDateTime;
}

function fmtDate(v) {
  return v ? formatDateTime(v) : "—";
}

function fmtBytes(n) {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`;
}

function table(headers, rows) {
  return h("table", {}, headers && h("thead", {}, h("tr", {}, headers.map((x) => h("th", {}, x)))), h("tbody", {}, rows));
}

function note() {
  const el = h("div", { class: "note" });
  el.ok = (msg) => { el.className = "note good"; el.textContent = msg; };
  el.fail = (err) => { el.className = "note err"; el.textContent = typeof err === "string" ? err : errText(err); };
  return el;
}

async function busy(btn, fn) {
  btn.disabled = true;
  try {
    await fn();
  } finally {
    btn.disabled = false;
  }
}

function attach(container, root) {
  const style = h("style", {}, CSS);
  container.append(style, root);
  return () => {
    style.remove();
    root.remove();
  };
}

// --- 插件页面 -------------------------------------------------------------------

// 弹窗挂到 document.body，不受页面容器 overflow 影响；Esc 或点遮罩关闭。
function dialog(title, body, onClose, size = "") {
  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
    if (onClose) onClose();
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const overlay = h("div", { class: "sb-rw overlay", onmousedown: (e) => { if (e.target === overlay) close(); } },
    h("div", { class: `dialog ${size}`.trim(), role: "dialog", "aria-modal": "true" }, h("h2", {}, title), body));
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  return close;
}

// 代替浏览器自带的 confirm：确认得到 true，取消、Esc 或点遮罩得到 false。
function confirmDialog(text) {
  return new Promise((resolve) => {
    let confirmed = false;
    const cancel = h("button", { onclick: () => close() }, t.cancel);
    const yes = h("button", { class: "danger", onclick: () => { confirmed = true; close(); } }, t.yes);
    const close = dialog(text, h("div", { class: "actions" }, cancel, yes), () => resolve(confirmed), "narrow");
    yes.focus();
  });
}

// JSON 详情弹窗：打开时才调用 load 读取，可以复制。
function jsonDialog(title, load) {
  const body = h("div", { class: "form" }, h("div", { class: "muted" }, "…"));
  const close = dialog(title, body);
  load().then((value) => {
    const text = JSON.stringify(value, null, 2);
    const copy = h("button", {}, t.copy);
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(text);
      copy.textContent = t.copied;
    });
    fill(body, h("pre", { class: "code tall" }, text),
      h("div", { class: "actions" }, copy, h("button", { class: "primary", onclick: close }, t.close)));
  }, (err) => {
    const n = note();
    n.fail(err);
    fill(body, n, h("div", { class: "actions" }, h("button", { onclick: close }, t.close)));
  });
}

function jsonButton(title, load) {
  return h("button", { class: "icon", title: t.json, "aria-label": t.json, onclick: () => jsonDialog(title, load) }, "{ }");
}

export function mount(container, ctx) {
  setHost(ctx);
  const api = ctx.api;
  const openOrder = (id) => ctx.navigate(`/orders?id=${id}`);
  const root = h("div", { class: "sb-rw" });
  const warnBox = h("div");
  const routesCard = h("div", { class: "card" });
  const alertsCard = h("div", { class: "card" });
  const presetCard = h("div", { class: "card" });
  root.append(warnBox, routesCard, alertsCard, presetCard);
  let alertsOpen = false;
  let alertsAll = false;

  // --- 异常提示：面板、节点、geo 数据正常时不显示 -------------------------------

  function renderProblems(data) {
    if (data.setup) return renderSetup(data.setup);
    if (!data.problems.length) return fill(warnBox);
    const retry = h("button", {}, t.retry);
    const msg = note();
    retry.addEventListener("click", () => busy(retry, async () => {
      try {
        render((await api.post(`${BASE}/status/check`)).data);
      } catch (err) {
        msg.fail(err);
      }
    }));
    fill(warnBox, h("div", { class: "warn" },
      h("div", { class: "between" }, h("strong", {}, t.problems), retry),
      data.problems.map((p) => h("div", { class: "line" }, h("b", {}, p.title), ": ", h("span", { class: "pre" }, p.message),
        h("span", { class: "muted" }, ` · ${fmtDate(p.updated_at)}`))),
      msg));
  }

  // 面板还没配置是初始状态，不是故障：灰色提示加去脚本设置的入口。
  function renderSetup(setup) {
    const go = h("button", { class: "primary" }, t.setupGo);
    go.addEventListener("click", () => ctx.navigate(setup.script_id ? `/lua/${setup.script_id}` : "/lua"));
    fill(warnBox, h("div", { class: "setup" },
      h("div", { class: "between" }, h("strong", {}, t.setupTitle), go),
      h("div", { class: "line muted" }, t.setupHint.replace("{0}", setup.missing.join(", ")))));
  }

  // --- 规则写入 -------------------------------------------------------------

  function renderRoutes(r) {
    const msg = note();
    const apply = h("button", { class: "primary" }, t.applyNow);
    apply.addEventListener("click", () => busy(apply, async () => {
      try {
        render((await api.post(`${BASE}/routes/apply`)).data);
      } catch (err) {
        msg.fail(err);
      }
    }));
    const last = r.last_at
      ? h("div", { class: "row" }, fmtDate(r.last_at), h("span", { class: `badge ${r.ok ? "ok" : "bad"}` }, r.ok ? t.ok : t.bad))
      : t.never;
    const failed = r.failed.length
      ? h("div", {}, h("span", { class: "title", style: "margin-top:16px" }, t.failedTitle),
          table([t.order, t.error, t.time], r.failed.map((f) => h("tr", {},
            h("td", {}, h("a", { href: `/orders?id=${f.usvc_id}`, class: "link", onclick: (e) => {
              e.preventDefault();
              openOrder(f.usvc_id);
            } }, `#${f.usvc_id}`)),
            h("td", { class: "pre" }, f.error),
            h("td", { class: "muted nowrap" }, fmtDate(f.updated_at))))))
      : null;
    fill(routesCard,
      h("div", { class: "head" }, h("h2", {}, t.routesTitle), apply),
      h("div", { class: "kv four" },
        h("div", {}, h("span", {}, t.outboundsTotal), h("div", { class: "row" }, r.outbounds ?? "—",
          jsonButton(t.outboundTitle, async () => (await api.get(`${BASE}/snippets`)).data.outbounds))),
        h("div", {}, h("span", {}, t.rulesTotal), h("div", { class: "row" }, r.rules ?? "—",
          jsonButton(t.routingTitle, async () => (await api.get(`${BASE}/snippets`)).data.rules))),
        h("div", {}, h("span", {}, t.lastWrite), h("div", {}, last)),
        h("div", {}, h("span", {}, t.nextWrite),
          h("div", {}, r.immediate ? t.immediate : r.next_at ? fmtDate(r.next_at) : "—"),
          r.pending ? h("div", { class: "muted" }, t.pendingHint.replace("{0}", r.pending)) : null)),
      r.ok === false && r.message ? h("div", { class: "line pre err" }, r.message) : null,
      msg,
      failed);
  }

  // --- 告警：默认收起，展开后先显示最近 10 条 -----------------------------------

  function renderAlerts(alerts) {
    const toggle = h("button", { onclick: () => { alertsOpen = !alertsOpen; renderAlerts(alerts); } },
      alertsOpen ? t.collapse : t.expand);
    const shown = alertsAll ? alerts : alerts.slice(0, 10);
    const body = !alertsOpen ? null : alerts.length
      ? [table(null, shown.map((a) => h("tr", {},
          h("td", { class: "muted nowrap" }, fmtDate(a.created_at)),
          h("td", {}, h("div", {}, a.title), h("div", { class: "pre muted" }, a.message)),
          h("td", { class: "muted nowrap" }, a.notified ? t.notified : "")))),
        !alertsAll && alerts.length > 10
          ? h("button", { class: "line", onclick: () => { alertsAll = true; renderAlerts(alerts); } }, t.showAll.replace("{0}", alerts.length))
          : null]
      : h("div", { class: "muted" }, t.none);
    fill(alertsCard,
      h("div", { class: "between" },
        h("div", { class: "row" }, h("h2", {}, t.alerts), alerts.length ? h("span", { class: "muted" }, alerts.length) : null,
          alerts.length ? h("span", { class: "muted" }, `· ${fmtDate(alerts[0].created_at)}`) : null),
        toggle),
      body ? h("div", { style: "margin-top:12px" }, body) : null);
  }

  function render(data) {
    renderProblems(data);
    renderRoutes(data.routes);
    renderAlerts(data.alerts);
  }

  async function loadStatus() {
    try {
      render((await api.get(`${BASE}/status`)).data);
    } catch (err) {
      const n = note();
      n.fail(err);
      fill(routesCard, h("h2", {}, t.routesTitle), n);
    }
  }

  // --- 预置规则 -------------------------------------------------------------

  function presetDialog(preset) {
    const name = h("input", { value: preset ? preset.name : "", maxlength: 64 });
    const sort = h("input", { type: "number", value: preset ? preset.sort : 0 });
    const enabled = h("input", { type: "checkbox", checked: preset ? preset.enabled : true });
    const conds = h("textarea", { rows: 8, value: preset ? preset.conditions.join("\n") : "", placeholder: "geosite:netflix\ndomain:example.com" });
    const msg = note();
    const save = h("button", { class: "primary" }, t.save);
    const cancel = h("button", {}, t.cancel);
    const close = dialog(preset ? t.editPreset : t.addPreset, h("div", { class: "form" },
      h("div", { class: "grid two" }, h("label", {}, t.name, name), h("label", {}, t.sort, sort)),
      h("label", {}, h("span", {}, t.conditions, h("span", { class: "muted" }, ` · ${t.conditionsHint}`)), conds),
      h("label", { class: "check" }, enabled, t.enabled),
      msg,
      h("div", { class: "actions" }, cancel, save)));
    cancel.addEventListener("click", close);
    save.addEventListener("click", () => busy(save, async () => {
      const body = {
        name: name.value.trim(),
        sort: Number(sort.value) || 0,
        enabled: enabled.checked,
        conditions: conds.value.split("\n").map((s) => s.trim()).filter(Boolean),
      };
      try {
        if (preset) await api.put(`${BASE}/presets/${preset.id}`, body);
        else await api.post(`${BASE}/presets`, body);
        close();
        loadPresets();
      } catch (err) {
        msg.fail(err);
      }
    }));
    name.focus();
  }

  async function loadPresets() {
    const msg = note();
    let items = [];
    try {
      items = (await api.get(`${BASE}/presets`)).data;
    } catch (err) {
      msg.fail(err);
    }
    const add = h("button", { class: "primary", onclick: () => presetDialog(null) }, t.add);
    const rows = items.map((p) => {
      const del = h("button", { class: "danger" }, t.del);
      del.addEventListener("click", () => busy(del, async () => {
        if (!(await confirmDialog(t.confirmDel))) return;
        try {
          await api.delete(`${BASE}/presets/${p.id}`);
          loadPresets();
        } catch (err) {
          msg.fail(err);
        }
      }));
      const chips = p.conditions.slice(0, 3).map((c) => h("span", { class: "chip mono" }, c));
      return h("tr", {},
        h("td", { class: "strong" }, p.name),
        h("td", {}, h("div", { class: "row" }, chips,
          p.conditions.length > 3 ? h("span", { class: "muted" }, `+${p.conditions.length - 3}`) : null)),
        h("td", { class: "muted" }, p.sort),
        h("td", {}, h("span", { class: `badge ${p.enabled ? "ok" : "off"}` }, p.enabled ? t.enabled : t.disabled)),
        h("td", {}, h("div", { class: "row end" }, h("button", { onclick: () => presetDialog(p) }, t.edit), del)));
    });
    fill(presetCard,
      h("div", { class: "head" }, h("div", {}, h("h2", {}, t.presets), h("div", { class: "muted" }, t.presetsHint)), add),
      msg,
      rows.length ? table([t.name, t.conditions, t.sort, t.enabled, ""], rows) : h("div", { class: "muted" }, t.none));
  }

  loadStatus();
  loadPresets();
  const detach = attach(container, root);
  return () => {
    document.querySelectorAll(".sb-rw.overlay").forEach((el) => el.remove());
    detach();
  };
}

// --- 订单详情里的标签页 -------------------------------------------------------

// 面板用户名、订阅链接等已在“交付数据”里，这里只放面板上的实时信息和插件自己的数据。
// 样式与订单详情一致：每块一张卡片，小号灰色标题。
function card(title, ...children) {
  return h("div", { class: "card" }, h("span", { class: "title" }, title), ...children);
}

// 标题右侧带操作按钮的卡片。
function actionCard(title, { action, body }) {
  return h("div", { class: "card" }, h("div", { class: "between title-row" }, h("span", { class: "title" }, title), action), body);
}

function renderSub(box, api, sub) {
  const u = sub.usage;
  const usage = u
    ? h("div", { class: "kv" },
      h("div", {}, h("span", {}, t.usage), fmtBytes(u.used_bytes)),
      h("div", {}, h("span", {}, t.limit), u.limit_bytes ? fmtBytes(u.limit_bytes) : t.unlimited),
      h("div", {}, h("span", {}, t.online), fmtDate(u.online_at)),
      h("div", {}, h("span", {}, t.devicesLimit), u.device_limit || t.unlimited))
    : h("div", { class: "note err" }, sub.usage_error || t.loadFail);
  const part = () => ({ action: h("div"), body: h("div") });
  const rules = { status: h("div"), outbound: part(), routing: part() };
  const devTitle = h("span", { class: "title" }, t.devices);
  const dev = part();
  const connBox = h("div");
  fill(box, card(t.usageTitle, usage), card(t.rules, rules.status), actionCard(t.outboundTitle, rules.outbound),
    actionCard(t.routingTitle, rules.routing), h("div", { class: "card" }, h("div", { class: "between title-row" }, devTitle, dev.action), dev.body), card(t.connections, connBox));
  renderRules(api, sub.id, sub.rules, sub, rules);
  loadDevices(api, sub.id, dev, devTitle, u && u.device_limit);
  renderConnIdle(api, sub.id, connBox);
}

// 规则状态一张卡片；出口和路由规则各一张，显示摘要和写入时间，面板片段里实际写入的 JSON 点 { } 查看。
function renderRules(api, id, r, sub, boxes) {
  const cls = { applied: "ok", error: "bad", pending: "wait" }[r.status] || "";
  const clear = h("button", { class: "danger" }, t.clearRules);
  const msg = note();
  clear.addEventListener("click", () => busy(clear, async () => {
    if (!(await confirmDialog(t.confirmClear))) return;
    try {
      const next = (await api.delete(`${BASE}/subscriptions/${id}/rules`)).data;
      renderRules(api, id, next, { ...sub, written: null, written_error: null }, boxes);
    } catch (err) {
      msg.fail(err);
    }
  }));
  const ob = r.outbound;
  const w = sub.written;
  const applied = () => (r.applied_at ? h("div", { class: "line muted" }, `${t.appliedAt}: ${fmtDate(r.applied_at)}`) : null);
  // 面板片段里还没有条目时不给 JSON 按钮，说明原因。
  const panel = (name, value, empty) => {
    if (sub.written_error) return { action: null, hint: h("div", { class: "line note err" }, sub.written_error) };
    if (!w) return { action: null, hint: null };
    if (empty) return { action: null, hint: h("div", { class: "line muted" }, t.notInPanel) };
    return { action: jsonButton(name, async () => value), hint: null };
  };
  const out = panel(w && `${t.outboundTitle} · ${w.out_snippet}`, w && w.outbound, !(w && w.outbound));
  const route = panel(w && `${t.routingTitle} · ${w.routing_snippet}`, w && w.rules, !(w && w.rules.length));
  fill(boxes.status,
    h("div", { class: "between" },
      h("div", { class: "row" }, h("span", { class: `badge ${cls}` }, t.ruleStatus[r.status] || r.status),
        r.error ? h("span", { class: "note err" }, r.error) : null, msg),
      ob ? clear : null));
  fill(boxes.outbound.action, out.action);
  fill(boxes.outbound.body,
    ob ? h("div", { class: "mono" }, `${ob.kind} ${ob.host}:${ob.port}`) : h("div", { class: "muted" }, t.none),
    ob ? applied() : null, out.hint);
  fill(boxes.routing.action, route.action);
  fill(boxes.routing.body,
    r.conditions.length
      ? [h("div", {}, t.ruleCount.replace("{0}", w ? w.rules.length : "—").replace("{1}", r.conditions.length)),
        h("ul", { class: "conds mono line" }, r.conditions.map((c) => h("li", {}, c)))]
      : h("div", { class: "muted" }, t.none),
    r.conditions.length ? applied() : null, route.hint);
}

const TRASH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>';

// 设备详情浮层：挂到 document.body，悬停行时显示，鼠标可移进浮层点复制；触屏点行切换。
function devicePopover() {
  const el = h("div", { class: "sb-rw pop", role: "tooltip" });
  let row = null;
  let timer = 0;
  const hide = () => {
    clearTimeout(timer);
    row = null;
    el.remove();
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(hide, 150);
  };
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", later);
  const show = (tr, d) => {
    clearTimeout(timer);
    if (row === tr) return;
    row = tr;
    const copy = h("button", {}, t.copy);
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(d.hwid);
      copy.textContent = t.copied;
    });
    const item = (k, v) => [h("dt", {}, k), h("dd", {}, v || "—")];
    fill(el, h("dl", {},
      item(t.model, d.model), item(t.platform, d.platform), item(t.osVersion, d.os_version),
      h("dt", {}, t.hwid), h("dd", { class: "hwid mono" }, h("span", {}, d.hwid), copy),
      item(t.added, d.created_at && formatDateTime(d.created_at, true))));
    document.body.append(el);
    window.addEventListener("scroll", hide, { capture: true, once: true });
    const r = tr.getBoundingClientRect();
    const below = r.bottom + 4 + el.offsetHeight <= window.innerHeight;
    el.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - el.offsetHeight)}px`;
    el.style.left = `${Math.max(8, Math.min(r.left + 12, window.innerWidth - el.offsetWidth - 8))}px`;
  };
  const bind = (tr, d) => {
    tr.addEventListener("mouseenter", () => show(tr, d));
    tr.addEventListener("mouseleave", later);
    tr.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      if (row === tr) hide();
      else show(tr, d);
    });
  };
  return { bind, hide };
}

async function loadDevices(api, id, dev, title, limit) {
  const msg = note();
  if (dev.pop) dev.pop.hide();
  let devices = [];
  try {
    devices = (await api.get(`${BASE}/subscriptions/${id}/devices`)).data.devices;
  } catch (err) {
    msg.fail(err);
    fill(dev.action);
    fill(dev.body, msg);
    return;
  }
  const remove = (btn, path, confirmText) => () => busy(btn, async () => {
    if (!(await confirmDialog(confirmText))) return;
    try {
      await api.delete(`${BASE}/subscriptions/${id}/devices${path}`);
      loadDevices(api, id, dev, title, limit);
    } catch (err) {
      msg.fail(err);
    }
  });
  title.textContent = limit ? `${t.devices} ${devices.length} / ${limit}` : `${t.devices} ${devices.length}`;
  const delAll = h("button", { class: "danger sm" }, t.delAll);
  delAll.addEventListener("click", remove(delAll, "", t.confirmDelAll));
  const pop = devicePopover();
  dev.pop = pop;
  const rows = devices.map((d) => {
    const del = h("button", { class: "danger trash", title: t.del, "aria-label": t.del });
    del.innerHTML = TRASH;
    del.addEventListener("click", remove(del, `/${encodeURIComponent(d.hwid)}`, t.confirmDel));
    const tr = h("tr", {},
      h("td", { class: "cut" }, d.model || d.platform || d.hwid),
      h("td", { class: "cut os muted" }, [d.platform, d.os_version].filter(Boolean).join(" ") || "—"),
      h("td", { class: "muted" }, fmtDate(d.created_at)),
      h("td", { class: "act" }, del));
    pop.bind(tr, d);
    return tr;
  });
  fill(dev.action, rows.length ? delAll : null);
  fill(dev.body,
    rows.length ? h("table", { class: "devs" }, h("tbody", {}, rows)) : h("div", { class: "muted" }, t.none),
    msg,
  );
}

function renderConnIdle(api, id, box) {
  const load = h("button", {}, t.loadConn);
  const msg = note();
  load.addEventListener("click", () => busy(load, async () => {
    try {
      renderConn(api, id, (await api.get(`${BASE}/subscriptions/${id}/connections`)).data, box);
    } catch (err) {
      msg.fail(err);
    }
  }));
  fill(box, h("div", { class: "row" }, load, msg));
}

function renderConn(api, id, data, box) {
  const msg = note();
  const drop = h("button", { class: "danger" }, t.dropAll);
  drop.addEventListener("click", () => busy(drop, async () => {
    if (!(await confirmDialog(t.confirmDrop))) return;
    try {
      await api.post(`${BASE}/subscriptions/${id}/connections/drop`);
      renderConnIdle(api, id, box);
    } catch (err) {
      msg.fail(err);
    }
  }));
  const rows = data.nodes.flatMap((n) => n.ips.map((ip) => h("tr", {},
    h("td", {}, n.name), h("td", { class: "mono" }, ip.ip), h("td", { class: "muted" }, fmtDate(ip.last_seen)))));
  fill(box,
    rows.length ? table([t.node, t.ip, t.lastSeen], rows) : h("div", { class: "muted" }, t.noConn),
    h("div", { class: "row line" }, rows.length ? drop : null, msg),
  );
}

export async function orderTab(order, ctx) {
  setHost(ctx);
  let sub;
  try {
    sub = (await ctx.api.get(`${BASE}/subscriptions/${order.id}`)).data;
  } catch (err) {
    // 不是本插件管的订单（404）或没有查看权限（403）时不显示标签页。
    const code = err && err.response && err.response.status;
    if (code === 404 || code === 403) return null;
    throw err;
  }
  return {
    title: "Remnawave",
    mount(container) {
      const root = h("div", { class: "sb-rw" });
      renderSub(root, ctx.api, sub);
      return attach(container, root);
    },
  };
}
