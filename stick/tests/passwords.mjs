// Signs in to a made-up site as a person would, and checks that the password is offered, kept, sealed and filled in.
// node tests/passwords.mjs PROGRAM   (with BLOOD_BROWSER_FOLDER set, as for passkeys.mjs; SLOW=6 waits longer)
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const slow = +(process.env.SLOW ?? 1), home = mkdtempSync(join(tmpdir(), "stick-")), posts = [];
const form = (more = "") => `<form method=post action=/in><input name=email type=email>${more}<input name=pass type=password><button>Sign in</button></form>`;
const pages = {
  "/": () => form(), "/join": () => `<form method=post action=/in><input name=email type=email><input name=pass type=password autocomplete=new-password><input name=again type=password><button>Join</button></form>`,
  "/news": () => "<form><input type=email name=mail></form>",
  // The name first and then the password, without a new page, as large sites do. It keeps its own copy of what was typed, as React does.
  "/steps": () => `<div id=b><input id=identifierId type=email autocomplete="username"><button id=n>Next</button></div><script>globalThis.model={};addEventListener("input",(e)=>model[e.target.type]=e.target.value);
    n.onclick=()=>{model.name=identifierId.value;setTimeout(()=>{b.innerHTML='<input type=password id=p><div role=button id=go>Go</div>';p.focus();go.onclick=()=>{model.sent=p.value;setTimeout(()=>b.innerHTML="Welcome",50)}},300)}</script>`,
  "/mine": (q) => (/(^|; )s=o%k!(;|$)/.test(q.headers.cookie ?? "") ? "Hello again" : "Who are you?") + `<script>document.title=document.cookie</script>`,
  "/frame": () => `<iframe src="/"></iframe>`,
};
const site = createServer((q, r) => {
  r.setHeader("content-type", "text/html");
  if (q.method === "POST") { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { const d = Object.fromEntries(new URLSearchParams(b)); posts.push(d); r.end(`<!DOCTYPE html><title>in</title>${/^right/.test(d.pass) ? "Welcome" : "Wrong password" + form()}`); }); return; }
  r.end("<!DOCTYPE html><title>Shop</title>" + (pages[q.url]?.(q) ?? ""));
}).listen(0, "localhost");
await new Promise((r) => site.once("listening", r));
const url = `http://localhost:${site.address().port}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms * slow));
setTimeout(() => { console.error("took too long"); process.exit(1); }, 100000 * slow).unref();

async function browser() {
  const run = spawn(process.argv[2], ["--remote-debugging-pipe", "--no-first-run", "--disable-gpu", "--no-sandbox", `--user-data-dir=${home}/profile`, "about:blank"], { env: { ...process.env, HOME: home }, stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
  process.on("exit", () => run.kill("SIGKILL"));
  const open = new Map(), dialogs = [];
  let rest = "", id = 0;
  run.stdio[4].on("data", (d) => { rest += d; const parts = rest.split("\0"); rest = parts.pop(); for (const m of parts.map((t) => JSON.parse(t))) if (m.id) { open.get(m.id)?.(m); open.delete(m.id); } else if (m.method === "Page.javascriptDialogOpening") dialogs.push(m.params); else if (m.method === "Page.javascriptDialogClosed" && m.params.result === false && dialogs.length) dialogs.shift(); });
  const call = (method, params = {}, sessionId) => new Promise((r) => { open.set(++id, r); run.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0"); });
  const { result: { targetId } } = await call("Target.createTarget", { url: "about:blank" }), { result: { sessionId: s } } = await call("Target.attachToTarget", { targetId, flatten: true });
  await call("Page.enable", {}, s);
  await call("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false }, s);
  const js = async (expression) => { const { result: r } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, s); if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description + "\n" + expression); return r?.result?.value; };
  const until = async (code) => { for (let i = 0; i < 100; i++) { const v = await js(code).catch(() => 0); if (v) return v; await wait(80); } throw new Error(`never: ${code}\n${JSON.stringify(dialogs)} ${await js("document.body.innerHTML.slice(0, 900)")}`); };
  const visit = async (to) => { await call("Page.navigate", { url: to }, s); await until(`document.readyState === "complete" && location.href.startsWith(${JSON.stringify(to)})`); };
  const type = async (sel, text) => { await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select?.(); })()`); await call("Input.insertText", { text }, s); };
  const click = async (sel) => { const { x, y } = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`); for (const t of ["mousePressed", "mouseReleased"]) await call("Input.dispatchMouseEvent", { type: t, x, y, button: "left", clickCount: 1 }, s); };
  const dialog = async (kind, part, text) => { for (let i = 0; i < 100 && !dialogs.length; i++) await wait(60); const d = dialogs.shift(); assert(d?.message.includes(part) && d.type === kind, `expected ${kind} "${part}", got ${JSON.stringify(d)}`); await call("Page.handleJavaScriptDialog", { accept: text !== null, promptText: text ?? undefined }, s); await wait(300); return d.message; };
  const quiet = async (why) => { await wait(2600); assert.deepEqual(dialogs, [], why); };
  const shot = async (n) => { if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/${n}.png`, Buffer.from((await call("Page.captureScreenshot", { format: "png" }, s)).result.data, "base64")); };
  const stop = async () => { const gone = new Promise((r) => run.once("exit", r)); call("Browser.close"); assert.equal(await Promise.race([gone, wait(6000).then(() => "still running")]), 0); };
  const signIn = async (user, pass) => { await visit(url + "/"); await type("[name=email]", user); await type("[name=pass]", pass); await click("button"); await until("document.title === 'in'"); };
  return { js, until, visit, type, click, dialog, quiet, stop, signIn, shot, call, s };
}
const filled = "document.querySelector('[name=pass]')?.value", file = () => readFileSync(join(home, "passkeys.json"), "utf8");

let b = await browser();
await b.signIn("cash@example.com", "bad"); await b.quiet("a wrong password must not be offered");
await b.signIn("cash@example.com", "right1");
await b.dialog("prompt", "save the password of cash@example.com on localhost?\n\nChoose a PIN", "123"); await b.dialog("prompt", "too short", "secret1");
assert(!/right1|cash|localhost/.test(file()), "the file must be sealed");
await b.visit(url + "/"); await b.until(`${filled} === "right1"`); assert.equal(await b.js("document.querySelector('[name=email]').value"), "cash@example.com");
await b.click("button"); await b.until("document.title === 'in'"); assert.deepEqual(posts.at(-1), { email: "cash@example.com", pass: "right1" }); await b.quiet("a saved password must not be offered again");
console.log("offered, saved, and filled in");

await b.signIn("cash@example.com", "right2"); await b.dialog("confirm", "change the saved password", "");
await b.visit(url + "/"); await b.until(`${filled} === "right2"`);
await b.signIn("other@example.com", "right3"); await b.dialog("confirm", "save the password of other@example.com", "");
await b.visit(url + "/"); await b.dialog("prompt", "Which account", "2"); await b.until(`${filled} === "right2"`);
console.log("changed one, and picked one of two");

await b.type("[name=email]", "other@example.com"); await b.js("document.querySelector('[name=pass]').focus()"); await b.until(`${filled} === "right3"`);
await b.visit(url + "/steps"); await b.dialog("prompt", "Which account", "2"); await b.until("identifierId.value === 'cash@example.com'"); await b.click("#n"); await b.until("globalThis.p?.value === 'right2' && model.password === 'right2'"); await b.click("#go"); await b.until("model.sent === 'right2'");
await b.visit(url + "/news"); await b.quiet(); assert.equal(await b.js("document.querySelector('input').value"), "", "a newsletter's field stays empty");
await b.visit(url + "/frame"); await b.quiet(); assert.equal(await b.js("frames[0].document.querySelector('[name=pass]').value"), "", "nothing is filled in inside frames");
await b.visit(url + "/join"); await b.quiet(); assert.equal(await b.js(filled), "", "a new account's form stays empty");
await b.type("[name=email]", "new@example.com"); await b.type("[name=pass]", "right4"); await b.type("[name=again]", "right4"); await b.click("button"); await b.dialog("confirm", "new@example.com", null);
console.log("name and password on two steps work, and new accounts are offered");
await b.stop();

b = await browser();
await b.visit(url.replace("localhost", "127.0.0.1") + "/"); await b.quiet("another site must not ask for the PIN");
await b.visit(url + "/"); await b.dialog("prompt", "fill in your saved password for localhost", "wrong!!"); await b.dialog("prompt", "wrong", "secret1");
await b.dialog("prompt", "Which account", null); await b.visit(url + "/steps"); await b.dialog("prompt", "Which account", null); await b.type("#identifierId", "other@example.com"); await b.click("#n"); await b.until("globalThis.p?.value === 'right3'");
console.log("locked after a new start, and opened with the PIN once");

const list = "https://passwords.blood/", cards = "document.querySelectorAll('#logins .card').length";
await b.visit(list); await b.until(`${cards} === 2`); assert(!(await b.js("document.documentElement.outerHTML")).includes("right"), "passwords are only sent when shown");
await b.shot("list");
await b.click("#logins .card button"); await b.until("/right[23]/.test(document.querySelector('#logins .card').textContent)");
await b.js(`(() => { const f = document.querySelector("#import"); f.text.value = 'name,url,username,password,note\\n"A, b",https://a.example/login?x=1,me,"p,""q""",\\nR,http://192.168.8.1/,,router1,\\nbad,,x,y,\\n'; f.requestSubmit(); })()`);
await b.until(`${cards} === 4 && document.querySelector("#told").textContent.includes("left out")`);
const got = await b.js(`Promise.all([["https://a.example","me"],["http://192.168.8.1",""]].map(async ([site, user]) => (await ask("show", { site, user })).password))`);
assert.deepEqual(got, ['p,"q"', "router1"]);
await b.js(`(() => { const f = document.querySelector("#repin"); f.pin.value = "secret1"; f.fresh.value = "secret2"; f.requestSubmit(); })()`); await b.until("told.textContent.includes('PIN is changed')");
for (let i = 0; i < 2; i++) await b.js(`document.querySelector("#logins .card:last-child .row button:last-child").click()`); await b.until(`${cards} === 3`);
await b.click("#lock"); await b.until(`${cards} === 0 && !unlock.hidden`); await b.shot("locked");
assert.equal((await b.js(`ask("show", { site: "https://a.example", user: "me" })`)).password, "");
await b.js(`(() => { const f = document.querySelector("#unlock"); f.pin.value = "secret2"; f.requestSubmit(); })()`); await b.until(`${cards} === 3`);
await b.visit(url + "/news");
assert.equal(await b.js(`fetch("${list}").then((r) => r.type === "opaque" ? "refused" : "read", () => "refused")`), "refused");
await b.visit("https://extensions.blood/"); await b.until("!document.querySelector('#extensions').hidden && document.querySelector('#passwords').hidden");
console.log("the list shows, imports, deletes, locks and changes the PIN");

// As a person pastes "Copy as cURL (bash)" into the console's address bar, which takes it for words to search for.
const paste = async (line) => (await b.call("Page.navigate", { url: "https://duckduckgo.com/?q=" + encodeURIComponent(line) }, b.s)).result;
await b.visit(url + "/mine"); await b.until("document.body.innerText.includes('Who are you')");
await paste(`curl '${url}/api/list' \\  -H 'accept: */*' \\  -b $'s=o%k\\u0021; other=1' \\  -H 'referer: ${url}/mine' \\  --data-raw '{}'`);
await b.until("document.body?.innerText.includes('Hello again')"); assert.equal(await b.js("location.pathname + document.title"), "/mines=o%k!; other=1");
assert.match((await paste("curl 'nothing' -H 'Cookie: a=b'")).errorText, /INVALID/); await b.dialog("alert", "Copy as cURL (bash)", "");
console.log("a pasted command signs in");
await b.stop();
console.log("closed cleanly");
process.exit();
