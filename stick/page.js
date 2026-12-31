// Gives pages passkeys, and offers saved passwords to sign-in forms. The keys, passwords and all decisions are
// outside the page, in keys.blood and logins.blood: this only carries questions to them and the answers back.
(() => {
  const send = globalThis.__bloodKeys;
  delete globalThis.__bloodKeys;
  if (!send || !globalThis.navigator || globalThis !== top) return;
  const waiting = new Map(), { stringify } = JSON, text = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  let last = 0;
  const bytes = (v) => { if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength); if (v instanceof ArrayBuffer) return new Uint8Array(v); throw new TypeError("Expected a BufferSource"); };
  const buffer = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer;
  Object.defineProperty(globalThis, Symbol.for("blood.keys"), { value: (n, answer) => { waiting.get(n)?.(answer); if (n) waiting.delete(n); } });
  if (/^https?:$/.test(location.protocol) && !/\.blood$/.test(location.hostname)) forms();
  if (!isSecureContext) return;

  const make = (name, base = Object) => globalThis[name] ?? { [name]: class extends base { constructor() { if (new.target) throw new TypeError("Illegal constructor"); } } }[name];
  const Credential = make("Credential"), Reply = make("AuthenticatorResponse");
  const kinds = { Credential, AuthenticatorResponse: Reply, PublicKeyCredential: make("PublicKeyCredential", Credential), AuthenticatorAttestationResponse: make("AuthenticatorAttestationResponse", Reply), AuthenticatorAssertionResponse: make("AuthenticatorAssertionResponse", Reply) };
  for (const [name, value] of Object.entries(kinds)) if (!globalThis[name]) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  const build = (kind, fields) => { const o = Object.create(kinds[kind].prototype); for (const [k, value] of Object.entries(fields)) Object.defineProperty(o, k, { value, enumerable: typeof value !== "function" }); return o; };
  const list = (l) => (l ?? []).map((c) => text(bytes(c.id)));

  function ask(op, o, signal) {
    signal?.throwIfAborted?.();
    const n = ++last, request = { n, op, challenge: text(bytes(o.challenge)), verify: String((op === "create" ? o.authenticatorSelection?.userVerification : o.userVerification) ?? "preferred") };
    if (op === "create") Object.assign(request, { rp: o.rp.id ?? location.hostname, user: text(bytes(o.user.id)), name: String(o.user.name), shown: String(o.user.displayName ?? ""), algs: o.pubKeyCredParams.map((p) => p.alg), list: list(o.excludeCredentials) });
    else Object.assign(request, { rp: o.rpId ?? location.hostname, list: list(o.allowCredentials) });
    return new Promise((done, fail) => {
      signal?.addEventListener("abort", () => { waiting.delete(n); send(stringify({ n, op: "stop" })); fail(signal.reason); }, { once: true });
      waiting.set(n, (a) => {
        if (a.error) return fail(new DOMException(a.message, a.error));
        const common = { clientDataJSON: buffer(a.client) };
        const response = op === "create"
          ? build("AuthenticatorAttestationResponse", { ...common, attestationObject: buffer(a.attestation), getTransports: () => ["internal"], getAuthenticatorData: () => buffer(a.data), getPublicKey: () => buffer(a.spki), getPublicKeyAlgorithm: () => -7 })
          : build("AuthenticatorAssertionResponse", { ...common, authenticatorData: buffer(a.data), signature: buffer(a.signature), userHandle: a.user ? buffer(a.user) : null });
        const results = op === "create" && o.extensions?.credProps ? { credProps: { rk: true } } : {};
        done(build("PublicKeyCredential", {
          id: a.id, rawId: buffer(a.id), type: "public-key", authenticatorAttachment: "platform", response,
          getClientExtensionResults: () => results,
          toJSON: () => ({ id: a.id, rawId: a.id, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: results, response: op === "create"
            ? { clientDataJSON: a.client, attestationObject: a.attestation, authenticatorData: a.data, transports: ["internal"], publicKey: a.spki, publicKeyAlgorithm: -7 }
            : { clientDataJSON: a.client, authenticatorData: a.data, signature: a.signature, userHandle: a.user || undefined } }),
        }));
      });
      send(stringify(request));
    });
  }

  const P = kinds.PublicKeyCredential, still = (f) => ({ value: f, writable: true, configurable: true });
  const from = (o, lists) => { const c = { ...o, challenge: buffer(o.challenge) }; if (o.user) c.user = { ...o.user, id: buffer(o.user.id) }; for (const l of lists) if (o[l]) c[l] = o[l].map((x) => ({ ...x, id: buffer(x.id) })); return c; };
  Object.defineProperties(P, {
    isUserVerifyingPlatformAuthenticatorAvailable: still(async () => true),
    isConditionalMediationAvailable: still(async () => false),
    getClientCapabilities: still(async () => ({ conditionalCreate: false, conditionalGet: false, hybridTransport: false, passkeyPlatformAuthenticator: true, userVerifyingPlatformAuthenticator: true, relatedOrigins: false })),
    parseCreationOptionsFromJSON: still((o) => from(o, ["excludeCredentials"])),
    parseRequestOptionsFromJSON: still((o) => from(o, ["allowCredentials"])),
  });
  const box = navigator.credentials, get = box?.get?.bind(box), create = box?.create?.bind(box);
  if (!box) return;
  Object.defineProperties(box, {
    create: still(async (o) => (o?.publicKey ? ask("create", o.publicKey, o.signal) : create(o))),
    get: still(async (o) => {
      if (!o?.publicKey) return get(o);
      // Offered inside a text box, which this browser doesn't do: it waits, as with a person who picks nothing.
      if (o.mediation === "conditional") return new Promise((_, fail) => o.signal?.addEventListener("abort", () => fail(o.signal.reason), { once: true }));
      return ask("get", o.publicKey, o.signal);
    }),
  });

  // Sign-in forms. Nothing watches the whole page, which would cost time on every change: it looks once the page
  // has loaded, when a field is chosen, and shortly after clicks and the enter key.
  function forms() {
    const put = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set, say = (op, more) => send(stringify({ form: 1, op, ...more }));
    const shown = (e) => e.isConnected && !e.disabled && e.getClientRects().length > 0, about = (e) => `${e.name} ${e.id}`;
    const secret = (e) => shown(e) && !/one-time-code|cc-/.test(e.autocomplete) && !/otp|cvv|cvc|csc/i.test(about(e));
    const secrets = () => [...document.querySelectorAll("input[type=password]")].filter(secret);
    const named = (e) => /^(text|email|tel|)$/.test(e.type) && /\b(username|email)\b/.test(e.autocomplete) || /^(text|email|tel)$/.test(e.type) && /user|login|identifier/i.test(about(e));
    const nameOf = (p) => {
      const all = [...(p.form ?? document).querySelectorAll("input")], before = all.slice(0, all.indexOf(p)).filter((e) => /^(text|email|tel)$/.test(e.type) && shown(e));
      return before.findLast(named) ?? before.at(-1);
    };
    const asked = new WeakSet();
    let last = null, name = null, given = "", whose = "", round = 0;
    const look = (again) => {
      const all = secrets(), p = all[0];
      if (all.length > 1 || (p && /new-password/.test(p.autocomplete))) return;
      const n = p ? nameOf(p) : [...document.querySelectorAll("input")].find((e) => named(e) && shown(e)), key = p ?? n;
      if (!key || (p ? p.value : n.value) || (asked.has(key) && !again)) return;
      asked.add(key);
      last = p ?? last; name = n;
      say("look", { user: n?.value ?? "", second: !!p && !n });
    };
    const type = (e, value) => {
      if (!e || !value || e.value || e.readOnly || !shown(e)) return;
      put.call(e, value);
      for (const kind of ["input", "change"]) e.dispatchEvent(new Event(kind, { bubbles: true }));
    };
    waiting.set(0, ({ user, password }) => { const p = secrets()[0]; type(name, user); if (p && !p.value) { last = p; given = password; whose = user; type(p, password); if (document.activeElement === p) p.select(); } });
    // The form is sent, or may be.
    const sent = (from) => {
      const all = secrets().filter((e) => e.value), form = from?.form ?? from?.closest?.("form");
      // With a new password there are two or three fields, and the new one is last.
      const p = all.findLast((e) => e.form === form) ?? all.at(-1) ?? (last?.isConnected && last.value ? last : null);
      const n = p ? nameOf(p) : [...(form ?? document).querySelectorAll("input")].find((e) => named(e) && shown(e) && e.value);
      if (!p && !n) return;
      say("seen", { user: n?.value.trim() ?? "", password: p?.value ?? "" });
      const mine = ++round;
      let gone = 0;
      for (const t of [600, 1500, 3000, 5000, 9000]) setTimeout(() => {
        if (mine !== round || gone > 1) return;
        const still = secrets().length > 0 || (last?.isConnected && shown(last));
        gone = still ? 0 : gone + 1;
        if (p && gone > 1) say("settled", { password: false });
        look();
      }, t);
    };
    addEventListener("submit", (e) => sent(e.target.elements?.[0] ?? e.target), true);
    addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) sent(e.target); }, true);
    addEventListener("click", (e) => { const b = e.target?.closest?.("button,input[type=submit],input[type=button],input[type=image],[role=button]"); if (b) sent(b); else setTimeout(look, 400); }, true);
    addEventListener("focus", (e) => { if (e.target instanceof HTMLInputElement) look(); }, true);
    addEventListener("change", (e) => { if (e.target !== name || !e.isTrusted || !e.target.value || e.target.value === whose) return;
      // Another account: the password that was filled in is not the right one any more.
      const p = secrets()[0];
      if (p && given && p.value === given) put.call(p, "");
      look(true);
    }, true);
    addEventListener("load", () => { look(); setTimeout(() => { look(); if (!round) say("settled", { password: secrets().length > 0 }); }, 1000); });
  }
})();
