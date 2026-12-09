/* Pinbox shared lib — used by popup, dashboard, options, background.
   Security notes:
   - OpenRouter key lives ONLY in chrome.storage.local (never storage.sync,
     never bundled, never sent anywhere except openrouter.ai).
   - All bookmark titles/URLs are rendered via textContent in UI code.
   - Only http/https URLs are accepted. */
(function (global) {
  "use strict";
  const api = global.chrome || global.browser;
  const VERSION = "2026-12-09.4";
  const DEFAULT_MODEL = "openrouter/free";

  /* Accent themes. Single source of truth: applyTheme() writes these onto
     :root as CSS variables, and the pin widget copies them into its shadow
     host. theme.css carries the same values as static defaults so the first
     paint is already correct before JS runs. */
  const THEMES = {
    orange: { label: "Orange", accent: "#EA580C", strong: "#C2410C", soft: "#FFEDD5", text: "#9A3412", ink: "#FFFFFF", ring: "rgba(234,88,12,.18)", border: "#FDBA74", info: "#2563EB", infoSoft: "#DBEAFE" },
    blue: { label: "Blue", accent: "#2563EB", strong: "#1D4ED8", soft: "#DBEAFE", text: "#1E40AF", ink: "#FFFFFF", ring: "rgba(37,99,235,.18)", border: "#93C5FD", info: "#EA580C", infoSoft: "#FFEDD5" },
    teal: { label: "Teal", accent: "#0F766E", strong: "#115E59", soft: "#CCFBF1", text: "#115E59", ink: "#FFFFFF", ring: "rgba(15,118,110,.16)", border: "#99F6E4", info: "#2563EB", infoSoft: "#DBEAFE" },
    graphite: { label: "Graphite", accent: "#44403C", strong: "#292524", soft: "#E7E5E4", text: "#292524", ink: "#FFFFFF", ring: "rgba(68,64,60,.16)", border: "#D6D3D1", info: "#2563EB", infoSoft: "#DBEAFE" }
  };
  const DEFAULT_THEME = "orange";
  function themeOf(settings) {
    const id = settings && settings.theme;
    return THEMES[id] ? id : DEFAULT_THEME;
  }
  function themeVars(settings) {
    const t = THEMES[themeOf(settings)];
    return {
      "--accent": t.accent, "--accent-strong": t.strong, "--accent-soft": t.soft,
      "--accent-text": t.text, "--accent-ink": t.ink, "--accent-ring": t.ring,
      "--accent-border": t.border, "--info": t.info, "--info-soft": t.infoSoft
    };
  }
  function applyTheme(settings) {
    if (typeof document === "undefined" || !document.documentElement) return;
    const vars = themeVars(settings);
    const root = document.documentElement;
    for (const k in vars) root.style.setProperty(k, vars[k]);
    root.dataset.theme = themeOf(settings);
  }
  const MODELS = [
    "openrouter/free",
    "google/gemini-2.0-flash-001",
    "google/gemini-2.5-flash",
    "openai/gpt-4o-mini",
    "anthropic/claude-3.5-haiku"
  ];
  const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
  const OPENAI_MODELS = [
    "gpt-4o-mini",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-5-mini"
  ];
  /* settings.provider: "openrouter" (default) | "openai". Keys and models
     are stored per provider so switching never loses the other side. */
  function apiKeyOf(s) {
    s = s || {};
    return s.provider === "openai" ? (s.openaiApiKey || "") : (s.apiKey || "");
  }
  function effectiveModel(s) {
    s = s || {};
    return s.provider === "openai" ? (s.openaiModel || DEFAULT_OPENAI_MODEL) : (s.model || DEFAULT_MODEL);
  }
  const SEED_CATEGORIES = [
    "UI / Design", "Development", "AI & ML", "Docs & Tutorials", "Shopping",
    "Finance", "News", "Video & Media", "Social", "Productivity",
    "Reference", "Entertainment", "Work", "Personal", "Uncategorized"
  ];

  const RULES = [
    [/figma|dribbble|behance|ui8|uizard|framer\.com|webflow|colorhunt|coolors|unsplash|pexels|awwwards|landbook|mobbin/, "UI / Design"],
    [/github|gitlab|stackoverflow|npmjs|developer\.mozilla|mdn|codepen|jsfiddle|typescriptlang|reactjs|nextjs|vuejs|angular|tailwindcss|w3schools|geeksforgeeks|leetcode|hackerrank/, "Development"],
    [/openai|anthropic|openrouter|huggingface|chatgpt|claude\.ai|gemini|midjourney|runwayml|deepmind|perplexity/, "AI & ML"],
    [/docs\.|documentation|tutorial|tutorialspoint|learn|academy|coursera|udemy|edx|khanacademy|freecodecamp/, "Docs & Tutorials"],
    [/amazon|flipkart|ebay|etsy|shopify|aliexpress|myntra|ajio|namecheap|godaddy|porkbun|dynadot|hostinger|bluehost|siteground/, "Shopping"],
    [/zerodha|groww|coinbase|binance|paypal|stripe|razorpay|bank|invest|crypto|moneycontrol/, "Finance"],
    [/news|timesofindia|indiatoday|ndtv|bbc\.|cnn\.|reuters|thehindu|economictimes/, "News"],
    [/youtube|vimeo|twitch|spotify|netflix|hotstar|soundcloud/, "Video & Media"],
    [/twitter|x\.com|facebook|instagram|linkedin|reddit|discord|telegram|whatsapp/, "Social"],
    [/notion|todoist|trello|slack|gmail|drive\.google|calendar|evernote|obsidian/, "Productivity"],
    [/wikipedia|wiki|dictionary|google\.com\/maps|maps\./, "Reference"],
    [/imdb|rottentomatoes|goodreads|steam|epicgames|roblox/, "Entertainment"]
  ];

  function isUsableUrl(u) {
    try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:"; }
    catch { return false; }
  }
  function domainOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } }
  function faviconOf(u) {
    const d = domainOf(u);
    return d ? "https://www.google.com/s2/favicons?domain=" + encodeURIComponent(d) + "&sz=64" : "";
  }

  function heuristic(title, url) {
    const hay = ((title || "") + " " + (url || "")).toLowerCase();
    for (const [re, cat] of RULES) if (re.test(hay)) return { category: cat, tags: [domainOf(url)].filter(Boolean), summary: "", source: "rules" };
    return { category: "Uncategorized", tags: [domainOf(url)].filter(Boolean), summary: "", source: "rules" };
  }

  async function getSettings() {
    const d = await api.storage.local.get(["settings", "items"]);
    return { settings: Object.assign({ apiKey: "", model: DEFAULT_MODEL, provider: "openrouter", openaiApiKey: "", openaiModel: DEFAULT_OPENAI_MODEL, orModels: [], openaiModels: [], autoClassify: true, allowProviderSharing: false, excludedDomains: [], showWidget: true, soundFx: true, theme: DEFAULT_THEME, pinnedCategories: [], customCategories: "" }, d.settings || {}), items: d.items || {} };
  }
  async function saveSettings(settings) { await api.storage.local.set({ settings }); }
  async function saveItems(items) { await api.storage.local.set({ items }); }

  /* Category canonicalization: AI replies invent variants of the same
     folder ("Ui/Design", "UI / Design", "news", "News"). Collapse them to
     one key (case/whitespace/slash-spacing insensitive) and map back to a
     single display name — the seeded/custom name when known, otherwise a
     normalized Title Case with common acronyms kept uppercase. */
  const CATEGORY_ACRONYMS = new Set(["ai", "ui", "ux", "ml", "api", "url", "seo", "it", "hr"]);
  function categoryKey(name) {
    return String(name || "Uncategorized").trim().toLowerCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");
  }
  function canonicalCategory(name, settings) {
    const raw = String(name || "").trim().replace(/\s+/g, " ").replace(/\s*\/\s*/g, " / ") || "Uncategorized";
    const key = categoryKey(raw);
    const pool = [...(settings ? categories(settings) : []), ...SEED_CATEGORIES];
    const hit = pool.find(c => categoryKey(c) === key);
    if (hit) return hit.trim().replace(/\s+/g, " ").replace(/\s*\/\s*/g, " / ");
    return raw.split(" ").map(w => {
      if (!w || w === "/" || w === "&") return w;
      const lower = w.toLowerCase();
      if (CATEGORY_ACRONYMS.has(lower)) return lower.toUpperCase();
      if (/^[A-Z0-9]+$/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(" ");
  }

  /* Free-tier models often wrap JSON in markdown fences, add prose around
     it, or return slightly broken JSON. Parse leniently, then salvage the
     individual fields if the whole object still won't parse. */
  function parseAiReply(text) {
    const t = String(text || "").replace(/```(?:json)?/gi, "").trim();
    if (!t) return null;
    const m = t.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch {} }
    const cat = t.match(/"category"\s*:\s*"([^"]+)"/i);
    if (cat) {
      const tagBlock = t.match(/"tags"\s*:\s*\[([^\]]*)\]/is);
      const tags = tagBlock ? (tagBlock[1].match(/"([^"]+)"/g) || []).map(s => s.slice(1, -1)) : [];
      const sum = t.match(/"summary"\s*:\s*"([^"]*)"/i);
      return { category: cat[1], tags, summary: sum ? sum[1] : "" };
    }
    return null;
  }

  /* Structured output schema: with strict json_schema the provider must
     return exactly these fields. Only supported by some models/providers,
     so specific models get it first (with json_object fallback), while
     free-routed models go straight to json_object + lenient parsing. */
  const CLASSIFY_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["category", "tags", "summary"],
    properties: {
      category: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      summary: { type: "string" }
    }
  };

  /* Fetch the provider's live model list instead of relying on the
     hardcoded fallbacks. OpenRouter: prefer models advertising
     response_format/structured_outputs support. OpenAI: chat models only
     (no embeddings/audio/image models). */
  async function fetchModels(settings) {
    const provider = settings && settings.provider === "openai" ? "openai" : "openrouter";
    const key = apiKeyOf(settings || {});
    const url = provider === "openai" ? "https://api.openai.com/v1/models" : "https://openrouter.ai/api/v1/models";
    const headers = {};
    if (key) headers["Authorization"] = "Bearer " + key;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error((provider === "openai" ? "OpenAI" : "OpenRouter") + " HTTP " + res.status + " while fetching models");
    const data = await res.json();
    const rows = Array.isArray(data.data) ? data.data : [];
    if (provider === "openai") {
      return rows.map(m => m.id).filter(id => id && /^(gpt-|o[134]-|chatgpt-)/.test(id) && !/(embedding|whisper|tts|dall-e|realtime|audio|instruct)/.test(id));
    }
    const capable = rows
      .filter(m => { const p = m.supported_parameters || []; return p.includes("response_format") || p.includes("structured_outputs"); })
      .map(m => m.id).filter(Boolean);
    return capable.length ? capable : rows.map(m => m.id).filter(Boolean);
  }

  /* One OpenRouter call for a single bookmark. Returns {category,tags,summary} or throws.
     Retries once on an unreadable/empty reply (common with free routers). */
  async function aiClassify(settings, entry) {
    const provider = settings.provider === "openai" ? "openai" : "openrouter";
    const apiKey = apiKeyOf(settings);
    if (!apiKey) throw new Error("No " + (provider === "openai" ? "OpenAI" : "OpenRouter") + " key set — add one in Settings");
    const allowed = categories(settings);
    const prompt =
      "You are a precise bookmark classification engine. Classify ONE bookmark into exactly ONE category.\n" +
      "Allowed categories: " + allowed.join(", ") + ".\n" +
      "STRICT RULES:\n" +
      "1. Classify by the PRIMARY purpose of the site/service itself. The domain is the strongest signal; never classify by stray words in the page title.\n" +
      "2. \"UI / Design\" is ONLY for tools, inspiration, assets or resources used to create visual or interface designs (e.g. Figma, Dribbble, Coolors, Unsplash). A domain registrar, host, shop, news or SaaS site is NEVER \"UI / Design\", even if its pages mention design.\n" +
      "3. Buying or renting anything (domains, hosting, products, subscriptions) is \"Shopping\". Code, developer tools, APIs and programming material is \"Development\". A service you use to do your job is \"Work\" or \"Productivity\". A site whose content you read is \"News\", watch is \"Video & Media\", and reference/lookup material is \"Reference\".\n" +
      "4. If an allowed category fits, use its name EXACTLY as spelled above. Only invent a new short Title Case category (max 3 words) when nothing allowed fits.\n" +
      "5. \"tags\": 2-4 short lowercase tags naming what the site/page actually is. \"summary\": one factual sentence describing the site or page itself, not opinions about it.\n" +
      "Examples:\n" +
      "- Domain namecheap.com, Title \"Buy a domain name\" -> {\"category\":\"Shopping\",\"tags\":[\"domains\",\"hosting\"],\"summary\":\"Namecheap sells domain names and web hosting.\"}\n" +
      "- Domain figma.com, Title \"Figma: the collaborative interface design tool\" -> {\"category\":\"UI / Design\",\"tags\":[\"design\",\"prototyping\"],\"summary\":\"Figma is a collaborative tool for designing interfaces.\"}\n" +
      "- Domain github.com -> {\"category\":\"Development\",\"tags\":[\"code\",\"git\"],\"summary\":\"GitHub hosts code repositories and developer collaboration tools.\"}\n" +
      "- Domain youtube.com -> {\"category\":\"Video & Media\",\"tags\":[\"video\"],\"summary\":\"YouTube is a video streaming platform.\"}\n" +
      "Reply with ONLY a JSON object, no markdown, no explanation: {\"category\":\"...\",\"tags\":[\"...\",\"...\"],\"summary\":\"one short sentence\"}\n" +
      "Title: " + (entry.title || "") + "\nURL: " + entry.url + "\nDomain: " + domainOf(entry.url) +
      (entry.description ? "\nDescription: " + entry.description.slice(0, 400) : "");
    const model = effectiveModel(settings);
    const isFreeRouted = /(^openrouter\/free$|:free$)/.test(model);
    const formats = [];
    if (!isFreeRouted) formats.push({ type: "json_schema", json_schema: { name: "bookmark_classification", strict: true, schema: CLASSIFY_SCHEMA } });
    formats.push({ type: "json_object" }, { type: "json_object" }, null);   // last resort: plain completion, lenient parse
    let lastText = "", lastDiag = "";
    // OpenAI gets NO token limit: max_tokens is hard-rejected by GPT-5-class
    // models, and max_completion_tokens=400 can be entirely consumed by
    // reasoning tokens, yielding empty replies. Omitting is accepted by all.
    let tokenParam = provider === "openai" ? null : "max_tokens";
    let tokenSwapped = false;
    const endpoint = provider === "openai"
      ? "https://api.openai.com/v1/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";
    for (let fi = 0; fi < formats.length; fi++) {
      const response_format = formats[fi];
      const headers = {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      };
      if (provider === "openrouter") { headers["HTTP-Referer"] = "https://localhost/bookmarkai"; headers["X-Title"] = "BookmarkAI"; }
      const body = {
        model,
        messages: [{ role: "user", content: prompt }]
      };
      if (response_format) body.response_format = response_format;
      // OpenAI: no token limit (see tokenParam note). OpenRouter: generous
      // budget so reasoning models don't starve the visible reply.
      if (tokenParam) body[tokenParam] = 1500;
      if (provider === "openrouter") body.temperature = 0.1;
      const res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
      if (!res.ok) {
        let msg = (provider === "openai" ? "OpenAI" : "OpenRouter") + " HTTP " + res.status;
        try { const e = await res.json(); if (e.error && e.error.message) msg += ": " + e.error.message; } catch {}
        if (!tokenSwapped && /max_(completion_)?tokens/.test(msg)) {
          // Provider uses the other parameter name — swap once and retry
          // this same format instead of failing the classification.
          tokenSwapped = true;
          tokenParam = tokenParam === "max_tokens" ? "max_completion_tokens" : "max_tokens";
          fi--;
          continue;
        }
        if (response_format && response_format.type === "json_schema") continue;  // unsupported here — fall back to json_object
        throw new Error(msg);
      }
      const data = await res.json();
      if (data.error && data.error.message) throw new Error((provider === "openai" ? "OpenAI" : "OpenRouter") + ": " + data.error.message);
      const choice = data.choices && data.choices[0];
      const message = choice && choice.message;
      const text = (message && message.content) || "";
      lastText = String(text || "");
      if (!lastText) {
        const parts = [];
        if (choice && choice.finish_reason) parts.push("finish=" + choice.finish_reason);
        if (message && message.refusal) parts.push("refusal=“" + String(message.refusal).replace(/\s+/g, " ").slice(0, 80) + "”");
        if (message && message.reasoning_content) parts.push("reasoning-only reply (content empty)");
        lastDiag = parts.join(", ") || "empty choices";
      }
      const parsed = parseAiReply(lastText);
      if (parsed) {
        return {
          category: canonicalCategory(String(parsed.category || "Uncategorized").slice(0, 60), settings),
          tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).slice(0, 6) : [],
          summary: String(parsed.summary || "").slice(0, 300),
          source: "ai"
        };
      }
    }
    throw new Error("AI returned unreadable reply" + (lastText.trim()
      ? ": “" + lastText.replace(/\s+/g, " ").trim().slice(0, 140) + "”"
      : " (" + (lastDiag || "empty reply — model may be busy, try again") + ")"));
  }

  function categories(settings) {
    const custom = (settings.customCategories || "").split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    return [...new Set([...custom, ...SEED_CATEGORIES])];
  }

  /* Reachability probe is used only when a person explicitly starts the
     dead-link check. It must not run as a side effect of saving/classifying. */
  async function probeUrl(url) {
    const attempt = async (method, mode) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      try {
        const r = await fetch(url, { method, mode, cache: "no-store", signal: ctrl.signal });
        if (r.body) { try { r.body.cancel(); } catch {} }
        return r;
      } catch { return null; }
      finally { clearTimeout(t); }
    };
    let r = await attempt("HEAD", "cors");
    if (r && (r.status === 405 || r.status === 501)) r = (await attempt("GET", "cors")) || r;
    if (r) {
      if (r.status === 404 || r.status === 410) return { alive: false, status: r.status };
      return { alive: true, status: r.status };
    }
    if (await attempt("HEAD", "no-cors")) return { alive: true, status: 0 };
    if (await attempt("GET", "no-cors")) return { alive: true, status: 0 };
    return { alive: false, uncertain: true, status: 0 };
  }

  function isExcludedDomain(url, excludedDomains) {
    const host = domainOf(url).toLowerCase();
    return (excludedDomains || []).some(value => {
      const domain = String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^\*\./, "").split(/[/:?#]/)[0].replace(/^www\./, "");
      return domain && (host === domain || host.endsWith("." + domain));
    });
  }

  async function classifyEntry(entry, settings, useNetwork) {
    if (useNetwork && settings.allowProviderSharing === true && !isExcludedDomain(entry.url, settings.excludedDomains) && apiKeyOf(settings)) {
      try {
        // No page scraping here: fetching arbitrary bookmark URLs from the
        // extension origin floods the console with CORS errors. The pin
        // widget already supplies the page's own meta description.
        const r = await aiClassify(settings, entry);
        return { ...entry, ...r, classifiedAt: Date.now() };
      } catch (e) {
        return { ...entry, ...heuristic(entry.title, entry.url), classifiedAt: Date.now(), aiError: String(e.message || e) };
      }
    }
    return { ...entry, ...heuristic(entry.title, entry.url), classifiedAt: Date.now() };
  }

  function walkBookmarks(nodes, out) {
    out = out || [];
    for (const n of nodes || []) {
      if (n.url && isUsableUrl(n.url)) out.push({ id: n.id, title: n.title || n.url, url: n.url, parentId: n.parentId, dateAdded: n.dateAdded || Date.now() });
      if (n.children) walkBookmarks(n.children, out);
    }
    return out;
  }

  /* Tiny synthesized UI sounds (Web Audio, no audio files). The preference
     is cached from storage and kept current via storage.onChanged; first
     toast assumes on until the cache resolves. */
  let audioCtx = null, lastSoundAt = 0, soundPref = null;
  try {
    api.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.settings) {
        const s = changes.settings.newValue || {};
        soundPref = s.soundFx !== false;
      }
    });
  } catch {}
  function beep(freq, at, dur, type, vol) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(at); o.stop(at + dur + 0.02);
  }
  function playSound(kind) {
    if (typeof window === "undefined") return;
    if (soundPref === null) {
      soundPref = true;
      try { api.storage.local.get("settings").then(d => { soundPref = !d.settings || d.settings.soundFx !== false; }).catch(() => {}); } catch {}
    }
    if (!soundPref) return;
    const now = Date.now();
    if (now - lastSoundAt < 250) return;   // throttle bursts (e.g. bulk AI errors)
    lastSoundAt = now;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = audioCtx || new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const t = audioCtx.currentTime;
      if (kind === "err") { beep(196, t, 0.18, "triangle", 0.05); beep(147, t + 0.12, 0.22, "triangle", 0.05); }
      else { beep(659.25, t, 0.09, "sine", 0.045); beep(880, t + 0.09, 0.16, "sine", 0.045); }
    } catch {}
  }

  /* Bottom-right toast stack. Safe string constants for icons; the message
     itself is always textContent. No-op outside a document (background). */
  const TICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>';
  const TICON_ERR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 6v7"/><path d="M12 17v.5"/></svg>';
  function toast(msg, type, action, opts) {
    if (typeof document === "undefined" || !msg) return;
    opts = opts || {};
    let box = document.getElementById("toasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "toasts";
      box.setAttribute("aria-live", "polite");
      document.body.appendChild(box);
    }
    if (opts.id) {
      const existing = box.querySelector('[data-toast-id="' + opts.id + '"]');
      if (existing) {
        const update = (m, p) => {
          if (m != null) existing.querySelector(".t-msg").textContent = m;
          const f = existing.querySelector(".t-fill");
          if (f && p != null) f.style.width = p + "%";
        };
        update(msg, opts.progress);
        return { dismiss: () => existing._dismiss && existing._dismiss(), update };
      }
    }
    if (!opts.id) {
      const k = type + "|" + msg, now = Date.now();
      if (k === toast._lastKey && now - toast._lastAt < 4000) return { dismiss: () => {}, update: () => {} };
      toast._lastKey = k; toast._lastAt = now;
    }
    playSound(type === "err" ? "err" : "ok");
    const t = document.createElement("div");
    t.className = "toast" + (type === "err" ? " err" : "");
    if (opts.id) t.dataset.toastId = opts.id;
    const icon = document.createElement("span");
    icon.className = "t-icon";
    icon.innerHTML = type === "err" ? TICON_ERR : TICON_OK;
    const body = document.createElement("span");
    body.className = "t-msg";
    body.textContent = msg;
    t.append(icon, body);
    let fill = null;
    if (opts.progress != null) {
      const bar = document.createElement("span");
      bar.className = "t-bar";
      fill = document.createElement("span");
      fill.className = "t-fill";
      fill.style.width = opts.progress + "%";
      bar.appendChild(fill);
      t.appendChild(bar);
    }
    let dismissTimer = 0;
    const dismiss = () => {
      clearTimeout(dismissTimer);
      t.classList.add("leaving");
      setTimeout(() => t.remove(), 190);
    };
    t._dismiss = dismiss;
    if (action && action.label && typeof action.run === "function") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "t-action";
      b.textContent = action.label;
      b.onclick = () => { dismiss(); action.run(); };
      t.appendChild(b);
    }
    const x = document.createElement("button");
    x.type = "button";
    x.className = "t-close";
    x.textContent = "×";
    x.setAttribute("aria-label", "Dismiss");
    x.onclick = dismiss;
    t.appendChild(x);
    box.appendChild(t);
    while (box.children.length > 4) {
      const victim = [...box.children].find(c => c !== t && !c.dataset.toastId) || box.firstChild;
      if (!victim || victim === t) break;
      victim.remove();
    }
    if (!opts.sticky) dismissTimer = setTimeout(dismiss, type === "err" ? 6000 : 4000);
    return {
      dismiss,
      update: (m, p) => {
        if (m != null) body.textContent = m;
        if (fill && p != null) fill.style.width = p + "%";
      }
    };
  }

  global.BookmarkAI = { api, VERSION, THEMES, DEFAULT_THEME, themeOf, themeVars, applyTheme, DEFAULT_MODEL, MODELS, DEFAULT_OPENAI_MODEL, OPENAI_MODELS, apiKeyOf, effectiveModel, SEED_CATEGORIES, isUsableUrl, domainOf, faviconOf, heuristic, getSettings, saveSettings, saveItems, aiClassify, categories, canonicalCategory, isExcludedDomain, classifyEntry, probeUrl, fetchModels, walkBookmarks, toast, playSound };
})(typeof self !== "undefined" ? self : window);
