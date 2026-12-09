const B = self.BookmarkAI;
const $ = (s) => document.querySelector(s);
let settings, items = {}, currentTab = null;

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function showResult(msg, isErr) {
  const out = $("#saveResult"); out.textContent = "";
  if (msg) out.appendChild(el("div", isErr ? "err" : "ok", msg));
}
function savedText(entry) {
  return "Saved to “" + entry.category + "”" + (entry.source === "ai" ? " (AI)" : entry.source === "manual" ? " (manual)" : " (rules)") + (entry.summary ? " — " + entry.summary : "");
}

async function init() {
  ({ settings, items } = await B.getSettings());
  B.applyTheme(settings);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;
  const usable = tab && tab.url && B.isUsableUrl(tab.url);
  if (!usable) { $("#saveBtn").disabled = true; return; }
  const existing = items[tab.url];
  if (existing) {
    showResult(savedText(existing));
    $("#saveLabel").textContent = "Re-mark";
  }
}

$("#saveBtn").onclick = async () => {
  const btn = $("#saveBtn");
  btn.disabled = true;
  $("#saveLabel").textContent = "Marking…";
  showResult("");
  try {
    const res = await chrome.runtime.sendMessage({ type: "save-current", useNetwork: true });
    ({ settings, items } = await B.getSettings());
    if (res && res.error) {
      showResult(res.error, true);
      B.toast(res.error, "err");
    } else if (res && res.entry) {
      showResult(savedText(res.entry));
      B.toast("Saved to “" + res.entry.category + "”");
      $("#saveLabel").textContent = "Re-mark";
    }
  } catch (e) {
    showResult(String(e.message || e), true);
    B.toast(String(e.message || e), "err");
  }
  btn.disabled = !currentTab || !currentTab.url || !B.isUsableUrl(currentTab.url);
  if ($("#saveLabel").textContent === "Marking…") $("#saveLabel").textContent = (currentTab && items[currentTab.url]) ? "Re-mark" : "Mark";
};
$("#dashBtn").onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
  window.close();
};
init();
