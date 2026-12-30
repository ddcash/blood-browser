/* Added by Blood Browser to extensions that were not written for Chromium's
   current format. It gives them the names that they expect. */
(() => {
  const c = globalThis.chrome;
  if (!c || globalThis.__bloodCompat) return;
  Object.defineProperty(globalThis, "__bloodCompat", { value: true });
  const put = (o, k, v) => { try { if (o && !o[k]) Object.defineProperty(o, k, { value: v, configurable: true, writable: true }); } catch {} };

  put(c, "browserAction", c.action);
  put(c, "pageAction", c.action);
  put(c, "menus", c.contextMenus);
  if (c.runtime) put(c.runtime, "getBrowserInfo", async () => ({ name: "Blood", vendor: "Blood", version: "0", buildID: "" }));
  if (c.runtime?.getManifest) {
    const real = c.runtime.getManifest.bind(c.runtime);
    try { c.runtime.getManifest = () => { const m = real(); return { ...m, browser_action: m.browser_action ?? m.action }; }; } catch {}
  }
  if (c.extension) put(c.extension, "getBackgroundPage", () => null);

  if (c.scripting && c.tabs) {
    const where = (id, d) => (d.frameId !== undefined ? { tabId: id, frameIds: [d.frameId] } : { tabId: id, allFrames: !!d.allFrames });
    const current = async (id) => id ?? (await c.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    const both = (run) => (...a) => {
      const done = typeof a.at(-1) === "function" ? a.pop() : null;
      const [id, d] = typeof a[0] === "object" && a[0] ? [undefined, a[0]] : a;
      const p = run(id, d ?? {});
      if (!done) return p;
      p.then(done, () => done());
    };
    put(c.tabs, "executeScript", both(async (id, d) => {
      if (!d.file) throw new Error("Chromium does not run code given as text");
      const got = await c.scripting.executeScript({ target: where(await current(id), d), files: [d.file], injectImmediately: d.runAt === "document_start" });
      return got.map((r) => r.result);
    }));
    const css = (d) => (d.file ? { files: [d.file] } : { css: d.code });
    put(c.tabs, "insertCSS", both(async (id, d) => c.scripting.insertCSS({ target: where(await current(id), d), ...css(d) })));
    put(c.tabs, "removeCSS", both(async (id, d) => c.scripting.removeCSS({ target: where(await current(id), d), ...css(d) })));
  }

  /* Firefox takes a promise as the answer to a message. */
  for (const name of ["onMessage", "onMessageExternal"]) {
    const event = c.runtime?.[name];
    if (!event) continue;
    const add = event.addListener.bind(event), remove = event.removeListener.bind(event), has = event.hasListener.bind(event);
    const known = new WeakMap();
    event.addListener = (f) => {
      const g = known.get(f) ?? ((m, s, reply) => {
        const r = f(m, s, reply);
        if (typeof r?.then !== "function") return r;
        r.then(reply, () => reply());
        return true;
      });
      known.set(f, g);
      add(g);
    };
    event.removeListener = (f) => remove(known.get(f) ?? f);
    event.hasListener = (f) => has(known.get(f) ?? f);
  }

  /* Watching requests works, stopping them does not, and asking for it is an error. */
  if (c.webRequest) for (const event of Object.values(c.webRequest)) {
    if (typeof event?.addListener !== "function") continue;
    const add = event.addListener.bind(event);
    event.addListener = (f, filter, extra) => {
      const types = filter?.types?.filter((t) => !["beacon", "imageset", "object_subrequest", "speculative", "web_manifest", "xml_dtd", "xslt", "json"].includes(t));
      const more = extra?.filter((x) => x !== "blocking");
      try { add(f, types ? { ...filter, types } : filter, ...(more ? [more] : [])); } catch (e) { console.warn(e); }
    };
  }

  /* In a worker there is no page, and old background scripts name it often. */
  if (typeof window === "undefined") globalThis.window = globalThis;

  /* Firefox's functions work when they are taken off their object. Chromium's do not. */
  if (!globalThis.browser) {
    const made = new WeakMap();
    const loose = (o) => {
      if (made.has(o)) return made.get(o);
      const bound = new Map();
      const p = new Proxy(Object.create(null), {
        get(_, k) {
          const v = o[k];
          if (typeof v === "function") {
            if (/^[A-Z]/.test(String(k))) return v;
            if (bound.get(k)?.from !== v) bound.set(k, { from: v, f: v.bind(o) });
            return bound.get(k).f;
          }
          return v && typeof v === "object" && !Array.isArray(v) ? loose(v) : v;
        },
        set: (_, k, v) => { try { o[k] = v; } catch {} return true; },
        has: (_, k) => k in o,
        ownKeys: () => Reflect.ownKeys(o),
        getOwnPropertyDescriptor: (_, k) => (k in o ? { value: p[k], configurable: true, enumerable: true, writable: true } : undefined),
      });
      made.set(o, p);
      return p;
    };
    globalThis.browser = loose(c);
  }
})();
