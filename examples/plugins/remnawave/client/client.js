// Remnawave 插件的个人中心小组件（普通 ES 模块，不需要构建）。
// 个人中心加载后调用元素类上的静态方法：prepare、serviceActions、open、inline，
// 约定见 SBPersonalAccountClient 的 src/plugins/widgets.ts。
//
// * 卡片里显示用量（打开页面时向面板查询，服务端缓存 30 秒）；
// * “管理服务”菜单里的“规则”：左边匹配条件（预置条件一键加入，带联想），右边我的节点（按协议分 tab）；
// * “设备”：登记过的设备和在线 IP。

const BASE = "/plugin/remnawave/me";
const TAG = "sb-remnawave";

const TEXT = {
  "zh-CN": {
    rules: "规则", devices: "设备", used: "已用 {0}", of: "{0} / {1}", unlimited: "不限流量", online: "最近在线 {0}",
    never: "尚未连接", resetAt: "{0} 重置流量",
    myNode: "我的节点", nodeProto: "节点协议", badNode: "无法识别节点格式",
    nodeSaved: "已保存：{0}",
    cond: "匹配条件", ruleHint: "命中匹配条件的流量走我的节点，其余照常",
    condPlaceholder: "google.com\ngeosite:netflix\n8.8.8.8\n1.2.3.0/24\n0.0.0.0/0",
    badLine: "第 {0} 行：{1} 无效", moreBad: "还有 {0} 条无效", tooMany: "最多 {0} 条",
    needNode: "填写节点后匹配条件才会生效", save: "保存", saving: "保存中…", saved: "已保存", cancel: "取消", confirm: "确定",
    discard: "有未保存的修改，确定放弃？", discardOk: "放弃修改", close: "关闭", more: "更多",
    status: { none: "未设置", pending: "等待生效", applied: "已生效", error: "有错误" },
    applyIn: "{0} 后生效", applySoon: "即将生效", minutes: "{0} 分钟", hours: "{0} 小时", hoursMinutes: "{0} 小时 {1} 分钟", justNow: "刚刚",
    unlink: "移除", regDevices: "登记的设备", regHint: "导入过订阅的客户端。移除只释放名额、不会断开它，它下次更新订阅时会重新登记；要让设备彻底不能用，请用「重置订阅」",
    devUsed: "已登记 {0} / {1} 台", devCount: "已登记 {0} 台", devFull: "已满，新设备拉取订阅会被拒绝，先移除不用的设备",
    noDevices: "还没有设备导入订阅", removeAll: "移除全部设备",
    confirmRemove: "移除这台设备的登记？它已导入的配置仍然能用，下次更新订阅时会重新占用名额。", confirmRemoveAll: "移除全部设备的登记？已导入的配置仍然能用，各设备下次更新订阅时会重新登记。", removed: "已移除",
    conns: "在线 IP", connHint: "此刻连着节点的 IP，每 15 秒刷新", onlineCount: "当前 {0} 个 IP 在线", noConns: "当前没有连接",
    dropAll: "断开全部连接", confirmDrop: "断开所有节点上的连接？客户端会自动重连。", dropped: "已断开，客户端会自动重连",
    refresh: "刷新", updatedAgo: "{0}更新", loading: "查询中…", failed: "请求失败", added: "{0}登记",
  },
  en: {
    rules: "Rules", devices: "Devices", used: "Used {0}", of: "{0} / {1}", unlimited: "Unlimited traffic", online: "Last online {0}",
    never: "Never connected", resetAt: "Traffic resets {0}",
    myNode: "My node", nodeProto: "Node protocol", badNode: "Unrecognized node format",
    nodeSaved: "Saved: {0}",
    cond: "Conditions", ruleHint: "Traffic matching the conditions goes through my node; the rest is unchanged",
    condPlaceholder: "google.com\ngeosite:netflix\n8.8.8.8\n1.2.3.0/24\n0.0.0.0/0",
    badLine: "Line {0}: {1} is invalid", moreBad: "{0} more invalid", tooMany: "At most {0}",
    needNode: "Conditions only work once a node is set", save: "Save", saving: "Saving…", saved: "Saved",
    cancel: "Cancel", confirm: "OK",
    discard: "Discard unsaved changes?", discardOk: "Discard", close: "Close", more: "More",
    status: { none: "Not set", pending: "Pending", applied: "Active", error: "Error" },
    applyIn: "Takes effect in {0}", applySoon: "Taking effect…", minutes: "{0} min", hours: "{0} h", hoursMinutes: "{0} h {1} min", justNow: "just now",
    unlink: "Remove", regDevices: "Registered devices", regHint: "Clients that imported the subscription. Removing only frees the slot and does not disconnect it; it registers again on its next subscription update. Use “Reset subscription” to cut a device off",
    devUsed: "{0} of {1} devices registered", devCount: "{0} devices registered", devFull: "Full: new devices are refused the subscription; remove an unused one first",
    noDevices: "No device has imported the subscription yet", removeAll: "Remove all devices",
    confirmRemove: "Remove this device's registration? Its imported config keeps working and takes a slot again on its next subscription update.", confirmRemoveAll: "Remove all registrations? Imported configs keep working; each device registers again on its next subscription update.",
    removed: "Removed", conns: "Online IPs", connHint: "IPs connected to the nodes right now; refreshed every 15 seconds",
    onlineCount: "{0} online", noConns: "No connections right now", dropAll: "Drop all connections",
    confirmDrop: "Drop connections on all nodes? Clients will reconnect automatically.", dropped: "Dropped; clients will reconnect",
    refresh: "Refresh", updatedAgo: "Updated {0}", loading: "Loading…", failed: "Request failed", added: "Registered {0}",
  },
  ru: {
    rules: "Правила", devices: "Устройства", used: "Использовано {0}", of: "{0} / {1}", unlimited: "Безлимитный трафик",
    online: "Был в сети {0}", never: "Ещё не подключался", resetAt: "Сброс трафика {0}",
    myNode: "Мой узел", nodeProto: "Протокол узла", badNode: "Не удалось распознать формат узла",
    nodeSaved: "Сохранено: {0}",
    cond: "Условия", ruleHint: "Трафик, подходящий под условия, идёт через мой узел, остальной — как обычно",
    condPlaceholder: "google.com\ngeosite:netflix\n8.8.8.8\n1.2.3.0/24\n0.0.0.0/0",
    badLine: "Строка {0}: {1} — неверно", moreBad: "Ещё неверных: {0}", tooMany: "Не больше {0}",
    needNode: "Условия действуют, только когда задан узел", save: "Сохранить", saving: "Сохранение…", saved: "Сохранено",
    cancel: "Отмена", confirm: "OK",
    discard: "Отменить несохранённые изменения?", discardOk: "Отменить", close: "Закрыть", more: "Ещё",
    status: { none: "Не задано", pending: "Ожидает", applied: "Действует", error: "Ошибка" },
    applyIn: "Вступит в силу через {0}", applySoon: "Вступает в силу…", minutes: "{0} мин", hours: "{0} ч", hoursMinutes: "{0} ч {1} мин", justNow: "только что",
    unlink: "Удалить", regDevices: "Зарегистрированные устройства", regHint: "Клиенты, импортировавшие подписку. Удаление только освобождает место и не отключает устройство: оно зарегистрируется снова при следующем обновлении подписки. Чтобы отключить устройство, используйте «Сбросить подписку»",
    devUsed: "Зарегистрировано {0} из {1}", devCount: "Зарегистрировано: {0}", devFull: "Лимит исчерпан: новым устройствам подписка не выдаётся, удалите ненужное",
    noDevices: "Подписку ещё не импортировали", removeAll: "Удалить все устройства",
    confirmRemove: "Удалить регистрацию устройства? Импортированный конфиг продолжит работать и снова займёт место при следующем обновлении подписки.", confirmRemoveAll: "Удалить все регистрации? Импортированные конфиги продолжат работать; устройства зарегистрируются снова при следующем обновлении подписки.",
    removed: "Удалено", conns: "IP в сети", connHint: "IP, подключённые к узлам сейчас; обновляется каждые 15 секунд",
    onlineCount: "В сети: {0}", noConns: "Сейчас подключений нет", dropAll: "Разорвать все подключения",
    confirmDrop: "Разорвать подключения на всех узлах? Клиенты переподключатся сами.", dropped: "Разорвано; клиенты переподключатся",
    refresh: "Обновить", updatedAgo: "Обновлено {0}", loading: "Загрузка…", failed: "Ошибка запроса", added: "Добавлено {0}",
  },
};
// 协议 tab 只决定输入框里的示例；服务端按内容识别协议（rules.parse_outbound）。
const NODE_KINDS = [
  { kind: "socks", label: "SOCKS5", placeholder: "1.2.3.4:1080\n1.2.3.4:1080:user:pass\n1.2.3.4:1080@user:pass\nuser:pass:1.2.3.4:1080\nuser:pass@1.2.3.4:1080\nsocks5://user:pass@1.2.3.4:1080" },
  { kind: "shadowsocks", label: "Shadowsocks", placeholder: "ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@1.2.3.4:8388#my-node" },
  {
    kind: "wireguard", label: "WireGuard",
    placeholder: "[Interface]\nPrivateKey = …\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = …\nEndpoint = 1.2.3.4:51820\nAllowedIPs = 0.0.0.0/0\n\nwireguard://…@1.2.3.4:51820?publickey=…",
  },
];

// 与 rules.parse_outbound 的分支一致；认不出时返回 null，保持当前 tab。
function nodeKind(text) {
  const low = text.trim().toLowerCase();
  if (!low) return null;
  if (low.startsWith("ss://")) return "shadowsocks";
  if (low.startsWith("wireguard://") || low.startsWith("wg://") || low.includes("[interface]")) return "wireguard";
  if (/^socks5?h?:\/\//.test(low) || /^[^\s:]+:\d+/.test(low) || /^[^\s@]+@[^\s:]+:\d+/.test(low)) return "socks";
  return null;
}

const CSS = `
.sbrw-overlay{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.6);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px}
.sbrw-dialog{width:100%;max-width:640px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:#141417;border:1px solid #27272a;border-radius:16px;color:#e4e4e7;font-size:14px;box-shadow:0 24px 64px rgba(0,0,0,.5)}
.sbrw-dialog.wide{max-width:960px}
.sbrw-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;align-items:stretch}
.sbrw-cols>.sbrw-sec{display:flex;flex-direction:column;min-width:0}
.sbrw-cols .sbrw-editor>.sbrw-text,.sbrw-cols .sbrw-node{height:240px;min-height:140px}
.sbrw-cols .sbrw-chips-row,.sbrw-tabs{box-sizing:border-box;min-height:38px}
.sbrw-tabs{display:flex;gap:2px;padding:3px;margin-bottom:8px;background:#09090b;border:1px solid #27272a;border-radius:10px}
.sbrw-tab{flex:1;background:transparent;border:0;border-radius:7px;color:#a1a1aa;padding:6px 10px;cursor:pointer;font:inherit;font-size:13px;line-height:1.2;white-space:nowrap}
.sbrw-tab:hover{color:#e4e4e7}
.sbrw-tab[aria-selected="true"]{background:#1e1e24;color:#00c7b0;box-shadow:inset 0 0 0 1px #0C5E53}
.sbrw-tab:focus-visible{outline:2px solid #00c7b0;outline-offset:1px}
.sbrw-input::placeholder,.sbrw-text::placeholder{color:#52525b;opacity:1}
.sbrw-head{display:flex;align-items:center;justify-content:space-between;padding:18px 20px;border-bottom:1px solid #27272a}
.sbrw-head h2{margin:0;font-size:17px;font-weight:600}
.sbrw-body{padding:16px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:18px}
.sbrw-foot{display:flex;gap:8px;justify-content:flex-end;align-items:center;flex-wrap:wrap;padding:14px 20px;border-top:1px solid #27272a}
.sbrw-sec h3{margin:0 0 2px;font-size:14px;font-weight:600}
.sbrw-hint{color:#71717a;font-size:12px;margin:0 0 10px}
.sbrw-box{background:#1e1e24;border:1px solid #27272a;border-radius:12px;padding:12px}
.sbrw-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sbrw-between{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.sbrw-mono{font-family:ui-monospace,SFMono-Regular,monospace;font-size:12.5px;word-break:break-all}
.sbrw-muted{color:#71717a;font-size:12px}
.sbrw-err{color:#f87171;font-size:13px;white-space:pre-wrap}
.sbrw-ok{color:#00c7b0;font-size:13px}
.sbrw-btn{background:#1e1e24;color:#e4e4e7;border:1px solid #3f3f46;border-radius:8px;padding:7px 14px;cursor:pointer;font:inherit;font-size:13px;line-height:1.2}
.sbrw-btn:hover{border-color:#52525b}
.sbrw-btn.primary{background:#009080;border-color:#009080;color:#fff}.sbrw-btn.primary:hover{background:#0C5E53}
.sbrw-btn.danger{color:#f87171;border-color:#7f1d1d}
.sbrw-btn.ghost{background:transparent;border-color:transparent;color:#a1a1aa;padding:4px 8px}
.sbrw-btn:disabled{opacity:.5;cursor:default}
.sbrw-x{background:none;border:0;color:#a1a1aa;font-size:22px;line-height:1;cursor:pointer;padding:0 4px}
.sbrw-input,.sbrw-text{width:100%;box-sizing:border-box;background:#09090b;border:1px solid #3f3f46;border-radius:8px;color:#e4e4e7;padding:8px 10px;font:inherit;font-size:13px}
.sbrw-text{min-height:96px;resize:vertical;font-family:ui-monospace,monospace;font-size:12.5px}
.sbrw-input:focus,.sbrw-text:focus{outline:none;border-color:#009080}
.sbrw-badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;white-space:nowrap;background:#27272a;color:#a1a1aa}
.sbrw-badge.applied{background:rgba(0,144,128,.16);color:#00c7b0}.sbrw-badge.error{background:rgba(239,68,68,.15);color:#f87171}
.sbrw-badge.pending{background:rgba(234,179,8,.15);color:#facc15}
.sbrw-suggest{position:absolute;left:0;right:0;top:100%;margin-top:4px;z-index:5;background:#1e1e24;border:1px solid #3f3f46;border-radius:8px;max-height:220px;overflow-y:auto;box-shadow:0 12px 32px rgba(0,0,0,.4)}
.sbrw-suggest div{padding:6px 10px;cursor:pointer;font-family:ui-monospace,monospace;font-size:12.5px}
.sbrw-suggest div.active,.sbrw-suggest div:hover{background:#0C5E53}
.sbrw-menu{position:relative}
.sbrw-menu-list{position:absolute;left:0;top:100%;margin-top:4px;z-index:5;min-width:200px;background:#1e1e24;border:1px solid #3f3f46;border-radius:8px;overflow:hidden}
.sbrw-menu-list button{display:block;width:100%;text-align:left;background:none;border:0;color:#e4e4e7;padding:8px 12px;cursor:pointer;font:inherit;font-size:13px}
.sbrw-menu-list button:hover{background:#27272a}
.sbrw-list{display:flex;flex-direction:column}
.sbrw-item{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #27272a}
.sbrw-item:last-child{border-bottom:0}
sb-remnawave{display:block}
.sbrw-usage{display:flex;flex-direction:column;gap:6px;margin:10px 0 4px}
.sbrw-bar{height:6px;border-radius:999px;background:#27272a;overflow:hidden}
.sbrw-bar span{display:block;height:100%;background:#009080;border-radius:999px}
.sbrw-bar span.high{background:#f59e0b}
.sbrw-top{z-index:1001}
.sbrw-confirm{width:100%;max-width:400px;background:#141417;border:1px solid #27272a;border-radius:14px;padding:18px 20px;color:#e4e4e7;font-size:14px;box-shadow:0 24px 64px rgba(0,0,0,.5)}
.sbrw-confirm p{margin:0 0 16px;line-height:1.5}
.sbrw-end{justify-content:flex-end}
.sbrw-btn:focus-visible,.sbrw-x:focus-visible,.sbrw-chip:focus-visible{outline:2px solid #00c7b0;outline-offset:2px}
.sbrw-btn.danger-solid{background:#b91c1c;border-color:#b91c1c;color:#fff}.sbrw-btn.danger-solid:hover{background:#991b1b}
.sbrw-menu-list.right{left:auto;right:0}
.sbrw-menu-list button.danger{color:#f87171}
.sbrw-text.tall{min-height:140px;line-height:1.6}
.sbrw-editor{position:relative}
.sbrw-issues{color:#f87171;font-size:12px;display:flex;flex-direction:column;gap:2px;margin-top:6px}
.sbrw-issues:empty{display:none}
.sbrw-quick{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px}
.sbrw-chips{display:contents}
.sbrw-chip{background:#1e1e24;color:#a1a1aa;border:1px solid #3f3f46;border-radius:999px;padding:4px 10px;cursor:pointer;font:inherit;font-size:12px;line-height:1.2}
.sbrw-chip:hover{border-color:#52525b;color:#e4e4e7}
.sbrw-chip.on{background:rgba(0,144,128,.16);border-color:#009080;color:#00c7b0}
.sbrw-text.invalid{border-color:#b91c1c}
.sbrw-foot .sbrw-state{margin-right:auto}
.sbrw-lead{margin:0}
.sbrw-tnum{font-variant-numeric:tabular-nums}
.sbrw-cols .sbrw-between{margin-bottom:8px}
.sbrw-warn-text{color:#fbbf24;font-size:12px}
.sbrw-meter{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
.sbrw-meter:empty{display:none}
.sbrw-dot{width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.18);flex-shrink:0}
@media (max-width:760px){.sbrw-cols{grid-template-columns:minmax(0,1fr)}.sbrw-cols .sbrw-editor>.sbrw-text,.sbrw-cols .sbrw-node{height:160px}}
@media (max-width:640px){.sbrw-overlay{align-items:flex-end;padding:0}.sbrw-dialog{max-width:none;max-height:92vh;border-radius:16px 16px 0 0;border-bottom:0}.sbrw-overlay.sbrw-top{align-items:center;padding:16px}.sbrw-foot .sbrw-btn{flex:1}}
`;

let ctx = null;
let t = TEXT["zh-CN"];
const owned = new Set();
let optionsPromise = null;

function pickText(locale) {
  const tag = (locale || "").toLowerCase();
  const lang = tag.split("-")[0];
  const key = Object.keys(TEXT).find((k) => k.toLowerCase() === tag || k.split("-")[0] === lang);
  return TEXT[key || "zh-CN"];
}

function ensureStyle() {
  if (document.getElementById("sbrw-style")) return;
  const style = document.createElement("style");
  style.id = "sbrw-style";
  style.textContent = CSS;
  document.head.append(style);
}

// 剩余毫秒 -> “N 分钟”（向上取整），一小时以上 “N 小时 M 分钟”。
function fmtLeft(ms) {
  const total = Math.ceil(ms / 60000);
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  if (!hh) return fmt(t.minutes, mm);
  return mm ? fmt(t.hoursMinutes, hh, mm) : fmt(t.hours, hh);
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = Boolean(v);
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

const fmt = (s, ...args) => args.reduce((acc, a, i) => acc.replace(`{${i}}`, a), s);
const errText = (err) => (err && (err.detail || err.message)) || t.failed;
// 时间按站点设置的时区和统一格式显示；宿主旧版本没有 formatDateTime 时用浏览器格式。
const fmtDate = (v) => {
  if (!v) return "—";
  return ctx && ctx.formatDateTime ? ctx.formatDateTime(v) : new Date(v).toLocaleString(ctx ? ctx.locale : undefined);
};

function fmtBytes(n) {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`;
}

function nextReset(strategy, lastReset) {
  const now = new Date();
  const day0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (strategy === "DAY") return new Date(day0.getTime() + 86400000);
  if (strategy === "WEEK") return new Date(day0.getTime() + ((8 - (now.getUTCDay() || 7)) % 7 || 7) * 86400000);
  if (strategy === "MONTH") return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  if (strategy === "MONTH_ROLLING" && lastReset) {
    const d = new Date(lastReset);
    while (d <= now) d.setUTCMonth(d.getUTCMonth() + 1);
    return d;
  }
  return null;
}

const relTime = (v) => {
  if (!v) return "—";
  const sec = Math.round((new Date(v).getTime() - Date.now()) / 1000);
  const abs = Math.abs(sec);
  const rtf = new Intl.RelativeTimeFormat(ctx ? ctx.locale : undefined, { numeric: "auto" });
  if (abs < 45) return t.justNow;
  if (abs < 3600) return rtf.format(Math.round(sec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), "day");
  return fmtDate(v);
};

function notify(text) {
  if (ctx && ctx.toast) ctx.toast(text);
}

// --- 对话框 -------------------------------------------------------------------

const FOCUSABLE = "button:not([disabled]),input:not([disabled]),textarea:not([disabled]),[href],[tabindex]:not([tabindex='-1'])";

// Tab 只在对话框内循环，焦点不会跑到背后的页面。
function trapFocus(e, root) {
  if (e.key !== "Tab") return;
  const items = [...root.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

// 和规则、设备对话框同一风格的确认框，代替浏览器原生 confirm。
function confirmAsk(text, okLabel, danger = true) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const done = (value) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(value);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        done(false);
      } else {
        trapFocus(e, box);
      }
    };
    const cancel = h("button", { class: "sbrw-btn", type: "button", onclick: () => done(false) }, t.cancel);
    const ok = h("button", { class: `sbrw-btn ${danger ? "danger-solid" : "primary"}`, type: "button", onclick: () => done(true) }, okLabel || t.confirm);
    const box = h("div", { class: "sbrw-confirm", role: "alertdialog", "aria-modal": "true", "aria-label": text },
      h("p", {}, text), h("div", { class: "sbrw-row sbrw-end" }, cancel, ok));
    const overlay = h("div", { class: "sbrw-overlay sbrw-top" }, box);
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) done(false); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);
    cancel.focus();
  });
}

// menu：标题栏“⋯”里的操作 [{ label, danger, onclick }]；canClose：关闭前的检查，返回 false 留在对话框。
function openDialog(title, { menu = [], canClose, wide = false } = {}) {
  ensureStyle();
  const body = h("div", { class: "sbrw-body" });
  const foot = h("div", { class: "sbrw-foot" });
  const prevFocus = document.activeElement;
  const prevOverflow = document.body.style.overflow;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    overlay.remove();
    document.body.style.overflow = prevOverflow;
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const tryClose = async () => {
    if (!canClose || (await canClose())) close();
  };
  const onKey = (e) => {
    if (e.key === "Escape") {
      if (menuList && !menuList.hidden) menuList.hidden = true;
      else tryClose();
    } else {
      trapFocus(e, dialog);
    }
  };
  let menuList = null;
  let menuEl = null;
  if (menu.length) {
    menuList = h("div", { class: "sbrw-menu-list right", hidden: true, role: "menu" },
      menu.map((m) => h("button", { type: "button", role: "menuitem", class: m.danger ? "danger" : "", onclick: () => { menuList.hidden = true; m.onclick(); } }, m.label)));
    const toggle = h("button", { class: "sbrw-x", type: "button", "aria-label": t.more, "aria-haspopup": "menu", onclick: () => { menuList.hidden = !menuList.hidden; } }, "⋯");
    menuEl = h("div", { class: "sbrw-menu" }, toggle, menuList);
  }
  const closeBtn = h("button", { class: "sbrw-x", type: "button", "aria-label": t.close, onclick: tryClose }, "×");
  const dialog = h("div", { class: wide ? "sbrw-dialog wide" : "sbrw-dialog", role: "dialog", "aria-modal": "true", "aria-label": title },
    h("div", { class: "sbrw-head" }, h("h2", {}, title), h("div", { class: "sbrw-row" }, menuEl, closeBtn)), body, foot);
  const overlay = h("div", { class: "sbrw-overlay" }, dialog);
  overlay.addEventListener("mousedown", (e) => {
    if (menuList && !menuList.hidden && !menuEl.contains(e.target)) menuList.hidden = true;
    if (e.target === overlay) tryClose();
  });
  document.body.style.overflow = "hidden";
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  closeBtn.focus();
  return { body, foot, close, tryClose, isOpen: () => !closed };
}

async function busy(btn, fn, label) {
  const old = btn.textContent;
  btn.disabled = true;
  if (label) btn.textContent = label;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    if (label) btn.textContent = old;
  }
}

// --- 匹配条件的联想和校验 -------------------------------------------------------

const PREFIXES = ["geosite:", "ext:", "domain:", "full:", "keyword:"];

function suggestionsFor(text, opts) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const out = [];
  const take = (items, prefix, filter) => {
    for (const c of items) {
      if (out.length >= 12) return;
      if (c.startsWith(filter)) out.push(prefix + c);
    }
  };
  if (q.startsWith("geosite:")) {
    const rest = q.slice(8);
    const [code, attr] = rest.split("@");
    if (attr !== undefined) take(opts.geosite_attrs, `geosite:${code}@`, attr);
    else take(opts.geosite, "geosite:", code);
  } else if (q.startsWith("ext:")) {
    const rest = text.trim().slice(4);
    const idx = rest.indexOf(":");
    if (idx < 0) take(Object.keys(opts.ext), "ext:", rest);
    else {
      const file = rest.slice(0, idx);
      const codes = opts.ext[file];
      if (codes) take(codes, `ext:${file}:`, rest.slice(idx + 1).toLowerCase());
    }
  } else {
    for (const p of PREFIXES) if (p.startsWith(q) && out.length < 12) out.push(p);
    take(opts.geosite, "geosite:", q);
  }
  return out.filter((s) => s !== q);
}

function knownCondition(cond, opts) {
  const c = cond.toLowerCase();
  if (c.startsWith("geosite:")) {
    const [code, ...attrs] = c.slice(8).split("@");
    const known = opts.geosite_attrs;
    return opts.geosite.includes(code) && attrs.every((a) => known.includes(a));
  }
  if (c.startsWith("ext:")) {
    const [, file, code] = cond.split(":");
    const codes = opts.ext[file];
    return Boolean(codes && code && codes.includes(code.toLowerCase().split("@")[0]));
  }
  return true;
}

// --- 匹配条件：多行输入 ---------------------------------------------------------

// 一行一个条件，也接受逗号或空格分隔；返回 [{ value, line }]。
function splitConditions(text) {
  const out = [];
  text.split("\n").forEach((row, i) => {
    for (const part of row.split(/[\s,，]+/)) {
      const v = part.trim();
      if (v) out.push({ value: v, line: i + 1 });
    }
  });
  return out;
}

const uniq = (items) => [...new Set(items)];

function conditionEditor(initial, opts) {
  const area = h("textarea", { class: "sbrw-text tall", placeholder: t.condPlaceholder, spellcheck: "false", autocomplete: "off", "aria-label": t.cond });
  area.value = initial.join("\n");
  const list = h("div", { class: "sbrw-suggest", hidden: true, role: "listbox" });
  const issues = h("div", { class: "sbrw-issues" });
  const chips = h("div", { class: "sbrw-chips" });
  const presets = opts.presets || [];
  const listeners = [];
  let serverBad = new Set();
  // 错误只在点保存后显示，之后随输入实时更新，避免边输入边报错。
  let shown = false;
  let items = [];
  let active = -1;

  // 预置按钮只建一次，之后原地切换状态，点击后焦点留在按钮上。
  const chipEls = presets.map((p) => h("button", {
    class: "sbrw-chip", type: "button", title: p.conditions.join("\n"),
    onclick: () => {
      const cur = values();
      const on = p.conditions.every((c) => cur.includes(c));
      setValues(on ? cur.filter((c) => !p.conditions.includes(c)) : uniq([...cur, ...p.conditions]));
    },
  }));
  chips.append(...chipEls);
  const entries = () => splitConditions(area.value);
  const values = () => uniq(entries().map((x) => x.value));
  const bad = () => entries().filter((x) => serverBad.has(x.value) || !knownCondition(x.value, opts) || x.value.length > opts.max_condition_len);

  const setValues = (vals) => {
    area.value = vals.join("\n");
    serverBad = new Set();
    shown = false;
    render();
  };
  const render = () => {
    const wrong = shown ? bad() : [];
    area.classList.toggle("invalid", wrong.length > 0);
    fill(issues, wrong.slice(0, 5).map((x) => h("div", {}, fmt(t.badLine, x.line, x.value))),
      wrong.length > 5 ? h("div", {}, fmt(t.moreBad, wrong.length - 5)) : null);
    const have = new Set(values());
    presets.forEach((p, i) => {
      const on = p.conditions.every((c) => have.has(c));
      const chip = chipEls[i];
      chip.classList.toggle("on", on);
      chip.setAttribute("aria-pressed", on ? "true" : "false");
      chip.textContent = on ? `✓ ${p.name}` : `+ ${p.name}`;
    });
    listeners.forEach((f) => f());
  };

  // 光标所在行，联想只看这一行。
  const caretLine = () => {
    const pos = area.selectionStart;
    const start = area.value.lastIndexOf("\n", pos - 1) + 1;
    let end = area.value.indexOf("\n", pos);
    if (end < 0) end = area.value.length;
    return { start, end, text: area.value.slice(start, pos) };
  };
  const hide = () => { list.hidden = true; items = []; active = -1; };
  const showSuggest = () => {
    const line = caretLine();
    items = /[\s,，]/.test(line.text.trim()) ? [] : suggestionsFor(line.text, opts);
    active = -1;
    fill(list, ...items.map((s, i) => h("div", { role: "option", onmousedown: (e) => { e.preventDefault(); pick(i); } }, s)));
    list.hidden = items.length === 0;
  };
  const pick = (i) => {
    const s = items[i];
    const line = caretLine();
    const tail = s.endsWith(":") ? "" : "\n";
    const after = area.value.slice(line.end);
    area.value = area.value.slice(0, line.start) + s + (tail && after.startsWith("\n") ? "" : tail) + after;
    const caret = line.start + s.length + (tail ? 1 : 0);
    area.setSelectionRange(caret, caret);
    area.focus();
    render();
    if (tail) hide();
    else showSuggest();
  };
  area.addEventListener("input", () => { serverBad = new Set(); render(); showSuggest(); });
  area.addEventListener("click", showSuggest);
  area.addEventListener("blur", hide);
  area.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      [...list.children].forEach((n, i) => n.classList.toggle("active", i === active));
    } else if ((e.key === "Enter" || e.key === "Tab") && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      hide();
    }
  });
  render();
  return {
    area,
    editor: h("div", { class: "sbrw-editor" }, area, list),
    chips: presets.length ? chips : null,
    issues,
    values,
    bad,
    setValues,
    reveal: () => {
      shown = true;
      render();
    },
    markServerBad: (message) => {
      serverBad = new Set(values().filter((v) => message.includes(v)));
      shown = true;
      render();
      return serverBad.size > 0;
    },
    onChange: (fn) => listeners.push(fn),
  };
}

function loadOptions() {
  if (!optionsPromise) {
    optionsPromise = ctx.api.get(`${BASE}/rules/options`).catch((err) => {
      optionsPromise = null;
      throw err;
    });
  }
  return optionsPromise;
}

// --- “规则”对话框 ------------------------------------------------------------

// 命中任一匹配条件的流量走“我的节点”。

async function openRules(service) {
  let dirty = () => false;
  const dlg = openDialog(t.rules, {
    wide: true,
    canClose: async () => !dirty() || confirmAsk(t.discard, t.discardOk),
  });
  dlg.body.append(h("div", { class: "sbrw-muted" }, t.loading));
  const path = `${BASE}/subscriptions/${service.id}/rules`;
  let state;
  let opts;
  try {
    [state, opts] = await Promise.all([ctx.api.get(path), loadOptions()]);
  } catch (err) {
    fill(dlg.body, h("div", { class: "sbrw-err" }, errText(err)));
    return;
  }

  let savedNode = state.outbound_raw || "";
  let savedConds = state.conditions;
  const node = h("textarea", { class: "sbrw-text sbrw-node", id: "sbrw-node", role: "tabpanel", spellcheck: "false", autocomplete: "off", "aria-label": t.myNode });
  node.value = savedNode;
  const tabs = NODE_KINDS.map((k) => h("button", {
    class: "sbrw-tab", type: "button", role: "tab", id: `sbrw-tab-${k.kind}`, "aria-controls": "sbrw-node",
    onclick: () => { selectKind(k.kind); node.focus(); },
  }, k.label));
  const tabList = h("div", { class: "sbrw-tabs", role: "tablist", "aria-label": t.nodeProto }, tabs);
  const selectKind = (kind) => {
    NODE_KINDS.forEach((k, i) => {
      const on = k.kind === kind;
      tabs[i].setAttribute("aria-selected", on ? "true" : "false");
      tabs[i].tabIndex = on ? 0 : -1;
      if (on) node.placeholder = k.placeholder;
    });
  };
  tabList.addEventListener("keydown", (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : step ? (i + step + tabs.length) % tabs.length : -1;
    if (to < 0) return;
    e.preventDefault();
    selectKind(NODE_KINDS[to].kind);
    tabs[to].focus();
  });
  selectKind(state.outbound?.kind || nodeKind(savedNode) || "socks");
  const nodeNote = h("span", { class: "sbrw-muted" });
  const nodeErr = h("div", { class: "sbrw-issues", id: "sbrw-node-err" });
  node.setAttribute("aria-describedby", nodeErr.id);
  let checkNode = false;
  const cond = conditionEditor(savedConds, opts);
  const msg = h("div", { class: "sbrw-err" });
  const statusLine = h("div", { class: "sbrw-row sbrw-state" });
  const save = h("button", { class: "sbrw-btn primary", type: "button" }, t.save);

  // 等待生效时按 next_apply_at 每秒倒数；到点后轮询一次状态。
  const countdown = h("span", { class: "sbrw-muted sbrw-tnum" });
  let ticker = null;
  let polling = false;
  const tick = () => {
    const left = state.status === "pending" && state.next_apply_at ? Date.parse(state.next_apply_at) - Date.now() : NaN;
    if (!dlg.isOpen() || Number.isNaN(left)) {
      clearInterval(ticker);
      ticker = null;
      return;
    }
    if (left > 0) {
      countdown.textContent = fmt(t.applyIn, fmtLeft(left));
      return;
    }
    countdown.textContent = t.applySoon;
    clearInterval(ticker);
    ticker = null;
    poll();
  };
  const renderState = () => {
    if (!ticker) ticker = setInterval(tick, 1000);
    tick();
    fill(statusLine,
      h("span", { class: `sbrw-badge ${state.status}` }, t.status[state.status] || state.status),
      state.status === "pending" && state.next_apply_at ? countdown : null,
      state.status === "error" && state.error ? h("span", { class: "sbrw-err" }, state.error) : null,
    );
    const ob = state.outbound;
    nodeNote.textContent = ob ? fmt(t.nodeSaved, `${ob.kind} ${ob.host}:${ob.port}`) : "";
  };
  const changed = () => node.value.trim() !== savedNode.trim() || cond.values().join("\n") !== savedConds.join("\n");
  const nodeProblem = () => {
    const text = node.value.trim();
    if (!text) return cond.values().length ? t.needNode : "";
    return nodeKind(text) ? "" : t.badNode;
  };
  const sync = () => {
    const problem = checkNode ? nodeProblem() : "";
    nodeErr.textContent = problem;
    node.classList.toggle("invalid", Boolean(problem));
    save.disabled = !changed();
  };
  // 保存前在本地先查一遍，有问题就标出来并把焦点放到第一个出错的输入框，不发请求。
  const validate = () => {
    checkNode = true;
    cond.reveal();
    sync();
    const n = cond.values().length;
    msg.textContent = n > opts.max_conditions ? fmt(t.tooMany, opts.max_conditions) : "";
    if (cond.bad().length || n > opts.max_conditions) cond.area.focus();
    else if (nodeProblem()) node.focus();
    else return true;
    return false;
  };
  dirty = changed;
  node.addEventListener("input", () => {
    const kind = nodeKind(node.value);
    if (kind) selectKind(kind);
    msg.textContent = "";
    sync();
  });
  cond.onChange(() => { msg.textContent = ""; sync(); });
  renderState();
  sync();

  // 立即生效时写入只要几秒：保存后轮询状态，最多 30 秒。
  async function poll() {
    if (polling) return;
    polling = true;
    const deadline = Date.now() + 30000;
    try {
      while (dlg.isOpen() && state.status === "pending" && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const fresh = await ctx.api.get(path);
        if (fresh.updated_at !== state.updated_at) return;
        state = fresh;
        renderState();
      }
    } catch {
      // 轮询只是提前刷新状态，失败时保持当前显示。
    } finally {
      polling = false;
    }
  }

  const applySaved = (next) => {
    state = next;
    savedNode = state.outbound_raw || "";
    savedConds = state.conditions;
    node.value = savedNode;
    selectKind(state.outbound?.kind || nodeKind(savedNode) || "socks");
    checkNode = false;
    cond.setValues(savedConds);
    renderState();
    sync();
  };

  save.addEventListener("click", () => validate() && busy(save, async () => {
    msg.textContent = "";
    const conds = cond.values();
    const text = node.value.trim();
    try {
      if (!text && !conds.length) {
        applySaved(await ctx.api.delete(path));
      } else {
        applySaved(await ctx.api.put(path, { outbound: text, conditions: conds }));
      }
      notify(t.saved);
      if (state.status === "pending" && state.immediate) poll();
    } catch (err) {
      const text = errText(err);
      if (!cond.markServerBad(text)) msg.textContent = text;
    }
  }, t.saving).then(sync));

  fill(dlg.body,
    h("p", { class: "sbrw-muted sbrw-lead" }, t.ruleHint),
    h("div", { class: "sbrw-cols" },
      h("div", { class: "sbrw-sec" },
        h("div", { class: "sbrw-between" }, h("h3", {}, t.cond)),
        h("div", { class: "sbrw-quick sbrw-chips-row" }, cond.chips),
        cond.editor, cond.issues),
      h("div", { class: "sbrw-sec" }, h("div", { class: "sbrw-between" }, h("h3", {}, t.myNode), nodeNote), tabList, node, nodeErr)),
    msg,
  );
  dlg.foot.append(statusLine, h("button", { class: "sbrw-btn", type: "button", onclick: dlg.tryClose }, t.cancel), save);
}

// --- “设备”对话框 ------------------------------------------------------------

async function openDevices(service) {
  const path = `${BASE}/subscriptions/${service.id}`;
  const msg = h("div", { class: "sbrw-err" });
  const dlg = openDialog(t.devices, {
    menu: [
      { label: t.removeAll, danger: true, onclick: () => removeAll() },
      { label: t.dropAll, danger: true, onclick: () => dropAll() },
    ],
  });
  const meter = h("div", { class: "sbrw-meter" });
  const devBox = h("div", { class: "sbrw-box" }, h("div", { class: "sbrw-muted" }, t.loading));
  const connCount = h("span", { class: "sbrw-muted" });
  const connBox = h("div", { class: "sbrw-box" }, h("div", { class: "sbrw-muted" }, t.loading));
  const updated = h("span", { class: "sbrw-muted" });
  const refresh = h("button", { class: "sbrw-btn ghost", type: "button", onclick: () => loadConns(false) }, t.refresh);
  dlg.body.append(
    h("div", { class: "sbrw-sec" }, h("h3", {}, t.regDevices), h("p", { class: "sbrw-hint" }, t.regHint), meter, devBox),
    h("div", { class: "sbrw-sec" },
      h("div", { class: "sbrw-between" }, h("h3", {}, t.conns), connCount),
      h("p", { class: "sbrw-hint" }, t.connHint), connBox,
      h("div", { class: "sbrw-between", style: "margin-top:6px" }, updated, refresh)),
    msg,
  );
  dlg.foot.append(h("button", { class: "sbrw-btn", type: "button", onclick: dlg.close }, t.close));

  let limit = null;
  let count = null;
  const renderMeter = () => {
    if (count === null) return;
    if (!limit) {
      fill(meter, h("span", {}, fmt(t.devCount, count)));
      return;
    }
    const full = count >= limit;
    fill(meter,
      h("div", { class: "sbrw-between" }, h("span", {}, fmt(t.devUsed, count, limit)), full ? h("span", { class: "sbrw-warn-text" }, t.devFull) : null),
      h("div", { class: "sbrw-bar" }, h("span", { class: full ? "high" : "", style: `width:${Math.min(100, (count / limit) * 100).toFixed(1)}%` })));
  };
  ctx.api.get(`${path}/usage`).then((u) => {
    limit = u.device_limit || null;
    renderMeter();
  }, () => {});

  const renderDevices = (data) => {
    count = data.devices.length;
    renderMeter();
    if (!count) {
      fill(devBox, h("div", { class: "sbrw-muted" }, t.noDevices));
      return;
    }
    fill(devBox, h("div", { class: "sbrw-list" }, data.devices.map((d) => {
      const del = h("button", { class: "sbrw-btn ghost", type: "button" }, t.unlink);
      del.addEventListener("click", () => busy(del, async () => {
        if (!(await confirmAsk(t.confirmRemove, t.unlink))) return;
        msg.textContent = "";
        try {
          renderDevices(await ctx.api.delete(`${path}/devices/${encodeURIComponent(d.hwid)}`));
          notify(t.removed);
        } catch (err) {
          msg.textContent = errText(err);
        }
      }));
      const title = d.model || d.platform || d.hwid;
      const sub = [d.platform, d.os_version].filter(Boolean).join(" ");
      return h("div", { class: "sbrw-item" },
        h("div", {}, h("div", {}, title, sub && sub !== title ? h("span", { class: "sbrw-muted" }, ` · ${sub}`) : null),
          h("div", { class: "sbrw-muted", title: fmtDate(d.created_at) }, fmt(t.added, relTime(d.created_at)))),
        del);
    })));
  };

  let lastLoad = 0;
  const tickUpdated = () => {
    updated.textContent = lastLoad ? fmt(t.updatedAgo, relTime(lastLoad)) : "";
  };
  const loadConns = async (silent) => {
    if (!silent) fill(connBox, h("div", { class: "sbrw-muted" }, t.loading));
    try {
      const data = await ctx.api.get(`${path}/connections`);
      lastLoad = Date.now();
      tickUpdated();
      const rows = data.nodes.flatMap((n) => n.ips.map((ip) => h("div", { class: "sbrw-item" },
        h("div", { class: "sbrw-row" }, h("span", { class: "sbrw-dot", "aria-hidden": "true" }),
          h("div", {}, h("div", { class: "sbrw-mono" }, ip.ip), h("div", { class: "sbrw-muted" }, n.name))),
        h("span", { class: "sbrw-muted", title: fmtDate(ip.last_seen) }, relTime(ip.last_seen)))));
      connCount.textContent = rows.length ? fmt(t.onlineCount, rows.length) : "";
      fill(connBox, rows.length ? h("div", { class: "sbrw-list" }, rows) : h("div", { class: "sbrw-muted" }, t.noConns));
    } catch (err) {
      if (!silent) fill(connBox, h("div", { class: "sbrw-err" }, errText(err)));
    }
  };
  // 对话框开着时每 15 秒刷新一次在线 IP。
  const timer = setInterval(() => {
    if (!dlg.isOpen()) {
      clearInterval(timer);
      return;
    }
    tickUpdated();
    if (Date.now() - lastLoad >= 15000) loadConns(true);
  }, 5000);

  async function removeAll() {
    if (!(await confirmAsk(t.confirmRemoveAll, t.removeAll))) return;
    msg.textContent = "";
    try {
      renderDevices(await ctx.api.delete(`${path}/devices`));
      notify(t.removed);
    } catch (err) {
      msg.textContent = errText(err);
    }
  }
  async function dropAll() {
    if (!(await confirmAsk(t.confirmDrop, t.dropAll))) return;
    msg.textContent = "";
    try {
      await ctx.api.post(`${path}/connections/drop`);
      notify(t.dropped);
      setTimeout(() => { if (dlg.isOpen()) loadConns(true); }, 5000);
    } catch (err) {
      msg.textContent = errText(err);
    }
  }

  ctx.api.get(`${path}/devices`).then(renderDevices, (err) => {
    fill(devBox, h("div", { class: "sbrw-err" }, errText(err)));
  });
  loadConns(false);
}

// --- 元素：卡片里的用量 -------------------------------------------------------

class RemnawaveWidget extends HTMLElement {
  static async prepare(services, context) {
    ctx = context;
    t = pickText(context.locale);
    ensureStyle();
    if (!services.length) return;
    const ids = await context.api.get(`${BASE}/subscriptions`);
    owned.clear();
    ids.forEach((id) => owned.add(id));
  }

  static serviceActions(service) {
    if (!owned.has(service.id)) return [];
    const out = [{ key: "devices", label: t.devices, icon: "devices" }];
    if (service.status === "active") out.unshift({ key: "rules", label: t.rules, icon: "route" });
    return out;
  }

  static inline(service) {
    return owned.has(service.id) && service.status === "active";
  }

  static open(key, service) {
    if (key === "rules") openRules(service);
    else if (key === "devices") openDevices(service);
  }

  set service(value) {
    const changed = !this._service || this._service.id !== value.id;
    this._service = value;
    if (changed && this.isConnected) this.load();
  }

  get service() {
    return this._service;
  }

  connectedCallback() {
    if (this._service) this.load();
  }

  async load() {
    const id = this._service.id;
    fill(this);
    let u;
    try {
      u = await ctx.api.get(`${BASE}/subscriptions/${id}/usage`);
    } catch {
      return;
    }
    if (!this._service || this._service.id !== id) return;
    const pct = u.limit_bytes ? Math.min(100, (u.used_bytes / u.limit_bytes) * 100) : 0;
    const reset = u.limit_bytes ? nextReset(u.reset_strategy, u.last_reset_at) : null;
    fill(this, h("div", { class: "sbrw-usage" },
      h("div", { class: "sbrw-between" },
        h("span", {}, u.limit_bytes ? fmt(t.of, fmtBytes(u.used_bytes), fmtBytes(u.limit_bytes)) : `${fmt(t.used, fmtBytes(u.used_bytes))} · ${t.unlimited}`),
        h("span", { class: "sbrw-muted" }, u.online_at ? fmt(t.online, fmtDate(u.online_at)) : t.never)),
      u.limit_bytes ? h("div", { class: "sbrw-bar" }, h("span", { class: pct > 85 ? "high" : "", style: `width:${pct.toFixed(1)}%` })) : null,
      reset ? h("div", { class: "sbrw-muted" }, fmt(t.resetAt, fmtDate(reset))) : null,
    ));
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, RemnawaveWidget);
