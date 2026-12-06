// 订阅插件的后台页面：面板连接参数和自定义路由设置。
// 普通 ES 模块，不需要构建：mount(container, { api })，api 是后台的 axios 实例。
// 语言跟随后台界面（sb-i18n 会把当前语言写到 <html lang>）。

const TEXT = {
  "zh-CN": {
    panel: "订阅面板", routing: "自定义路由", save: "保存", saved: "已保存", test: "测试连接",
    testOk: "连接成功，延迟 {0} ms", url: "面板地址", token: "API 令牌", tokenSet: "已设置，留空不修改",
    subBase: "订阅链接域名", subBaseHint: "用户看到的订阅链接使用此域名，默认是站点地址", prefix: "面板用户名前缀",
    squads: "内部分组 UUID（逗号分隔，留空用面板默认）", syncMinutes: "同步间隔（分钟）", enabled: "允许用户自定义路由",
    applyMinutes: "合并生效间隔（分钟，0 = 立即）", profiles: "写入的配置档（不选 = 全部）",
    geosite: "允许的 geosite 列表（每行一个，必须在节点上真实存在）", geoip: "允许的 geoip 列表（每行一个）",
    loadFail: "加载失败",
  },
  en: {
    panel: "Subscription panel", routing: "Custom routing", save: "Save", saved: "Saved", test: "Test connection",
    testOk: "Connected, latency {0} ms", url: "Panel URL", token: "API token", tokenSet: "Set; leave empty to keep",
    subBase: "Subscription link domain", subBaseHint: "Users see this domain in their subscription link; defaults to the site URL",
    prefix: "Panel username prefix", squads: "Internal squad UUIDs (comma-separated; empty = panel default)",
    syncMinutes: "Sync interval, minutes", enabled: "Allow users to set their own routes",
    applyMinutes: "Apply interval, minutes (0 = immediately)", profiles: "Config profiles to write (none selected = all)",
    geosite: "Allowed geosite lists (one per line; must exist on the nodes)", geoip: "Allowed geoip lists (one per line)",
    loadFail: "Failed to load",
  },
  ru: {
    panel: "Панель подписок", routing: "Пользовательская маршрутизация", save: "Сохранить", saved: "Сохранено",
    test: "Проверить подключение", testOk: "Подключение есть, задержка {0} мс", url: "Адрес панели", token: "API-токен",
    tokenSet: "Задан; оставьте пустым, чтобы не менять", subBase: "Домен ссылок подписки",
    subBaseHint: "Этот домен пользователи видят в ссылке подписки; по умолчанию — адрес сайта",
    prefix: "Префикс имён в панели", squads: "UUID внутренних сквадов (через запятую; пусто — по умолчанию панели)",
    syncMinutes: "Интервал синхронизации, мин", enabled: "Разрешить пользователям свои маршруты",
    applyMinutes: "Интервал применения, мин (0 — сразу)", profiles: "Профили конфигурации (ничего не выбрано — все)",
    geosite: "Разрешённые списки geosite (по одному в строке; только существующие на узлах)",
    geoip: "Разрешённые списки geoip (по одному в строке)", loadFail: "Не удалось загрузить",
  },
};

const CSS = `
.sb-sub{display:flex;flex-direction:column;gap:20px;color:#e4e4e7;font-size:14px}
.sb-sub h2{margin:0 0 12px;font-size:16px;font-weight:600}
.sb-sub .card{background:#141417;border:1px solid #27272a;border-radius:12px;padding:18px}
.sb-sub table{width:100%;border-collapse:collapse}
.sb-sub th,.sb-sub td{text-align:left;padding:8px 10px;border-bottom:1px solid #27272a;vertical-align:top}
.sb-sub th{color:#a1a1aa;font-weight:500;font-size:12px}
.sb-sub .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}
.sb-sub .ok{background:rgba(0,144,128,.16);color:#00c7b0}.sb-sub .bad{background:rgba(239,68,68,.15);color:#f87171}
.sb-sub .muted{color:#71717a;font-size:12px}
.sb-sub button{background:#1e1e24;color:#e4e4e7;border:1px solid #3f3f46;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px}
.sb-sub button.primary{background:#009080;border-color:#009080;color:#fff}
.sb-sub button:disabled{opacity:.5;cursor:default}
.sb-sub label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#a1a1aa}
.sb-sub input,.sb-sub textarea{background:#09090b;border:1px solid #3f3f46;border-radius:8px;color:#e4e4e7;padding:8px 10px;font:inherit}
.sb-sub input:focus,.sb-sub textarea:focus{outline:none;border-color:#009080}
.sb-sub .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;align-items:start}
.sb-sub .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sb-sub .check{flex-direction:row;align-items:center;gap:8px;color:#e4e4e7}
.sb-sub pre{background:#09090b;border:1px solid #27272a;border-radius:8px;padding:12px;max-height:420px;overflow:auto;font-size:12px;white-space:pre-wrap;word-break:break-all}
.sb-sub .note{font-size:13px;min-height:18px}.sb-sub .note.err{color:#f87171}.sb-sub .note.good{color:#00c7b0}
.sb-sub a.trace{color:#00c7b0;cursor:pointer;font-family:monospace;font-size:12px}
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
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function errText(err, t) {
  const d = err && err.response && err.response.data && err.response.data.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map((x) => x.msg).join("; ");
  return t.loadFail;
}

export function mount(container, ctx) {
  const api = ctx.api;
  const t = texts();
  const base = "/v1/plugin/subscription/admin";

  const style = h("style", {}, CSS);
  const root = h("div", { class: "sb-sub" });
  const panelCard = h("div", { class: "card" });
  const routingCard = h("div", { class: "card" });
  root.append(panelCard, routingCard);
  container.append(style, root);

  function field(label, input, hint) {
    return h("label", {}, label, input, hint ? h("span", { class: "muted" }, hint) : null);
  }

  async function loadPanel() {
    const note = h("div", { class: "note" });
    try {
      const { data } = await api.get(`${base}/panel`);
      const url = h("input", { value: data.url || "", placeholder: "https://panel.example.com" });
      const token = h("input", { type: "password", autocomplete: "new-password", placeholder: data.token_set ? t.tokenSet : "" });
      const subBase = h("input", { value: data.sub_base_url || "" });
      const prefix = h("input", { value: data.username_prefix || "sb", maxlength: 8 });
      const squads = h("input", { value: (data.squads || []).join(", ") });
      const sync = h("input", { type: "number", min: 1, max: 1440, value: data.sync_minutes });
      const save = async () => {
        const body = {
          url: url.value.trim(),
          sub_base_url: subBase.value.trim(),
          username_prefix: prefix.value.trim(),
          squads: squads.value.split(",").map((s) => s.trim()).filter(Boolean),
          sync_minutes: Number(sync.value) || 5,
        };
        if (token.value.trim()) body.token = token.value.trim();
        try {
          await api.put(`${base}/panel`, body);
          token.value = "";
          note.className = "note good";
          note.textContent = t.saved;
        } catch (err) {
          note.className = "note err";
          note.textContent = errText(err, t);
        }
      };
      const test = async () => {
        try {
          const { data: r } = await api.post(`${base}/panel/test`);
          note.className = "note good";
          note.textContent = t.testOk.replace("{0}", r.latency_ms);
        } catch (err) {
          note.className = "note err";
          note.textContent = errText(err, t);
        }
      };
      panelCard.replaceChildren(
        h("h2", {}, t.panel),
        h("div", { class: "grid" },
          field(t.url, url), field(t.token, token), field(t.subBase, subBase, t.subBaseHint),
          field(t.prefix, prefix), field(t.squads, squads), field(t.syncMinutes, sync)),
        h("div", { class: "row", style: "margin-top:12px" },
          h("button", { class: "primary", onclick: save }, t.save), h("button", { onclick: test }, t.test), note),
      );
    } catch (err) {
      panelCard.replaceChildren(h("h2", {}, t.panel), h("div", { class: "note err" }, errText(err, t)));
    }
  }

  async function loadRouting() {
    const note = h("div", { class: "note" });
    try {
      const { data } = await api.get(`${base}/routing`);
      let profiles = [];
      try {
        profiles = (await api.get(`${base}/routing/profiles`)).data;
      } catch {
        profiles = data.profiles.map((uuid) => ({ uuid, name: uuid }));
      }
      const enabled = h("input", { type: "checkbox", checked: data.enabled });
      const minutes = h("input", { type: "number", min: 0, max: 1440, value: data.apply_minutes });
      const boxes = profiles.map((p) => {
        const cb = h("input", { type: "checkbox", value: p.uuid, checked: data.profiles.includes(p.uuid) });
        return h("label", { class: "check" }, cb, p.name || p.uuid);
      });
      const geosite = h("textarea", { rows: 8 }, data.geosite.join("\n"));
      const geoip = h("textarea", { rows: 8 }, data.geoip.join("\n"));
      const lines = (el) => el.value.split("\n").map((s) => s.trim().toLowerCase()).filter(Boolean);
      const save = async () => {
        try {
          await api.put(`${base}/routing`, {
            enabled: enabled.checked,
            apply_minutes: Number(minutes.value) || 0,
            profiles: boxes.map((b) => b.querySelector("input")).filter((i) => i.checked).map((i) => i.value),
            geosite: lines(geosite),
            geoip: lines(geoip),
          });
          note.className = "note good";
          note.textContent = t.saved;
        } catch (err) {
          note.className = "note err";
          note.textContent = errText(err, t);
        }
      };
      routingCard.replaceChildren(
        h("h2", {}, t.routing),
        h("div", { class: "grid" },
          h("label", { class: "check" }, enabled, t.enabled),
          field(t.applyMinutes, minutes)),
        h("div", { style: "margin-top:12px" }, h("div", { class: "muted" }, t.profiles), h("div", { class: "row" }, ...boxes)),
        h("div", { class: "grid", style: "margin-top:12px" }, field(t.geosite, geosite), field(t.geoip, geoip)),
        h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "primary", onclick: save }, t.save), note),
      );
    } catch (err) {
      routingCard.replaceChildren(h("h2", {}, t.routing), h("div", { class: "note err" }, errText(err, t)));
    }
  }

  loadPanel();
  loadRouting();

  return () => {
    style.remove();
    root.remove();
  };
}
