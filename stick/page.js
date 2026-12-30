// Gives pages passkeys. The keys and all decisions are outside the page, in keys.blood:
// this only carries what a page asks to it and the answer back.
(() => {
  const send = globalThis.__bloodKeys;
  delete globalThis.__bloodKeys;
  if (!send || !isSecureContext || !globalThis.navigator || globalThis !== top) return;
  const waiting = new Map(), { parse, stringify } = JSON, text = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  let last = 0;
  const bytes = (v) => { if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength); if (v instanceof ArrayBuffer) return new Uint8Array(v); throw new TypeError("Expected a BufferSource"); };
  const buffer = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer;
  Object.defineProperty(globalThis, Symbol.for("blood.keys"), { value: (n, answer) => { waiting.get(n)?.(answer); waiting.delete(n); } });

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
})();
