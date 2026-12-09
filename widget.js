/* Pinbox floating pin widget — injected on http/https pages.
   One click saves the page through the background worker (browser bookmark
   + AI/rules classification). Rendered in a shadow root so neither the
   site's CSS nor ours can leak across the boundary. */
(function () {
  "use strict";
  if (window.top !== window.self) return;               // top frame only
  if (!/^https?:$/.test(location.protocol)) return;
  if (document.getElementById("bookmarkai-widget-host")) return;

  const PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6v6l2.5 4h-11L9 9z"/><path d="M12 13v8"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>';

  let host, btn, label, savedCategory = "", busy = false, timer = 0, lastHref = location.href;
  let widgetSettings = {};

  /* The shadow root cannot inherit the page's :root variables, so the active
     theme palette is copied onto the host element as --pb-* custom props. */
  function applyWidgetTheme(s) {
    if (!host || !window.BookmarkAI) return;
    const t = BookmarkAI.THEMES[BookmarkAI.themeOf(s)];
    if (!t) return;
    host.style.setProperty("--pb-accent", t.accent);
    host.style.setProperty("--pb-strong", t.strong);
    host.style.setProperty("--pb-soft", t.soft);
    host.style.setProperty("--pb-text", t.text);
    host.style.setProperty("--pb-ring", t.ring);
    host.style.setProperty("--pb-border", t.border);
  }

  function build() {
    host = document.createElement("div");
    host.id = "bookmarkai-widget-host";
    host.style.cssText = "position:fixed;top:84px;right:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = `
      :host{display:block}
      .btn{display:inline-flex;align-items:center;gap:7px;height:46px;min-width:44px;padding:0 8px 0 12px;
        justify-content:center;border-radius:8px 0 0 8px;border:1px solid var(--pb-border);border-right:0;cursor:pointer;
        background:var(--pb-accent);color:#fff;font:600 13px/1 -apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;
        box-shadow:0 1px 2px rgba(0,0,0,.1),0 4px 12px rgba(0,0,0,.08);
        transition:background .3s ease,color .3s ease,border-color .3s ease,box-shadow .3s ease,transform .15s ease,gap .3s ease}
      .btn:hover{background:var(--pb-strong)}
      .btn:active{transform:scale(.96)}
      .btn:focus-visible{outline:2px solid var(--pb-accent);outline-offset:2px}
      .btn svg{width:20px;height:20px;flex:none}
      .slot{position:relative;width:20px;height:20px;flex:none}
      .slot>span{position:absolute;inset:0;display:grid;place-items:center;opacity:0;transform:scale(.55);transition:opacity .2s ease,transform .22s ease}
      .slot .ic-pin{opacity:1;transform:none}
      .slot .ic-spin{width:18px;height:18px;margin:auto;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff}
      .btn.saved .ic-spin{border-color:var(--pb-ring);border-top-color:var(--pb-accent)}
      .btn.busy .ic-spin{opacity:1;animation:spin .65s linear infinite}
      @keyframes spin{from{transform:rotate(0deg) scale(1)}to{transform:rotate(360deg) scale(1)}}
      .btn .lbl{max-width:0;opacity:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:max-width .32s ease,opacity .25s ease .06s}
      .btn.saved{background:#fff;color:var(--pb-accent);border-color:var(--pb-border);box-shadow:0 1px 2px rgba(0,0,0,.1),0 4px 12px rgba(0,0,0,.08)}
      .btn.saved:hover{background:var(--pb-soft)}
      .btn.saved .ic-pin{opacity:0;transform:scale(.55)}
      .btn.saved .ic-check{opacity:1;transform:none}
      .btn.saved .lbl{max-width:220px;opacity:1}
      .btn.saved.collapsed{gap:0}
      .btn.saved.collapsed .lbl{max-width:0;opacity:0}
      .btn.saved.collapsed .ic-check{opacity:0;transform:scale(.55)}
      .btn.saved.collapsed .ic-pin{opacity:1;transform:none}
      .btn.saved.collapsed .ic-pin svg *{fill:currentColor}
      .btn.busy{pointer-events:none}
      .btn.busy .ic-check{opacity:0;transform:scale(.55)}
      .btn.busy .ic-pin{opacity:.35}
      .btn.busy .lbl{max-width:220px;opacity:1}
      .btn.saved.busy .lbl{max-width:220px;opacity:1}
      .btn .rm{max-width:0;opacity:0;overflow:hidden;white-space:nowrap;color:#B91C1C;font-weight:700;cursor:pointer;padding:3px 0;transition:max-width .3s ease,opacity .25s ease .06s,padding .3s ease,background .15s ease}
      .btn .rm:hover{background:#FDECEC;border-radius:6px;text-decoration:underline;text-underline-offset:2px}
      .btn.saved:not(.collapsed) .rm{max-width:64px;opacity:1;padding:3px 7px}
      .btn.saved:hover .lbl{max-width:220px;opacity:1}
      .btn.saved:hover{gap:7px}
      .btn.saved:hover .rm{max-width:64px;opacity:1;padding:3px 7px}
      .btn.error{background:#FDECEC;color:#B91C1C;border-color:#F5C6C6}
      .btn.error .ic-pin,.btn.error .ic-check{opacity:0;transform:scale(.55)}
      .btn.error .lbl{max-width:220px;opacity:1}
      @media (prefers-reduced-motion:reduce){.btn,.slot>span,.btn .lbl{transition:none}.btn.busy .ic-spin{animation-duration:1.4s}}`;
    root.appendChild(style);

    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.style.cssText = "display:inline-flex;align-items:center;justify-content:center;height:46px;min-width:44px;padding:0 8px 0 12px;cursor:pointer";
    btn.setAttribute("aria-label", "Save this page to Pinbox");
    btn.title = "Save to Pinbox";
    btn.innerHTML = '<span class="slot"><span class="ic-pin">' + PIN + '</span><span class="ic-spin" aria-hidden="true"></span><span class="ic-check">' + CHECK + '</span></span><span class="lbl"></span><span class="rm" role="button" tabindex="0" title="Remove from Pinbox">Remove</span>';
    label = btn.querySelector(".lbl");
    const rm = btn.querySelector(".rm");
    rm.addEventListener("click", (e) => { e.stopPropagation(); removeSaved(); });
    rm.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); removeSaved(); } });
    btn.addEventListener("click", onBtnClick);
    root.appendChild(btn);
    (document.documentElement || document.body).appendChild(host);
    applyWidgetTheme(widgetSettings);
  }

  function setState(state, text) {
    clearTimeout(timer);
    btn.classList.remove("saved", "collapsed", "error");
    if (state === "saved") {
      label.textContent = text || "Saved";
      btn.classList.add("saved");
      btn.title = "Saved" + (savedCategory ? " in " + savedCategory : "") + " — click to re-classify";
      btn.setAttribute("aria-label", btn.title);
      if (text) { // collapse the label after a moment, keep the filled pin
        timer = setTimeout(() => btn.classList.add("collapsed"), 2600);
      } else {
        btn.classList.add("collapsed");
      }
    } else if (state === "error") {
      label.textContent = text || "Couldn't save";
      btn.classList.add("error");
      btn.title = label.textContent;
      timer = setTimeout(() => setState(savedCategory ? "saved" : "idle"), 2600);
    } else {
      btn.title = "Save to Pinbox";
      btn.setAttribute("aria-label", "Save this page to Pinbox");
    }
  }

  function refreshSaved() {
    try {
      chrome.storage.local.get("items").then(({ items }) => {
        const hit = items && items[location.href];
        savedCategory = hit ? (hit.category || "Saved") : "";
        if (!busy) setState(hit ? "saved" : "idle", hit ? "" : null);
      }).catch(() => {});
    } catch {}
  }

  function expandSaved() {
    btn.classList.remove("collapsed");
    clearTimeout(timer);
    timer = setTimeout(() => btn.classList.add("collapsed"), 4000);
  }

  function onBtnClick() {
    if (busy) return;
    // Already saved and collapsed: first click just expands (revealing
    // Remove). Clicking the expanded tab re-classifies.
    if (savedCategory && btn.classList.contains("collapsed")) { expandSaved(); return; }
    save();
  }

  async function removeSaved() {
    if (busy || !savedCategory) return;
    busy = true;
    const prevCategory = savedCategory;
    savedCategory = "";
    btn.disabled = true;
    setState("idle");   // optimistic: back to the plain pin right away
    try {
      const res = await chrome.runtime.sendMessage({ type: "remove-url", url: location.href });
      if (!res || res.error) throw new Error((res && res.error) || "Remove failed");
      if (window.BookmarkAI) BookmarkAI.playSound("ok");
    } catch (e) {
      savedCategory = prevCategory;
      if (window.BookmarkAI) BookmarkAI.playSound("err");
      setState("error", "Couldn't remove");
    } finally {
      busy = false;
      btn.disabled = false;
    }
  }

  async function save() {
    if (busy) return;
    busy = true;
    // Optimistic: flip to the saved look right away (expanded, check slot +
    // spinner aside while it saves). Rolled back to idle/error on failure,
    // or to the previous saved category if this was a re-classify.
    label.textContent = "Saving…";
    btn.classList.remove("collapsed", "error");
    btn.classList.add("saved", "busy");
    btn.disabled = true;
    btn.title = "Saving to Pinbox…";
    try {
      const desc = (document.querySelector('meta[name="description"]') || {}).content || "";
      const res = await chrome.runtime.sendMessage({
        type: "save-page",
        useNetwork: true,
        entry: { title: document.title || location.href, url: location.href, description: desc.slice(0, 400) }
      });
      if (!res || res.error) throw new Error((res && res.error) || "Save failed");
      savedCategory = (res.entry && res.entry.category) || "Saved";
      if (window.BookmarkAI) BookmarkAI.playSound("ok");
      setState("saved", savedCategory);
    } catch (e) {
      if (window.BookmarkAI) BookmarkAI.playSound("err");
      setState("error", "Couldn't save");
    } finally {
      busy = false;
      btn.classList.remove("busy");
      btn.disabled = false;
    }
  }

  async function init() {
    try {
      const { settings } = await chrome.storage.local.get("settings");
      widgetSettings = settings || {};
      if (widgetSettings.showWidget === false) return;
    } catch { return; }
    if (!document.documentElement) { setTimeout(init, 50); return; }
    build();
    refreshSaved();
    lastHref = location.href;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.settings && changes.settings.newValue) {
      widgetSettings = changes.settings.newValue;
      applyWidgetTheme(widgetSettings);          // live theme switch
      if (widgetSettings.showWidget === false) { host && host.remove(); host = null; }
      else if (!document.getElementById("bookmarkai-widget-host")) init();
    }
    if (changes.items) refreshSaved();
  });

  setInterval(() => {  // SPA navigation: same widget, new page
    if (location.href !== lastHref) {
      lastHref = location.href;
      savedCategory = "";
      if (!busy && btn) setState("idle");
      refreshSaved();
    }
  }, 800);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
