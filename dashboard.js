const B = self.BookmarkAI;
const $ = (s) => document.querySelector(s);

/* Optimistic model:
   - `items` (in memory) is what the UI renders, always. Mutations land there
     and in the DOM *first*; persistence happens in the background.
   - A card is patched in place (reconciled by URL), never rebuilt wholesale,
     so scroll position, focus, and favicons survive a change.
   - Only the dirty URLs are written back, merged onto the latest stored
     copy — a background classify can never be clobbered by our save, and
     our save never waits on the network.
   - If the write fails, the snapshot taken before the mutation is restored
     and the UI is patched back.
   - External writes (background auto-classify, imports) arrive via
     chrome.storage.onChanged and are merged per-item, skipping any URL
     with a pending optimistic change, so our own echo is a no-op. */

let settings, items = {}, activeCat = new URLSearchParams(location.search).get("cat") || "";
const cardByUrl = new Map();      // url -> card element (flat view)
const sigByUrl = new Map();       // url -> JSON signature last rendered
const dirty = new Map();          // url -> entry | null (null = deleted)
const busy = new Set();           // urls currently classifying
let persistTimer = 0, persistChain = Promise.resolve();
let undoState = null;             // {url, entry, timer}

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function sig(entry) { return JSON.stringify(entry); }
function status(msg, isErr) { const s = $("#status"); s.textContent = ""; if (msg) s.appendChild(el("div", isErr ? "err" : "ok", msg)); }
function asideStatus(m) { const el2 = $("#libStatus"); if (el2) el2.textContent = m; }

/* ---------- in-organizer debugger ----------
   Captures console.error/warn, window errors, unhandled rejections, and
   error toasts into a capped in-memory log shown in the bottom panel. */
const debugLogs = [];
function logEvent(level, msg) {
  debugLogs.push({ time: new Date().toLocaleTimeString(), level: level === "warn" ? "warn" : "error", msg: String(msg || "") });
  if (debugLogs.length > 200) debugLogs.shift();
  const badge = $("#dbgCount");
  badge.textContent = String(debugLogs.length);
  badge.hidden = !debugLogs.length;
  if (badge.hidden === false && !$("#debugPanel").hidden) renderDebug();
}
function renderDebug() {
  const filter = $("#dbgFilter").value;
  const box = $("#dbgList"); box.textContent = "";
  const rows = debugLogs.filter(l => filter === "all" || l.level === filter);
  $("#dbgCountText").textContent = rows.length + " shown · " + debugLogs.length + " total";
  if (!rows.length) { box.appendChild(el("div", "dbg-empty", "No errors or warnings captured yet.")); return; }
  for (const l of rows) {
    const row = el("div", "dbg-row");
    row.append(el("span", "dbg-time", l.time), el("span", "dbg-lvl " + l.level, l.level.toUpperCase()), el("span", "dbg-msg", l.msg));
    box.appendChild(row);
  }
  box.scrollTop = box.scrollHeight;
}
window.addEventListener("error", (e) => logEvent("error", e.message || "Unknown error"));
window.addEventListener("unhandledrejection", (e) => logEvent("error", (e.reason && e.reason.message) || String(e.reason || "Unhandled rejection")));
["error", "warn"].forEach((lvl) => {
  const orig = console[lvl].bind(console);
  console[lvl] = (...args) => {
    logEvent(lvl, args.map(x => { try { return typeof x === "string" ? x : (x && x.message) || String(x); } catch { return "?"; } }).join(" "));
    orig(...args);
  };
});
const _toast = B.toast.bind(B);
let _lastErr = { msg: "", at: 0 };
B.toast = (msg, type, action, opts) => {
  if (type === "err" && !(opts && opts.id)) {
    const now = Date.now();
    if (msg === _lastErr.msg && now - _lastErr.at < 4000) return _toast(msg, type, action, opts); // lib dedupes display; skip duplicate log
    _lastErr = { msg, at: now };
    logEvent("error", msg);
  }
  return _toast(msg, type, action, opts);
};
$("#dbgVersion").textContent = "lib v" + B.VERSION;
$("#debugBtn").onclick = () => {
  const panel = $("#debugPanel");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) renderDebug();
};
$("#dbgClose").onclick = () => { $("#debugPanel").hidden = true; };
$("#dbgClear").onclick = () => { debugLogs.length = 0; $("#dbgCount").hidden = true; renderDebug(); };
$("#dbgFilter").onchange = renderDebug;
$("#dbgCopy").onclick = async () => {
  const text = debugLogs.map(l => `[${l.time}] ${l.level.toUpperCase()} ${l.msg}`).join("\n");
  try { await navigator.clipboard.writeText(text); B.toast("Debug log copied (" + debugLogs.length + " entries)."); }
  catch { B.toast("Couldn't copy debug log.", "err"); }
};

/* ---------- persistence (background, debounced, merged) ---------- */

function markDirty(url) { dirty.set(url, items[url] ? { ...items[url] } : null); schedulePersist(); }

function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistChain = persistChain.then(flushPersist).catch(() => {}); }, 150);
}

async function flushPersist() {
  if (!dirty.size) return;
  const batch = new Map(dirty); dirty.clear();
  try {
    const stored = (await chrome.storage.local.get("items")).items || {};
    for (const [url, entry] of batch) {
      if (entry) stored[url] = entry; else delete stored[url];
      // A newer optimistic change to the same URL supersedes this batch.
      if (!dirty.has(url)) sigByUrl.set(url, sig(stored[url] || {}));
    }
    await chrome.storage.local.set({ items: stored });
  } catch (e) {
    // Roll back only the URLs nobody has since touched.
    let rolled = false;
    for (const [url, entry] of batch) {
      if (dirty.has(url) || busy.has(url)) { if (entry) items[url] = entry; continue; }
      if (entry) items[url] = entry; else delete items[url];
      sigByUrl.delete(url); rolled = true;
    }
    if (rolled) { renderSidebar(); syncResults(); }
    status("Couldn't save your changes — they were restored. (" + (e.message || e) + ")", true);
    B.toast("Couldn't save your changes — they were restored.", "err");
  }
}

/* ---------- read side ---------- */

function visibleEntries() {
  const q = $("#search").value.trim().toLowerCase();
  let list = Object.values(items).filter(e => !activeCat || (e.category || "Uncategorized") === activeCat);
  if (q) list = list.filter(e => [e.title, e.url, e.category, B.domainOf(e.url), (e.tags || []).join(" "), e.summary].join(" ").toLowerCase().includes(q));
  const s = $("#sort").value;
  list.sort((a, b) => s === "old" ? (a.dateAdded || 0) - (b.dateAdded || 0)
    : s === "az" ? (a.title || "").localeCompare(b.title || "")
    : s === "cat" ? ((a.category || "") + (b.title || "")).localeCompare((b.category || "") + (a.title || ""))
    : (b.dateAdded || 0) - (a.dateAdded || 0));
  return list;
}

/* ---------- cards ---------- */

function renderCard(entry) {
  const card = el("div", "card" + (busy.has(entry.url) ? " busy" : ""));
  card.dataset.url = entry.url;
  const img = el("img"); img.src = B.faviconOf(entry.url); img.alt = "";
  const tile = el("div", "favicon-tile"); tile.appendChild(img);
  const main = el("div", "card-main");
  const a = el("a", "title", entry.title || entry.url); a.href = entry.url; a.target = "_blank"; a.rel = "noopener";
  main.appendChild(a);
  const domain = B.domainOf(entry.url);
  const metaParts = [domain];
  if (entry.dateAdded) metaParts.push(new Date(entry.dateAdded).toLocaleDateString());
  if (entry.dead) metaParts.push(entry.deadStatus === 404 || entry.deadStatus === 410 ? "dead link (" + entry.deadStatus + ")" : "dead link (unreachable)");
  else if (entry.aiError) metaParts.push("AI failed");
  else if (entry.source === "manual") metaParts.push("manual");
  const meta = el("div", "meta muted", metaParts.join(" · "));
  if (entry.source === "ai" && !entry.aiError && !entry.dead) meta.append(" ", el("span", "ai-badge", "AI"));
  main.appendChild(meta);
  if (entry.summary) main.appendChild(el("div", "summary", entry.summary));
  const tags = (entry.tags || []).filter(x => x.toLowerCase() !== domain.toLowerCase());
  if (tags.length) { const t = el("div", "tags"); tags.forEach(x => t.appendChild(el("span", "tag", x))); main.appendChild(t); }

  const sel = document.createElement("select");
  sel.setAttribute("aria-label", "Move to category");
  B.categories(settings).forEach(c => { const o = el("option", null, c); o.value = c; if (c === entry.category) o.selected = true; sel.appendChild(o); });
  sel.onchange = () => moveEntry(entry, sel.value);

  const aiBtn = el("button", "btn-soft small", busy.has(entry.url) ? "Classifying…" : (B.isExcludedDomain(entry.url, settings.excludedDomains) ? "Excluded from AI" : (!settings.allowProviderSharing ? "Enable AI sharing" : (B.apiKeyOf(settings) ? "Re-classify" : "Add key for AI"))));
  aiBtn.disabled = busy.has(entry.url);
  aiBtn.onclick = () => reclassifyEntry(entry, aiBtn);

  const delBtn = el("button", "btn-danger small", "Remove");
  delBtn.onclick = () => removeEntry(entry);

  const acts = el("div", "actions"); acts.append(sel, aiBtn, delBtn);
  card.append(tile, main, acts);
  return card;
}

/* Patch one card in place when it still belongs in the current view;
   otherwise fall back to a reconcile (visibility / grouping changed). */
function patchCard(entry) {
  if ($("#sort").value === "cat") { syncResults(); return; }
  const vis = visibleEntries();
  if (!vis.some(e => e.url === entry.url)) { syncResults(); return; }
  const old = cardByUrl.get(entry.url);
  const fresh = renderCard(entry);
  sigByUrl.set(entry.url, sig(entry));
  if (old) { old.replaceWith(fresh); cardByUrl.set(entry.url, fresh); }
  else syncResults();
}

/* ---------- optimistic mutations ---------- */

function moveEntry(entry, category) {
  category = B.canonicalCategory(category, settings);
  if (entry.category === category) return;
  entry.category = category; entry.source = "manual"; entry.classifiedAt = Date.now();
  markDirty(entry.url);              // persists in the background, debounced
  renderSidebar();                   // counts move instantly
  patchCard(entry);                  // card (or its folder) moves instantly
  B.toast("Moved to “" + category + "”.");
}

function removeEntry(entry) {
  const removed = { ...entry };
  delete items[entry.url];
  markDirty(entry.url);
  renderSidebar();
  patchCard(removed);                // no longer visible -> node drops out now

  clearTimeout(undoState && undoState.timer);
  const state = { url: removed.url, timer: 0 };
  state.timer = setTimeout(() => { if (undoState === state) undoState = null; }, 6000);
  undoState = state;
  B.toast("Removed “" + (removed.title || removed.url) + "”.", "ok", {
    label: "Undo",
    run: () => {
      clearTimeout(state.timer);
      if (undoState === state) undoState = null;
      items[removed.url] = removed;
      markDirty(removed.url);
      renderSidebar(); syncResults();
    }
  });
}

async function reclassifyEntry(entry, btn) {
  if (!settings.allowProviderSharing) { B.toast("AI sharing is off. Enable it in Settings → Behavior to send bookmark details to your provider.", "err"); openSettings("behavior"); return; }
  if (B.isExcludedDomain(entry.url, settings.excludedDomains)) { B.toast("This domain is excluded from AI. Change its exclusion in Settings → Behavior.", "err"); openSettings("behavior"); return; }
  if (!B.apiKeyOf(settings)) { openSettings("ai"); return; }
  busy.add(entry.url);
  if (btn) { btn.textContent = "Classifying…"; btn.disabled = true; }
  const card = cardByUrl.get(entry.url); if (card) card.classList.add("busy");
  try {
    const done = await B.classifyEntry({ ...entry }, settings, true);
    busy.delete(entry.url);
    const hadMoved = dirty.has(entry.url); // user moved it while we classified
    items[entry.url] = hadMoved ? { ...done, category: entry.category, source: entry.source } : done;
    if (!hadMoved) markDirty(entry.url);
    if (done.aiError) B.toast(done.aiError, "err");
    renderSidebar(); patchCard(items[entry.url]);
    return items[entry.url];
  } catch (e) {
    busy.delete(entry.url);
    if (btn) { btn.textContent = "Re-classify"; btn.disabled = false; }
    if (card) card.classList.remove("busy");
    B.toast((e.message || e) + "", "err");
  }
}

/* ---------- rendering: sidebar cheap, results reconciled ---------- */

const PIN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6v6l2.5 4h-11L9 9z"/><path d="M12 13v8"/></svg>';

async function togglePin(cat) {
  const pinned = new Set(settings.pinnedCategories || []);
  const was = pinned.has(cat);
  if (was) pinned.delete(cat); else pinned.add(cat);
  settings.pinnedCategories = [...pinned];
  renderSidebar();   // optimistic reorder
  try {
    await B.saveSettings(settings);
    B.toast(was ? "Unpinned “" + cat + "”." : "Pinned “" + cat + "” to top.");
  } catch (e) {
    if (was) pinned.add(cat); else pinned.delete(cat);
    settings.pinnedCategories = [...pinned];
    renderSidebar();
    B.toast("Couldn't save pin.", "err");
  }
}

function renderSidebar() {
  const all = Object.values(items);
  $("#allCount").textContent = all.length ? String(all.length) : "";
  const counts = {};
  all.forEach(e => { counts[e.category || "Uncategorized"] = (counts[e.category || "Uncategorized"] || 0) + 1; });
  const pinnedSet = new Set(settings.pinnedCategories || []);
  const list = $("#catList"); list.textContent = "";
  Object.entries(counts)
    .sort((a, b) => ((pinnedSet.has(a[0]) ? 0 : 1) - (pinnedSet.has(b[0]) ? 0 : 1)) || (b[1] - a[1]))
    .forEach(([cat, n]) => {
      const b = el("button", "catbtn" + (cat === activeCat ? " active" : ""));
      const isPinned = pinnedSet.has(cat);
      const pin = el("span", "pinbtn" + (isPinned ? " pinned" : ""));
      pin.innerHTML = PIN_SVG;
      pin.title = isPinned ? "Unpin category" : "Pin category to top";
      pin.setAttribute("role", "button");
      pin.setAttribute("aria-label", pin.title);
      pin.tabIndex = 0;
      const onPin = (e) => { e.stopPropagation(); togglePin(cat); };
      pin.onclick = onPin;
      pin.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPin(e); } };
      b.append(el("span", null, cat), pin, el("span", "muted", String(n)));
      b.onclick = () => { activeCat = cat; history.replaceState(null, "", "?cat=" + encodeURIComponent(cat)); renderSidebar(); syncResults(); };
      b.title = "Right-click for folder actions";
      b.oncontextmenu = (e) => { e.preventDefault(); openCatMenu(cat, e.clientX, e.clientY, b); };
      b.onkeydown = (e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const r = b.getBoundingClientRect();
          openCatMenu(cat, r.left + 24, r.bottom - 4, b);
        }
      };
      list.appendChild(b);
    });
  // Keep counts fresh if the active folder vanished under us.
  if (activeCat && !counts[activeCat]) { activeCat = ""; history.replaceState(null, "", location.pathname); renderSidebar(); }
  $("#stats").textContent = all.length + " bookmark(s) · " + Object.keys(counts).length + " folder(s)" + (B.apiKeyOf(settings) ? "" : " · rules mode (no AI key)");
  $("#viewTitle").textContent = activeCat || "All bookmarks";
  document.querySelector('[data-cat=""]').classList.toggle("active", !activeCat);
}

/* Reconcile the results container with the visible list, reusing card
   nodes by URL. Unchanged cards are untouched — no flicker, no refetch. */
function syncResults() {
  const vis = visibleEntries();
  const box = $("#results");
  $("#empty").style.display = vis.length ? "none" : "block";
  const total = Object.keys(items).length;
  $("#viewSub").textContent = !total
    ? "Nothing filed yet. Import your browser bookmarks or press Alt+S on any page."
    : ($("#search").value.trim() || activeCat)
      ? vis.length + " of " + total + " bookmark(s) shown."
      : "Folder-wise view of everything Pinbox has filed.";

  if ($("#sort").value === "cat" && !activeCat) {
    // Grouped view is the one place a rebuild is unavoidable (sections move).
    cardByUrl.clear(); box.textContent = "";
    const byCat = {};
    vis.forEach(e => { (byCat[e.category || "Uncategorized"] = byCat[e.category || "Uncategorized"] || []).push(e); });
    Object.keys(byCat).sort().forEach(cat => {
      const sec = el("div", "folder");
      const h = el("h2"); h.append(el("span", null, cat), el("span", "muted", byCat[cat].length + " item(s)")); sec.appendChild(h);
      byCat[cat].forEach(e => { const c = renderCard(e); cardByUrl.set(e.url, c); sigByUrl.set(e.url, sig(e)); sec.appendChild(c); });
      box.appendChild(sec);
    });
    return;
  }

  const wanted = new Set(vis.map(e => e.url));
  for (const [url, node] of [...cardByUrl]) {
    if (!wanted.has(url) || !items[url]) { node.remove(); cardByUrl.delete(url); sigByUrl.delete(url); }
  }
  let cursor = box.firstChild;
  for (const e of vis) {
    let node = cardByUrl.get(e.url);
    if (!node || sigByUrl.get(e.url) !== sig(e)) {
      const fresh = renderCard(e);
      if (node) { node.replaceWith(fresh); if (cursor === node) cursor = fresh; } else node = fresh;
      cardByUrl.set(e.url, fresh); sigByUrl.set(e.url, sig(e)); node = fresh;
    }
    if (cursor === node) cursor = cursor.nextSibling;
    else { box.insertBefore(node, cursor); }
  }
  while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next; }
}

function render() { renderSidebar(); syncResults(); }

/* ---------- live sync from background / imports (no reload) ---------- */

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.items || !settings) return;
  const incoming = changes.items.newValue || {};
  let changed = false;
  for (const url of new Set([...Object.keys(items), ...Object.keys(incoming)])) {
    if (dirty.has(url) || busy.has(url)) continue;      // our optimistic change wins
    const next = incoming[url];
    if (!next) { if (items[url]) { delete items[url]; changed = true; } }
    else if (sigByUrl.get(url) !== sig(next)) { items[url] = next; changed = true; }
  }
  if (changed) { renderSidebar(); syncResults(); }
});

/* ---------- toolbar / aside ---------- */

let searchTimer = 0;
$("#search").oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(syncResults, 120); };
$("#sort").onchange = syncResults;
/* ---------- settings modal ---------- */

function setModalStatus(msg, isErr) { const s = $("#setStatus"); s.textContent = msg || ""; s.className = isErr ? "err" : "ok"; }
let modalProvider = "openrouter", keyStash = { openrouter: "", openai: "" }, fetchedModels = { openrouter: [], openai: [] };
function buildModelOptions(sel, provider, current, override) {
  const list = override || (fetchedModels[provider] && fetchedModels[provider].length
    ? fetchedModels[provider]
    : (provider === "openai" ? B.OPENAI_MODELS : B.MODELS));
  const def = provider === "openai" ? B.DEFAULT_OPENAI_MODEL : B.DEFAULT_MODEL;
  sel.textContent = "";
  [...new Set([current, ...list].filter(Boolean))].forEach(m => {
    const o = el("option", null, m === def ? m + " — Default" : m);
    o.value = m; if (m === current) o.selected = true; sel.appendChild(o);
  });
  if (!sel.value) sel.value = def;
}
function applyProviderUI(provider, keyValue) {
  $("#setProvider").value = provider;
  $("#setKey").value = keyValue || "";
  $("#setKeyLabel").textContent = provider === "openai" ? "OpenAI API key" : "OpenRouter API key";
  $("#setKey").placeholder = provider === "openai" ? "sk-…" : "sk-or-v1-…";
  $("#setKeyHint").innerHTML = provider === "openai"
    ? 'Get one at <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com/api-keys</a>. Leave blank to use offline rules only.'
    : 'Get one free at <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>. Leave blank to use offline rules only.';
}
function readModalSettings() {
  const provider = $("#setProvider").value;
  const keyVal = $("#setKey").value.trim();
  const modelVal = $("#setModel").value;
  return {
    provider,
    apiKey: provider === "openrouter" ? keyVal : (settings.apiKey || ""),
    openaiApiKey: provider === "openai" ? keyVal : (settings.openaiApiKey || ""),
    model: provider === "openrouter" ? modelVal : (settings.model || B.DEFAULT_MODEL),
    openaiModel: provider === "openai" ? modelVal : (settings.openaiModel || B.DEFAULT_OPENAI_MODEL),
    orModels: fetchedModels.openrouter.length ? fetchedModels.openrouter : (settings.orModels || []),
    openaiModels: fetchedModels.openai.length ? fetchedModels.openai : (settings.openaiModels || []),
    allowProviderSharing: $("#setShareAi").checked,
    excludedDomains: $("#setExcludedDomains").value.split(/[\n,]/).map(x => x.trim()).filter(Boolean),
    autoClassify: $("#setAuto").checked,
    showWidget: $("#setWidget") ? $("#setWidget").checked : true,
    soundFx: $("#setSound") ? $("#setSound").checked : true,
    customCategories: $("#setCats").value
  };
}
function renderThemeSwatches() {
  const box = $("#setThemes");
  if (!box) return;
  box.textContent = "";
  const current = B.themeOf(settings);
  Object.entries(B.THEMES).forEach(([id, t]) => {
    const b = el("button", "theme-swatch" + (id === current ? " active" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", id === current ? "true" : "false");
    const dot = el("span", "theme-dot");
    dot.style.background = t.accent;
    b.append(dot, el("span", null, t.label));
    b.onclick = async () => {
      settings.theme = id;
      B.applyTheme(settings);          // live preview, no reload
      renderThemeSwatches();
      try { await B.saveSettings(settings); }
      catch (e) { B.toast("Couldn't save theme.", "err"); }
    };
    box.appendChild(b);
  });
}
/* ---------- settings tabs ---------- */
let settingsTab = "ai";
function selectSettingsTab(id) {
  settingsTab = id;
  document.querySelectorAll("#settingsModal .tab").forEach(t => {
    const on = t.id === "tab-" + id;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
    t.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll("#settingsModal .tab-panel").forEach(p => { p.hidden = p.id !== "panel-" + id; });
}
document.querySelectorAll("#settingsModal .tab").forEach(t => {
  t.onclick = () => selectSettingsTab(t.id.replace("tab-", ""));
  t.onkeydown = (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const ids = [...document.querySelectorAll("#settingsModal .tab")].map(x => x.id.replace("tab-", ""));
    const i = ids.indexOf(settingsTab);
    const next = ids[(i + (e.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length];
    selectSettingsTab(next);
    document.getElementById("tab-" + next).focus();
  };
});

function openSettings(tab) {
  if (!$("#deadModal").hidden) closeDeadModal();   // never stack two modals
  keyStash = { openrouter: settings.apiKey || "", openai: settings.openaiApiKey || "" };
  fetchedModels = { openrouter: settings.orModels || [], openai: settings.openaiModels || [] };
  modalProvider = settings.provider === "openai" ? "openai" : "openrouter";
  applyProviderUI(modalProvider, B.apiKeyOf(settings));
  $("#setKey").type = "password";
  $("#setToggleKey").textContent = "Show key";
  $("#setShareAi").checked = settings.allowProviderSharing === true;
  $("#setExcludedDomains").value = (settings.excludedDomains || []).join("\n");
  $("#setAuto").checked = settings.autoClassify !== false;
  if ($("#setWidget")) $("#setWidget").checked = settings.showWidget !== false;
  if ($("#setSound")) $("#setSound").checked = settings.soundFx !== false;
  $("#setCats").value = settings.customCategories || "";
  buildModelOptions($("#setModel"), modalProvider, B.effectiveModel(settings));
  renderThemeSwatches();
  selectSettingsTab(tab || settingsTab);
  setModalStatus("");
  $("#settingsModal").hidden = false;
  document.body.style.overflow = "hidden";
  $("#setKey").focus();
}
$("#setFetchModels").onclick = async () => {
  const provider = $("#setProvider").value;
  const keyVal = $("#setKey").value.trim();
  const pseudo = { provider, apiKey: provider === "openrouter" ? keyVal : "", openaiApiKey: provider === "openai" ? keyVal : "" };
  const btn = $("#setFetchModels");
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = "Fetching…";
  try {
    const models = await B.fetchModels(pseudo);
    fetchedModels[provider] = models;
    buildModelOptions($("#setModel"), provider, $("#setModel").value, models);
    const name = provider === "openai" ? "OpenAI" : "OpenRouter";
    setModalStatus("Fetched " + models.length + " models from " + name + ".");
    B.toast("Fetched " + models.length + " models from " + name + ".");
  } catch (e) {
    setModalStatus("Failed: " + e.message, true);
    B.toast("Couldn't fetch models: " + e.message, "err");
  }
  btn.disabled = false;
  btn.textContent = old;
};
$("#setProvider").onchange = () => {
  keyStash[modalProvider] = $("#setKey").value;
  modalProvider = $("#setProvider").value;
  applyProviderUI(modalProvider, keyStash[modalProvider]);
  buildModelOptions($("#setModel"), modalProvider,
    modalProvider === "openai" ? (settings.openaiModel || B.DEFAULT_OPENAI_MODEL) : (settings.model || B.DEFAULT_MODEL));
};
function closeSettings() {
  $("#settingsModal").hidden = true;
  document.body.style.overflow = "";
  $("#settingsLink").focus();
}
$("#settingsLink").onclick = (e) => { e.preventDefault(); openSettings(); };
$("#settingsClose").onclick = closeSettings;
$("#setCancel").onclick = closeSettings;
$("#settingsModal").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeSettings(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#settingsModal").hidden) closeSettings(); });
$("#setToggleKey").onclick = () => {
  const k = $("#setKey");
  k.type = k.type === "password" ? "text" : "password";
  $("#setToggleKey").textContent = k.type === "password" ? "Show key" : "Hide key";
};
$("#setTest").onclick = async () => {
  setModalStatus("Testing…");
  try {
    const r = await B.aiClassify(readModalSettings(), { title: "Figma — UI design tool", url: "https://www.figma.com/" });
    setModalStatus("Works — test page filed under “" + r.category + "”.");
    B.toast("API key works — test page filed under “" + r.category + "”.");
  } catch (e) { setModalStatus("Failed: " + e.message, true); B.toast("API key test failed: " + e.message, "err"); }
};
$("#setSave").onclick = async () => {
  settings = { ...settings, ...readModalSettings() };   // preserve pinnedCategories etc.
  await B.saveSettings(settings);
  setModalStatus("Saved.");
  B.toast(B.apiKeyOf(settings) ? "Settings saved. API key saved on this device." : "Settings saved (rules mode, no key).");
  cardByUrl.clear(); sigByUrl.clear();   // card buttons depend on B.apiKeyOf(settings)
  render();
};
document.querySelector('[data-cat=""]').onclick = () => { activeCat = ""; history.replaceState(null, "", location.pathname); renderSidebar(); syncResults(); };

$("#importBtn").onclick = async (e) => {
  const btn = e.currentTarget; btn.disabled = true;
  asideStatus("Scanning browser bookmarks… new items appear in the feed as they are classified.");
  const prog = B.toast("Importing and classifying browser bookmarks…", "ok", null, { id: "import-run", sticky: true });
  try {
    const res = await chrome.runtime.sendMessage({ type: "classify-all-browser", useNetwork: true });
    prog.dismiss();
    asideStatus(res && res.error ? res.error : "Classified " + (res.done || 0) + " new bookmark(s) of " + (res.total || 0) + ".");
    if (res && res.error) B.toast(res.error, "err");
    else B.toast("Import done — classified " + (res.done || 0) + " new bookmark(s) of " + (res.total || 0) + ".");
  } catch (err) {
    prog.dismiss();
    asideStatus(String(err.message || err));
    B.toast(String(err.message || err), "err");
  }
  btn.disabled = false;
  // No load()/render() here: storage.onChanged already merged each batch.
};

/* Shared by the toolbar button and the folder context menu. */
async function reclassifyMany(list, label) {
  if (!settings.allowProviderSharing) { B.toast("AI sharing is off. Enable it in Settings → Behavior to send bookmark details to your provider.", "err"); openSettings("behavior"); return 0; }
  if (!B.apiKeyOf(settings)) { B.toast("Add your API key in Settings first.", "err"); openSettings("ai"); return 0; }
  if (!list.length) { B.toast("Nothing to re-classify here."); return 0; }
  const prog = B.toast((label || "Re-classifying") + " 0 of " + list.length + "…", "ok", null, { id: "reclassify-run", sticky: true, progress: 0 });
  let done = 0;
  const queue = [...list];
  const worker = async () => {
    while (queue.length) {
      const entry = queue.shift();
      await reclassifyEntry(entry, null);   // patches its own card when done
      done++;
      prog.update((label || "Re-classifying") + " " + done + " of " + list.length + "…", Math.round((done / list.length) * 100));
    }
  };
  await Promise.all([worker(), worker(), worker()]);   // 3 at a time, UI never blocked
  prog.dismiss();
  schedulePersist();
  B.toast("Re-classified " + done + " item(s) with AI.");
  return done;
}
$("#reclassifyBtn").onclick = async (e) => {
  const btn = e.currentTarget; btn.disabled = true;
  await reclassifyMany(visibleEntries(), "Re-classifying");
  btn.disabled = false;
};

$("#syncBtn").onclick = async (e) => {
  const btn = e.currentTarget; btn.disabled = true;
  asideStatus("Syncing folders into your browser bookmarks…");
  try {
    const tree = await chrome.bookmarks.getTree();
    let bar = tree[0].children.find(n => n.id === "1" || /bookmarks bar/i.test(n.title || ""));
    if (!bar) bar = tree[0];
    const folderIds = {};
    for (const entry of Object.values(items)) {
      const cat = entry.category || "Uncategorized";
      if (!folderIds[cat]) {
        const existing = (bar.children || []).find(n => !n.url && n.title === cat);
        folderIds[cat] = existing ? existing.id : (await chrome.bookmarks.create({ parentId: bar.id, title: cat })).id;
      }
      if (entry.id) { try { await chrome.bookmarks.move(entry.id, { parentId: folderIds[cat] }); } catch {} }
    }
    asideStatus("Browser bookmark folders synced: " + Object.keys(folderIds).join(", "));
    B.toast("Folders synced to your browser bookmarks: " + Object.keys(folderIds).join(", "));
  } catch (err) { asideStatus(String(err.message || err)); B.toast("Folder sync failed: " + (err.message || err), "err"); }
  btn.disabled = false;
};

$("#exportBtn").onclick = async () => {
  await persistChain;                       // export what is actually saved
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), items: Object.values(items) }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "pinbox-library.json"; a.click();
  URL.revokeObjectURL(a.href);
};

/* ---------- dead-link check ----------
   Probes every saved URL with no-cors HEAD (GET retry). A resolved opaque
   response means the server answered — alive, even if it's a 404 page on a
   live domain, which no-cors can't distinguish. A rejection/timeout means
   unreachable: dead domain, connection refused, or a site blocking bots.
   Findings are reviewed against a disclaimer before anything is removed. */
let deadFound = [], deadChecking = false, deadStop = false;

async function linkAlive(url) {
  return (await B.probeUrl(url)).alive;
}
function openDeadModal() {
  // A check can be started from Settings → Library, so clear anything that
  // would otherwise cover the results.
  if (!$("#settingsModal").hidden) closeSettings();
  if (!$("#renameModal").hidden) closeRename();
  const box = $("#deadList"); box.textContent = "";
  for (const e of deadFound) {
    const item = el("div", "dead-item");
    item.append(
      el("div", "dead-title", e.title || e.url),
      el("div", "dead-meta", e.url + (e.dateAdded ? " · " + new Date(e.dateAdded).toLocaleDateString() : ""))
    );
    box.appendChild(item);
  }
  $("#deadCount").textContent = deadFound.length + " unreachable link(s)";
  $("#deadRemove").textContent = "Remove " + deadFound.length + " dead link(s)";
  $("#deadModal").hidden = false;
  document.body.style.overflow = "hidden";
  $("#deadClose").focus();
}
function closeDeadModal() {
  $("#deadModal").hidden = true;
  document.body.style.overflow = "";
}
$("#deadClose").onclick = closeDeadModal;
$("#deadKeep").onclick = closeDeadModal;
$("#deadModal").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeDeadModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#deadModal").hidden) closeDeadModal(); });
$("#deadRemove").onclick = () => {
  const removed = [...deadFound];
  closeDeadModal();
  for (const e of removed) { delete items[e.url]; markDirty(e.url); }
  deadFound = [];
  renderSidebar(); syncResults();
  B.toast("Removed " + removed.length + " dead link(s) (unreachable pages).", "ok", {
    label: "Undo",
    run: () => {
      for (const e of removed) { items[e.url] = e; markDirty(e.url); }
      renderSidebar(); syncResults();
    }
  });
};
/* Shared by the Library tab and the folder context menu. */
async function runDeadCheck(list) {
  if (deadChecking) { deadStop = true; return; }
  if (!list.length) { B.toast("No bookmarks to check yet."); return; }
  deadChecking = true; deadStop = false; deadFound = [];
  const label = $("#deadLabel");
  if (label) label.textContent = "Stop checking";
  const prog = B.toast("Checking links… 0 of " + list.length + ".", "ok", null, { id: "dead-check", sticky: true, progress: 0 });
  let checked = 0, idx = 0;
  const progress = () => {
    const pct = Math.round((checked / list.length) * 100);
    prog.update("Checking links… " + checked + " of " + list.length + (deadFound.length ? " — " + deadFound.length + " unreachable so far." : "."), pct);
  };
  progress();
  const worker = async () => {
    while (idx < list.length && !deadStop) {
      const entry = list[idx++];
      if (!(await linkAlive(entry.url)) && !deadStop) deadFound.push(entry);
      checked++;
      progress();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  deadChecking = false;
  if (label) label.textContent = "Check dead links";
  prog.dismiss();
  if (deadStop) {
    B.toast("Check stopped at " + checked + " of " + list.length + " — " + deadFound.length + " unreachable link(s) found so far.", deadFound.length ? "err" : "ok");
    return;
  }
  if (!deadFound.length) B.toast("All " + list.length + " link(s) reachable. No dead links found.");
  else openDeadModal();
}
$("#deadBtn").onclick = () => runDeadCheck(Object.values(items));

/* ---------- folder context menu ---------- */
const CTX_ICONS = {
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6v6l2.5 4h-11L9 9z"/><path d="M12 13v8"/></svg>',
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  ai: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6L18.5 9l-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.4z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
  dead: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><path d="M8 12h8"/></svg>',
  export: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14V3m0 0L8 7m4-4l4 4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
  rename: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18 10a2.8 2.8 0 0 0-4-4L4 16z"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/></svg>'
};

function folderEntries(cat) {
  return Object.values(items).filter(e => (e.category || "Uncategorized") === cat);
}
let catMenuTrigger = null;
function closeCatMenu() {
  const m = $("#catMenu");
  if (!m || m.hidden) return;
  m.hidden = true;
  if (catMenuTrigger && document.contains(catMenuTrigger)) catMenuTrigger.focus();
  catMenuTrigger = null;
}

function openCatMenu(cat, x, y, trigger) {
  const menu = $("#catMenu");
  menu.textContent = "";
  catMenuTrigger = trigger || null;
  const pinned = (settings.pinnedCategories || []).includes(cat);
  const n = folderEntries(cat).length;

  const add = (label, icon, fn, danger) => {
    const b = el("button", "ctx-item" + (danger ? " danger" : ""));
    b.type = "button";
    b.setAttribute("role", "menuitem");
    const ic = el("span", "ctx-ico"); ic.innerHTML = icon;
    b.append(ic, el("span", null, label));
    b.onclick = () => { closeCatMenu(); fn(); };
    menu.appendChild(b);
  };
  const sep = () => menu.appendChild(el("div", "ctx-sep"));

  add(pinned ? "Unpin folder" : "Pin folder to top", CTX_ICONS.pin, () => togglePin(cat));
  add("Open in new tab", CTX_ICONS.open, () => chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") + "?cat=" + encodeURIComponent(cat) }));
  sep();
  add("Re-classify " + n + " with AI", CTX_ICONS.ai, () => reclassifyMany(folderEntries(cat), "Re-classifying “" + cat + "”"));
  add("Check dead links (" + n + ")", CTX_ICONS.dead, () => runDeadCheck(folderEntries(cat)));
  add("Export folder (JSON)", CTX_ICONS.export, () => exportEntries(folderEntries(cat), cat));
  sep();
  add("Rename folder…", CTX_ICONS.rename, () => openRename(cat));
  add("Delete folder", CTX_ICONS.del, () => deleteFolder(cat), true);

  menu.style.left = x + "px";
  menu.style.top = y + "px";
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  if (r.right > window.innerWidth - 8) menu.style.left = Math.max(8, window.innerWidth - r.width - 8) + "px";
  if (r.bottom > window.innerHeight - 8) menu.style.top = Math.max(8, window.innerHeight - r.height - 8) + "px";
  const first = menu.querySelector(".ctx-item");
  if (first) first.focus();
}

document.addEventListener("click", (e) => {
  const m = $("#catMenu");
  if (m && !m.hidden && !m.contains(e.target)) closeCatMenu();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCatMenu(); });
window.addEventListener("resize", closeCatMenu);
document.addEventListener("scroll", closeCatMenu, true);

async function exportEntries(list, name) {
  await persistChain;
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), folder: name, items: list }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "pinbox-" + (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "folder") + ".json";
  a.click();
  URL.revokeObjectURL(a.href);
  B.toast("Exported " + list.length + " bookmark(s) from “" + name + "”.");
}

/* ---------- rename folder ---------- */
let renameTarget = "";
function openRename(cat) {
  renameTarget = cat;
  $("#renameInput").value = cat;
  $("#renameHint").textContent = folderEntries(cat).length + " bookmark(s) will move to the new folder name.";
  $("#renameModal").hidden = false;
  document.body.style.overflow = "hidden";
  $("#renameInput").focus();
  $("#renameInput").select();
}
function closeRename() {
  $("#renameModal").hidden = true;
  document.body.style.overflow = "";
}
function doRename() {
  const from = renameTarget;
  const to = B.canonicalCategory($("#renameInput").value.trim(), settings);
  if (!to || to === from) { closeRename(); return; }
  const list = folderEntries(from);
  for (const e of list) { e.category = to; e.source = "manual"; e.classifiedAt = Date.now(); markDirty(e.url); }
  const pins = new Set(settings.pinnedCategories || []);
  if (pins.has(from)) { pins.delete(from); pins.add(to); settings.pinnedCategories = [...pins]; B.saveSettings(settings).catch(() => {}); }
  closeRename();
  if (activeCat === from) { activeCat = to; history.replaceState(null, "", "?cat=" + encodeURIComponent(to)); }
  renderSidebar(); syncResults();
  B.toast("Renamed “" + from + "” to “" + to + "” (" + list.length + " bookmark(s)).", "ok", {
    label: "Undo",
    run: () => {
      for (const e of list) { e.category = from; markDirty(e.url); }
      const p2 = new Set(settings.pinnedCategories || []);
      if (p2.has(to)) { p2.delete(to); p2.add(from); settings.pinnedCategories = [...p2]; B.saveSettings(settings).catch(() => {}); }
      if (activeCat === to) { activeCat = from; history.replaceState(null, "", "?cat=" + encodeURIComponent(from)); }
      renderSidebar(); syncResults();
    }
  });
}
$("#renameClose").onclick = closeRename;
$("#renameCancel").onclick = closeRename;
$("#renameSave").onclick = doRename;
$("#renameModal").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeRename(); });
$("#renameInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doRename(); } });
$("#renameInput").addEventListener("input", () => {
  const to = B.canonicalCategory($("#renameInput").value.trim(), settings);
  const n = folderEntries(renameTarget).length;
  const merges = to && to !== renameTarget && folderEntries(to).length > 0;
  $("#renameHint").textContent = merges
    ? n + " bookmark(s) will merge into the existing “" + to + "” folder."
    : n + " bookmark(s) will move to the new folder name.";
});

/* ---------- delete folder ---------- */
function deleteFolder(cat) {
  const list = folderEntries(cat);
  if (!list.length) { B.toast("That folder is already empty."); return; }
  if (!confirm("Delete the folder “" + cat + "”?\n\n" + list.length + " bookmark(s) will move to Uncategorized. Your browser bookmarks are not touched.")) return;
  const moved = list.map(e => ({ url: e.url, category: e.category }));
  for (const e of list) { e.category = "Uncategorized"; e.source = "manual"; e.classifiedAt = Date.now(); markDirty(e.url); }
  const pins = new Set(settings.pinnedCategories || []);
  if (pins.has(cat)) { pins.delete(cat); settings.pinnedCategories = [...pins]; B.saveSettings(settings).catch(() => {}); }
  if (activeCat === cat) { activeCat = ""; history.replaceState(null, "", location.pathname); }
  renderSidebar(); syncResults();
  B.toast("Deleted folder “" + cat + "”. " + list.length + " bookmark(s) moved to Uncategorized.", "ok", {
    label: "Undo",
    run: () => {
      for (const m of moved) { if (items[m.url]) { items[m.url].category = m.category; markDirty(m.url); } }
      renderSidebar(); syncResults();
    }
  });
}

(async function init() {
  ({ settings, items } = await B.getSettings());
  B.applyTheme(settings);
  // One-time (per load) merge: fold stored category variants like
  // "Ui/Design" into their canonical folder ("UI / Design") and persist
  // the changed entries through the normal debounced merge.
  const merged = [];
  for (const e of Object.values(items)) {
    const canon = B.canonicalCategory(e.category, settings);
    if (canon !== e.category) {
      merged.push(e.category + " → " + canon);
      e.category = canon;
      e.classifiedAt = Date.now();
      markDirty(e.url);
    }
  }
  render();
  if (merged.length) {
    const unique = [...new Set(merged)];
    B.toast("Merged " + merged.length + " bookmark(s) from duplicate folders: " + unique.slice(0, 3).join(", ") + (unique.length > 3 ? "…" : ""));
  }
})();
