// Starts out/blood-browser and uses it like a person would. Needs Node 22, and on Linux a display (xvfb-run).
// node tests/browser.mjs [link or file of an extension]...
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert";

const PORT = 9333, APP = "chrome-extension://nnlaabjdbdamdbaocdakhjlmciogamjo/extensions.html";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const list = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => []);

async function connect(url) {
  const ws = new WebSocket(url), open = new Map(), events = [];
  let id = 0;
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { open.get(d.id)?.(d); open.delete(d.id); } else events.push(d); };
  const call = (method, params = {}) => new Promise((r) => { open.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const { result: r } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r?.result?.value;
  };
  return { call, run, events };
}
async function page(part) {
  for (let i = 0; i < 80; i++) {
    const t = (await list()).find((t) => t.type === "page" && t.url.includes(part));
    if (t) return connect(t.webSocketDebuggerUrl);
    await wait(250);
  }
  throw new Error("no page with " + part);
}
async function until(what, f, ms = 40000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) { const r = await f(); if (r) return r; }
  throw new Error("waited too long: " + what);
}

const site = createServer((q, r) => r.setHeader("content-type", "text/html").end('<!DOCTYPE html><title>Local</title><body style="background:#fff"><h1>Page')).listen(0, "127.0.0.1");
await new Promise((r) => site.once("listening", r));
const local = `http://127.0.0.1:${site.address().port}/`;

const browser = spawn(resolve(process.platform === "win32" ? "out/blood-browser.exe" : "out/blood-browser"), [], {
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, BLOOD_BROWSER_HOME: mkdtempSync(join(tmpdir(), "bb-")), BLOOD_BROWSER_SWITCHES: `disable-gpu;password-store=basic;remote-debugging-port=${PORT}` },
});
// After a restart on Windows the browser is another process.
let pid = browser.pid;
const lives = () => { try { return process.kill(pid, 0); } catch { return false; } };
async function find() {
  const { webSocketDebuggerUrl } = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json());
  const { result } = await (await connect(webSocketDebuggerUrl)).call("SystemInfo.getProcessInfo");
  pid = result.processInfo.find((p) => p.type === "browser").id;
}
try {
  const start = await page("newtab");
  console.log("engine", (await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json())).Browser);
  await until("start page", () => start.run(`document.querySelector("h1")?.textContent === "Blood Browser"`));
  await start.call("Page.navigate", { url: APP });
  let p = await page("extensions.html");
  await wait(500);

  const names = [];
  for (const from of process.argv.slice(2)) {
    if (from.startsWith("https:")) await p.run(`$("#link").value = ${JSON.stringify(from)}; $("#add").requestSubmit()`);
    else {
      const { result: { root } } = await p.call("DOM.getDocument");
      const { result: { nodeId } } = await p.call("DOM.querySelector", { nodeId: root.nodeId, selector: "#file" });
      await p.call("DOM.setFileInputFiles", { nodeId, files: [resolve(from)] });
    }
    await until("offer of " + from, async () => {
      const said = await p.run(`$("#said").textContent`);
      if (said && !said.endsWith("…")) throw new Error(from + ": " + said);
      return p.run(`!$("#ask").hidden`);
    });
    names.push((await p.run(`$("#ask h2").textContent`)).replace(/^Add (.*) \S+\?$/, "$1"));
    await p.run(`$("#yes").click()`);
    await until("adding " + from, () => p.run(`$("#list").innerText.includes(${JSON.stringify(names.at(-1))})`));
    console.log("added", names.at(-1));
  }

  if (names.length) {
    await p.run(`setTimeout(() => $("#restart").click(), 100)`);
    await until("stop", async () => !(await list()).length);
    p = await page("extensions.html");
    await find();
    const on = await until("extensions", async () => {
      const l = await p.run(`chrome.management?.getAll().then((l) => l.filter((e) => e.enabled).map((e) => e.name))`);
      return l && names.every((n) => l.includes(n)) && l;
    });
    console.log("running after the restart:", on.join(", "));
  }

  // Another extension or a web page must not reach the program.
  await p.run(`chrome.tabs.create({ url: ${JSON.stringify(local)} })`);
  const web = await page(local);
  await wait(1500);
  assert.equal(await web.run(`fetch("blood://app/state", { method: "POST" }).then((r) => "read", () => "refused")`), "refused");
  if (names.includes("Dark Reader")) {
    await until("dark page", () => web.run(`getComputedStyle(document.body).backgroundColor !== "rgb(255, 255, 255)"`));
    console.log("Dark Reader darkens a page");
  }
  if (names.some((n) => n.startsWith("uBlock Origin Lite"))) {
    await web.call("Network.enable");
    await web.run(`fetch("https://securepubads.g.doubleclick.net/tag/js/gpt.js", { mode: "no-cors" }).catch(() => 0)`);
    await until("blocked ad", () => web.events.some((e) => e.method === "Network.loadingFailed" && e.params.errorText === "net::ERR_BLOCKED_BY_CLIENT"));
    console.log("uBlock Origin Lite blocks an ad");
  }
  if (process.env.SHOT) await new Promise((r) => spawn(process.env.SHOT, { shell: true, stdio: "inherit" }).once("exit", r));
  if (process.platform === "win32") {
    await p.run(`chrome.tabs.create({ url: "chrome://sandbox" })`);
    const box = await page("chrome://sandbox");
    await until("sandbox table", async () => (await box.run(`document.body.innerText`))?.includes("Renderer"));
    console.log(await box.run(`document.body.innerText`));
  }
  await p.run(`setTimeout(() => chrome.windows.getAll().then((l) => l.forEach((w) => chrome.windows.remove(w.id))), 100)`);
  await until("the end", () => !lives(), 15000);
  if (pid === browser.pid) assert.equal(browser.exitCode, 0);
  console.log("closed cleanly");
} finally {
  if (lives()) process.kill(pid, "SIGKILL");
  site.close();
}
process.exit(process.exitCode ?? 0);
