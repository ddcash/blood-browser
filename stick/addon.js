// What an extension sees as `chrome` and `browser`: in its own pages, and beside the page in a website.
// Storage, messages and tabs go to wire.blood; an absent function answers nothing instead of failing.
(() => {
  const mark = Symbol.for("blood.addon"), had = globalThis[mark];
  if (had) return;
  const { id, key, manifest: source, words, send, alarms: slept = [] } = globalThis.__bloodAddon;
  delete globalThis.__bloodAddon;
  const page = !send, base = `https://${id}.ext.blood/`, manifest = JSON.parse(source), realFetch = globalThis.fetch;
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  let last = 0, rest = () => {};
  const waiting = new Map();
  /** Asks the browser's own program. */
  const ask = page
    ? async (op, more = {}) => {
      for (let i = 0; ; i++) {
        const r = await realFetch(base + "__call", { method: "POST", body: JSON.stringify({ ...more, op, key }) });
        // It does not know this page yet.
        if (r.status !== 409 || i > 50) return r.json();
        await new Promise((go) => setTimeout(go, 100));
      }
    }
    : (op, more = {}) => new Promise((r) => { waiting.set(++last, r); send(JSON.stringify({ ...more, op, n: last })); });

  class Ev {
    list = new Set();
    addListener(f) { if (typeof f === "function") this.list.add(f); }
    removeListener(f) { this.list.delete(f); }
    hasListener(f) { return this.list.has(f); }
    hasListeners() { return this.list.size > 0; }
    fire(...a) { return [...this.list].map((f) => { try { return f(...a); } catch (e) { console.error(e); } }); }
  }
  /** Both ways of calling: with a function at the end, or with a promise. */
  const both = (f) => (...a) => {
    const done = typeof a.at(-1) === "function" ? a.pop() : null;
    const p = (async () => f(...a))();
    if (!done) return p;
    p.then((v) => done(v), (e) => { runtime.lastError = { message: e.message }; try { done(); } finally { runtime.lastError = undefined; } });
  };
  /** A part of the interface: what is there, and quiet answers for the rest. */
  const part = (there) => new Proxy(there, {
    get: (o, k) => {
      if (k in o || typeof k !== "string" || k === "then" || k === "toJSON") return o[k];
      return (o[k] = /^on[A-Z]/.test(k) ? new Ev() : both(() => (/^(getAll|search|query)|List$|Rules$/.test(k) ? [] : undefined)));
    },
  });

  // --- messages ---
  const onMessage = new Ev(), onConnect = new Ev(), replies = new Map(), ports = new Map();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const cast = async (to, data) => {
    for (let i = 0; ; i++) {
      const { count } = await ask("cast", { ...to, data });
      if (count > 0) return count;
      // Its background page is still starting.
      if (count === 0 || i > 100) throw new Error("Could not establish connection. Receiving end does not exist.");
      await wait(150);
    }
  };
  const own = () => ({ url: location.href, origin: location.origin });
  const post = async (to, message) => {
    const n = crypto.getRandomValues(new Uint32Array(2)).join("-");
    const got = new Promise((done, fail) => replies.set(n, { done, fail, left: Infinity }));
    try {
      const count = await cast(to, { kind: "message", n, message: copy(message) ?? null, by: own() });
      const r = replies.get(n);
      if (r) { r.left = count - (r.none ?? 0); if (r.left <= 0) r.done(); }
      return await got;
    } finally { replies.delete(n); }
  };
  const sender = (from, by) => ({ id, url: by.url, origin: by.origin, frameId: from.top ? 0 : 1, ...(from.tab ? { tab: from.tab } : {}) });
  const port = (n, name, to, who) => {
    const p = {
      name, sender: who, onMessage: new Ev(), onDisconnect: new Ev(),
      postMessage(message) { p.ready.then(() => ask("tell", { at: p.at, data: { kind: "said", n, message: copy(message) ?? null } })); },
      disconnect() { if (ports.delete(n)) p.ready.then(() => ask("tell", { at: p.at, data: { kind: "bye", n } })); },
      at: to, ready: Promise.resolve(),
    };
    ports.set(n, p);
    return p;
  };
  const connect = (to, name = "") => {
    const n = crypto.getRandomValues(new Uint32Array(2)).join("-"), p = port(n, name);
    p.ready = new Promise((r) => (p.found = r));
    cast(to, { kind: "open", n, name, by: own() }).catch((e) => { ports.delete(n); runtime.lastError = { message: e.message }; p.onDisconnect.fire(p); runtime.lastError = undefined; });
    return p;
  };
  const heard = ({ from, data: d }) => {
    if (d.kind === "message") {
      let answered = false;
      const reply = (value) => { if (!answered) { answered = true; ask("tell", { at: from.at, data: { kind: "reply", n: d.n, value: copy(value) ?? null } }); } };
      const got = onMessage.fire(d.message, sender(from, d.by), reply);
      const later = got.find((r) => typeof r?.then === "function");
      if (later) later.then(reply, (e) => { if (!answered) { answered = true; ask("tell", { at: from.at, data: { kind: "reply", n: d.n, error: String(e?.message ?? e) } }); } });
      else if (!answered && !got.includes(true)) ask("tell", { at: from.at, data: { kind: "none", n: d.n } });
    } else if (d.kind === "reply") { const r = replies.get(d.n); if (d.error) r?.fail(new Error(d.error)); else r?.done(d.value ?? undefined); }
    else if (d.kind === "none") { const r = replies.get(d.n); if (r) { r.none = (r.none ?? 0) + 1; if (--r.left <= 0) r.done(); } }
    else if (d.kind === "open") {
      if (!onConnect.hasListeners()) return;
      const p = port(d.n, d.name, from.at, sender(from, d.by));
      ask("tell", { at: from.at, data: { kind: "found", n: d.n } });
      onConnect.fire(p);
    } else if (d.kind === "found") { const p = ports.get(d.n); if (p && !p.at) { p.at = from.at; p.found(); } }
    else if (d.kind === "said") { const p = ports.get(d.n); p?.onMessage.fire(d.message, p); }
    else if (d.kind === "bye") { const p = ports.get(d.n); if (ports.delete(d.n)) p.onDisconnect.fire(p); }
  };
  addEventListener("pagehide", () => { for (const p of [...ports.values()]) p.disconnect(); });

  // --- storage ---
  const onChanged = new Ev(), areas = {};
  const area = (name) => {
    let all, changed = new Ev();
    const load = () => (all ??= ask("load", { area: name }).then((v) => v ?? {}));
    const pick = (o, keys) => {
      if (keys === null || keys === undefined) return copy(o);
      if (typeof keys === "string") keys = [keys];
      const out = {};
      if (Array.isArray(keys)) { for (const k of keys) if (Object.hasOwn(o, k)) out[k] = copy(o[k]); }
      else for (const [k, v] of Object.entries(keys)) out[k] = Object.hasOwn(o, k) ? copy(o[k]) : v;
      return out;
    };
    const change = async (set, del) => {
      const o = await load();
      apply(o, set, del);
      await ask("save", { area: name, set, del });
    };
    const apply = (o, set, del) => {
      const what = {};
      for (const [k, v] of Object.entries(set)) if (JSON.stringify(o[k]) !== JSON.stringify(v)) { what[k] = { newValue: copy(v), ...(k in o ? { oldValue: o[k] } : {}) }; o[k] = v; }
      for (const k of del) if (k in o) { what[k] = { oldValue: o[k] }; delete o[k]; }
      if (Object.keys(what).length) setTimeout(() => { onChanged.fire(what, name); changed.fire(what, name); });
    };
    areas[name] = async (set, del) => apply(await load(), set, del);
    return {
      get: both(async (keys) => pick(await load(), keys)), set: both((o) => change(copy(o), [])),
      remove: both((k) => change({}, [k].flat())), clear: both(async () => change({}, Object.keys(await load()))),
      getKeys: both(async () => Object.keys(await load())), getBytesInUse: both(async (k) => JSON.stringify(pick(await load(), k)).length),
      setAccessLevel: both(() => undefined), onChanged: changed, QUOTA_BYTES: 10485760, QUOTA_BYTES_PER_ITEM: 8192, MAX_ITEMS: 512,
    };
  };

  // --- the interface ---
  const low = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k.toLowerCase(), v])), texts = low(JSON.parse(words || "{}"));
  const message = (name, given = []) => {
    if (name === "@@extension_id") return id;
    if (name === "@@ui_locale") return "en";
    if (name.startsWith("@@bidi")) return /reversed|end/.test(name) ? (/dir/.test(name) ? "rtl" : "right") : /dir/.test(name) ? "ltr" : "left";
    const t = texts[name.toLowerCase()], subs = [given].flat().map(String);
    if (!t) return "";
    const fill = (s) => s.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "");
    return fill(t.message.replace(/\$([A-Za-z0-9_@]+)\$/g, (all, n) => (low(t.placeholders)[n.toLowerCase()] ? fill(low(t.placeholders)[n.toLowerCase()].content) : all))).replace(/\$\$/g, "$");
  };
  const runtime = part({
    id, onMessage, onConnect, onMessageExternal: new Ev(), onConnectExternal: new Ev(), onInstalled: new Ev(), onStartup: new Ev(),
    getURL: (p = "") => base + String(p).replace(/^\//, ""), getManifest: () => copy(manifest),
    sendMessage: both((...a) => post({}, typeof a[0] === "string" && a.length > 1 && a[0] === id ? a[1] : a[0])),
    connect: (...a) => connect({}, a.find((x) => x && typeof x === "object")?.name),
    getPlatformInfo: both(() => ({ os: "linux", arch: "arm64", nacl_arch: "arm" })), getBrowserInfo: both(() => ({ name: "Blood", vendor: "Blood", version: "0", buildID: "" })),
    openOptionsPage: both(() => ask("open", { url: runtime.getURL(manifest.options_ui?.page ?? manifest.options_page) })),
    connectNative: () => { const p = port("native", ""); setTimeout(() => p.onDisconnect.fire(p)); return p; }, sendNativeMessage: both(() => { throw new Error("Not on this device."); }),
    getContexts: both(() => []), getBackgroundPage: both(() => null), reload: () => location.reload(), setUninstallURL: both(() => undefined),
    OnInstalledReason: { INSTALL: "install", UPDATE: "update" }, PlatformOs: { LINUX: "linux", ANDROID: "android", MAC: "mac", WIN: "win" }, ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
  });
  // The proxy above would make up a function for it.
  runtime.lastError = undefined;
  const storage = part({ local: area("local"), sync: area("sync"), session: area("session"), managed: { get: both((k) => (k && typeof k === "object" && !Array.isArray(k) ? k : {})), onChanged: new Ev() }, onChanged });
  const i18n = { getMessage: message, getUILanguage: () => "en", getAcceptLanguages: both(() => ["en"]), detectLanguage: both(() => ({ isReliable: false, languages: [] })) };
  const extension = { getURL: runtime.getURL, inIncognitoContext: false, getBackgroundPage: () => null, getViews: () => (page ? [globalThis] : []), isAllowedIncognitoAccess: both(() => false), isAllowedFileSchemeAccess: both(() => false) };
  const api = { runtime, storage, i18n, extension };

  if (page) {
    const has = (t, p) => { try { return new RegExp("^" + (p === "<all_urls>" ? "https?://.*" : p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/^\*:/, "https?:").replace(/\\?\/\\?\/\*\\\./, "//([^/]+\\.)?").replace(/\*/g, ".*")) + "$").test(t); } catch { return false; } };
    const query = async (q = {}) => (await ask("tabs")).filter((t) => (q.active === undefined || t.active === q.active) && (!q.url || [q.url].flat().some((p) => has(t.url, p))));
    const current = async (n) => n ?? (await query({ active: true }))[0]?.id;
    const run = async (o) => { const r = await ask("run", o); if (r.error) throw new Error(r.error); return r.list; };
    const old = (what) => both(async (...a) => {
      const [n, d] = typeof a[0] === "object" && a[0] ? [undefined, a[0]] : a;
      const list = await run({ tab: await current(n), all: !!d.allFrames, ...(what === "js" ? { files: d.file ? [d.file] : [], code: d.code ?? "" } : { css: d.code ?? "", cssFiles: d.file ? [d.file] : [] }) });
      return list.map((r) => r.result);
    });
    const tabs = part({
      TAB_ID_NONE: -1, query: both(query), get: both(async (n) => { const t = (await query()).find((x) => x.id === n); if (!t) throw new Error(`No tab with id: ${n}.`); return t; }),
      getCurrent: both(async () => (await ask("me")) ?? undefined), create: both((o) => ask("open", { url: new URL(o.url ?? "about:blank", base).href })),
      update: both(async (...a) => { const o = a.at(-1), n = await current(typeof a[0] === "number" ? a[0] : undefined); if (o.url) await ask("go", { tab: n, url: new URL(o.url, base).href }); return (await query()).find((t) => t.id === n); }),
      reload: both(async (n) => ask("reload", { tab: await current(typeof n === "number" ? n : undefined) })), remove: both(async (l) => { for (const n of [l].flat()) await ask("close", { tab: n }); }),
      sendMessage: both((n, m) => post({ tab: n }, m)), connect: (n, o) => connect({ tab: n }, o?.name), executeScript: old("js"), insertCSS: old("css"), removeCSS: both(() => undefined),
    });
    const target = ({ target: t }) => ({ tab: t.tabId, all: !!t.allFrames });
    const button = part({ setIcon: both(() => undefined), getBadgeText: both(() => ""), onClicked: new Ev(), getUserSettings: both(() => ({ isOnToolbar: true })), isEnabled: both(() => true) });
    const timers = new Map(), onAlarm = new Ev();
    const alarm = (name, o = {}) => {
      if (typeof name === "object") [name, o] = ["", name];
      clearTimeout(timers.get(name)?.t);
      const every = o.periodInMinutes, a = { name, scheduledTime: o.when ?? Date.now() + (o.delayInMinutes ?? every ?? 0) * 60000, ...(every ? { periodInMinutes: every } : {}) };
      const ring = () => { if (early) return void (timers.get(name).t = setTimeout(ring, 50)); onAlarm.fire({ ...a }); if (every) { a.scheduledTime = Date.now() + every * 60000; timers.get(name).t = setTimeout(ring, every * 60000); } else timers.delete(name); };
      timers.set(name, { a, t: setTimeout(ring, Math.min(Math.max(0, a.scheduledTime - Date.now()), 2 ** 31 - 1)) });
    };
    // The alarms from before it slept.
    for (const a of slept) alarm(a.name, { when: a.scheduledTime, periodInMinutes: a.periodInMinutes });
    /** Sleeps if nothing is under way. What wakes it is up to the browser's own program. */
    rest = (closes) => {
      if (replies.size || early || (ports.size && !closes)) return;
      for (const p of [...ports.values()]) p.disconnect();
      const e = tabs.onUpdated.hasListeners() || ["onCompleted", "onCommitted", "onBeforeNavigate", "onHistoryStateUpdated"].some((n) => api.webNavigation[n].hasListeners());
      setTimeout(() => ask("rest", { alarms: [...timers.values()].map((x) => x.a), tabs: e, store: onChanged.hasListeners() || ["local", "sync", "session"].some((n) => storage[n].onChanged.hasListeners()) }), 200);
    };
    const asked = [...(manifest.permissions ?? []), ...(manifest.host_permissions ?? [])];
    Object.assign(api, {
      tabs, action: button, browserAction: button, pageAction: button,
      scripting: part({
        executeScript: both((o) => run({ ...target(o), files: o.files ?? [], code: o.func ? `(${o.func})(...${JSON.stringify(o.args ?? [])})` : "", main: o.world === "MAIN" })),
        insertCSS: both(async (o) => { await run({ ...target(o), css: o.css ?? "", cssFiles: o.files ?? [] }); }),
        getRegisteredContentScripts: both(() => []), ExecutionWorld: { ISOLATED: "ISOLATED", MAIN: "MAIN" },
      }),
      alarms: part({ onAlarm, create: both(alarm), get: both((n = "") => timers.get(n)?.a), getAll: both(() => [...timers.values()].map((x) => x.a)), clear: both((n = "") => { clearTimeout(timers.get(n)?.t); return timers.delete(n); }), clearAll: both(() => { for (const x of timers.values()) clearTimeout(x.t); timers.clear(); return true; }) }),
      permissions: part({ contains: both((o) => [...(o.permissions ?? []), ...(o.origins ?? [])].every((p) => asked.includes(p) || asked.includes("<all_urls>") && p.includes("://"))), getAll: both(() => ({ permissions: asked.filter((p) => !p.includes("://")), origins: asked.filter((p) => p.includes("://") || p === "<all_urls>") })), request: both(() => false) }),
      windows: part({ WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2, getCurrent: both(() => ({ id: 1, focused: true, type: "normal", incognito: false })), getAll: both(async (o) => [{ id: 1, focused: true, type: "normal", incognito: false, ...(o?.populate ? { tabs: await query() } : {}) }]), getLastFocused: both(() => ({ id: 1, focused: true, type: "normal" })), create: both((o) => o.url && ask("open", { url: new URL([o.url].flat()[0], base).href })) }),
      commands: part({ getAll: both(() => []) }), contextMenus: part({ create: (o, f) => { f?.(); return o?.id ?? 1; }, ContextType: {} }), idle: part({ queryState: both(() => "active") }),
      declarativeNetRequest: part({ getDynamicRules: both(() => []), getSessionRules: both(() => []), getEnabledRulesets: both(() => []), getAvailableStaticRuleCount: both(() => 0), isRegexSupported: both(() => ({ isSupported: false })), MAX_NUMBER_OF_REGEX_RULES: 1000, MAX_NUMBER_OF_DYNAMIC_RULES: 5000 }),
      cookies: part({ getAll: both(() => []), get: both(() => null), getAllCookieStores: both(() => [{ id: "0", tabIds: [] }]) }), management: part({ getSelf: both(() => ({ id, name: manifest.name, version: manifest.version, enabled: true, installType: "normal" })) }),
    });
    for (const n of ["webRequest", "webNavigation", "notifications", "privacy", "downloads", "offscreen", "sidePanel", "theme", "fontSettings"]) api[n] = part({});
    api.menus = api.contextMenus;
    globalThis.importScripts = (...l) => { for (const u of l) { const x = new XMLHttpRequest(); x.open("GET", new URL(u, location.href), false); x.send(); if (x.status !== 200) throw new Error(`Cannot load ${u}`); (0, eval)(`${x.responseText}\n//# sourceURL=${u}`); } };
    // Websites that the extension may read answer it through the browser's own program.
    globalThis.fetch = async (input, init) => {
      const r = new Request(input, init);
      if (!/^https?:/.test(r.url) || new URL(r.url).origin === location.origin) return realFetch(input, init);
      const bytes = r.method === "GET" || r.method === "HEAD" ? [] : new Uint8Array(await r.clone().arrayBuffer());
      let body = "";
      for (const b of bytes) body += String.fromCharCode(b);
      const url = r.url.replace(/#.*/, ""), { n, loads } = await ask("arm", { url, method: r.method, headers: Object.fromEntries(r.headers), body: btoa(body) });
      if (!n) return realFetch(input, init);
      const got = ask("taken", { n });
      if (!loads) realFetch(url, { mode: "no-cors", cache: "no-store", credentials: r.credentials === "include" ? "include" : "omit" }).catch(() => ask("drop", { n }));
      const a = await got;
      r.signal?.throwIfAborted?.();
      if (!a.status) throw new TypeError("Failed to fetch");
      const answer = new Response([204, 205, 304].includes(a.status) ? null : Uint8Array.from(atob(a.body ?? ""), (c) => c.charCodeAt(0)), { status: a.status, headers: (a.headers ?? []).filter((h) => !/^(set-cookie|content-encoding|content-length)$/i.test(h.name)).map((h) => [h.name, h.value]) });
      Object.defineProperty(answer, "url", { value: a.url });
      return answer;
    };
    if (location.pathname === "/__background") {
      Object.assign(globalThis, { skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => [], openWindow: (url) => tabs.create({ url }) }, registration: { scope: base, showNotification: async () => {} } });
      addEventListener("load", () => setTimeout(async () => {
        const { fresh, woke } = await ask("ready");
        if (fresh) runtime.onInstalled.fire({ reason: "install" });
        if (!woke) runtime.onStartup.fire();
      }));
    }
  }
  const root = api;
  for (const name of ["chrome", "browser"]) try { Object.defineProperty(globalThis, name, { value: name === "chrome" || !globalThis.chrome ? root : globalThis.chrome, configurable: true, writable: true }); } catch {}

  // Pages come to life in order: what arrives before a page's scripts have run waits for them.
  let early = page && document.readyState !== "complete" ? [] : null;
  const take = (m) => {
    if (m.kind === "answer") { waiting.get(m.n)?.(m.value); waiting.delete(m.n); }
    else if (m.kind === "css") { const s = new CSSStyleSheet(); s.replaceSync(m.text); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; }
    else if (m.kind === "rest") rest(m.ports);
    else if (early) early.push(m);
    else if (m.kind === "store") areas[m.area]?.(m.set, m.del);
    else if (m.kind === "tab") { if (page) { api.tabs.onUpdated.fire(m.tab.id, m.change, m.tab); if (m.change.status === "complete") api.webNavigation.onCompleted.fire({ tabId: m.tab.id, frameId: 0, url: m.tab.url }); } }
    else heard(m);
  };
  if (early) addEventListener("load", () => setTimeout(() => { const l = early; early = null; l.forEach(take); }));
  Object.defineProperty(globalThis, mark, { value: take });
  if (!page) {
    const stage = (n) => send(JSON.stringify({ op: "stage", stage: n, url: location.href }));
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => { stage(1); setTimeout(() => stage(2)); }, { once: true });
    else { stage(1); stage(2); }
  }
})();
