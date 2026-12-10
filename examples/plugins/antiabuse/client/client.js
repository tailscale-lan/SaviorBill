// 防薅羊毛插件的表单小组件（普通 ES 模块，不需要构建）。
// 个人中心在注册、登录、下单表单里调用元素类上的静态方法 prepareForm、formSlot，
// 约定见 SBPersonalAccountClient 的 src/plugins/widgets.ts。
//
// 元素插入表单后立即在后台解题（ALTCHA 兼容的工作量证明），解出后发出
// sb-plugin-fields 事件，表单把 { altcha, fp } 放进请求体的 plugin_fields.antiabuse。
// 后台选了 Cloudflare Turnstile 时改为显示 Turnstile 小组件，字段是 { turnstile, fp }。
// fp 是设备指纹（浏览器特征的 SHA-256），用来关联同一个人的多个账号；
// 只收集指纹、不需要人机验证的表单里，元素不显示。
// 每道题只能用一次：表单提交后元素会被重新插入，重新解一道。
// 宿主在元素上设置 data-slot、data-guest、data-rejected（见 form-widgets.tsx）。

const BASE = "/plugin/antiabuse";
const TAG = "sb-antiabuse";

const TEXT = {
  "zh-CN": { checking: "正在进行人机验证…", done: "人机验证已通过", failed: "人机验证失败", retry: "重试" },
  en: { checking: "Checking that you are human…", done: "Human check passed", failed: "Human check failed", retry: "Retry" },
  ru: { checking: "Проверяем, что вы не робот…", done: "Проверка пройдена", failed: "Проверка не удалась", retry: "Повторить" },
};

const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let ctx = null;
let config = null;
let turnstileLoading = null;

// Turnstile 脚本整页只加载一次。
function loadTurnstile() {
  if (!turnstileLoading) {
    turnstileLoading = new Promise((resolve, reject) => {
      if (window.turnstile) return resolve(window.turnstile);
      const script = document.createElement("script");
      script.src = TURNSTILE_SCRIPT;
      script.async = true;
      script.onload = () => resolve(window.turnstile);
      script.onerror = () => {
        turnstileLoading = null;
        reject(new Error("Turnstile script failed to load"));
      };
      document.head.append(script);
    });
  }
  return turnstileLoading;
}

function t(key) {
  const lang = ctx?.locale || "en";
  const dict = TEXT[lang] || TEXT[lang.split("-")[0]] || TEXT.en;
  return dict[key];
}

// ---- SHA-256：优先用 WebCrypto；纯 http 部署下 crypto.subtle 不可用，退回纯 JS 实现 ----

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Js(bytes) {
  const len = bytes.length;
  const blocks = Math.ceil((len + 9) / 64);
  const buf = new Uint8Array(blocks * 64);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 4, len * 8);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < buf.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

const encoder = new TextEncoder();

async function sha256Hex(text) {
  const bytes = encoder.encode(text);
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    let out = "";
    for (const b of digest) out += b.toString(16).padStart(2, "0");
    return out;
  }
  return sha256Js(bytes);
}

async function solve(challenge, signal) {
  for (let n = 0; n <= challenge.maxnumber; n++) {
    if (signal.aborted) return null;
    if ((await sha256Hex(challenge.salt + n)) === challenge.challenge) return n;
    // 纯 JS 实现是同步的，定期让出主线程，免得输入框卡住。
    if (n % 2000 === 1999) await new Promise((r) => setTimeout(r, 0));
  }
  return null;
}

// 某个表单是否要人机验证。state.rejected：上次提交被本插件拒绝（例如登录输错几次后），总是要。
function needsCaptcha(slot, state) {
  if (state?.rejected) return true;
  if (!config) return false;
  if (slot === "register") return !!config.register;
  if (slot === "login") return !!config.login;
  if (slot === "checkout") return config.checkout === "all" || (config.checkout === "guest" && !!state?.guest);
  return false;
}

// ---- 设备指纹：浏览器特征的哈希，同一浏览器多个账号会得到同一个值 ----

function canvasSample() {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 40;
    const g = canvas.getContext("2d");
    g.textBaseline = "top";
    g.font = "16px Arial";
    g.fillStyle = "#f60";
    g.fillRect(100, 1, 62, 20);
    g.fillStyle = "#069";
    g.fillText("SaviorBill \u{1F512} 防薅", 2, 15);
    return canvas.toDataURL();
  } catch {
    return "";
  }
}

function webglRenderer() {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
    return ext ? `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)}|${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}` : "";
  } catch {
    return "";
  }
}

let fingerprintCache = null;

function deviceFingerprint() {
  if (!fingerprintCache) {
    const n = navigator;
    const parts = [
      n.userAgent, n.language, (n.languages || []).join(","), n.platform, n.hardwareConcurrency, n.deviceMemory,
      n.maxTouchPoints, screen.width, screen.height, screen.colorDepth, window.devicePixelRatio,
      Intl.DateTimeFormat().resolvedOptions().timeZone, webglRenderer(), canvasSample(),
    ];
    fingerprintCache = sha256Hex(parts.join("\u001f"));
  }
  return fingerprintCache;
}

// ---- 元素 ----

const STYLE = `
:host { display: block; }
:host([hidden]) { display: none; }
.box[hidden] { display: none; }
.box { display: flex; align-items: center; gap: 10px; box-sizing: border-box; min-height: 44px; padding: 0 14px; border-radius: 12px;
  border: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.03); color: #a1a1aa; font-size: 13px; }
.box.ok { color: #00c7b0; border-color: rgba(0,199,176,.25); }
.box.err { color: #f87171; border-color: rgba(248,113,113,.25); }
.icon { width: 16px; height: 16px; flex: none; }
.spin { border: 2px solid rgba(255,255,255,.15); border-top-color: #00c7b0; border-radius: 50%; animation: s 0.8s linear infinite; }
@keyframes s { to { transform: rotate(360deg); } }
.text { flex: 1; }
button { background: none; border: 0; color: #00c7b0; cursor: pointer; font: inherit; padding: 0; }
`;

class AntiabuseWidget extends HTMLElement {
  /** 表单页加载时调用一次：读取哪些表单要显示人机验证。 */
  static async prepareForm(context) {
    ctx = context;
    config = await context.api.get(`${BASE}/config`);
  }

  /**
   * 是否在某个表单里显示。state.rejected 表示上次提交被本插件拒绝
   * （例如登录输错几次后服务端开始要求验证），此时总是显示。
   */
  static formSlot(slot, state) {
    if (needsCaptcha(slot, state)) return true;
    return !!config?.fingerprint && (slot === "register" || slot === "checkout");
  }

  constructor() {
    super();
    // Turnstile 的 iframe 放在元素自己的子节点里（通过 slot 显示），不放进 shadow DOM。
    this.attachShadow({ mode: "open" }).innerHTML =
      `<style>${STYLE}</style><div class="box" role="status" aria-live="polite"></div><slot></slot>`;
    this.box = this.shadowRoot.querySelector(".box");
    this.abort = null;
    this.turnstileId = null;
  }

  connectedCallback() {
    const state = { guest: this.dataset.guest === "1", rejected: this.dataset.rejected === "1" };
    this.captcha = needsCaptcha(this.dataset.slot, state);
    this.hidden = !this.captcha;
    this.reset();
  }

  disconnectedCallback() {
    this.abort?.abort();
    this.removeTurnstile();
  }

  removeTurnstile() {
    if (this.turnstileId !== null) window.turnstile?.remove(this.turnstileId);
    this.turnstileId = null;
    this.replaceChildren();
  }

  emit(fields) {
    this.dispatchEvent(new CustomEvent("sb-plugin-fields", { detail: fields, bubbles: true }));
  }

  render(state) {
    this.box.hidden = false;
    this.box.className = `box${state === "done" ? " ok" : state === "failed" ? " err" : ""}`;
    this.box.textContent = "";
    const icon = document.createElement("span");
    icon.className = state === "checking" ? "icon spin" : "icon";
    icon.textContent = state === "done" ? "✓" : state === "failed" ? "!" : "";
    const text = document.createElement("span");
    text.className = "text";
    text.textContent = t(state);
    this.box.append(icon, text);
    if (state === "failed") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = t("retry");
      retry.onclick = () => this.reset();
      this.box.append(retry);
    }
  }

  /** 重新生成字段：指纹，需要时再解一道人机验证题（题目只能用一次）。 */
  async reset() {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    this.emit({});
    const fp = config?.fingerprint ? await deviceFingerprint().catch(() => undefined) : undefined;
    if (!this.captcha) {
      if (!abort.signal.aborted) this.emit({ fp: fp || "" });
      return;
    }
    if (config?.provider === "turnstile") {
      await this.showTurnstile(fp, abort.signal);
      return;
    }
    this.render("checking");
    try {
      const challenge = await ctx.api.get(`${BASE}/challenge`);
      const number = await solve(challenge, abort.signal);
      if (abort.signal.aborted) return;
      if (number === null) throw new Error("no solution");
      const { algorithm, challenge: ch, salt, signature } = challenge;
      const altcha = btoa(JSON.stringify({ algorithm, challenge: ch, number, salt, signature }));
      this.emit(fp ? { altcha, fp } : { altcha });
      this.render("done");
    } catch (err) {
      if (abort.signal.aborted) return;
      console.error("antiabuse check failed", err);
      this.render("failed");
    }
  }

  /** Turnstile：令牌只能用一次、5 分钟过期，过期后小组件自己刷新，这里先清掉字段。 */
  async showTurnstile(fp, signal) {
    this.removeTurnstile();
    this.box.hidden = true;
    const withFp = (fields) => (fp ? { ...fields, fp } : fields);
    try {
      const turnstile = await loadTurnstile();
      if (signal.aborted) return;
      const host = document.createElement("div");
      this.append(host);
      this.turnstileId = turnstile.render(host, {
        sitekey: config.site_key,
        // 服务端核对 action，令牌只能用在发出它的表单。
        action: this.dataset.slot,
        theme: "dark",
        size: "flexible",
        language: (ctx?.locale || "auto").toLowerCase(),
        callback: (token) => this.emit(withFp({ turnstile: token })),
        "expired-callback": () => this.emit({}),
        "error-callback": () => {
          this.emit({});
          this.render("failed");
        },
      });
    } catch (err) {
      if (signal.aborted) return;
      console.error("antiabuse turnstile failed", err);
      this.render("failed");
    }
  }
}

if (!customElements.get(TAG)) customElements.define(TAG, AntiabuseWidget);
