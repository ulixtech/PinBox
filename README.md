<div align="center">

<img src="icons/icon128.png" alt="Pinbox logo" width="96" height="96" />

# Pinbox

**Pin any page. AI files it into folders, tags it, and writes a one-line summary — so you can actually find it again.**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-EA580C?style=for-the-badge&logo=googlechrome&logoColor=white)](manifest.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-passing-brightgreen?style=for-the-badge)](#development)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-success?style=for-the-badge)](#development)
[![Privacy first](https://img.shields.io/badge/privacy-local--first-2563EB?style=for-the-badge&logo=shield&logoColor=white)](#privacy--safety)

Works with **OpenRouter**, **OpenAI**, or fully **offline rules** — no account, no backend, no telemetry.

</div>

---

Visit lots of sites, bookmark the useful ones, forget where they went? Pinbox files every bookmark for you:

> **title + URL (+ page description) → AI category + tags + one-line summary → folder-wise library**

Browse your whole collection grouped into folders, search it, move things around, and sync AI categories into real browser bookmark folders when you want them.

## ✨ Features

| | |
|---|---|
| 🗂️ **Auto-folder everything** | Every bookmark lands in a category with tags and a summary. |
| 🤖 **Bring your own model** | OpenRouter (free tier works) or OpenAI — your key, your choice. |
| 🔌 **Works offline** | No key? Built-in domain/keyword rules file bookmarks anyway. |
| 🏷️ **Smart, deduped folders** | `Ui/Design` and `UI / Design` collapse into one folder. |
| 🖱️ **Floating pin tab** | One-click save on any page, no popup needed. |
| 📚 **Full organizer** | Folder view, search, sort, drag-to-folder, bulk re-classify. |
| 🔄 **Real browser folders** | Sync AI categories into your Bookmarks Bar with one click. |
| 🩺 **Dead-link check** | Find and clean up 404s — only when you ask it to. |
| 🎨 **Themes & sounds** | Orange, Blue, Teal, Graphite accents, subtle UI sounds. |
| 📦 **Export & backup** | Dump your whole library to JSON anytime. |

## 🚀 Install (Chrome / Edge / Brave / Arc — ~1 minute)

1. Download or clone this repo (or grab the `bookmark-ai-extension.zip`).
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** → select this folder.
5. Pin the **Pinbox** icon in the toolbar.

> **Firefox:** `about:debugging` → *This Firefox* → *Load Temporary Add-on* → pick `manifest.json`. (Chrome-family is the primary target.)

## ⚙️ Setup — pick a provider

1. Get a key at [openrouter.ai/keys](https://openrouter.ai/keys) (free tier works) or [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
2. Right-click the Pinbox icon → **Options** (or Settings inside the organizer).
3. Choose the provider, paste the key, hit **Fetch models from API**, pick a model, then **Save**.
4. In **Settings → Behavior**, explicitly enable AI sharing if you want provider classification.

- Default provider is **OpenRouter** with `openrouter/free`, which auto-picks a free model at zero cost.
- For speed/quality try `google/gemini-2.5-flash` or `openai/gpt-4o-mini` — a fraction of a cent per bookmark.
- **No key?** It still works offline with built-in rules (domains/keywords → folders).

## 🖱️ Usage

| Action | How |
|---|---|
| Save the page you're on | Click the pin tab on the right edge, press **Alt+S**, or toolbar icon → **Mark** |
| Save + categorize current page | Toolbar icon → **Mark**, or right-click page → *Bookmark with Pinbox* |
| Auto-file normal bookmarks | Built in: any bookmark you create in Chrome is classified automatically (toggle in Settings) |
| Find something later | Toolbar icon → **Open organizer**, or search inside it |
| Organize old bookmarks | Organizer sidebar → **Import & classify bookmarks** |
| Move a bookmark to another folder | Dropdown on any card in the organizer |
| Pin a folder to the top | Hover a folder in the sidebar → pin icon |
| Re-run AI on a folder/search | **Re-classify visible with AI** |
| Make AI categories real browser folders | **Sync to browser folders** |
| Find dead links | **Check dead links** in the sidebar, then review and remove |
| Change the accent color | Settings → **Theme** (Orange, Blue, Teal, Graphite) |
| Backup | **Export library (JSON)** in the organizer |

## 🧠 How classification works

1. Saving/classifying a bookmark **does not probe its URL**. Only an explicit **Check dead links** run sends reachability requests; only explicit `404`/`410` count as dead, while network/CORS/timeouts are treated as *uncertain*.
2. If AI sharing is enabled, a key is configured, and the domain isn't excluded, Pinbox sends a chat request for `category`, `tags`, and `summary`. Strict `json_schema` is requested first, with `json_object` and plain-completion fallbacks for models that don't support it.
3. If sharing is off, the domain is excluded, no key exists, or the call fails — local rules match known domains (Figma → *UI / Design*, GitHub → *Development*, YouTube → *Video & Media*, …).
4. Category names are canonicalized, so variants collapse into one folder instead of duplicating.
5. The result is stored locally with the bookmark; the organizer groups by category as folders.

## 🗂️ Project structure

```
├── manifest.json      MV3 manifest (bookmarks, storage, context menus, scripting)
├── background.js      auto-classify on bookmark create, Alt+S, context menu, import, widget injection
├── lib/lib.js         shared: settings/storage, provider clients, offline rules, themes, toasts, sounds
├── widget.js          floating pin tab injected on every http/https page
├── popup.html/js      toolbar popup: Mark, Open organizer
├── dashboard.html/js  full organizer: folders, search/sort, move, re-classify, sync, dead links, debugger
├── options.html/js    provider, key, model, theme, categories
├── theme.css          design tokens, accent themes, toast styles
├── fonts/             bundled Inter woff2 files
├── icons/             extension icons
└── tests/             node:test suite covering privacy + classification behavior
```

## 🔒 Privacy & safety

- API keys are stored locally in `chrome.storage.local` on this device — never synced, bundled, or exported.
- Sending bookmark title, URL, and optional page description to a provider requires **explicit opt-in** (defaults **off**). Domain exclusions match a domain and its subdomains.
- Only `http`/`https` pages are accepted; `chrome://`, `about:` etc. are ignored.
- All titles/URLs are rendered as **text** (no HTML injection). Sync-to-folders only runs when you click it.
- Removing an entry in the organizer does **not** delete your actual browser bookmark.
- Fetching the model list and the explicit **Test key** button contact the provider only when you click them.

## 🛠️ Development

Pinbox is plain **JavaScript**, **Manifest V3**, with **no package manager and no third-party runtime dependencies**.

```bash
# Run the test suite
node --test tests/*.test.js

# Syntax-check the JS
node --check background.js && node --check widget.js && node --check lib/lib.js
```

Then load unpacked in a Chromium browser and manually test save, classify, import, export, settings, link checks, and folder sync before release. See [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md), and [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md).

## 💸 Cost note

Provider prices and free-tier limits change. Review the selected provider's current pricing before enabling AI sharing — Pinbox can't guarantee a particular request cost.

## 📄 License

[MIT](LICENSE) © Pinbox contributors

<div align="center"><sub>Built for people who bookmark too much and remember too little.</sub></div>
