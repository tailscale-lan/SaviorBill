// 防薅羊毛插件的后台页面（普通 ES 模块，不需要构建）：
// - 账号查询：某个账号记录到的 IP、设备指纹、归一化邮箱，以及与它有共同信号的账号；
// - 规则命中：只记录或已拒绝的命中，按时间倒序。
// ctx.api 是后台的 axios 实例，ctx.navigate 跳转后台页面，ctx.formatDateTime 按后台设置的时区和格式显示时间。

const TEXT = {
  "zh-CN": {
    lookup: "账号查询", lookupHint: "输入账号 ID，查看它的 IP、设备和关联账号", accountId: "账号 ID", search: "查询",
    signals: "记录到的信号", linked: "关联账号", kind: "类型", value: "值", hits: "次数", shared: "其他账号", lastSeen: "最近",
    kinds: { ip: "IP", fp: "设备", email: "邮箱" }, by: "关联方式", noSignals: "还没有记录（注册或下单后才会有）",
    noLinked: "没有关联账号", hitsTitle: "规则命中", time: "时间", rule: "规则", action: "处理", account: "账号",
    related: "关联账号", ip: "IP", detail: "详情", more: "加载更多", none: "暂无", loadFail: "加载失败",
    actions: { log: "只记录", deny: "已拒绝" },
    rules: {
      dup_email: "同一邮箱", referral_device: "同设备邀请", referral_ip: "同 IP 邀请", promo_device: "同设备优惠码",
    },
    reasons: { same_code: "同设备已用过此码", catalog_limit: "同设备已用满每人次数" },
  },
  en: {
    lookup: "Account lookup", lookupHint: "Enter an account ID to see its IPs, devices and linked accounts", accountId: "Account ID", search: "Look up",
    signals: "Recorded signals", linked: "Linked accounts", kind: "Type", value: "Value", hits: "Times", shared: "Other accounts", lastSeen: "Last seen",
    kinds: { ip: "IP", fp: "Device", email: "Email" }, by: "Linked by", noSignals: "Nothing recorded yet (after sign-up or an order)",
    noLinked: "No linked accounts", hitsTitle: "Rule hits", time: "Time", rule: "Rule", action: "Action", account: "Account",
    related: "Linked", ip: "IP", detail: "Details", more: "Load more", none: "Nothing yet", loadFail: "Failed to load",
    actions: { log: "Logged", deny: "Denied" },
    rules: {
      dup_email: "Same inbox", referral_device: "Referral, same device", referral_ip: "Referral, same IP", promo_device: "Promo, same device",
    },
    reasons: { same_code: "Code already used on this device", catalog_limit: "Per-user limit used up on this device" },
  },
  ru: {
    lookup: "Проверка аккаунта", lookupHint: "Введите ID аккаунта, чтобы увидеть его IP, устройства и связанные аккаунты", accountId: "ID аккаунта", search: "Найти",
    signals: "Записанные признаки", linked: "Связанные аккаунты", kind: "Тип", value: "Значение", hits: "Раз", shared: "Других аккаунтов", lastSeen: "Последний раз",
    kinds: { ip: "IP", fp: "Устройство", email: "Почта" }, by: "Связь", noSignals: "Пока ничего (появится после регистрации или заказа)",
    noLinked: "Связанных аккаунтов нет", hitsTitle: "Срабатывания правил", time: "Время", rule: "Правило", action: "Действие", account: "Аккаунт",
    related: "Связанные", ip: "IP", detail: "Подробности", more: "Показать ещё", none: "Пока пусто", loadFail: "Не удалось загрузить",
    actions: { log: "Записано", deny: "Запрещено" },
    rules: {
      dup_email: "Один ящик", referral_device: "Приглашение, то же устройство", referral_ip: "Приглашение, тот же IP", promo_device: "Промокод, то же устройство",
    },
    reasons: { same_code: "Код уже использован на этом устройстве", catalog_limit: "Лимит на пользователя исчерпан на этом устройстве" },
  },
};

const CSS = `
.sb-aa{display:flex;flex-direction:column;gap:16px;color:var(--foreground);font-size:14px}
.sb-aa h2{margin:0 0 4px;font-size:16px;font-weight:600}
.sb-aa h3{margin:16px 0 8px;font-size:14px;font-weight:600}
.sb-aa .card{background:color-mix(in oklab,var(--card) 60%,transparent);border:1px solid color-mix(in oklab,var(--border) 80%,transparent);border-radius:calc(var(--radius) * 1.4);padding:16px}
.sb-aa table{width:100%;border-collapse:collapse;font-size:12px}
.sb-aa th,.sb-aa td{text-align:left;padding:8px 10px;border-bottom:1px solid color-mix(in oklab,var(--border) 40%,transparent);vertical-align:middle}
.sb-aa tr:last-child td{border-bottom:0}
.sb-aa th{color:var(--muted-foreground);font-weight:500}
.sb-aa .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;white-space:nowrap}
.sb-aa .ok{background:rgba(0,144,128,.16);color:#00c7b0}.sb-aa .bad{background:rgba(239,68,68,.15);color:#f87171}
.sb-aa .wait{background:rgba(234,179,8,.15);color:#facc15}
.sb-aa .muted{color:var(--muted-foreground);font-size:12px}
.sb-aa .mono{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all}
.sb-aa .nowrap{white-space:nowrap}
.sb-aa .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sb-aa button{background:transparent;color:var(--foreground);border:1px solid var(--border);border-radius:var(--radius);padding:5px 12px;cursor:pointer;font-size:12px}
.sb-aa button:hover{background:var(--muted)}
.sb-aa button.primary{background:#009080;border-color:#009080;color:#fff}
.sb-aa button:disabled{opacity:.5;cursor:default}
.sb-aa input{background:var(--background);border:1px solid var(--border);border-radius:var(--radius);color:var(--foreground);padding:6px 10px;font:inherit;width:140px}
.sb-aa input:focus{outline:none;border-color:#009080}
.sb-aa a.link{color:#00c7b0;text-decoration:none;cursor:pointer}.sb-aa a.link:hover{text-decoration:underline}
.sb-aa .err{color:var(--destructive);font-size:12px}
.sb-aa .chips{display:flex;gap:4px;flex-wrap:wrap}
.sb-aa .chip{display:inline-block;padding:1px 6px;border-radius:calc(var(--radius) * .6);background:var(--muted)}
`;

function texts() {
  const tag = (document.documentElement.lang || "").toLowerCase();
  const lang = tag.split("-")[0];
  const key = Object.keys(TEXT).find((k) => k.toLowerCase() === tag || k.split("-")[0] === lang);
  return TEXT[key || "zh-CN"];
}

const t = texts();
const BASE = "/v1/plugin/antiabuse/admin";
const PAGE = 50;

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

function fill(el, ...children) {
  el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
}

function errText(err) {
  const d = err && err.response && err.response.data && err.response.data.detail;
  return typeof d === "string" ? d : t.loadFail;
}

function table(headers, rows) {
  return h("table", {}, h("thead", {}, h("tr", {}, headers.map((x) => h("th", {}, x)))), h("tbody", {}, rows));
}

export function mount(container, ctx) {
  const fmtDate = (v) => (v ? (ctx.formatDateTime ? ctx.formatDateTime(v) : new Date(v).toLocaleString(undefined, { timeZone: "Asia/Shanghai" })) : "—");
  const root = h("div", { class: "sb-aa" });
  const lookupCard = h("div", { class: "card" });
  const hitsCard = h("div", { class: "card" });
  root.append(lookupCard, hitsCard);

  // 账号显示为邮箱（没有邮箱时用登录名），点击在本页查询它的关联账号。
  const accountLink = (acc) => {
    if (!acc) return "—";
    const label = acc.email || acc.login || `#${acc.id}`;
    return h("a", { class: "link", title: `#${acc.id}`, onclick: () => lookup(acc.id) }, label);
  };

  // --- 账号查询 ----------------------------------------------------------------

  const idInput = h("input", { type: "number", min: "1", placeholder: t.accountId, "aria-label": t.accountId });
  const searchBtn = h("button", { class: "primary", onclick: () => lookup(Number(idInput.value)) }, t.search);
  idInput.addEventListener("keydown", (e) => { if (e.key === "Enter") lookup(Number(idInput.value)); });
  const lookupBody = h("div");
  fill(lookupCard, h("h2", {}, t.lookup), h("div", { class: "muted" }, t.lookupHint),
    h("div", { class: "row", style: "margin-top:12px" }, idInput, searchBtn), lookupBody);

  async function lookup(id) {
    if (!id) return;
    idInput.value = String(id);
    searchBtn.disabled = true;
    try {
      const data = (await ctx.api.get(`${BASE}/accounts/${id}`)).data;
      const userLink = h("a", { class: "link", onclick: () => ctx.navigate(`/users/${id}`) }, `#${id}`);
      fill(lookupBody,
        h("h3", {}, t.signals, " · ", userLink),
        data.signals.length
          ? table([t.kind, t.value, t.hits, t.shared, t.lastSeen], data.signals.map((s) => h("tr", {},
              h("td", { class: "nowrap" }, t.kinds[s.kind] || s.kind),
              h("td", { class: "mono" }, s.kind === "fp" ? `${s.value.slice(0, 16)}…` : s.value),
              h("td", {}, s.hits),
              h("td", {}, s.shared > 0 ? h("span", { class: "badge wait" }, s.shared) : "0"),
              h("td", { class: "nowrap" }, fmtDate(s.last_seen_at)))))
          : h("div", { class: "muted" }, t.noSignals),
        h("h3", {}, t.linked),
        data.linked.length
          ? table([t.account, t.by], data.linked.map((a) => h("tr", {},
              h("td", {}, accountLink(a)),
              h("td", {}, h("div", { class: "chips" }, a.by.map((k) => h("span", { class: "chip" }, t.kinds[k] || k)))))))
          : h("div", { class: "muted" }, t.noLinked));
      lookupCard.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      fill(lookupBody, h("div", { class: "err", style: "margin-top:12px" }, errText(err)));
    } finally {
      searchBtn.disabled = false;
    }
  }

  // --- 规则命中 ----------------------------------------------------------------

  const hitRows = h("tbody");
  const moreBtn = h("button", { onclick: () => loadHits() }, t.more);
  const hitsMsg = h("div");
  let offset = 0;

  const detailText = (hit) => {
    const d = hit.detail || {};
    if (d.reason) return `${t.reasons[d.reason] || d.reason}: ${d.promocode}`;
    if (d.promocode) return d.promocode;
    if (d.email) return d.email;
    if (d.amount) return d.amount;
    return "";
  };

  async function loadHits() {
    moreBtn.disabled = true;
    try {
      const data = (await ctx.api.get(`${BASE}/hits`, { params: { limit: PAGE, offset } })).data;
      offset += data.items.length;
      for (const hit of data.items) {
        hitRows.append(h("tr", {},
          h("td", { class: "nowrap" }, fmtDate(hit.created_at)),
          h("td", { class: "nowrap" }, t.rules[hit.rule] || hit.rule),
          h("td", {}, h("span", { class: `badge ${hit.action === "deny" ? "bad" : "wait"}` }, t.actions[hit.action] || hit.action)),
          h("td", {}, accountLink(hit.account)),
          h("td", {}, h("div", { class: "chips" }, hit.related.slice(0, 5).map(accountLink),
            hit.related.length > 5 ? h("span", { class: "muted" }, `+${hit.related.length - 5}`) : null)),
          h("td", { class: "mono nowrap" }, hit.ip || "—"),
          h("td", { class: "muted" }, detailText(hit))));
      }
      if (!offset) fill(hitsMsg, h("div", { class: "muted" }, t.none));
      moreBtn.hidden = data.items.length < PAGE;
    } catch (err) {
      fill(hitsMsg, h("div", { class: "err" }, errText(err)));
    } finally {
      moreBtn.disabled = false;
    }
  }

  fill(hitsCard, h("h2", {}, t.hitsTitle),
    h("table", {}, h("thead", {}, h("tr", {}, [t.time, t.rule, t.action, t.account, t.related, t.ip, t.detail].map((x) => h("th", {}, x)))), hitRows),
    hitsMsg, h("div", { class: "row", style: "margin-top:12px" }, moreBtn));

  const style = h("style", {}, CSS);
  container.append(style, root);
  void loadHits();
  return () => {
    style.remove();
    root.remove();
  };
}
