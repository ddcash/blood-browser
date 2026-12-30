const $ = (s) => document.querySelector(s);
const from = { chrome: "Chrome", firefox: "Firefox", edge: "Edge", file: "a file" };

/** Asks the browser's own program, which is written in Blood. */
async function ask(what, body = "") {
  const r = await fetch(`blood://app/${what}${what.includes("?") ? "&" : "?"}key=${KEY}`, { method: "POST", body });
  if (!r.ok) throw new Error("The browser could not do that (" + r.status + ").");
  return r.json();
}
const say = (s) => ($("#said").textContent = s);
const items = (el, list) => el.replaceChildren(...list.map((t) => Object.assign(document.createElement("li"), { textContent: t })));

const words = {
  "<all_urls>": "Read and change everything on every website",
  tabs: "See your open tabs", history: "Read and change your history", bookmarks: "Read and change your bookmarks",
  cookies: "Read and change cookies", downloads: "Manage your downloads", nativeMessaging: "Talk to other programs on this computer",
  webRequest: "Watch web requests", privacy: "Change privacy settings", proxy: "Change your proxy settings", management: "Manage your other extensions",
  clipboardRead: "Read what you copy", scripting: "Run scripts on the websites it may use", debugger: "Control pages completely", storage: "Store its own data",
};
const plain = (p) => words[p] ?? (/^\*?(https?)?:?\*?:\/\/\*\/\*$/.test(p) ? words["<all_urls>"] : p.includes("://") ? "Read and change pages at " + p : p);

/** Where a store keeps the file behind a link. */
async function find(link) {
  const u = new URL(link);
  const id = u.pathname.match(/(?:^|\/)([a-p]{32})(?:\/|$)/)?.[1];
  const version = navigator.userAgent.match(/Chrome\/([\d.]+)/)[1];
  if (id && /(^|\.)google\.com$/.test(u.hostname))
    return { from: "chrome", id, url: `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${version}&acceptformat=crx2,crx3&x=${encodeURIComponent(`id=${id}&uc`)}` };
  if (id && u.hostname === "microsoftedge.microsoft.com")
    return { from: "edge", id, url: `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&prodversion=${version}&x=${encodeURIComponent(`id=${id}&installsource=ondemand&uc`)}` };
  const slug = u.hostname === "addons.mozilla.org" && u.pathname.match(/\/addon\/([^/]+)/)?.[1];
  if (slug) {
    const r = await fetch(`https://addons.mozilla.org/api/v5/addons/addon/${slug}/`);
    if (!r.ok) throw new Error("Firefox's store does not know this extension.");
    return { from: "firefox", id: "", url: (await r.json()).current_version.file.url };
  }
  throw new Error("Paste the address of an extension's page in the Chrome, Edge or Firefox store.");
}

async function take(bytes, source, id) {
  say("Checking the extension…");
  const got = await ask(`install?from=${source}&id=${encodeURIComponent(id)}`, await bytes.arrayBuffer());
  if (got.error) return say(got.error);
  say("");
  $("#ask h2").textContent = `Add ${got.item.name} ${got.item.version}?`;
  const asks = [...new Set(got.item.asks.map(plain))];
  items($("#asks"), asks.length ? asks : ["Nothing special"]);
  items($("#notes"), got.item.notes);
  $("#ask").hidden = false;
}
const attempt = (f) => async (e) => {
  e?.preventDefault?.();
  try { await f(e); } catch (x) { say(x instanceof TypeError ? "That did not work. Check the link and your connection." : x.message); }
};

$("#add").addEventListener("submit", attempt(async () => {
  say("Getting the extension…");
  const at = await find($("#link").value.trim());
  const r = await fetch(at.url);
  if (!r.ok) throw new Error("The store did not give out this extension (" + r.status + ").");
  await take(await r.blob(), at.from, at.id);
}));
$("#pick").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", attempt(async () => {
  const f = $("#file").files[0];
  $("#file").value = "";
  if (f) await take(f, f.name.endsWith(".xpi") ? "firefox" : "file", "");
}));
$("#yes").addEventListener("click", attempt(async () => { $("#ask").hidden = true; show(await ask("agree")); }));
$("#no").addEventListener("click", () => ($("#ask").hidden = true));
$("#restart").addEventListener("click", attempt(async () => {
  await ask("restart");
  for (const w of await chrome.windows.getAll()) chrome.windows.remove(w.id);
}));

function show(state) {
  $("#again").hidden = !state.restart;
  $("#list").replaceChildren(...state.items.map((i) => {
    const card = document.createElement("div");
    card.className = "card";
    const row = Object.assign(document.createElement("div"), { className: "row" });
    const name = Object.assign(document.createElement("div"), { className: "grow" });
    name.append(Object.assign(document.createElement("h2"), { textContent: i.name }), Object.assign(document.createElement("div"), { className: "soft", textContent: `Version ${i.version}, from ${from[i.source] ?? i.source}${i.on ? "" : ", switched off"}` }));
    const turn = Object.assign(document.createElement("button"), { textContent: i.on ? "Switch off" : "Switch on" });
    turn.onclick = attempt(async () => show(await ask(`switch?id=${encodeURIComponent(i.id)}&on=${i.on ? 0 : 1}`)));
    const gone = Object.assign(document.createElement("button"), { textContent: "Remove" });
    gone.onclick = attempt(async () => show(await ask(`remove?id=${encodeURIComponent(i.id)}`)));
    row.append(name, turn, gone);
    card.append(row);
    if (i.notes.length) { const ul = document.createElement("ul"); ul.className = "soft"; items(ul, i.notes); card.append(ul); }
    return card;
  }));
}
attempt(async () => show(await ask("state")))();
