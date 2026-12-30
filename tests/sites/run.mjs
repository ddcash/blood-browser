// Opens public pages in one engine and writes down what each costs. No account is used.
// node run.mjs NAME PROGRAM [ARGUMENTS]...   The program serves DevTools on port 9500.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { chromium } from "playwright-core";

const SITES = {
  google: "https://accounts.google.com/", search: "https://www.google.com/search?q=openstick", youtube: "https://www.youtube.com/",
  wikipedia: "https://en.wikipedia.org/wiki/Web_browser", github: "https://github.com/login", microsoft: "https://login.live.com/",
  reddit: "https://www.reddit.com/", bbc: "https://www.bbc.com/news", amazon: "https://www.amazon.com/", passkeys: "https://webauthn.io/",
};
const [, , name, program, ...args] = process.argv;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const late = (p, ms) => Promise.race([p, wait(ms).then(() => { throw new Error("took over " + ms / 1000 + " s"); })]);
const text = (f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
function family(pid) {
  const all = [pid];
  for (const t of (() => { try { return readdirSync(`/proc/${pid}/task`); } catch { return []; } })())
    for (const c of text(`/proc/${pid}/task/${t}/children`).trim().split(" ").filter(Boolean)) all.push(...family(+c));
  return all;
}
const memory = () => family(run.pid).reduce((n, p) => n + +(text(`/proc/${p}/smaps_rollup`).match(/^Pss:\s+(\d+)/m)?.[1] ?? 0), 0) / 1024 | 0;
const cpu = () => family(run.pid).reduce((n, p) => { const f = text(`/proc/${p}/stat`).split(") ")[1]?.split(" "); return f ? n + (+f[11] + +f[12]) * 10 : n; }, 0);

mkdirSync("shots", { recursive: true });
const run = spawn(program, args, { stdio: "ignore" });
await wait(2500);
const browser = await chromium.connectOverCDP("http://127.0.0.1:9500");
const context = browser.contexts()[0] ?? await browser.newContext();
console.log(`| ${name} | load s | cpu s | memory MB | elements | title |\n|---|---|---|---|---|---|`);
for (const [site, url] of Object.entries(SITES)) {
  const before = cpu(), start = Date.now();
  let note = "", page;
  try {
    page = await late(context.newPage(), 10000);
    await page.setViewportSize({ width: 1100, height: 750 });
    await page.goto(url, { waitUntil: "load", timeout: 25000 }).catch((e) => { note = " (" + e.message.split("\n")[0].slice(0, 60) + ")"; });
    const load = ((Date.now() - start) / 1000).toFixed(1);
    await wait(3000);
    const n = await late(page.evaluate(() => document.querySelectorAll("*").length), 8000).catch(() => "?");
    const title = await late(page.title(), 5000).catch(() => "?");
    console.log(`| ${site} | ${load} | ${((cpu() - before) / 1000).toFixed(1)} | ${memory()} | ${n} | ${title.replaceAll("|", "/").slice(0, 50)}${note} |`);
    await page.screenshot({ path: `shots/${site}-${name}.jpg`, type: "jpeg", quality: 60, timeout: 12000 }).catch((e) => console.log(`${site}: no picture: ${e.message.split("\n")[0]}`));
  } catch (e) { console.log(`| ${site} | ${e.message.split("\n")[0]} |`); }
  if (page) await late(page.close(), 5000).catch(() => {});
}
run.kill("SIGKILL");
process.exit();
