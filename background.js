/* Background: auto-classifies every new browser bookmark, adds context menus,
   handles Alt+S command and popup/dashboard messages. */
importScripts("lib/lib.js");
const B = self.BookmarkAI;

const inFlightByUrl = new Map();
async function classifyAndStore(entry, useNetwork) {
  if (!entry || !entry.url) throw new Error("Bookmark URL is missing");
  const existing = inFlightByUrl.get(entry.url);
  if (existing) return existing;
  const job = (async () => {
    const { settings, items } = await B.getSettings();
    if (items[entry.url] && items[entry.url].source === "ai" && !useNetwork) return items[entry.url];
    const done = await B.classifyEntry(entry, settings, useNetwork && settings.autoClassify !== false);
    items[done.url] = done;
    await B.saveItems(items);
    return done;
  })();
  inFlightByUrl.set(entry.url, job);
  try { return await job; }
  finally { if (inFlightByUrl.get(entry.url) === job) inFlightByUrl.delete(entry.url); }
}

chrome.bookmarks.onCreated.addListener(async (id, node) => {
  if (!node.url || !B.isUsableUrl(node.url)) return;
  classifyAndStore({ id: node.id, title: node.title || node.url, url: node.url, dateAdded: node.dateAdded || Date.now() }, true)
    .catch(error => console.error("Pinbox: bookmark classification/storage failed", error));
});

/* Inject the pin widget into already-open tabs after install/update, so
   existing pages don't need a manual refresh to get it. The widget itself
   no-ops when its host element is already present. */
async function injectWidgetIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["lib/lib.js", "widget.js"] }); } catch {}
    }
  } catch {}
}
chrome.runtime.onInstalled.addListener(() => { injectWidgetIntoOpenTabs(); });
chrome.runtime.onStartup.addListener(() => { injectWidgetIntoOpenTabs(); });

chrome.contextMenus.create({ id: "bookmarkai-save", title: "Bookmark with Pinbox", contexts: ["page"] });
chrome.contextMenus.create({ id: "bookmarkai-open", title: "Open Pinbox organizer", contexts: ["action"] });
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "bookmarkai-open") chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
  if (info.menuItemId === "bookmarkai-save" && tab) saveTab(tab, true);
});

async function saveTab(tab, useNetwork) {
  if (!tab.url || !B.isUsableUrl(tab.url)) return { error: "This page can't be bookmarked (only http/https)." };
  let bm = null;
  try {
    const created = await chrome.bookmarks.create({ title: tab.title || tab.url, url: tab.url });
    bm = created;
  } catch { /* already bookmarked — still store metadata */ }
  const entry = await classifyAndStore({ id: bm && bm.id, title: tab.title || tab.url, url: tab.url, dateAdded: Date.now(), livePage: true }, useNetwork);
  return { entry };
}

chrome.commands && chrome.commands.onCommand.addListener(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await saveTab(tab, true);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "save-current") {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        sendResponse(await saveTab(tab, !!msg.useNetwork));
      } else if (msg.type === "save-page") {
        // From the floating pin widget on the page itself: same as saveTab
        // but the entry comes from the sender's page, not the active tab.
        const entry = msg.entry || {};
        if (!B.isUsableUrl(entry.url)) { sendResponse({ error: "This page can't be bookmarked (only http/https)." }); }
        else {
          let bm = null;
          try { bm = await chrome.bookmarks.create({ title: entry.title || entry.url, url: entry.url }); } catch {}
          sendResponse({ entry: await classifyAndStore({ id: bm && bm.id, title: entry.title || entry.url, url: entry.url, description: entry.description || "", dateAdded: Date.now(), livePage: true }, !!msg.useNetwork) });
        }
      } else if (msg.type === "remove-url") {
        // Pin widget unsave: removes the Pinbox entry only (same
        // semantics as dashboard Remove — the browser bookmark is kept).
        const { items } = await B.getSettings();
        const had = items[msg.url];
        if (had) { delete items[msg.url]; await B.saveItems(items); }
        sendResponse({ ok: true, removed: !!had, category: had && had.category });
      } else if (msg.type === "classify-url") {
        sendResponse({ entry: await classifyAndStore(msg.entry, !!msg.useNetwork) });
      } else if (msg.type === "classify-all-browser") {
        const tree = await chrome.bookmarks.getTree();
        const all = B.walkBookmarks(tree);
        const { settings, items } = await B.getSettings();
        let done = 0;
        for (const b of all) {
          if (items[b.url] && items[b.url].source === "ai") continue;
          items[b.url] = await B.classifyEntry(b, settings, !!msg.useNetwork && !!B.apiKeyOf(settings));
          done++;
          // Persist each completed item so MV3 worker shutdown cannot lose a long batch.
          await B.saveItems(items);
        }
        await B.saveItems(items);
        sendResponse({ done, total: all.length });
      } else sendResponse({ error: "Unknown message" });
    } catch (e) { sendResponse({ error: String(e.message || e) }); }
  })();
  return true;
});
