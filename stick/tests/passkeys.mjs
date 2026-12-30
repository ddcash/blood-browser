// Starts the stick version as the OpenStick console does, and makes and uses a passkey like a person would.
// node tests/passkeys.mjs PROGRAM   (with BLOOD_BROWSER_FOLDER set; it needs `engine` and `page.js` there)
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const home = mkdtempSync(join(tmpdir(), "stick-"));
const site = createServer((q, r) => r.setHeader("content-type", "text/html").end("<!DOCTYPE html><title>Shop</title><h1>Shop</h1>")).listen(0, "localhost");
await new Promise((r) => site.once("listening", r));
const url = `http://localhost:${site.address().port}/`;
const run = spawn(process.argv[2], ["--remote-debugging-pipe", "--no-first-run", "--disable-gpu", "--no-sandbox", `--user-data-dir=${home}/profile`, "--user-agent=Mozilla/5.0 Chrome/0.0.0.0", "--disable-features=Translate", "about:blank"],
  { env: { ...process.env, HOME: home }, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
let log = "", rest = "", id = 0;
run.stderr.on("data", (d) => { log += d; });
const open = new Map(), dialogs = [], strange = [], sessions = new Set();
run.stdio[4].on("data", (d) => {
  rest += d;
  for (const m of rest.split("\0").slice(0, -1).map((t) => JSON.parse(t))) {
    if (m.id) { open.get(m.id)?.(m); if (!open.delete(m.id)) strange.push(m); }
    else if (m.sessionId && sessions.size && !sessions.has(m.sessionId)) strange.push(m);
    else if (m.method === "Page.javascriptDialogOpening") dialogs.push(m.params);
  }
  rest = rest.slice(rest.lastIndexOf("\0") + 1);
});
const call = (method, params = {}, sessionId) => new Promise((r) => { open.set(++id, r); run.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0"); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error("took too long", { dialogs, strange, log: log.slice(-1500) }); run.kill("SIGKILL"); process.exit(1); }, 50000);

const { result: { targetId } } = await call("Target.createTarget", { url: "about:blank" });
const { result: { sessionId } } = await call("Target.attachToTarget", { targetId, flatten: true });
sessions.add(sessionId);
await call("Runtime.enable", {}, sessionId);
await call("Page.enable", {}, sessionId);
const js = async (expression) => { const { result: r } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId); if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r?.result?.value; };
const visit = async (to) => { await call("Page.navigate", { url: to }, sessionId); for (let i = 0; i < 50 && !(await js("document.readyState === 'complete' && location.href !== 'about:blank'")); i++) await wait(100); };
const dialog = async (part, text) => {
  for (let i = 0; i < 100 && !dialogs.length; i++) await wait(50);
  const d = dialogs.shift();
  assert(d?.message.includes(part), `expected "${part}", got ${JSON.stringify(d)}`);
  const said = await call("Page.handleJavaScriptDialog", { accept: text !== null, promptText: text ?? undefined }, sessionId);
  assert.deepEqual(said.result, {});
};
const b64 = (s) => Buffer.from(s, "base64url"), sha = (d) => createHash("sha256").update(d).digest();
const start = (code) => js(`globalThis.got = null; (${code}).then((c) => got = c.toJSON ? c.toJSON() : c, (e) => got = { error: e.name }); 1`);
const got = async () => { for (let i = 0; i < 200; i++) { const r = await js("globalThis.got"); if (r) return r; await wait(50); } throw new Error("no answer"); };
const create = (more = "") => `navigator.credentials.create({ publicKey: { challenge: new Uint8Array([1,2,3,4,250]), rp: { name: "Shop" }, user: { id: new Uint8Array([9,8,7]), name: "cash", displayName: "Cash" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], ${more} } })`;
const get = (more = "") => `navigator.credentials.get({ publicKey: { challenge: new Uint8Array([5,6,7,8]), ${more} } })`;

await visit(url);
console.log("page:", await js("[document.title, typeof PublicKeyCredential, typeof __bloodKeys, navigator.userAgent].join(' | ')"));
assert.equal(await js("typeof __bloodKeys"), "undefined");
assert.equal(await js("PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()"), true);

await start(get()); await dialog("no passkey", ""); assert.deepEqual(await got(), { error: "NotAllowedError" });
await start(create(`rpId: 1`)); await dialog("Choose a passkey PIN", "12"); await dialog("too short", "secret1"); await dialog("same PIN", "secret2"); await dialog("different", "secret1"); await dialog("same PIN", "secret1");
const made = await got(), data = b64(made.response.authenticatorData);
assert.deepEqual(JSON.parse(b64(made.response.clientDataJSON)), { type: "webauthn.create", challenge: Buffer.from([1, 2, 3, 4, 250]).toString("base64url"), origin: url.slice(0, -1), crossOrigin: false });
assert(data.subarray(0, 32).equals(sha("localhost")) && data[32] === 0x45);
const key = createPublicKey({ key: b64(made.response.publicKey), format: "der", type: "spki" }), point = key.export({ format: "jwk" });
assert(data.includes(b64(point.x)) && data.includes(b64(point.y)) && data.includes(b64(made.id)));
console.log("made a passkey");
const file = readFileSync(join(home, "passkeys.json"), "utf8");
assert(!file.includes("cash") && !file.includes("localhost") && (statSync(join(home, "passkeys.json")).mode & 0o077) === 0, "the file must be sealed and private");

let count = 0;
for (const more of ["", `allowCredentials: [{ type: "public-key", id: Uint8Array.from(atob("${b64(made.id).toString("base64")}"), (c) => c.charCodeAt(0)) }]`]) {
  await start(get(more)); if (!count) await dialog("Enter your passkey PIN", "wrong!"); await dialog(count ? "Enter your passkey PIN" : "wrong", "secret1");
  const { id: used, response: r } = await got(), said = b64(r.authenticatorData);
  assert.equal(used, made.id); assert.equal(r.userHandle, Buffer.from([9, 8, 7]).toString("base64url"));
  assert(verify("sha256", Buffer.concat([said, sha(b64(r.clientDataJSON))]), key, b64(r.signature)), "the signature must fit the key");
  assert.equal(said.readUInt32BE(33), ++count);
}
console.log("signed in with it twice; the signatures fit");
await start(get(`rpId: "example.com"`)); assert.deepEqual(await got(), { error: "SecurityError" });
await start(get()); await dialog("Enter your passkey PIN", null); assert.deepEqual(await got(), { error: "NotAllowedError" });
await start(create(`excludeCredentials: [{ type: "public-key", id: Uint8Array.from(atob("${b64(made.id).toString("base64")}"), (c) => c.charCodeAt(0)) }]`)); await dialog("PIN", "secret1"); assert.deepEqual(await got(), { error: "InvalidStateError" });
await js("setTimeout(() => got = prompt('own question'), 50); got = null"); await dialog("own question", "yes"); assert.equal(await got(), "yes");
await start(get()); await wait(300); dialogs.length = 0; await visit(url + "?2"); await start(get()); await dialog("Enter your passkey PIN", null); await got();
console.log("refused what it should");
if (process.env.REAL) {
  // A public site made for testing passkeys, which checks the answers itself.
  await wait(500);
  await visit("https://webauthn.io/"); await wait(1500);
  const text = async (what) => { for (let i = 0; i < 100; i++) { if (new RegExp(what, "i").test(await js("document.body.innerText"))) return; await wait(100); } throw new Error("webauthn.io did not say " + what + ": " + (await js("document.body.innerText")).slice(0, 600)); };
  await js(`(() => { const i = document.querySelector("#input-email"); i.value = "blood" + Date.now(); i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("#register-button").click(); })()`);
  await dialog("webauthn.io", "secret1"); await text("success");
  await js(`document.querySelector("#login-button").click()`); await dialog("sign in to webauthn.io", "secret1"); await text("logged in");
  console.log("webauthn.io took the passkey and the sign-in");
}
await visit(url);
for (let i = 0; i < 5; i++) { if (!i) await start(get()); await dialog(i ? "wrong" : "Enter your passkey PIN", "no no no"); }
await dialog("locked", ""); await got(); await start(get()); await dialog("locked", ""); await got();
console.log("locked after five wrong PINs");
assert.deepEqual(strange, []);
const gone = new Promise((r) => run.once("exit", r));
call("Browser.close"); assert.equal(await Promise.race([gone, wait(6000).then(() => "still running")]), 0);
console.log("closed cleanly");
process.exit();
