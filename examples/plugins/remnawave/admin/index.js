// Remnawave 插件的后台页面：状态和告警、预置规则、按订单号查看订阅。
// 普通 ES 模块，不需要构建：mount(container, { api })，api 是后台的 axios 实例。
// 语言跟随后台界面（sb-i18n 会把当前语言写到 <html lang>）。

const TEXT = {
  "zh-CN": {
    status: "状态", alerts: "最近告警", component: "组件", state: "状态", message: "说明", updated: "检查时间",
    ok: "正常", bad: "异常", none: "暂无", checkNow: "立即检查", applyNow: "立即写入规则", refreshGeo: "刷新 geo 数据",
    geoDone: "geosite {0} 个", notified: "已发邮件",
    presets: "预置规则", presetsHint: "用户在“规则”里可以一键添加；匹配条件每行一个，保存时会校验",
    name: "名称", conditions: "匹配条件", sort: "排序", enabled: "启用", add: "添加", save: "保存", del: "删除",
    edit: "编辑", cancel: "取消", confirmDel: "确定删除？",
    lookup: "查看订阅", orderNo: "订单号", find: "查找", account: "账户", expires: "到期", panelUser: "面板用户",
    usage: "已用流量", limit: "流量上限", online: "最近在线", devicesLimit: "设备上限", unlimited: "不限",
    rules: "规则", myNode: "我的节点", ruleStatus: { none: "未设置", pending: "等待写入", applied: "已生效", error: "有错误" },
    clearRules: "清除规则", confirmClear: "清除这个订阅的节点和全部规则？",
    devices: "设备", hwid: "HWID", platform: "平台", model: "型号", added: "登记时间", delAll: "全部移除",
    confirmDelAll: "移除全部设备的登记？已导入的配置仍然能用，各设备下次更新订阅时会重新登记。",
    connections: "当前连接", loadConn: "查询当前连接", node: "节点", ip: "IP", lastSeen: "最近活动",
    dropAll: "断开全部连接", confirmDrop: "断开这个订阅在所有节点上的连接？", noConn: "没有连接",
    yes: "是", no: "否", loadFail: "加载失败",
  },
  en: {
    status: "Status", alerts: "Recent alerts", component: "Component", state: "State", message: "Details", updated: "Checked",
    ok: "OK", bad: "Failing", none: "Nothing yet", checkNow: "Check now", applyNow: "Write rules now", refreshGeo: "Refresh geodata",
    geoDone: "geosite {0}", notified: "Mailed",
    presets: "Preset rules", presetsHint: "Users can add them in “Rules” with one click; one condition per line, validated on save",
    name: "Name", conditions: "Conditions", sort: "Order", enabled: "Enabled", add: "Add", save: "Save", del: "Delete",
    edit: "Edit", cancel: "Cancel", confirmDel: "Delete it?",
    lookup: "Subscription", orderNo: "Order no.", find: "Find", account: "Account", expires: "Expires", panelUser: "Panel user",
    usage: "Traffic used", limit: "Traffic limit", online: "Last online", devicesLimit: "Device limit", unlimited: "Unlimited",
    rules: "Rules", myNode: "My node", ruleStatus: { none: "Not set", pending: "Waiting to be written", applied: "Active", error: "Error" },
    clearRules: "Clear rules", confirmClear: "Clear the node and all rules of this subscription?",
    devices: "Devices", hwid: "HWID", platform: "Platform", model: "Model", added: "Registered", delAll: "Remove all",
    confirmDelAll: "Remove all registrations? Imported configs keep working; each device registers again on its next subscription update.",
    connections: "Current connections", loadConn: "Query connections", node: "Node", ip: "IP", lastSeen: "Last seen",
    dropAll: "Drop all connections", confirmDrop: "Drop this subscription's connections on all nodes?", noConn: "No connections",
    yes: "Yes", no: "No", loadFail: "Failed to load",
  },
  ru: {
    status: "Состояние", alerts: "Последние оповещения", component: "Компонент", state: "Состояние", message: "Подробности",
    updated: "Проверено", ok: "Норма", bad: "Ошибка", none: "Пока пусто", checkNow: "Проверить", applyNow: "Записать правила",
    refreshGeo: "Обновить geo-данные", geoDone: "geosite {0}", notified: "Отправлено",
    presets: "Готовые правила", presetsHint: "Пользователи добавляют их в «Правилах» одним нажатием; условия по одному в строке, проверяются при сохранении",
    name: "Название", conditions: "Условия", sort: "Порядок", enabled: "Включено", add: "Добавить", save: "Сохранить",
    del: "Удалить", edit: "Изменить", cancel: "Отмена", confirmDel: "Удалить?",
    lookup: "Подписка", orderNo: "Номер заказа", find: "Найти", account: "Аккаунт", expires: "Истекает", panelUser: "Пользователь панели",
    usage: "Использовано", limit: "Лимит трафика", online: "Был в сети", devicesLimit: "Лимит устройств", unlimited: "Без ограничений",
    rules: "Правила", myNode: "Мой узел", ruleStatus: { none: "Не задано", pending: "Ждёт записи", applied: "Действует", error: "Ошибка" },
    clearRules: "Очистить правила", confirmClear: "Удалить узел и все правила этой подписки?",
    devices: "Устройства", hwid: "HWID", platform: "Платформа", model: "Модель", added: "Добавлено", delAll: "Удалить все",
    confirmDelAll: "Удалить все регистрации? Импортированные конфиги продолжат работать; устройства зарегистрируются снова при следующем обновлении подписки.",
    connections: "Текущие подключения", loadConn: "Запросить подключения", node: "Узел", ip: "IP", lastSeen: "Активность",
    dropAll: "Разорвать все подключения", confirmDrop: "Разорвать подключения этой подписки на всех узлах?", noConn: "Подключений нет",
    yes: "Да", no: "Нет", loadFail: "Не удалось загрузить",
  },
};

const CSS = `
.sb-rw{display:flex;flex-direction:column;gap:20px;color:#e4e4e7;font-size:14px}
.sb-rw h2{margin:0 0 4px;font-size:16px;font-weight:600}
.sb-rw h3{margin:16px 0 8px;font-size:14px;font-weight:600}
.sb-rw .card{background:#141417;border:1px solid #27272a;border-radius:12px;padding:18px}
.sb-rw table{width:100%;border-collapse:collapse}
.sb-rw th,.sb-rw td{text-align:left;padding:8px 10px;border-bottom:1px solid #27272a;vertical-align:top}
.sb-rw th{color:#a1a1aa;font-weight:500;font-size:12px}
.sb-rw .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;white-space:nowrap}
.sb-rw .ok{background:rgba(0,144,128,.16);color:#00c7b0}.sb-rw .bad{background:rgba(239,68,68,.15);color:#f87171}
.sb-rw .wait{background:rgba(234,179,8,.15);color:#facc15}
.sb-rw .muted{color:#71717a;font-size:12px}
.sb-rw .pre{white-space:pre-wrap;word-break:break-word}
.sb-rw .mono{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all}
.sb-rw button{background:#1e1e24;color:#e4e4e7;border:1px solid #3f3f46;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px}
.sb-rw button.primary{background:#009080;border-color:#009080;color:#fff}
.sb-rw button.danger{border-color:#7f1d1d;color:#f87171}
.sb-rw button:disabled{opacity:.5;cursor:default}
.sb-rw label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#a1a1aa}
.sb-rw input,.sb-rw textarea{background:#09090b;border:1px solid #3f3f46;border-radius:8px;color:#e4e4e7;padding:8px 10px;font:inherit}
.sb-rw input:focus,.sb-rw textarea:focus{outline:none;border-color:#009080}
.sb-rw .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;align-items:start}
.sb-rw .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sb-rw .head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.sb-rw .check{flex-direction:row;align-items:center;gap:8px;color:#e4e4e7}
.sb-rw input[type=checkbox]{accent-color:#009080}
.sb-rw .note{font-size:13px;min-height:18px}.sb-rw .note.err{color:#f87171}.sb-rw .note.good{color:#00c7b0}
.sb-rw .kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
.sb-rw .kv div span{display:block;color:#71717a;font-size:12px}
`;

function texts() {
  const tag = (document.documentElement.lang || "").toLowerCase();
  const lang = tag.split("-")[0];
  const key = Object.keys(TEXT).find((k) => k.toLowerCase() === tag || k.split("-")[0] === lang);
  return TEXT[key || "zh-CN"];
}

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

function errText(err, t) {
  const d = err && err.response && err.response.data && err.response.data.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map((x) => x.msg).join("; ");
  return t.loadFail;
}

// 时间按后台设置的时区和统一格式显示；宿主旧版本没有传 formatDateTime 时用浏览器格式。
let formatDateTime = (v) => new Date(v).toLocaleString();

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
  return h("table", {}, h("thead", {}, h("tr", {}, headers.map((x) => h("th", {}, x)))), h("tbody", {}, rows));
}

export function mount(container, ctx) {
  const api = ctx.api;
  if (ctx.formatDateTime) formatDateTime = ctx.formatDateTime;
  const t = texts();
  const base = "/v1/plugin/remnawave/admin";

  const style = h("style", {}, CSS);
  const root = h("div", { class: "sb-rw" });
  const statusCard = h("div", { class: "card" });
  const presetCard = h("div", { class: "card" });
  const lookupCard = h("div", { class: "card" });
  root.append(statusCard, lookupCard, presetCard);
  container.append(style, root);

  function note() {
    const el = h("div", { class: "note" });
    el.ok = (msg) => { el.className = "note good"; el.textContent = msg; };
    el.fail = (err) => { el.className = "note err"; el.textContent = typeof err === "string" ? err : errText(err, t); };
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

  // --- 状态 -----------------------------------------------------------------

  function renderStatus(data, msg) {
    const comps = data.components.length
      ? table([t.component, t.state, t.message, t.updated], data.components.map((c) => h("tr", {},
          h("td", {}, c.title),
          h("td", {}, h("span", { class: `badge ${c.ok ? "ok" : "bad"}` }, c.ok ? t.ok : t.bad)),
          h("td", { class: "pre" }, c.message),
          h("td", { class: "muted" }, fmtDate(c.updated_at)))))
      : h("div", { class: "muted" }, t.none);
    const alerts = data.alerts.length
      ? table(["", t.message, ""], data.alerts.map((a) => h("tr", {},
          h("td", { class: "muted" }, fmtDate(a.created_at)),
          h("td", {}, h("div", {}, a.title), h("div", { class: "pre muted" }, a.message)),
          h("td", { class: "muted" }, a.notified ? t.notified : ""))))
      : h("div", { class: "muted" }, t.none);
    const check = h("button", {}, t.checkNow);
    const apply = h("button", {}, t.applyNow);
    const geo = h("button", {}, t.refreshGeo);
    const status = msg || note();
    const run = (btn, path, after) => () => busy(btn, async () => {
      try {
        const { data: r } = await api.post(`${base}${path}`);
        if (after) after(r, status);
        else renderStatus(r, status);
      } catch (err) {
        status.fail(err);
      }
    });
    check.addEventListener("click", run(check, "/status/check"));
    apply.addEventListener("click", run(apply, "/routes/apply"));
    geo.addEventListener("click", run(geo, "/geodata/refresh", (r, n) => {
      n.ok([t.geoDone.replace("{0}", r.geosite), ...r.errors].join("; "));
    }));
    fill(statusCard, 
      h("div", { class: "head" }, h("h2", {}, t.status), h("div", { class: "row" }, check, apply, geo)),
      status, comps, h("h3", {}, t.alerts), alerts,
    );
  }

  async function loadStatus() {
    try {
      renderStatus((await api.get(`${base}/status`)).data);
    } catch (err) {
      const n = note();
      n.fail(err);
      fill(statusCard, h("h2", {}, t.status), n);
    }
  }

  // --- 预置规则 -------------------------------------------------------------

  function presetForm(preset, done) {
    const name = h("input", { value: preset ? preset.name : "", maxlength: 64 });
    const sort = h("input", { type: "number", value: preset ? preset.sort : 0 });
    const enabled = h("input", { type: "checkbox", checked: preset ? preset.enabled : true });
    const conds = h("textarea", { rows: 6, value: preset ? preset.conditions.join("\n") : "", placeholder: "geosite:netflix\ndomain:example.com" });
    const msg = note();
    const save = h("button", { class: "primary" }, t.save);
    save.addEventListener("click", () => busy(save, async () => {
      const body = {
        name: name.value.trim(),
        sort: Number(sort.value) || 0,
        enabled: enabled.checked,
        conditions: conds.value.split("\n").map((s) => s.trim()).filter(Boolean),
      };
      try {
        if (preset) await api.put(`${base}/presets/${preset.id}`, body);
        else await api.post(`${base}/presets`, body);
        done();
      } catch (err) {
        msg.fail(err);
      }
    }));
    return h("div", { class: "card", style: "margin-top:12px;background:#1e1e24" },
      h("div", { class: "grid" }, h("label", {}, t.name, name), h("label", {}, t.sort, sort),
        h("label", { class: "check" }, enabled, t.enabled)),
      h("label", { style: "margin-top:12px" }, t.conditions, conds),
      h("div", { class: "row", style: "margin-top:12px" }, save, h("button", { onclick: done }, t.cancel), msg));
  }

  async function loadPresets() {
    const msg = note();
    let items = [];
    try {
      items = (await api.get(`${base}/presets`)).data;
    } catch (err) {
      msg.fail(err);
    }
    const formSlot = h("div");
    const add = h("button", { class: "primary" }, t.add);
    add.addEventListener("click", () => fill(formSlot, presetForm(null, loadPresets)));
    const rows = items.map((p) => {
      const edit = h("button", {}, t.edit);
      edit.addEventListener("click", () => fill(formSlot, presetForm(p, loadPresets)));
      const del = h("button", { class: "danger" }, t.del);
      del.addEventListener("click", () => busy(del, async () => {
        if (!window.confirm(t.confirmDel)) return;
        try {
          await api.delete(`${base}/presets/${p.id}`);
          loadPresets();
        } catch (err) {
          msg.fail(err);
        }
      }));
      return h("tr", {},
        h("td", {}, p.name, p.enabled ? null : h("span", { class: "muted" }, ` (${t.bad})`)),
        h("td", { class: "mono" }, p.conditions.join(", ")),
        h("td", { class: "muted" }, p.sort),
        h("td", {}, h("div", { class: "row" }, edit, del)));
    });
    fill(presetCard, 
      h("div", { class: "head" }, h("div", {}, h("h2", {}, t.presets), h("div", { class: "muted" }, t.presetsHint)), add),
      msg,
      rows.length ? table([t.name, t.conditions, t.sort, ""], rows) : h("div", { class: "muted" }, t.none),
      formSlot,
    );
  }

  // --- 按订单号查看 ---------------------------------------------------------

  const orderInput = h("input", { type: "number", min: 1, placeholder: t.orderNo, style: "width:160px" });
  const findBtn = h("button", { class: "primary" }, t.find);
  const lookupMsg = note();
  const lookupBody = h("div");

  async function lookup() {
    const id = Number(orderInput.value);
    if (!id) return;
    lookupMsg.textContent = "";
    fill(lookupBody);
    try {
      const { data } = await api.get(`${base}/subscriptions/${id}`);
      renderSub(data);
    } catch (err) {
      lookupMsg.fail(err);
    }
  }
  findBtn.addEventListener("click", () => busy(findBtn, lookup));
  orderInput.addEventListener("keydown", (e) => { if (e.key === "Enter") busy(findBtn, lookup); });

  function renderSub(sub) {
    const u = sub.usage;
    const info = h("div", { class: "kv" },
      h("div", {}, h("span", {}, t.account), `#${sub.account_id}`),
      h("div", {}, h("span", {}, t.state), sub.status),
      h("div", {}, h("span", {}, t.expires), fmtDate(sub.expires_at)),
      h("div", {}, h("span", {}, t.panelUser), sub.username ? `${sub.username} (#${sub.panel_user_id})` : "—"),
      u && h("div", {}, h("span", {}, t.usage), fmtBytes(u.used_bytes)),
      u && h("div", {}, h("span", {}, t.limit), u.limit_bytes ? fmtBytes(u.limit_bytes) : t.unlimited),
      u && h("div", {}, h("span", {}, t.online), fmtDate(u.online_at)),
      u && h("div", {}, h("span", {}, t.devicesLimit), u.device_limit || t.unlimited),
    );
    const usageErr = sub.usage_error ? h("div", { class: "note err" }, sub.usage_error) : null;
    const rulesBox = h("div");
    const devBox = h("div");
    const connBox = h("div");
    fill(lookupBody, info, usageErr, h("h3", {}, t.rules), rulesBox, h("h3", {}, t.devices), devBox,
      h("h3", {}, t.connections), connBox);
    renderRules(sub.id, sub.rules, rulesBox);
    loadDevices(sub.id, devBox);
    renderConnIdle(sub.id, connBox);
  }

  function renderRules(id, r, box) {
    const cls = { applied: "ok", error: "bad", pending: "wait" }[r.status] || "";
    const clear = h("button", { class: "danger" }, t.clearRules);
    const msg = note();
    clear.addEventListener("click", () => busy(clear, async () => {
      if (!window.confirm(t.confirmClear)) return;
      try {
        renderRules(id, (await api.delete(`${base}/subscriptions/${id}/rules`)).data, box);
      } catch (err) {
        msg.fail(err);
      }
    }));
    const ob = r.outbound;
    fill(box, 
      h("div", { class: "row" }, h("span", { class: `badge ${cls}` }, t.ruleStatus[r.status] || r.status),
        h("span", { class: "mono muted" }, r.tag), r.error ? h("span", { class: "note err" }, r.error) : null,
        ob ? clear : null, msg),
      ob ? h("div", { style: "margin-top:8px" }, `${t.myNode}: `, h("span", { class: "mono" },
        `${ob.kind} ${ob.host}:${ob.port}`)) : null,
      r.rules.length ? table([t.name, t.conditions, t.enabled], r.rules.map((x) => h("tr", {},
        h("td", {}, x.name || "—"), h("td", { class: "mono" }, x.conditions.join(", ")),
        h("td", {}, x.enabled ? t.yes : t.no)))) : null,
    );
  }

  async function loadDevices(id, box) {
    const msg = note();
    let devices = [];
    try {
      devices = (await api.get(`${base}/subscriptions/${id}/devices`)).data.devices;
    } catch (err) {
      msg.fail(err);
      fill(box, msg);
      return;
    }
    const remove = (btn, path, confirmText) => () => busy(btn, async () => {
      if (!window.confirm(confirmText)) return;
      try {
        await api.delete(`${base}/subscriptions/${id}/devices${path}`);
        loadDevices(id, box);
      } catch (err) {
        msg.fail(err);
      }
    });
    const delAll = h("button", { class: "danger" }, t.delAll);
    delAll.addEventListener("click", remove(delAll, "", t.confirmDelAll));
    const rows = devices.map((d) => {
      const del = h("button", { class: "danger" }, t.del);
      del.addEventListener("click", remove(del, `/${encodeURIComponent(d.hwid)}`, t.confirmDel));
      return h("tr", {},
        h("td", { class: "mono" }, d.hwid),
        h("td", {}, [d.platform, d.os_version].filter(Boolean).join(" ") || "—"),
        h("td", {}, d.model || "—"),
        h("td", { class: "muted" }, fmtDate(d.created_at)),
        h("td", {}, del));
    });
    fill(box, 
      rows.length ? table([t.hwid, t.platform, t.model, t.added, ""], rows) : h("div", { class: "muted" }, t.none),
      rows.length ? h("div", { class: "row", style: "margin-top:8px" }, delAll, msg) : msg,
    );
  }

  function renderConnIdle(id, box) {
    const load = h("button", {}, t.loadConn);
    const msg = note();
    load.addEventListener("click", () => busy(load, async () => {
      try {
        renderConn(id, (await api.get(`${base}/subscriptions/${id}/connections`)).data, box);
      } catch (err) {
        msg.fail(err);
      }
    }));
    fill(box, h("div", { class: "row" }, load, msg));
  }

  function renderConn(id, data, box) {
    const msg = note();
    const drop = h("button", { class: "danger" }, t.dropAll);
    drop.addEventListener("click", () => busy(drop, async () => {
      if (!window.confirm(t.confirmDrop)) return;
      try {
        await api.post(`${base}/subscriptions/${id}/connections/drop`);
        renderConnIdle(id, box);
      } catch (err) {
        msg.fail(err);
      }
    }));
    const rows = data.nodes.flatMap((n) => n.ips.map((ip) => h("tr", {},
      h("td", {}, n.name), h("td", { class: "mono" }, ip.ip), h("td", { class: "muted" }, fmtDate(ip.last_seen)))));
    fill(box, 
      rows.length ? table([t.node, t.ip, t.lastSeen], rows) : h("div", { class: "muted" }, t.noConn),
      h("div", { class: "row", style: "margin-top:8px" }, rows.length ? drop : null, msg),
    );
  }

  fill(lookupCard, h("div", { class: "head" }, h("h2", {}, t.lookup),
    h("div", { class: "row" }, orderInput, findBtn)), lookupMsg, lookupBody);

  loadStatus();
  loadPresets();

  return () => {
    style.remove();
    root.remove();
  };
}
