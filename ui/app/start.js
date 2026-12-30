const box = document.querySelector("#q");

/** An address if it looks like one, otherwise nothing. */
function address(s) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (!/\s/.test(s) && (/^localhost(:\d+)?(\/|$)/.test(s) || /^[^/]+\.[a-z]{2,}(:\d+)?(\/|$)/i.test(s))) return "https://" + s;
  return "";
}
document.querySelector("#find").addEventListener("submit", (e) => {
  e.preventDefault();
  const s = box.value.trim();
  if (!s) return;
  const url = address(s);
  if (url) chrome.tabs.update({ url });
  else chrome.search.query({ text: s, disposition: "CURRENT_TAB" });
});
document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => chrome.tabs.update({ url: b.dataset.go.includes(":") ? b.dataset.go : chrome.runtime.getURL(b.dataset.go) })));

function fill(id, list) {
  if (!list.length) return;
  const part = document.querySelector(id);
  for (const { title, url } of list) {
    const a = document.createElement("a");
    a.href = url;
    const icon = document.createElement("img");
    icon.width = icon.height = 16;
    icon.alt = "";
    icon.src = chrome.runtime.getURL("/_favicon/?size=16&pageUrl=" + encodeURIComponent(url));
    const name = document.createElement("span");
    name.textContent = title || url;
    a.append(icon, name);
    part.querySelector(".tiles").append(a);
  }
  part.hidden = false;
}
const web = (x) => /^https?:/.test(x.url ?? "");
chrome.topSites.get().then((l) => fill("#sites", l.filter(web).slice(0, 8)));
chrome.bookmarks.getRecent(12).then((l) => fill("#marks", l.filter(web)));
