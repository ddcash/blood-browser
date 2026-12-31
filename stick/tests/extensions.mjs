// Runs a small extension of each format in the stick version, as a website's reader would meet it.
// node tests/extensions.mjs PROGRAM [EXTENSION.zip]   (with BLOOD_BROWSER_FOLDER set)
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const home = mkdtempSync(join(tmpdir(), "ext-"));
const site = createServer((q, r) => { r.setHeader("content-type", q.url === "/api" ? "application/json" : "text/html"); r.setHeader("content-security-policy", "default-src 'self'"); if (q.url === "/away") { r.statusCode = 302; r.setHeader("location", "/api"); return r.end(); } let b = ""; q.on("data", (d) => (b += d)).on("end", () => r.end(q.url === "/api" ? JSON.stringify({ secret: 7, by: q.method, a: q.headers["x-a"], b }) : "<!DOCTYPE html><title>Shop</title><h1>Shop</h1>")); }).listen(0, "localhost");
await new Promise((r) => site.once("listening", r));
const root = `http://localhost:${site.address().port}/`;

const content = `
var shared = "both files see this";
document.documentElement.dataset.early = document.readyState;
chrome.storage.local.get({ n: 0 }, ({ n }) => chrome.storage.local.set({ n: n + 1 }, async () => {
  const back = await chrome.runtime.sendMessage({ hi: chrome.i18n.getMessage("hello", ["you"]) });
  document.documentElement.dataset.back = JSON.stringify(back);
  const port = chrome.runtime.connect({ name: "line" });
  port.onMessage.addListener((m) => (document.documentElement.dataset.port = m.twice));
  port.postMessage({ x: 21 });
  chrome.runtime.sendMessage("nobody").catch((e) => 0);
}));
chrome.runtime.onMessage.addListener((m, s, reply) => { if (m === "title?") setTimeout(() => reply(document.title), 20); return true; });`;
const background = `
var started = 0, installed = "";
chrome.runtime.onInstalled.addListener((d) => (installed = d.reason));
chrome.runtime.onConnect.addListener((p) => p.onMessage.addListener((m) => p.postMessage({ twice: m.x * 2 })));
chrome.alarms.onAlarm.addListener((a) => chrome.storage.local.set({ rang: a.name }));
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.ring) chrome.alarms.create("bell", { when: m.ring });
  if (!m.hi) return;
  (async () => {
    const title = await chrome.tabs.sendMessage(sender.tab.id, "title?"), { n } = await chrome.storage.local.get("n");
    const api = await fetch("${root}api", { method: "PUT", headers: { "X-A": "1", "Content-Type": "application/json" }, body: "é" }).then((r) => r.json(), (e) => String(e));
    const away = await fetch("${root}away").then(async (r) => r.url + (await r.json()).by, (e) => String(e)), other = await fetch("http://127.0.0.1:${site.address().port}/api").then((r) => r.status, () => "refused");
    reply({ hi: m.hi, title, n, api, away, other, url: sender.url, extra: globalThis.extra, installed });
  })();
  return true;
});`;
const files = { "early.js": content, "late.js": "document.documentElement.dataset.late = document.readyState + ' ' + shared;", "look.css": "h1 { color: rgb(1, 2, 3) }", "extra.js": "globalThis.extra = 5;", "back.js": background,
  "popup.html": "<!DOCTYPE html><p id=p>wait</p><script src=popup.js></script>", "popup.js": `(async () => { const all = await chrome.tabs.query({}), t = all.find((t) => t.url === "${root}"); const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: (a) => a + document.title, args: ["title: "] }); const { n } = await chrome.storage.local.get("n"); p.textContent = r.result + " " + n; })().catch((e) => (p.textContent = e.message));`,
  "_locales/en/messages.json": `{"hello":{"message":"hello $WHO$","placeholders":{"who":{"content":"$1"}}}}` };
const scripts = [{ matches: ["http://localhost/*"], js: ["early.js"], css: ["look.css"], run_at: "document_start" }, { matches: ["<all_urls>"], js: ["late.js"] }, { matches: ["https://elsewhere.example/*"], js: ["missing.js"] }];
// Chrome leaves a port out of a pattern's host.
const kinds = {
  three: { manifest_version: 3, name: "Three", version: "1", default_locale: "en", permissions: ["storage", "scripting", "tabs"], host_permissions: ["http://localhost/*"], background: { service_worker: "sw.js" }, content_scripts: scripts },
  two: { manifest_version: 2, name: "Two", version: "1", default_locale: "en", permissions: ["storage", "tabs", "http://localhost/*"], background: { scripts: ["extra.js", "back.js"] }, content_scripts: scripts },
};
const kind = process.env.KIND ?? "three";
const add = (id, manifest, more = {}) => { for (const [n, t] of Object.entries({ ...files, ...more, "manifest.json": JSON.stringify(manifest) })) { mkdirSync(join(home, "extensions", id, n, ".."), { recursive: true }); writeFileSync(join(home, "extensions", id, n), t); } };
add("ext", kinds[kind], { "sw.js": "importScripts('extra.js', '/back.js');" });
const item = { id: "ext", name: kind, version: "1", on: true, asks: [], notes: [], popup: "popup.html", options: "", fresh: true };
writeFileSync(join(home, "extensions.json"), JSON.stringify({ items: [item] }));

const run = spawn(process.argv[2], ["--remote-debugging-pipe", "--no-first-run", "--disable-gpu", "--no-sandbox", "--disable-features=LocalNetworkAccessChecks", `--user-data-dir=${home}/profile`, "about:blank"], { env: { ...process.env, HOME: home }, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
let log = "", rest = "", id = 0;
run.stderr.on("data", (d) => { log += d; });
const open = new Map(), news = [];
run.stdio[4].on("data", (d) => { rest += d; const parts = rest.split("\0"); rest = parts.pop(); for (const m of parts.map((t) => JSON.parse(t))) { if (m.id) open.get(m.id)?.(m); else news.push(m); } });
const call = (method, params = {}, sessionId) => new Promise((r) => { open.set(++id, r); run.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0"); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.error("took too long", news.filter((m) => /exception|console|Log/.test(m.method)).map((m) => JSON.stringify(m.params).slice(0, 400)), log.slice(-1500)); run.kill("SIGKILL"); process.exit(1); }, 40000);
await call("Target.setDiscoverTargets", { discover: true });
const tab = async (url) => {
  const { result: { targetId } } = await call("Target.createTarget", { url: "about:blank" });
  const { result: { sessionId } } = await call("Target.attachToTarget", { targetId, flatten: true });
  await call("Runtime.enable", {}, sessionId); await call("Page.enable", {}, sessionId);
  await call("Page.navigate", { url }, sessionId);
  const js = async (expression) => { const { result: r } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId); if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r?.result?.value; };
  const until = async (expression) => { for (let i = 0; i < 160; i++) { const v = await js(expression).catch(() => 0); if (v) return v; await wait(50); } throw new Error(`never: ${expression}; ${await js("document.documentElement.outerHTML.slice(0, 600)")}; ${news.filter((m) => /exceptionThrown|consoleAPI/.test(m.method)).map((m) => JSON.stringify(m.params).slice(0, 500)).join("\n")}`); };
  return { js, until, sessionId, targetId };
};
const shop = await tab(root);
try {
  const got = JSON.parse(await shop.until("document.documentElement.dataset.back"));
  // With Chromium, requests to other websites can only be plain ones.
  if (process.env.PLAIN) { assert.match(String(got.api), /Failed to fetch/); got.api = { secret: 7, by: "PUT", a: "1", b: "é" }; got.away = got.away.replace(/away/, "api"); }
  assert.deepEqual(got, { hi: "hello you", title: "Shop", n: 1, api: { secret: 7, by: "PUT", a: "1", b: "é" }, away: `${root}apiGET`, other: "refused", url: root, extra: 5, installed: "install" });
  assert.equal(await shop.until("document.documentElement.dataset.port"), "42");
  assert.ok(await shop.js("document.documentElement.dataset.early"));
  assert.match(await shop.until("document.documentElement.dataset.late"), /^(interactive|complete) both files see this$/);
  assert.equal(await shop.js("getComputedStyle(document.querySelector('h1')).color"), "rgb(1, 2, 3)");
  assert.equal(await shop.js("[typeof globalThis.chrome?.storage, typeof __bloodAddon, typeof shared, typeof browser].join()"), "undefined,undefined,undefined,undefined", "the page sees the extension");
  console.log("content script, style, storage, texts, messages, port and a request of the background part work");
  // The website may not load the extension's files or call for it.
  assert.equal(await shop.js("fetch('https://ext.ext.blood/back.js').then((r) => r.status, () => 'refused')"), "refused");
  await call("Page.startScreencast", {}, shop.sessionId);
  const popup = await tab("https://ext.ext.blood/popup.html");
  await call("Page.startScreencast", {}, popup.sessionId);
  assert.equal(await popup.until("(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url)()"), root, "the active tab is the website");
  assert.equal(await popup.until("p.textContent !== 'wait' && p.textContent"), kind === "three" ? "title: Shop 1" : "title: Shop 1");
  console.log("its own page works");
  const { result: { targetInfos } } = await call("Target.getTargets");
  assert(!news.some((m) => /__background/.test(JSON.stringify(m.params))), "the owner heard of the background part");
  assert(!targetInfos.some((t) => /__background/.test(t.url)), "the owner sees the background part");
  // Without work, a background part that may stop is stopped, and comes back when it is needed.
  if (process.env.BLOOD_BROWSER_AWAKE) {
    const kids = () => { const all = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map((p) => { try { return [p, readFileSync(`/proc/${p}/stat`, "utf8").replace(/.*\) /, "").split(" ")[1]]; } catch { return [p, ""]; } }), out = [String(run.pid)]; for (let i = 0; i < out.length; i++) out.push(...all.filter((x) => x[1] === out[i]).map((x) => x[0])); return out.length; };
    const awake = 1000 * process.env.BLOOD_BROWSER_AWAKE, bell = Date.now() + awake * 2 + 2500;
    await popup.js(`chrome.runtime.sendMessage({ ring: ${bell} }); 1`); await wait(300);
    await call("Page.navigate", { url: "about:blank" }, popup.sessionId);
    const before = kids(); let least = before;
    for (let i = 0; i < 60 && least >= before; i++) { await wait(200); least = Math.min(least, kids()); }
    console.log("processes awake and asleep:", before, least);
    if (kind === "three" && !process.env.PLAIN) {
      const rang = () => { try { return readdirSync(join(home, "extensions-data")).some((n) => readFileSync(join(home, "extensions-data", n), "utf8").includes("bell")); } catch { return false; } };
      assert(!rang(), "the alarm rang too early");
      for (let i = 0; i < 100 && !rang(); i++) await wait(100);
      assert(rang(), "an alarm did not wake it"); assert(Date.now() >= bell - 100);
    }
    await call("Page.reload", {}, shop.sessionId); await wait(300);
    const again = JSON.parse(await shop.until("document.documentElement.dataset.back"));
    assert.equal(again.hi, "hello you"); assert.equal(again.installed, kind === "three" ? "" : "install");
    assert.equal(await shop.until("document.documentElement.dataset.port"), "42");
    if (kind === "three" && !process.env.PLAIN) assert.ok(least < before, "it did not sleep");
    await call("Page.navigate", { url: "https://ext.ext.blood/popup.html" }, popup.sessionId);
    await popup.until("p.textContent !== 'wait' && p.textContent");
    console.log("its background part sleeps and wakes");
  }
  const list = await tab("https://extensions.blood/");
  await list.until("document.querySelector('#list h2')?.textContent && 1");
  assert.equal(await list.js("document.querySelector('#list h2').textContent"), kind);
  // No extension may run in the list, where it could add others.
  assert.match(await popup.js(`(async () => { const t = (await chrome.tabs.query({})).find((t) => t.url === "https://extensions.blood/"); return chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => 1 }).then(() => "ran", (e) => e.message); })()`), /Cannot access/);
  await list.js("[...document.querySelectorAll('#list button')].find((b) => b.textContent === 'Switch off').click()");
  await list.until("/switched off/.test(document.querySelector('#list').textContent)");
  await call("Page.reload", {}, shop.sessionId); await wait(700);
  assert.equal(await shop.js("document.documentElement.dataset.back ?? 'none'"), "none");
  assert.equal(JSON.parse(readFileSync(join(home, "extensions.json"))).items[0].on, false);
  console.log("the list switches it off");
  await list.js("[...document.querySelectorAll('#list button')].find((b) => b.textContent === 'Switch on').click()"); await wait(300);
  await list.js("[...document.querySelectorAll('#list button')].find((b) => b.textContent === 'Open').click()"); await wait(1200);
  await call("Target.createTarget", { url: "https://extensions.blood/" }); await wait(800);
  const urls = (await call("Target.getTargets")).result.targetInfos.map((t) => `${t.title} ${t.url}`);
  assert.equal(urls.filter((u) => /popup.html/.test(u)).length, 2, urls.join()); assert.equal(urls.filter((u) => /^Extensions https:.*extensions.blood/.test(u)).length, 2, urls.join());
  console.log("tabs for its pages open");
  for (const link of process.env.REAL ? ["https://addons.mozilla.org/en-US/firefox/addon/darkreader/", "https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh"] : []) {
    await list.js(`document.querySelector("#link").value = ${JSON.stringify(link)}; document.querySelector("#add button").click()`);
    console.log(new URL(link).hostname, "gave", await list.until("(!document.querySelector('#ask').hidden && document.querySelector('#ask h2').textContent) || (!/Getting|Reload|opened/.test(document.querySelector('#said').textContent) && document.querySelector('#said').textContent)"));
    await list.js("document.querySelector('#no').click(); document.querySelector('#said').textContent = ''");
  }
} catch (e) { console.error(String(e.stack ?? e).slice(0, 3000)); run.kill("SIGKILL"); process.exit(1); }
run.stdio[3].end();
await new Promise((r) => run.once("exit", r));
console.log("closed cleanly");
process.exit(0);
